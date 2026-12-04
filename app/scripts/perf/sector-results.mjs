// From app/: BASE_URL=http://localhost:3102 PHASE=before ~/.cache/citycatalyst-perf/exclusive.sh agent2-before node scripts/perf/sector-results.mjs
// Repeat with PHASE=after. MODE=api or MODE=browser runs one half.
// MODE=details verifies the source drawer with a controlled activity record.
// PROFILE=desktop|mobile and CASE=small|medium|heavy split browser runs.
// BROWSER_RUNS limits the desired sample count per case. Completed samples resume.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const shared =
  process.env.PERF_DIR ?? join(homedir(), ".cache/citycatalyst-perf");
const base = process.env.BASE_URL ?? "http://localhost:3102";
const phase = process.env.PHASE ?? "before";
const out = join(shared, "results", `agent2-${phase}`);
await mkdir(out, { recursive: true });
const { populatedCity } = JSON.parse(
  await readFile(join(shared, "fixtures.json")),
);
const {
  cityId,
  latestInventoryId: latest,
  mediumInventoryId: medium,
} = populatedCity;
// Reuse a fixture session so benchmarking does not write the user's login timestamp.
const state =
  process.env.STORAGE_STATE ?? join(shared, "results", "lead-state.json");
const { cookies } = JSON.parse(await readFile(state, "utf8"));
const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
const cases = {
  small: [latest, "transportation"],
  medium: [medium, "stationary-energy"],
  heavy: [latest, "stationary-energy"],
};
const sectors = [
  "stationary-energy",
  "transportation",
  "waste",
  "ippu",
  "afolu",
  "other-scope-3",
];
const path = (id, sector) => `/api/v1/inventory/${id}/results/${sector}/`;
const summary = "?includeActivities=false";

