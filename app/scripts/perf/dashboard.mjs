// From app/, against a production server (next build && next start):
// BASE_URL=http://localhost:3000 node scripts/perf/dashboard.mjs normal
// Replace normal with slow or failing to run the synthetic CCRA service on port 3210.
// Start Next with GLOBAL_API_URL=http://127.0.0.1:3210 for all three scenarios.
// Optional arguments after the mode select api, desktop, or mobile, followed by
// the number of browser runs. For example, normal mobile 2 bounds a lock hold.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const baseUrl = process.env.BASE_URL;
assert(baseUrl, "Set BASE_URL");
const mode = process.argv[2] ?? "normal";
assert(["normal", "slow", "failing"].includes(mode));
const measurement = process.argv[3] ?? "all";
assert(["all", "api", "desktop", "mobile"].includes(measurement));
const browserRuns = Number(process.argv[4] ?? 5);
assert(Number.isInteger(browserRuns) && browserRuns > 0);
const populated = "5eed0000-0000-4000-8000-000000000004";
const empty = "5eed0000-0000-4000-8000-000000000005";
const tmp = mkdtempSync(join(tmpdir(), "dashboard-perf-"));
// STORAGE_STATE reuses a signed-in session, so repeated short invocations do not
// run into the login rate limit.
const storageState = process.env.STORAGE_STATE ?? join(tmp, "session.json");
const isSlow = mode === "slow";

const external =
  mode === "normal"
    ? null
    : createServer((req, res) => {
        if (!req.url.includes("/climate-risk/adapta")) {
          res.writeHead(404).end();
          return;
        }
        setTimeout(
          () => {
            res.writeHead(isSlow ? 200 : 503, {
              "content-type": "application/json",
            });
            const data =
              isSlow && !req.url.includes("level=chain")
                ? [
                    {
                      risk_id: 1,
                      risk_name: "Flooding",
                      sector_name: "Infrastructure",
                      risk_component_name: "Hazard",
                      risk_component_value_numeric: 0.6,
                      risk_value_numeric: 0.7,
                    },
                  ]
                : [];
            res.end(JSON.stringify(data));
          },
          isSlow ? 2000 : 0,
        );
      });

async function measureApi(cityId, cookie) {
  const started = performance.now();
  const response = await fetch(
    `${baseUrl}/api/v1/city/${cityId}/dashboard/?lng=en`,
    {
      headers: { cookie },
    },
  );
  const body = await response.text();
  const elapsed = performance.now() - started;
  assert.equal(response.status, 200, body.slice(0, 300));
  const { data } = JSON.parse(body);
  assert.equal(data.city.project.organization.theme.themeKey, "violet_theme");
  const isPopulated = cityId === populated;
  assert.equal(data.inventories.length, isPopulated ? 10 : 0);
  const prefetchedTheme = data.organization?.theme?.themeKey ?? null;
  if (prefetchedTheme !== null) assert.equal(prefetchedTheme, "violet_theme");
  if (isPopulated && process.env.EXPECT_PREFETCHED_THEME === "1") {
    assert.equal(prefetchedTheme, "violet_theme");
  }
  if (!isPopulated) assert.equal(prefetchedTheme, null);
  assert.deepEqual(Object.keys(data.widgets).sort(), ["ccra", "ghgi", "hiap"]);
  assert.equal(
    Boolean(data.widgets.ccra?.topRisks.length),
    isPopulated && isSlow,
  );
  if (isPopulated) {
    assert(data.widgets.ghgi.totalEmissions.bySector.length > 0);
    assert(data.widgets.hiap.mitigation.rankedActions.length > 0);
    if (prefetchedTheme) {
      assert(Number.isFinite(Date.parse(data.organization.last_updated)));
    }
  } else {
    assert(Object.values(data.widgets).every((widget) => widget === null));
  }
  return { elapsed, bytes: Buffer.byteLength(body), prefetchedTheme };
}

