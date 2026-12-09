#!/usr/bin/env node
// Desktop page loads in Chromium for one or more running builds, in interleaved rounds.
//
//   node scripts/perf/prodlike/page-bench.mjs --bases base=http://localhost:3200,new=http://localhost:3201 \
//        --rounds 7 --profiles local,broadband --out pages.json
//   node scripts/perf/prodlike/page-bench.mjs --bases base=http://localhost:3200 --survey
//
// Every run uses a new browser context (cold cache) on a warm server. Requests to any host
// other than the build under test are aborted, so analytics and monitoring clients in the
// page cannot reach their real back ends.
//
// Per run: TTFB, DOMContentLoaded, largest contentful paint, "content ready" (the last moment
// a spinner or skeleton was on screen), "settled" (the moment the last request finished
// before the network stayed quiet for 800 ms; it includes requests a build deliberately
// leaves for idle time, so read it next to "content ready"), request counts, bytes over
// the wire, main-thread long-task time and the JS heap after a forced collection.
// --survey prints the API requests each page makes instead (path, count, bytes).
// --dump <file> also keeps every request's start and end time per run (the waterfall).
// --profile <dir> writes a main-thread CPU profile per build and page (last run wins);
//   read it with profile-summary.mjs. Profiling slows the page, so do not time those runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { fill, login, parseArgs, stats, storageState } from "./lib.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const options = parseArgs(process.argv.slice(2), {
  bases: "base=http://localhost:3200",
  rounds: "5",
  profiles: "local",
  pages: path.join(dir, "pages.json"),
  only: "",
  survey: "false",
  dump: "",
  profile: "",
  out: "",
});
const survey = options.survey !== "false";
const bases = options.bases.split(",").map((pair) => {
  const [name, url] = pair.split(/=(.*)/);
  return { name, url: url.replace(/\/$/, "") };
});
const pages = JSON.parse(fs.readFileSync(options.pages, "utf8"))
  .map((p) => ({ auth: true, ...p, path: fill(p.path) }))
  .filter((p) => !options.only || options.only.split(",").includes(p.name));

// Both profiles: 1440x900, no CPU slowdown.
const NETWORK = {
  local: null, // browser and server on one machine
  // Lighthouse's desktop preset: 40 ms latency, 10 Mbps.
  broadband: {
    offline: false,
    latency: 40,
    downloadThroughput: 10_000_000 / 8,
    uploadThroughput: 10_000_000 / 8,
  },
};
const QUIET_MS = 800;
const TIMEOUT_MS = 90_000;

// The local proxy's HTTPS listener uses a self-signed certificate.
if (bases.some((b) => b.url.startsWith("https:")))
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
for (const b of bases) b.state = storageState(b.url, (await login(b.url)).jar);

const browser = await chromium.launch({ headless: true });

