// From app/: node scripts/perf/desktop-matrix.mjs plan.json
//
// Desktop-only comparison of several production builds of the app. Each build runs on its
// own port; the script measures them in interleaved rounds, so slow drift on the machine
// lands on every build equally. One measurement at a time, cold browser cache (a new
// context per run), warm servers. Scenario definitions match dashboard.mjs,
// sector-results.mjs, and chat-and-onboarding.mjs.
//
// plan.json:
//   {
//     "state": "state.json",                  // written by login.mjs; one file works for every port
//     "out": "matrix.json",                   // results, rewritten after every run; reruns resume
//     "rounds": 10,
//     "profiles": ["local", "broadband"],     // see NETWORK below
//     "variants": [
//       { "name": "base", "baseUrl": "http://localhost:3110", "summaryApi": false,
//         "scenarios": { "local": ["dashboard"], "broadband": ["dashboard"], "server": true } }
//     ]
//   }
// "summaryApi" says whether this build's pages request sector totals with
// ?includeActivities=false; the script asserts that the page really does.
//
// Scenarios: dashboard, dashboardEmpty, sectorSmall, sectorMedium, sectorHeavy, cityHome,
// cityHomeHover (300 ms synthetic pointer dwell before the click), onboardingDone, and
// cityHomeSettled / cityHomeHoverSettled, which wait for the network to go quiet before the
// click on every profile (cityHome does so only on a throttled one, to stay comparable with
// chat-and-onboarding.mjs, and can click while the page is still loading).
// "server": true adds endpoint round trips from Node (no browser) once per round. Those
// always use the slash-terminated URL, so they time the handler, not a redirect before it.
//
// Before round 0 every build and scenario is loaded once in a browser and discarded, and
// each freshly launched browser loads one discarded page, so no build gets the cold runs.
// The order of builds is shuffled per round, profile, and scenario from a fixed seed.
// A failed run is retried once, then listed under "failures" and retried on the next start.
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const plan = JSON.parse(readFileSync(process.argv[2], "utf8"));
const { state, out, rounds, profiles, variants } = plan;

// Both profiles: 1440x900, device scale factor 1, no CPU slowdown.
const NETWORK = {
  // Browser and server on the same machine: no network delay at all.
  local: null,
  // The connection Lighthouse's desktop preset assumes: 40 ms latency, 10 Mbps.
  broadband: {
    offline: false,
    latency: 40,
    downloadThroughput: 10_000_000 / 8,
    uploadThroughput: 10_000_000 / 8,
  },
};
const BROWSER_SCENARIOS = [
  "dashboard",
  "dashboardEmpty",
  "sectorSmall",
  "sectorMedium",
  "sectorHeavy",
  "cityHome",
  "cityHomeHover",
  "cityHomeSettled",
  "cityHomeHoverSettled",
  "onboardingDone",
];

const populated = "5eed0000-0000-4000-8000-000000000004";
const empty = "5eed0000-0000-4000-8000-000000000005";
const project = "5eed0000-0000-4000-8000-000000000003";
const latest = "5eed0000-0000-4000-8000-000000202400";
const medium = "5eed0000-0000-4000-8000-000000202300";
const sectorCases = {
  sectorSmall: [latest, "transportation"],
  sectorMedium: [medium, "stationary-energy"],
  sectorHeavy: [latest, "stationary-energy"],
};
const chatTrigger = "[data-ai-button]";
const chatPanel = '[data-scope="popover"][data-part="content"]';
const artwork = "/assets/city_vector_onboarding.svg";

for (const variant of variants) {
  for (const [profile, list] of Object.entries(variant.scenarios)) {
    if (profile === "server") continue;
    assert(profile in NETWORK, `Unknown profile ${profile}`);
    assert(
      profiles.includes(profile),
      `${variant.name} lists unused profile ${profile}`,
    );
    for (const scenario of list)
      assert(
        BROWSER_SCENARIOS.includes(scenario),
        `Unknown scenario ${scenario}`,
      );
  }
}
const takes = (variant, profile, scenario) =>
  (variant.scenarios[profile] ?? []).includes(scenario);

const { cookies } = JSON.parse(readFileSync(state, "utf8"));
const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");

