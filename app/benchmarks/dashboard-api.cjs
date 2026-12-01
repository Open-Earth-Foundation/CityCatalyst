// Alternate already-built servers. Use the same signed-in fixture for both.
// Usage: node benchmarks/dashboard-api.cjs <cityId> <urlA> <stateA> <urlB> <stateB>
// Add --page to compare the requests made by a dashboard visit on each build.
// Writes one JSON line per client. Batch 0 is the server warm-up.
const { request } = require("playwright");
const { setTimeout: delay } = require("node:timers/promises");

(async () => {
  const [cityId, urlA, stateA, urlB, stateB] = process.argv.slice(2);
  const pageWorkload = process.argv.includes("--page");
  const configs = [
    { name: "prior", baseURL: urlA, storageState: stateA },
    { name: "revised", baseURL: urlB, storageState: stateB },
  ];
  const clients = await Promise.all(
    configs.map(({ baseURL, storageState }) =>
      request.newContext({ baseURL, storageState }),
    ),
  );
  try {
    for (const concurrency of [1, 4, 8]) {
      for (let batch = 0; batch <= 15; batch++) {
        const pairStarted = performance.now();
        const pair = [];
        for (const index of batch % 2 ? [1, 0] : [0, 1]) {
          const values = await Promise.all(
            Array.from({ length: concurrency }, async (_, client) => {
              const id = [configs[index].name, concurrency, batch, client].join(
                "-",
              );
              const clientAPI = clients[index];
              const base = `/api/v1/city/${cityId}/`;
              const tag = pageWorkload ? "page-" + id : id;
              const split = pageWorkload && index === 1;
              const start = performance.now();
              const [response, riskResponse] = await Promise.all([
                clientAPI.get(
                  `${base}dashboard/?lng=en&bench=${tag}${split ? "&deferCcra=true" : ""}`,
                ),
                split
                  ? clientAPI.get(
                      `${base}modules/ccra/dashboard/?inventoryId=latest&bench=${tag}`,
                    )
                  : undefined,
              ]);
              const { data } = await response.json();
              const risk = riskResponse
                ? (await riskResponse.json()).data
                : data?.widgets?.ccra;
              if (
                !response.ok() ||
                (riskResponse && !riskResponse.ok()) ||
                !data?.organization?.theme?.themeKey ||
                !risk?.topRisks?.length ||
                risk.inventoryId !== data?.inventories?.[0]?.inventoryId ||
                !data.widgets.ghgi?.totalEmissions?.bySector?.length ||
                !data.widgets.hiap?.mitigation?.rankedActions?.length
              )
                throw Error(
                  "Incomplete fixture response " +
                    tag +
                    ", HTTP " +
                    [response.status(), riskResponse?.status()]
                      .filter(Boolean)
                      .join("/"),
                );
              return {
                id: tag,
                workload: pageWorkload ? "page" : "consolidated",
                build: configs[index].name,
                concurrency,
                batch,
                client,
                elapsed: performance.now() - start,
              };
            }),
          );
          pair.push(...values);
        }
        for (const value of pair) console.log(JSON.stringify(value));
        // Preserve the per-minute application limit between pairs. Concurrent
        // clients inside a batch still start together, and pacing is unmeasured.
        const interval = concurrency * (pageWorkload ? 800 : 400);
        await delay(Math.max(0, interval - (performance.now() - pairStarted)));
      }
    }
  } finally {
    await Promise.all(clients.map((c) => c.dispose()));
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
