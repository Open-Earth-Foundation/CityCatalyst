// Run from app with a disposable signed-in Playwright storage state.
// BENCH_URL, BENCH_CITY_ID and BENCH_STORAGE_STATE select the server and fixture.
const { chromium, firefox, webkit, devices } = require("playwright");

function installDashboardClock() {
  performance.setResourceTimingBufferSize(2000);
  window.startDashboardClock = (start) => {
    const times = {};
    window.dashboardStart = start;
    window.dashboardTimes = times;
    const buttons = new Map([
      ["inventoryButton", "open cc inventories"],
      ["actionButton", "open cc actions"],
    ]);
    const visible = (el) =>
      el &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility !== "hidden";
    const mark = (key) => {
      times[key] ??= performance.now() - start;
    };
    function frame() {
      if (!location.pathname.endsWith("/dashboard/")) {
        requestAnimationFrame(frame);
        return;
      }
      const dashboardHeading =
        start === 0 ||
        [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].some(
          (element) =>
            element.textContent.trim() === "Your city's dashboard" &&
            visible(element),
        );
      if (
        dashboardHeading &&
        [...document.querySelectorAll('[data-testid="hero-city-name"]')].some(
          visible,
        )
      )
        mark("header");
      for (const el of document.querySelectorAll("button:not(:disabled)")) {
        if (!visible(el)) continue;
        const label = el.textContent.trim().toLowerCase();
        for (const [key, text] of buttons) if (label === text) mark(key);
      }
      if (!times.header || !times.actionButton || !times.inventoryButton)
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };
  if (location.pathname.endsWith("/dashboard/")) window.startDashboardClock(0);
}

async function openDashboard(
  page,
  mode,
  url,
  city,
  dashboard,
  overviewPath,
  responses,
) {
  let preloads = 0;
  if (mode === "spa" || mode === "warm") {
    await page.goto(url.origin + city + "/", {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByRole("button", { name: "AI Expert", exact: true })
      .waitFor();
    await page.waitForFunction(() => !!window.next?.router?.push);
    if (mode === "warm") {
      await page.evaluate((path) => window.next.router.push(path), dashboard);
      await page
        .getByRole("button", { name: /open cc inventories/i })
        .waitFor();
      await page.getByText("Synthetic Flood Risk", { exact: true }).waitFor();
      if (process.env.BENCH_WARM_SETTLE_MS)
        await page.waitForTimeout(Number(process.env.BENCH_WARM_SETTLE_MS));
      await page.evaluate((path) => window.next.router.push(path), city + "/");
      await page.waitForURL(url.origin + city + "/");
      await page
        .getByRole("button", { name: /open cc inventories/i })
        .waitFor({ state: "hidden" });
      responses.length = 0;
    }
    await page.evaluate((path) => {
      window.startDashboardClock(performance.now());
      window.next.router.push(path);
    }, dashboard);
  } else {
    const doc = await page.goto(url.origin + dashboard, {
      waitUntil: "domcontentloaded",
      timeout: mode === "mobile" ? 60000 : 25000,
    });
    preloads = Number(
      ((await doc.headerValue("link")) || "").includes(overviewPath),
    );
  }
  return preloads;
}

async function openHistory(yearButton) {
  await yearButton.scrollIntoViewIfNeeded();
  if ((await yearButton.getAttribute("aria-expanded")) !== "true")
    await yearButton.click();
  await yearButton
    .locator('xpath=ancestor::*[@data-part="item"][1]')
    .locator("tbody tr:visible")
    .first()
    .waitFor();
}

async function readNetwork(page, cdp) {
  const network = await page.evaluate(() => {
    const entries = performance.getEntriesByType("resource");
    const chunks = entries.filter((entry) =>
      /\/chunks\/.*\.js$/.test(new URL(entry.name).pathname),
    );
    return {
      jsChunks: chunks.length,
      jsEncodedBytes: chunks.reduce(
        (sum, entry) => sum + entry.encodedBodySize,
        0,
      ),
      dashboardRequests: entries
        .filter(
          (entry) =>
            new URL(entry.name).pathname.includes("/dashboard/") &&
            new URL(entry.name).pathname.startsWith("/api/v1/city/"),
        )
        .map((entry) => ({
          risk: entry.name.includes("/modules/ccra/"),
          start: entry.startTime,
          end: entry.responseEnd,
          bytes: entry.encodedBodySize,
        })),
    };
  });
  if (cdp && process.env.BENCH_DIAGNOSTICS) {
    const { metrics } = await cdp.send("Performance.getMetrics");
    network.cpuSeconds = Object.fromEntries(
      metrics
        .filter(({ name }) =>
          [
            "TaskDuration",
            "ScriptDuration",
            "LayoutDuration",
            "RecalcStyleDuration",
          ].includes(name),
        )
        .map(({ name, value }) => [name, value]),
    );
  }
  return network;
}

async function visit(browser, mode, checkSecondary, allSections) {
  const { BENCH_URL, BENCH_CITY_ID, BENCH_STORAGE_STATE } = process.env;
  const context = await browser.newContext({
    storageState: BENCH_STORAGE_STATE,
    ...(mode === "mobile"
      ? devices["Pixel 7"]
      : { viewport: { width: 1440, height: 900 } }),
  });
  const page = await context.newPage();
  let cdp;
  if (mode === "mobile") {
    cdp = await context.newCDPSession(page);
    if (process.env.BENCH_DIAGNOSTICS) await cdp.send("Performance.enable");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 120,
      downloadThroughput: 200000,
      uploadThroughput: 93750,
    });
  }
  const url = new URL(BENCH_URL);
  const city = "/en/cities/" + BENCH_CITY_ID;
  const dashboard = city + "/dashboard/";
  const overviewPath = "/api/v1/city/" + BENCH_CITY_ID + "/dashboard/";
  const yearButton = page.getByRole("button", { name: /2024/ }).first();
  const responses = [];
  const preloadWarnings = [];
  page.on("console", (message) => {
    const value = message.text();
    if (
      value.includes("/dashboard/") &&
      /preload.*not used|preloaded.*unused/i.test(value)
    )
      preloadWarnings.push(value);
  });
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path === overviewPath || path.endsWith("/modules/ccra/dashboard/")) {
      responses.push({
        overview: path === overviewPath,
        status: response.status(),
      });
    }
  });
  // Restrict the fixture to the local app, including its local upstream stand-in.
  if (!process.env.BENCH_NATIVE_CACHE)
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === url.origin
        ? route.continue()
        : route.abort(),
    );
  try {
    await page.addInitScript(installDashboardClock);
    const preloads = await openDashboard(
      page,
      mode,
      url,
      city,
      dashboard,
      overviewPath,
      responses,
    );
    const empty = mode === "empty";
    await page
      .getByText("Your city's dashboard", { exact: true })
      .filter({ visible: true })
      .last()
      .waitFor();
    if (empty) {
      await page
        .getByText("Nothing to show here, yet", { exact: false })
        .first()
        .waitFor();
    } else {
      await page.waitForFunction(
        () =>
          window.dashboardTimes?.header &&
          window.dashboardTimes?.inventoryButton &&
          window.dashboardTimes?.actionButton,
      );
      await page
        .getByRole("button", { name: /open cc inventories/i })
        .click({ trial: true });
    }
    const times = await page.evaluate(() => ({ ...window.dashboardTimes }));
    if (!empty && !["hung", "failure"].includes(mode)) {
      const risk = page
        .getByText("Synthetic Flood Risk", { exact: true })
        .filter({ visible: true })
        .last();
      await risk.waitFor({ timeout: 15000 });
      times.widgetsReady = await page.evaluate(
        () => performance.now() - window.dashboardStart,
      );
      await page
        .getByText("Benchmark mitigation action", { exact: false })
        .filter({ visible: true })
        .first()
        .waitFor();
      await yearButton.waitFor();
      times.widgetsWithHistory = await page.evaluate(
        () => performance.now() - window.dashboardStart,
      );
      if (allSections) {
        // Follow the same route through below-the-fold content on both builds.
        await openHistory(yearButton);
        const tab = page
          .getByRole("tab", { name: "Stationary energy", exact: true })
          .first();
        await tab.scrollIntoViewIfNeeded();
        const panel = page.getByRole("tabpanel", {
          name: "Stationary energy",
          exact: true,
        });
        await panel
          .getByRole("table")
          .or(panel.getByText("No data", { exact: true }))
          .first()
          .waitFor();
        await panel.evaluate((element) =>
          element.scrollIntoView({ block: "end" }),
        );
        await page.waitForFunction(
          () => {
            const requests = performance.getEntriesByType("resource");
            return [
              "emissions-forecast",
              "stationary-energy",
              "other-scope-3",
            ].every((key) =>
              requests.some(
                (entry) =>
                  new URL(entry.name).pathname
                    .replace(/\/$/, "")
                    .endsWith("/results/" + key) && entry.responseEnd > 0,
              ),
            );
          },
          undefined,
          { timeout: 8000 },
        );
        times.fullReport = await page.evaluate(
          () => performance.now() - window.dashboardStart,
        );
      }
      if (checkSecondary) {
        const started = await page.evaluate(() => performance.now());
        await openHistory(yearButton);
        times.historyScroll =
          (await page.evaluate(() => performance.now())) - started;
        await page
          .getByRole("button", { name: /open cc actions/i })
          .click({ trial: true });
        const inv = page.getByRole("button", { name: /open cc inventories/i });
        await inv.click();
        await page.waitForURL(/\/GHGI(?:\/|$)/, { timeout: 15000 });
      }
    }
    if (["hung", "failure"].includes(mode)) {
      await page.waitForTimeout(mode === "hung" ? 5500 : 500);
      if (await page.getByText("Synthetic Flood Risk", { exact: true }).count())
        throw Error("Unexpected risk content");
    }
    const expectedOverviews = Number(process.env.BENCH_EXPECT_OVERVIEWS ?? 1);
    if (
      mode !== "warm" &&
      responses.filter((r) => r.overview).length !== expectedOverviews
    )
      throw Error(
        "Unexpected overview response count: " + JSON.stringify(responses),
      );
    if (responses.some((r) => r.status !== 200))
      throw Error("Dashboard HTTP failure: " + JSON.stringify(responses));
    if (
      process.env.BENCH_EXPECT_RISKS &&
      responses.filter((r) => !r.overview).length !==
        Number(process.env.BENCH_EXPECT_RISKS)
    )
      throw Error(
        "Unexpected risk response count: " + JSON.stringify(responses),
      );
    if (process.env.BENCH_PRELOAD_WARNINGS) await page.waitForTimeout(3500);
    const network = await readNetwork(page, cdp);
    return { mode, times, preloads, responses, preloadWarnings, network };
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await { chromium, firefox, webkit }[
    process.env.BENCH_BROWSER || "chromium"
  ].launch({ executablePath: process.env.BENCH_BROWSER_BINARY });
  try {
    console.log(
      JSON.stringify(
        await visit(
          browser,
          process.argv[2] || "hard",
          process.argv.includes("--interact"),
          process.argv.includes("--all-sections"),
        ),
      ),
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