const results = existsSync(out)
  ? JSON.parse(readFileSync(out, "utf8"))
  : {
      plan,
      startedAt: new Date().toISOString(),
      runs: [],
      failures: [],
      warmed: [],
    };
results.plan = plan;
const done = new Set(results.runs.map((run) => run.key));
function save() {
  writeFileSync(out + ".tmp", JSON.stringify(results));
  renameSync(out + ".tmp", out);
}

/** What the page asked the server for, read from Resource Timing. */
function requestSummary() {
  const entries = performance.getEntriesByType("resource");
  const own = entries.filter(
    (entry) => new URL(entry.name).origin === location.origin,
  );
  const api = own.filter((entry) =>
    new URL(entry.name).pathname.startsWith("/api/"),
  );
  const scripts = own.filter((entry) =>
    new URL(entry.name).pathname.endsWith(".js"),
  );
  const sum = (list, key) =>
    list.reduce((total, entry) => total + entry[key], 0);
  const counts = {};
  const redirectedPaths = [];
  for (const entry of api) {
    const { pathname, search } = new URL(entry.name);
    const key = pathname.replace(/\/$/, "") + search;
    counts[key] = (counts[key] ?? 0) + 1;
    if (entry.redirectStart > 0) redirectedPaths.push(key);
  }
  const largest = api.reduce(
    (max, entry) =>
      !max || entry.decodedBodySize > max.decodedBodySize ? entry : max,
    null,
  );
  return {
    apiRequests: api.length,
    apiRedirected: api.filter((entry) => entry.redirectStart > 0).length,
    apiRepeats: Object.values(counts).reduce((total, n) => total + n - 1, 0),
    apiPaths: counts,
    apiRedirectedPaths: redirectedPaths,
    apiBodyBytes: sum(api, "decodedBodySize"),
    apiLastResponseEnd: Math.max(0, ...api.map((entry) => entry.responseEnd)),
    largestApi: largest && {
      path: new URL(largest.name).pathname + new URL(largest.name).search,
      bodyBytes: largest.decodedBodySize,
      encodedBytes: largest.encodedBodySize,
      startMs: largest.startTime,
      durationMs: largest.duration,
      downloadMs: largest.responseEnd - largest.responseStart,
    },
    scriptFiles: scripts.length,
    scriptTransferBytes: sum(scripts, "transferSize"),
    scriptBodyBytes: sum(scripts, "decodedBodySize"),
    resourceEntries: entries.length,
  };
}

async function openPage(browser, profile) {
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (NETWORK[profile]) {
    await cdp.send("Network.emulateNetworkConditions", NETWORK[profile]);
  }
  // The default buffer holds 250 entries; a full buffer would silently drop requests.
  await page.addInitScript(() => performance.setResourceTimingBufferSize(2000));
  return { context, page, cdp };
}

/** Waits (bounded) until the page has had no request in flight for 500 ms. */
const quiet = (page, timeout = 20_000) =>
  page.waitForLoadState("networkidle", { timeout }).catch(() => undefined);

