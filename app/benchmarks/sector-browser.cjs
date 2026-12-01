// Cold inventory visit through the first populated stationary-energy table.
// Use the same signed-in storage state, city, inventory, and browser on both builds.
const { chromium } = require("playwright");

async function firstTable(browser, inventoryId) {
  const { BENCH_URL, BENCH_CITY_ID, BENCH_STORAGE_STATE } = process.env;
  const context = await browser.newContext({
    storageState: BENCH_STORAGE_STATE,
    viewport: { width: 1440, height: 1000 },
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.route("**/api/v1/chat/**", (route) => route.abort());
    await page.goto(
      new URL(`/en/cities/${BENCH_CITY_ID}/GHGI/${inventoryId}`, BENCH_URL)
        .href,
      { waitUntil: "domcontentloaded" },
    );
    const tab = page.getByTestId("tab-emission-inventory-results-title");
    await tab.waitFor();
    await tab.evaluate((el, observeFrames) => {
      performance.setResourceTimingBufferSize(2000);
      el.addEventListener(
        "click",
        () => {
          window.sectorClick = performance.now();
          if (!observeFrames) return;
          const check = () => {
            const row = document.querySelector(
              '[role="tabpanel"][id$=":content-stationary-energy"] tbody tr',
            );
            if (row?.getClientRects().length)
              window.sectorFirstRow = performance.now();
            else if (performance.now() - window.sectorClick < 15000)
              requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        },
        { once: true, capture: true },
      );
    }, Boolean(process.env.BENCH_TABLE_FRAME));
    const start = performance.now();
    await tab.click();
    const table = page
      .getByRole("tabpanel", { name: "Emission inventory results" })
      .getByRole("tabpanel", { name: "Stationary energy", exact: true })
      .getByRole("table");
    await table.waitFor();
    const elapsed = performance.now() - start;
    if (process.env.BENCH_TABLE_FRAME)
      await page.waitForFunction(
        () => window.sectorFirstRow != null,
        undefined,
        { timeout: 3000 },
      );
    const timings = await table.evaluate((element) => {
      const now = performance.now();
      const click = window.sectorClick;
      if (!click || !element.querySelector("tbody tr"))
        throw Error("Expected a populated first table");
      const resources = performance.getEntriesByType("resource");
      const sector = resources.find((r) =>
        new URL(r.name).pathname.endsWith("/results/stationary-energy/"),
      );
      const overview = resources.find((r) =>
        /\/inventory\/[^/]+\/results\/?$/.test(new URL(r.name).pathname),
      );
      if (!sector || !overview)
        throw Error("Expected both report requests to complete");
      const postClickScripts = resources.filter(
        (r) =>
          r.startTime >= click &&
          /\/chunks\/.*\.js$/.test(new URL(r.name).pathname),
      );
      return {
        ...(window.sectorFirstRow
          ? { firstRowMs: window.sectorFirstRow - click }
          : {}),
        navigationToClick: click,
        navigationToTable: now,
        clickToTable: now - click,
        sectorStart: sector.startTime - click,
        sectorEnd: sector.responseEnd - click,
        overviewStart: overview.startTime - click,
        overviewEnd: overview.responseEnd - click,
        postClickJSBytes: postClickScripts.reduce(
          (sum, r) => sum + r.encodedBodySize,
          0,
        ),
        postClickChunks: postClickScripts.map((r) =>
          new URL(r.name).pathname.split("/").pop(),
        ),
      };
    });
    return { elapsed, ...timings };
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const id of process.argv.slice(2))
      console.log(JSON.stringify(await firstTable(browser, id)));
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