async function run(base, page_, profile) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    storageState: page_.auth ? base.state : undefined,
  });
  const origin = new URL(base.url).origin;
  await context.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 300)));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (NETWORK[profile])
    await cdp.send("Network.emulateNetworkConditions", NETWORK[profile]);

  const inflight = new Map();
  const finished = [];
  let lastActivity = 0;
  let navStart = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (!e.request.url.startsWith(origin)) return;
    inflight.set(e.requestId, {
      url: e.request.url,
      method: e.request.method,
      redirected: !!e.redirectResponse,
      type: e.type,
      startMs: Math.round(performance.now() - navStart),
    });
    lastActivity = performance.now();
  });
  const done = (e, failed) => {
    const request = inflight.get(e.requestId);
    if (!request) return;
    inflight.delete(e.requestId);
    lastActivity = performance.now();
    finished.push({
      ...request,
      bytes: e.encodedDataLength ?? 0,
      failed,
      at: lastActivity - navStart,
    });
  };
  cdp.on("Network.loadingFinished", (e) => done(e, false));
  cdp.on("Network.loadingFailed", (e) => done(e, true));

  await page.addInitScript(() => {
    window.__perf = { lcp: 0, longTaskMs: 0, loaderLastSeen: 0, busyUntil: 0 };
    // The app's loading indicators: ProgressLoader (a progress circle), skeletons, spinners.
    const loaders =
      ".chakra-progress-circle__root, .chakra-skeleton, .chakra-spinner";
    setInterval(() => {
      for (const el of document.querySelectorAll(loaders)) {
        if (el.getClientRects().length) {
          window.__perf.loaderLastSeen = performance.now();
          return;
        }
      }
    }, 50);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        window.__perf.lcp = entry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__perf.longTaskMs += entry.duration;
        window.__perf.busyUntil = entry.startTime + entry.duration;
      }
    }).observe({ type: "longtask", buffered: true });
  });

  if (options.profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  navStart = performance.now();
  lastActivity = navStart;
  await page.goto(base.url + page_.path, {
    waitUntil: "commit",
    timeout: TIMEOUT_MS,
  });
  // Done when the network has been quiet, no loading indicator has been on screen and the
  // main thread has had no long task, all for QUIET_MS. A page can keep rendering long
  // after its last response arrived.
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const now = performance.now();
    if (now - navStart > TIMEOUT_MS) break;
    if (inflight.size !== 0 || now - lastActivity < QUIET_MS) continue;
    const inPageQuiet = await page
      .evaluate((quiet) => {
        const now = performance.now();
        return (
          now - window.__perf.loaderLastSeen >= quiet &&
          now - window.__perf.busyUntil >= quiet
        );
      }, QUIET_MS)
      .catch(() => false);
    if (
      inPageQuiet &&
      inflight.size === 0 &&
      performance.now() - lastActivity >= QUIET_MS
    )
      break;
  }
  const settledMs = lastActivity - navStart;
  if (options.profile) {
    const { profile } = await cdp.send("Profiler.stop");
    fs.mkdirSync(options.profile, { recursive: true });
    fs.writeFileSync(
      path.join(options.profile, `${base.name}-${page_.name}.cpuprofile`),
      JSON.stringify(profile),
    );
  }
  const timedOut = performance.now() - navStart > TIMEOUT_MS;
  const inPage = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    return {
      ttfbMs: nav?.responseStart ?? 0,
      domContentLoadedMs: nav?.domContentLoadedEventEnd ?? 0,
      lcpMs: window.__perf.lcp,
      // Last moment a loading indicator was on screen: the page's content is complete after it.
      contentReadyMs: window.__perf.loaderLastSeen,
      // End of the last main-thread task longer than 50 ms.
      busyUntilMs: window.__perf.busyUntil,
      longTaskMs: window.__perf.longTaskMs,
      url: location.pathname,
      domNodes: document.getElementsByTagName("*").length,
      // Early requests the page never asked for (see modules/shared/early-data.ts).
      earlyUnused: window.__EARLY_DATA
        ? Object.keys(window.__EARLY_DATA.responses)
        : [],
    };
  });
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await cdp.send("Runtime.getHeapUsage");
  const api = finished.filter((r) =>
    new URL(r.url).pathname.startsWith("/api/"),
  );
  const result = {
    ...inPage,
    settledMs,
    timedOut,
    requests: finished.length,
    apiRequests: api.length,
    redirects: finished.filter((r) => r.redirected).length,
    failedRequests: finished.filter((r) => r.failed).length,
    transferKB: Math.round(finished.reduce((a, r) => a + r.bytes, 0) / 1024),
    scriptKB: Math.round(
      finished
        .filter((r) => /\.js(\?|$)/.test(r.url))
        .reduce((a, r) => a + r.bytes, 0) / 1024,
    ),
    apiKB: Math.round(api.reduce((a, r) => a + r.bytes, 0) / 1024),
    jsHeapMB: Math.round((heap.usedSize / 1048576) * 10) / 10,
    pageErrors,
  };
  if (options.dump) {
    // Every request of this run in start order, for reading the waterfall.
    result.timeline = finished
      .map((r) => ({
        startMs: r.startMs,
        endMs: Math.round(r.at),
        kB: Math.round(r.bytes / 102.4) / 10,
        type: r.type,
        url: r.url.replace(origin, ""),
      }))
      .sort((a, b) => a.startMs - b.startMs);
  }
  if (survey) {
    const byPath = {};
    for (const r of api) {
      const u = new URL(r.url);
      const key = `${r.method} ${u.pathname}${u.search}`;
      byPath[key] ??= { count: 0, bytes: 0, lastAtMs: 0, startMs: r.startMs };
      byPath[key].count++;
      byPath[key].bytes += r.bytes;
      byPath[key].lastAtMs = Math.round(r.at);
    }
    result.api = byPath;
  }
  await context.close();
  return result;
}