async function dashboard(page, baseUrl, cityId) {
  // The base build can show the header, swap the whole page for a spinner while the
  // organization loads, and mount it again. Log every time the header enters or leaves.
  await page.addInitScript(() => {
    window.perfHero = [];
    let present = false;
    new MutationObserver(() => {
      const now = Boolean(
        document.querySelector("[data-testid=hero-city-name]"),
      );
      if (now === present) return;
      present = now;
      window.perfHero.push([now ? "in" : "out", performance.now()]);
    }).observe(document, { childList: true, subtree: true });
  });
  const isPopulated = cityId === populated;
  const cityName = isPopulated
    ? "ZZ Perf Populated City"
    : "ZZ Perf Empty City";
  await page.goto(`${baseUrl}/en/cities/${cityId}/dashboard/`, {
    waitUntil: "commit",
  });
  const timeVisible = async (selector, label) => {
    await selector.waitFor({ state: "visible", timeout: 120_000 });
    return [label, await page.evaluate(() => performance.now())];
  };
  const markers = [
    timeVisible(
      page.getByTestId("hero-city-name").filter({ hasText: cityName }),
      "header",
    ),
  ];
  if (isPopulated) {
    markers.push(
      timeVisible(
        page.getByText("Top High-Impact Actions", { exact: true }),
        "hiap",
      ),
      timeVisible(
        page.getByRole("tab", { name: /stationary energy/i }).first(),
        "ghgiTabs",
      ),
      timeVisible(
        page
          .getByRole("tabpanel")
          .getByRole("columnheader", { name: /emissions - scope/i })
          .first(),
        "ghgi",
      ),
    );
  } else {
    markers.push(
      timeVisible(
        page.getByText("Nothing to show here, yet", { exact: true }),
        "empty",
      ),
    );
  }
  const times = Object.fromEntries(await Promise.all(markers));
  times.lastWidget = Math.max(
    ...Object.entries(times)
      .filter(([name]) => name !== "header" && name !== "ghgiTabs")
      .map(([, time]) => time),
  );
  if (isPopulated) {
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === "violet_theme",
    );
  }
  const theme = await page.locator("html").getAttribute("data-theme");
  await quiet(page);
  const hero = await page.evaluate(() => window.perfHero);
  const mounts = hero.filter(([event]) => event === "in");
  // Time the header went on screen for good: its last mount, or its first visible
  // moment when that came later (a mounted header can wait for the city name).
  times.headerSettled =
    hero.at(-1)?.[0] === "in" ? Math.max(times.header, mounts.at(-1)[1]) : null;
  return {
    ...times,
    headerMounts: mounts.length,
    // Every time the header entered or left the page, in page time (ms).
    headerEvents: hero,
    theme,
    requests: await page.evaluate(requestSummary),
  };
}

async function sector(page, { baseUrl, summaryApi }, label) {
  const [id, sectorName] = sectorCases[label];
  page.setDefaultTimeout(60_000);
  const navigatedAt = performance.now();
  await page.goto(`${baseUrl}/en/cities/${populated}/GHGI/${id}/`, {
    waitUntil: "domcontentloaded",
  });
  const resultsTab = page.getByTestId("tab-emission-inventory-results-title");
  await resultsTab.waitFor();
  const readyToOpenMs = performance.now() - navigatedAt;
  const totals = page
    .getByRole("tabpanel", {
      name:
        sectorName === "transportation"
          ? "Transportation"
          : "Stationary energy",
      exact: true,
    })
    .getByRole("table")
    .first();
  if (label === "sectorSmall") {
    await resultsTab.click();
    await page
      .getByRole("tabpanel", { name: "Stationary energy", exact: true })
      .getByRole("table")
      .first()
      .waitFor({ timeout: 150_000 });
  }
  const browserStart = await page.evaluate(() => performance.now());
  const started = performance.now();
  await (
    label === "sectorSmall"
      ? page.getByRole("tab", { name: "Transportation", exact: true })
      : resultsTab
  ).click();
  await totals.getByRole("row").nth(1).waitFor({ timeout: 150_000 });
  const untilTotalsMs = performance.now() - started;
  const endpoint = `/api/v1/inventory/${id}/results/${sectorName}`;
  const responses = await page.evaluate(
    ({ endpoint, started }) =>
      performance.getEntriesByType("resource").flatMap((entry) => {
        const { pathname, search } = new URL(entry.name);
        if (
          pathname.replace(/\/$/, "") !== endpoint ||
          entry.responseEnd < started
        )
          return [];
        return [
          {
            search,
            redirected: entry.redirectStart > 0,
            durationMs: entry.duration,
            downloadMs: entry.responseEnd - entry.responseStart,
            transferBytes: entry.transferSize,
            encodedBytes: entry.encodedBodySize,
            bodyBytes: entry.decodedBodySize,
          },
        ];
      }),
    { endpoint, started: browserStart },
  );
  assert.ok(responses.length, `No response recorded for ${label}`);
  assert.ok(
    responses.every(
      ({ search }) =>
        (search === "?includeActivities=false") === Boolean(summaryApi),
    ),
    `${label}: page requested ${responses.map(({ search }) => search || "(no query)")}`,
  );
  const rows = await totals.getByRole("row").count();
  await quiet(page);
  return {
    readyToOpenMs,
    untilTotalsMs,
    rows,
    responses,
    requests: await page.evaluate(requestSummary),
  };
}

