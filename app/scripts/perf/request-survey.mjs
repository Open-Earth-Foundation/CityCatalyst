#!/usr/bin/env node
/**
 * Request survey for signed-in routes: lists every request a cold page load makes, with
 * duration and transfer size, and flags URLs requested more than once.
 *
 *   BASE_URL=http://localhost:3100 STORAGE_STATE=state.json \
 *     node scripts/perf/request-survey.mjs /en/cities/<cityId>/dashboard/ [more paths...]
 *
 * STORAGE_STATE is a Playwright storageState file for a signed-in user. Prints JSON.
 * This is a survey to find unexpected requests, not a timing benchmark.
 */
import { chromium } from "@playwright/test";

const baseUrl = (process.env.BASE_URL ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);
const storageState = process.env.STORAGE_STATE;
const settleMs = Number(process.env.SETTLE_MS ?? 2500);
const paths = process.argv.slice(2);

const browser = await chromium.launch();
const report = [];
for (const path of paths) {
  const context = await browser.newContext({
    storageState,
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const client = await context.newCDPSession(page);
  await client.send("Network.enable");
  const requests = new Map();
  const redirects = [];
  client.on("Network.requestWillBeSent", (event) => {
    if (event.redirectResponse) {
      redirects.push({
        from: event.redirectResponse.url.replace(baseUrl, ""),
        status: event.redirectResponse.status,
      });
    }
    requests.set(event.requestId, {
      url: event.request.url.replace(baseUrl, ""),
      method: event.request.method,
      type: event.type,
      start: event.timestamp,
    });
  });
  client.on("Network.responseReceived", (event) => {
    const entry = requests.get(event.requestId);
    if (entry) entry.status = event.response.status;
  });
  client.on("Network.loadingFinished", (event) => {
    const entry = requests.get(event.requestId);
    if (entry) {
      entry.durationMs = Math.round((event.timestamp - entry.start) * 1000);
      entry.transferBytes = event.encodedDataLength;
    }
  });

  const started = Date.now();
  await page.goto(baseUrl + path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(settleMs);
  const elapsedMs = Date.now() - started;

  const all = [...requests.values()];
  const origin = Math.min(...all.map((r) => r.start));
  const api = all
    .filter((r) => r.url.startsWith("/api/"))
    .map((r) => ({
      method: r.method,
      url: r.url,
      status: r.status,
      startMs: Math.round((r.start - origin) * 1000),
      durationMs: r.durationMs,
      transferBytes: r.transferBytes,
    }));
  const counts = {};
  for (const r of api) {
    const key = `${r.method} ${r.url}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const byType = {};
  for (const r of all) {
    byType[r.type] ??= { count: 0, transferBytes: 0 };
    byType[r.type].count += 1;
    byType[r.type].transferBytes += r.transferBytes ?? 0;
  }
  report.push({
    path,
    finalUrl: page.url().replace(baseUrl, ""),
    elapsedMs,
    byType,
    redirectCount: redirects.length,
    redirects,
    apiRequests: api,
    repeatedApiRequests: Object.fromEntries(
      Object.entries(counts).filter(([, count]) => count > 1),
    ),
    largest: all
      .filter((r) => !r.url.startsWith("/api/"))
      .sort((a, b) => (b.transferBytes ?? 0) - (a.transferBytes ?? 0))
      .slice(0, 8)
      .map((r) => ({
        url: r.url,
        type: r.type,
        transferBytes: r.transferBytes,
      })),
  });
  await context.close();
}
await browser.close();
console.log(JSON.stringify(report, null, 2));