const output = { at: new Date().toISOString(), options, runs: [] };
const save = () =>
  (options.out || options.dump) &&
  fs.writeFileSync(options.out || options.dump, JSON.stringify(output));

if (survey) {
  for (const p of pages) {
    const r = await run(bases[0], p, "local");
    console.log(
      `\n## ${p.name} ${p.path} -> ${r.url} settled ${Math.round(r.settledMs)} ms, ${r.requests} requests, early unused: ${r.earlyUnused.join(" ") || "none"}, page errors: ${r.pageErrors.length ? r.pageErrors.join(" | ") : "none"}`,
    );
    for (const [key, v] of Object.entries(r.api))
      console.log(
        `${String(v.count).padStart(2)}x ${String(v.bytes).padStart(9)} B  ${String(v.startMs).padStart(6)} -> ${String(v.lastAtMs).padStart(6)} ms  ${key}`,
      );
  }
  await browser.close();
  process.exit(0);
}

// One discarded load per build and page, so no build pays for a cold route.
for (const base of bases) for (const p of pages) await run(base, p, "local");

const profiles = options.profiles.split(",");
for (let round = 0; round < Number(options.rounds); round++) {
  for (const profile of profiles) {
    for (const p of pages) {
      const order = round % 2 ? [...bases].reverse() : bases;
      for (const base of order) {
        let r;
        try {
          r = await run(base, p, profile);
        } catch (error) {
          r = { error: String(error) };
        }
        output.runs.push({
          build: base.name,
          page: p.name,
          profile,
          round,
          ...r,
        });
        save();
      }
    }
  }
}
await browser.close();

const metrics = [
  "ttfbMs",
  "domContentLoadedMs",
  "lcpMs",
  "contentReadyMs",
  "busyUntilMs",
  "settledMs",
  "longTaskMs",
  "requests",
  "apiRequests",
  "redirects",
  "transferKB",
  "scriptKB",
  "apiKB",
  "jsHeapMB",
  "domNodes",
];
output.summary = {};
for (const run_ of output.runs) {
  if (run_.error || run_.timedOut) continue;
  const key = `${run_.build}|${run_.profile}|${run_.page}`;
  output.summary[key] ??= Object.fromEntries(metrics.map((m) => [m, []]));
  for (const m of metrics) output.summary[key][m].push(run_[m]);
}
for (const key of Object.keys(output.summary))
  for (const m of metrics)
    output.summary[key][m] = stats(output.summary[key][m]).median;
output.failures = output.runs.filter((r) => r.error || r.timedOut).length;
save();
console.table(
  Object.fromEntries(
    Object.entries(output.summary).map(([key, v]) => [
      key,
      {
        ttfb: v.ttfbMs,
        lcp: v.lcpMs,
        ready: v.contentReadyMs,
        settled: v.settledMs,
        longTask: v.longTaskMs,
        req: v.requests,
        api: v.apiRequests,
        kB: v.transferKB,
        heapMB: v.jsHeapMB,
      },
    ]),
  ),
);