/** Records when the launcher, the chat input, the heading, and the artwork become visible. */
function installVisibilityProbe({ artwork, chatTrigger }) {
  document.cookie = "cc_analytics_consent=false; path=/";
  localStorage.setItem("clima-ai-disclaimer-accepted", "true");
  window.perfVisibility = {};
  const onDonePage = location.pathname.includes("/onboarding/done/");
  if (onDonePage) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (
          entry.identifier === "artwork" &&
          (!entry.url || new URL(entry.url).pathname !== artwork)
        )
          continue;
        window.perfVisibility[`${entry.identifier}Paint`] ??= entry.renderTime;
      }
    }).observe({ type: "element", buffered: true });
    const observer = new MutationObserver(() => {
      const heading = document.querySelector("[data-testid=done-heading]");
      if (!heading) return;
      heading.setAttribute("elementtiming", "heading");
      heading.parentElement.setAttribute("elementtiming", "artwork");
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  }
  let headingReady = false;
  let artworkReady = false;
  let inputReady = false;
  let launcherReady = false;
  const visible = (el) =>
    el?.checkVisibility({ visibilityProperty: true }) &&
    el.getBoundingClientRect().width > 0;
  const record = (key) =>
    requestAnimationFrame(() => {
      window.perfVisibility[key] = performance.now();
    });
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest(chatTrigger))
        window.perfVisibility.click = performance.now();
    },
    true,
  );
  function observeFrame() {
    const heading = document.querySelector("[data-testid=done-heading]");
    if (!headingReady && visible(heading)) {
      headingReady = true;
      record("heading");
    }
    if (
      !artworkReady &&
      visible(heading?.parentElement) &&
      getComputedStyle(heading.parentElement).backgroundImage.includes(
        artwork,
      ) &&
      performance
        .getEntriesByName(location.origin + artwork)
        .some((entry) => entry.responseEnd > 0)
    ) {
      artworkReady = true;
      record("artwork");
    }
    if (!launcherReady && visible(document.querySelector(chatTrigger))) {
      launcherReady = true;
      record("launcher");
    }
    const panel = document.querySelector(
      '[data-scope="popover"][data-part="content"][data-state="open"]',
    );
    const input = panel?.querySelector("textarea");
    if (
      !inputReady &&
      window.perfVisibility.click &&
      visible(input) &&
      !input.disabled
    ) {
      inputReady = true;
      record("input");
    }
    if (
      ((!headingReady || !artworkReady) && onDonePage) ||
      ((!launcherReady || !inputReady) && !onDonePage)
    ) {
      requestAnimationFrame(observeFrame);
    }
  }
  requestAnimationFrame(observeFrame);
}