async function measureBrowser(browser, profile, cityId) {
  const mobile = profile === "mobile";
  const context = await browser.newContext({
    storageState,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 3 : 1,
  });
  try {
    const page = await context.newPage();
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
    const cityName =
      cityId === populated ? "ZZ Perf Populated City" : "ZZ Perf Empty City";
    await page.goto(`${baseUrl}/en/cities/${cityId}/dashboard/`, {
      waitUntil: "commit",
    });
    const timeVisible = async (selector, label) => {
      await selector.waitFor({ state: "visible", timeout: 120_000 });
      const time = await page.evaluate(() => performance.now());
      return [label, time];
    };
    const markers = [
      timeVisible(
        page.getByTestId("hero-city-name").filter({ hasText: cityName }),
        "header",
      ),
    ];
    if (cityId === populated) {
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
      if (isSlow)
        markers.push(
          timeVisible(
            page.getByText("Top Climate Risks", { exact: true }),
            "ccra",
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
    if (cityId === populated) {
      await page.waitForFunction(
        () => document.documentElement.dataset.theme === "violet_theme",
      );
    }
    if (!isSlow) {
      assert.equal(
        await page.getByText("Top Climate Risks", { exact: true }).count(),
        0,
      );
    }
    const theme = await page.locator("html").getAttribute("data-theme");
    const resources = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter(
          ({ name }) =>
            new URL(name).origin === location.origin &&
            new URL(name).pathname.startsWith("/api/"),
        )
        .map(
          ({
            name,
            startTime,
            responseStart,
            responseEnd,
            redirectStart,
            redirectEnd,
            transferSize,
          }) => ({
            name: new URL(name).pathname,
            startTime,
            responseStart,
            responseEnd,
            redirectStart,
            redirectEnd,
            transferSize,
          }),
        ),
    );
    return { ...times, theme, resources };
  } catch (error) {
    const page = context.pages()[0];
    const snapshot = await page
      .locator("body")
      .innerText({ timeout: 1000 })
      .catch(() => "");
    console.error(`${profile} ${cityId} ${snapshot.slice(0, 2500)}`);
    throw error;
  } finally {
    await context.close();
  }
}

try {
  if (external)
    await new Promise((resolve) => external.listen(3210, "127.0.0.1", resolve));
  const cookie = process.env.STORAGE_STATE
    ? JSON.parse(readFileSync(storageState, "utf8"))
        .cookies.map(({ name, value }) => `${name}=${value}`)
        .join("; ")
    : execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL("./login.mjs", import.meta.url)),
          baseUrl,
          storageState,
        ],
        { encoding: "utf8" },
      ).trim();
  const unauthenticated = await fetch(
    `${baseUrl}/api/v1/city/${populated}/dashboard/?lng=en`,
  );
  assert.equal(unauthenticated.status, 401);
  const missing = await fetch(
    `${baseUrl}/api/v1/city/5eed0000-0000-4000-8000-000000000000/dashboard/?lng=en`,
    { headers: { cookie } },
  );
  assert.equal(missing.status, 404);
  const result = {
    mode,
    access: {
      unauthenticated: unauthenticated.status,
      missingCity: missing.status,
    },
    api: {},
    browser: {},
  };
  const cities = mode === "normal" ? [populated, empty] : [populated];
  for (const cityId of cities) {
    for (let run = 0; run < 3; run++) await measureApi(cityId, cookie);
    if (measurement !== "all" && measurement !== "api") continue;
    result.api[cityId] = { serial: [], concurrent: [] };
    for (let run = 0; run < 10; run++) {
      result.api[cityId].serial.push(await measureApi(cityId, cookie));
    }
    if (mode === "normal") {
      for (let run = 0; run < 4; run++) {
        result.api[cityId].concurrent.push(
          await Promise.all(
            Array.from({ length: 3 }, () => measureApi(cityId, cookie)),
          ),
        );
      }
    }
  }
  if (measurement !== "api") {
    const profiles =
      measurement === "all"
        ? mode === "normal"
          ? ["desktop", "mobile"]
          : ["desktop"]
        : [measurement];
    const browser = await chromium.launch();
    try {
      for (const cityId of cities) {
        result.browser[cityId] = {};
        for (const profile of profiles) {
          const runs = [];
          result.browser[cityId][profile] = runs;
          for (let run = 0; run < browserRuns; run++) {
            runs.push(await measureBrowser(browser, profile, cityId));
          }
        }
      }
    } finally {
      await browser.close();
      console.log(JSON.stringify(result, null, 2));
    }
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
} finally {
  if (external) external.close();
  rmSync(tmp, { recursive: true, force: true });
}