async function request(id, sector, query = "") {
  const started = performance.now();
  const response = await fetch(base + path(id, sector) + query, {
    headers: { cookie, "accept-encoding": "identity" },
  });
  const headersMs = performance.now() - started;
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status} for ${sector}`);
  const totalMs = performance.now() - started;
  return {
    body,
    headersMs,
    totalMs,
    transferMs: totalMs - headersMs,
    bytes: Buffer.byteLength(body),
  };
}

const report = {};
if (!process.env.MODE || process.env.MODE === "api") {
  report.api = {};
  for (const [label, [id, sector]] of Object.entries(cases)) {
    const query = phase === "after" ? summary : "";
    for (let i = 0; i < 3; i++) await request(id, sector, query);
    report.api[label] = [];
    for (let i = 0; i < 10; i++) {
      const { body: _body, ...timing } = await request(id, sector, query);
      report.api[label].push(timing);
    }
  }
  for (const id of [latest, medium]) {
    for (const sector of sectors) {
      const legacy = await request(id, sector);
      await writeFile(join(out, `${id}-${sector}.json`), legacy.body);
      if (phase === "after") {
        const compact = await request(id, sector, summary);
        await writeFile(
          join(out, `${id}-${sector}-summary.json`),
          compact.body,
        );
      }
    }
  }
  await writeFile(join(out, "api.json"), JSON.stringify(report.api, null, 2));
  if (phase === "after") {
    const normalizeSummary = ({ data }) => {
      const byIdentity = (rows) =>
        rows
          .map((row) => ({ ...row, activities: [] }))
          .sort((a, b) =>
            JSON.stringify([
              a.activityTitle,
              a.datasource_id,
              a.gpcReferenceNumber,
            ]).localeCompare(
              JSON.stringify([
                b.activityTitle,
                b.datasource_id,
                b.gpcReferenceNumber,
              ]),
            ),
          );
      return {
        data: {
          ...data,
          byScope: byIdentity(data.byScope),
          omittedFromTotal: byIdentity(data.omittedFromTotal),
        },
      };
    };
    report.comparisons = [];
    for (const id of [latest, medium]) {
      for (const sector of sectors) {
        const name = `${id}-${sector}`;
        const baseline = JSON.parse(
          await readFile(
            join(shared, "results", "agent2-before", name + ".json"),
          ),
        );
        const legacy = JSON.parse(await readFile(join(out, name + ".json")));
        const compact = JSON.parse(
          await readFile(join(out, name + "-summary.json")),
        );
        assert.deepEqual(legacy, baseline, name);
        assert.ok(
          [...compact.data.byScope, ...compact.data.omittedFromTotal].every(
            (row) => row.activities.length === 0,
          ),
          name,
        );
        assert.deepEqual(
          normalizeSummary(compact),
          normalizeSummary(baseline),
          name,
        );
        report.comparisons.push({
          id,
          sector,
          legacyMatch: true,
          summaryMatch: true,
        });
      }
    }
    await writeFile(
      join(out, "comparison.json"),
      JSON.stringify(report.comparisons, null, 2),
    );
  }
}
if (process.env.MODE === "details") {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ storageState: state });
    page.setDefaultTimeout(60000);
    const routePath = `/api/v1/datasource/${latest}/datasource/`;
    const sourceId = "5eed0000-0000-4000-8000-000000000020";
    const sourcePattern = new RegExp(`${routePath}${sourceId}/?$`);
    const record = {
      activity_name: "Fixture source activity",
      activity_units: "Fixture units",
      activity_subcategory_type: {},
      gases: [
        {
          gas_name: "CO2",
          emissions_value_100yr: 123000,
          activity_value: 132,
          emissionfactor_value: 2,
          emissionfactor_source: "Fixture emissions factor",
        },
      ],
    };
    let originalSourceResponse;
    await page.route(sourcePattern, async (route) => {
      const response = await route.fetch();
      const original = await response.json();
      originalSourceResponse = {
        status: response.status(),
        error: original.error ?? null,
      };
      assert.ok([200, 404].includes(response.status()));
      // The perf datasource has no catalogue association or external records.
      // Keep the real request evidence and supply a controlled drawer response.
      await route.fulfill({
        json: {
          source: original.source ?? {
            datasourceId: sourceId,
            datasetName: { en: "Fixture source" },
          },
          data: { records: [record] },
        },
      });
    });
    await page.goto(`${base}/en/cities/${cityId}/GHGI/${latest}/`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByTestId("tab-emission-inventory-results-title").click();
    const table = page
      .getByRole("tabpanel", { name: "Stationary energy", exact: true })
      .getByRole("table")
      .first();
    await table.getByRole("row").nth(1).waitFor({ timeout: 150000 });
    for (const row of await table
      .getByRole("row")
      .filter({ hasText: /multiple sources/i })
      .all()) {
      await row.click();
    }
    const source = table
      .getByText("ZZ Perf Third-Party Dataset", { exact: true })
      .first();
    await source.click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: /Fixture source activity/ })
      .click();
    const rendered = dialog
      .getByRole("row")
      .filter({ hasText: "Fixture emissions factor" });
    await rendered.waitFor();
    const row = await rendered.getByRole("cell").allTextContents();
    report.details = { originalSourceResponse, renderedCells: row };
    if (phase === "after") {
      const previous = JSON.parse(
        await readFile(
          join(shared, "results", "agent2-before", "details.json"),
        ),
      );
      assert.deepEqual(report.details, previous);
    }
    await writeFile(
      join(out, "details.json"),
      JSON.stringify(report.details, null, 2),
    );
  } finally {
    await browser.close();
  }
}
if (!process.env.MODE || process.env.MODE === "browser") {
  const browser = await chromium.launch();
  const browserOutput = join(out, "browser.json");
  try {
    try {
      report.browser = JSON.parse(await readFile(browserOutput, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      report.browser = {};
    }
    for (const profile of process.env.PROFILE
      ? [process.env.PROFILE]
      : ["desktop", "mobile"]) {
      report.browser[profile] ??= {};
      for (const [label, [id, sector]] of Object.entries(cases)) {
        if (process.env.CASE && process.env.CASE !== label) continue;
        const samples = (report.browser[profile][label] ??= []);
        for (
          let i = samples.length;
          i < Number(process.env.BROWSER_RUNS ?? 5);
          i++
        ) {
          const mobile = profile === "mobile";
          const context = await browser.newContext({
            storageState: state,
            viewport: mobile
              ? { width: 390, height: 844 }
              : { width: 1440, height: 900 },
            deviceScaleFactor: mobile ? 3 : 1,
          });
          try {
            const page = await context.newPage();
            page.setDefaultTimeout(60000);
            if (mobile) {
              const cdp = await context.newCDPSession(page);
              await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
              await cdp.send("Network.emulateNetworkConditions", {
                offline: false,
                latency: 150,
                downloadThroughput: 1_600_000 / 8,
                uploadThroughput: 750_000 / 8,
              });
            }
            const navigatedAt = performance.now();
            await page.goto(`${base}/en/cities/${cityId}/GHGI/${id}/`, {
              waitUntil: "domcontentloaded",
            });
            const resultsTab = page.getByTestId(
              "tab-emission-inventory-results-title",
            );
            await resultsTab.waitFor();
            const readyToOpenMs = performance.now() - navigatedAt;
            const totals = page
              .getByRole("tabpanel", {
                name:
                  sector === "transportation"
                    ? "Transportation"
                    : "Stationary energy",
                exact: true,
              })
              .getByRole("table")
              .first();
            if (label === "small") {
              await resultsTab.click();
              await page
                .getByRole("tabpanel", {
                  name: "Stationary energy",
                  exact: true,
                })
                .getByRole("table")
                .first()
                .waitFor({ timeout: 150000 });
            }
            const browserStart = await page.evaluate(() => performance.now());
            const started = performance.now();
            await (
              label === "small"
                ? page.getByRole("tab", { name: "Transportation", exact: true })
                : resultsTab
            ).click();
            await totals.getByRole("row").nth(1).waitFor({ timeout: 150000 });
            const untilTotalsMs = performance.now() - started;
            const { resources, concurrentApi } = await page.evaluate(
              ({ endpoint, started }) => {
                const all = performance
                  .getEntriesByType("resource")
                  .flatMap((entry) => {
                    const { pathname, search } = new URL(entry.name);
                    if (
                      !pathname.startsWith("/api/v1/") ||
                      entry.responseEnd < started
                    )
                      return [];
                    return [
                      {
                        path: pathname,
                        search,
                        durationMs: entry.duration,
                        transferSize: entry.transferSize,
                        encodedBodySize: entry.encodedBodySize,
                        decodedBodySize: entry.decodedBodySize,
                        downloadMs: entry.responseEnd - entry.responseStart,
                      },
                    ];
                  });
                return {
                  resources: all.filter(
                    (entry) =>
                      entry.path.replace(/\/$/, "") ===
                      endpoint.replace(/\/$/, ""),
                  ),
                  concurrentApi: all,
                };
              },
              { endpoint: path(id, sector), started: browserStart },
            );
            assert.ok(resources.length, `Missing resource timing for ${label}`);
            assert.ok(
              resources.every(
                ({ search }) => (search === summary) === (phase === "after"),
              ),
            );
            samples.push({
              readyToOpenMs,
              untilTotalsMs,
              resources,
              concurrentApi,
            });
            await writeFile(
              browserOutput,
              JSON.stringify(report.browser, null, 2),
            );
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
}
console.log(JSON.stringify(report, null, 2));