async function cityHome(page, cdp, baseUrl, hoverDwellMs, throttled) {
  // Nothing may reach the model: fail any chat request and assert there was none.
  const modelRequests = [];
  cdp.on("Fetch.requestPaused", ({ request, requestId }) => {
    modelRequests.push(request.url);
    void cdp.send("Fetch.failRequest", {
      requestId,
      errorReason: "BlockedByClient",
    });
  });
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*/api/v1/chat/*" }],
  });
  await page.addInitScript(installVisibilityProbe, { artwork, chatTrigger });
  const response = await page.goto(`${baseUrl}/en/cities/${populated}/`);
  assert.equal(response.status(), 200);
  assert.equal(new URL(page.url()).pathname, `/en/cities/${populated}/`);
  const trigger = page.locator(chatTrigger);
  await trigger.waitFor();
  // Let delayed dynamic imports and link prefetches settle before the click. On a
  // throttled connection 1.5 s is not enough, so also wait for the network to go quiet.
  await page.waitForTimeout(1500);
  if (throttled) await quiet(page);
  const beforeClick = await page.evaluate(requestSummary);
  const launcher = await page.evaluate(() => window.perfVisibility.launcher);
  if (hoverDwellMs > 0) {
    await trigger.hover();
    await page.waitForTimeout(hoverDwellMs);
  }
  await trigger.click();
  const input = page.locator(chatPanel).locator("textarea");
  await input.waitFor();
  await page.getByRole("button", { name: "Send message" }).waitFor();
  await page.waitForFunction(() => window.perfVisibility.input);
  const clickToInput = await page.evaluate(
    () => window.perfVisibility.input - window.perfVisibility.click,
  );
  const afterClick = await page.evaluate(requestSummary);
  assert.deepEqual(modelRequests, []);
  return {
    launcher,
    clickToInput,
    requests: beforeClick,
    scriptFilesOnOpen: afterClick.scriptFiles - beforeClick.scriptFiles,
    scriptTransferBytesOnOpen:
      afterClick.scriptTransferBytes - beforeClick.scriptTransferBytes,
  };
}

async function onboardingDone(page, baseUrl) {
  await page.addInitScript(installVisibilityProbe, { artwork, chatTrigger });
  const path = `/en/cities/onboarding/done/?project=${project}&cityId=${populated}`;
  const response = await page.goto(baseUrl + path);
  assert.equal(response.status(), 200);
  assert.equal(new URL(page.url()).pathname, "/en/cities/onboarding/done/");
  await page.waitForFunction(() => window.perfVisibility.artwork);
  assert.equal(await page.locator(chatTrigger).count(), 0);
  await page.waitForTimeout(1500);
  await page
    .waitForFunction(() => window.perfVisibility.artworkPaint, null, {
      timeout: 5000,
    })
    .catch(() => undefined);
  const timings = await page.evaluate((artwork) => {
    const [image] = performance.getEntriesByName(location.origin + artwork);
    return {
      ...window.perfVisibility,
      artworkTransferBytes: image?.transferSize,
      artworkBodyBytes: image?.decodedBodySize,
      artworkResponseEnd: image?.responseEnd,
    };
  }, artwork);
  return { ...timings, requests: await page.evaluate(requestSummary) };
}

async function runBrowserScenario(browser, profile, scenario, variant) {
  const { context, page, cdp } = await openPage(browser, profile);
  try {
    const { baseUrl } = variant;
    if (scenario === "dashboard")
      return await dashboard(page, baseUrl, populated);
    if (scenario === "dashboardEmpty")
      return await dashboard(page, baseUrl, empty);
    const throttled = Boolean(NETWORK[profile]);
    if (scenario in sectorCases) return await sector(page, variant, scenario);
    if (scenario === "cityHome")
      return await cityHome(page, cdp, baseUrl, 0, throttled);
    if (scenario === "cityHomeHover")
      return await cityHome(page, cdp, baseUrl, 300, throttled);
    if (scenario === "cityHomeSettled")
      return await cityHome(page, cdp, baseUrl, 0, true);
    if (scenario === "cityHomeHoverSettled")
      return await cityHome(page, cdp, baseUrl, 300, true);
    if (scenario === "onboardingDone")
      return await onboardingDone(page, baseUrl);
    throw new Error(`Unknown scenario ${scenario}`);
  } finally {
    await context.close();
  }
}

async function timedFetch(url) {
  const started = performance.now();
  // identity: server time and uncompressed body size. Next.js 16.5+ compresses API JSON,
  // so the browser downloads fewer bytes than this reports.
  const response = await fetch(url, {
    headers: { cookie, "accept-encoding": "identity" },
  });
  const headersMs = performance.now() - started;
  const body = await response.text();
  assert.equal(response.status, 200, `${url} ${body.slice(0, 200)}`);
  return {
    ms: performance.now() - started,
    headersMs,
    bytes: Buffer.byteLength(body),
  };
}

function serverUrls({ baseUrl, summaryApi }) {
  const query = summaryApi ? "?includeActivities=false" : "";
  return {
    dashboardApi: `${baseUrl}/api/v1/city/${populated}/dashboard/?lng=en`,
    sectorSmallApi: `${baseUrl}/api/v1/inventory/${latest}/results/transportation/${query}`,
    sectorMediumApi: `${baseUrl}/api/v1/inventory/${medium}/results/stationary-energy/${query}`,
    sectorHeavyApi: `${baseUrl}/api/v1/inventory/${latest}/results/stationary-energy/${query}`,
  };
}

/** One untimed request, then two timed ones per endpoint. */
async function serverTiming(variant) {
  const timings = {};
  for (const [name, url] of Object.entries(serverUrls(variant))) {
    await timedFetch(url);
    timings[name] = [await timedFetch(url), await timedFetch(url)];
  }
  return timings;
}

async function record(key, meta, run) {
  if (done.has(key)) return;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const at = new Date().toISOString();
    const started = Date.now();
    try {
      const data = await run();
      results.runs.push({
        key,
        ...meta,
        at,
        attempt,
        wallMs: Date.now() - started,
        data,
      });
      done.add(key);
      save();
      console.error(`${at.slice(11, 19)} ${key} ok ${Date.now() - started}ms`);
      return;
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 600);
      results.failures.push({
        key,
        ...meta,
        at,
        attempt,
        wallMs: Date.now() - started,
        error: message,
      });
      save();
      console.error(
        `${at.slice(11, 19)} ${key} FAILED (attempt ${attempt}) ${message}`,
      );
    }
  }
}

// Deterministic shuffle, so the order can be reproduced from the key.
function shuffled(list, key) {
  let seed = 2166136261;
  for (const char of key) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let browser;
/** A connected browser that has already loaded one page, so no recorded run is its first. */
async function ensureBrowser() {
  if (browser?.isConnected()) return browser;
  browser = await chromium.launch();
  await runBrowserScenario(
    browser,
    "local",
    "dashboardEmpty",
    variants[0],
  ).catch(() => undefined);
  return browser;
}

// Warm every server from Node, then once per build and scenario in a browser (discarded).
for (const variant of variants) {
  if (results.warmed.includes(variant.name)) continue;
  for (const path of [
    `/en/cities/${populated}/dashboard/`,
    `/en/cities/${empty}/dashboard/`,
    `/en/cities/${populated}/`,
    `/en/cities/${populated}/GHGI/${latest}/`,
    `/en/cities/${populated}/GHGI/${medium}/`,
    `/en/cities/onboarding/done/?project=${project}&cityId=${populated}`,
  ]) {
    for (let i = 0; i < 3; i++) {
      const response = await fetch(variant.baseUrl + path, {
        headers: { cookie },
      });
      assert.equal(response.status, 200, `${variant.name} ${path}`);
      await response.arrayBuffer();
    }
  }
  for (const url of Object.values(serverUrls(variant))) {
    for (let i = 0; i < 3; i++) await timedFetch(url);
  }
  const scenarios = BROWSER_SCENARIOS.filter((scenario) =>
    profiles.some((profile) => takes(variant, profile, scenario)),
  );
  for (const scenario of scenarios) {
    const started = Date.now();
    await runBrowserScenario(await ensureBrowser(), "local", scenario, variant);
    console.error(
      `warm-up ${variant.name} ${scenario} ${Date.now() - started}ms`,
    );
  }
  results.warmed.push(variant.name);
  save();
}
await browser?.close();

for (let round = 0; round < rounds; round++) {
  await browser?.close().catch(() => undefined);
  browser = undefined;
  // Alternate which profile goes first.
  const order = round % 2 === 0 ? profiles : [...profiles].reverse();
  for (const profile of order) {
    for (const scenario of BROWSER_SCENARIOS) {
      const key = `${round}|${profile}|${scenario}`;
      const taking = variants.filter((variant) =>
        takes(variant, profile, scenario),
      );
      for (const variant of shuffled(taking, key)) {
        await record(
          `${key}|${variant.name}`,
          { round, profile, scenario, variant: variant.name },
          async () =>
            runBrowserScenario(
              await ensureBrowser(),
              profile,
              scenario,
              variant,
            ),
        );
        await pause(250);
      }
    }
  }
  const timed = variants.filter((variant) => variant.scenarios.server);
  for (const variant of shuffled(timed, `${round}|server`)) {
    await record(
      `${round}|server|serverTiming|${variant.name}`,
      {
        round,
        profile: "server",
        scenario: "serverTiming",
        variant: variant.name,
      },
      () => serverTiming(variant),
    );
  }
}
await browser?.close().catch(() => undefined);
results.finishedAt = new Date().toISOString();
save();
console.error("done");
