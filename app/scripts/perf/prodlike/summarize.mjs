#!/usr/bin/env node
// Prints the comparison written by compare.sh.
//
//   node scripts/perf/prodlike/summarize.mjs <prefix> <baseline name> <other name> [...]
//
// Server numbers are the median across rounds; the change column compares with the baseline.
import fs from "node:fs";
import path from "node:path";
import { PERF_HOME } from "./lib.mjs";

const [prefix, ...names] = process.argv.slice(2);
const dir = path.join(PERF_HOME, "results");
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};
const runs = Object.fromEntries(
  names.map((name) => [
    name,
    fs
      .readdirSync(dir)
      .filter((f) => {
        const start = `${prefix}-${name}-`;
        return f.startsWith(start) && /^\d+\.json$/.test(f.slice(start.length));
      })
      .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))),
  ]),
);
const light = (run) =>
  Object.entries(run.warm)
    .filter(([name]) => !/Heavy|Medium|^page/.test(name))
    .map(([, v]) => v.median);
const sum = (list) => list.reduce((a, b) => a + b, 0);
// Labels count what the filter keeps (29 of the 36 entries in endpoints.json today).
const sample = Object.values(runs).flat()[0];
const lightCount = sample ? light(sample).length : 0;
const routeCount = sample ? Object.keys(sample.first).length : 0;
const rows = [
  ["Ready after start (s)", (r) => r.readyMs / 1000],
  [
    "Held memory: idle after start (MiB)",
    (r) => r.memory.idleAfterBoot.heldMiB,
  ],
  [
    "Held memory: every route used once (MiB)",
    (r) => r.memory.afterFirstHits.heldMiB,
  ],
  ["Held memory: after warm runs (MiB)", (r) => r.memory.afterWarm.heldMiB],
  ["Held memory: peak under load (MiB)", (r) => r.memory.loadPeakHeldMiB],
  ["Held memory: idle again (MiB)", (r) => r.memory.settledAfterLoad.heldMiB],
  [
    "Node process RSS: idle again (MiB)",
    (r) => r.memory.settledAfterLoad.processRssMiB,
  ],
  [
    `First request to each of ${routeCount} routes, total (s)`,
    (r) => r.firstTotalMs / 1000,
  ],
  [
    `Typical API call, warm, median of ${lightCount} endpoints (ms)`,
    (r) => median(light(r)),
  ],
  [
    `${lightCount} typical API calls, sum of medians (ms)`,
    (r) => sum(light(r)),
  ],
  [
    "Page HTML, median of 4 (ms)",
    (r) =>
      median(
        Object.entries(r.warm)
          .filter(([n]) => n.startsWith("page"))
          .map(([, v]) => v.median),
      ),
  ],
  [
    "Heavy sector results, 17 MB (ms)",
    (r) => r.warm.resultsStationaryHeavy.median,
  ],
  ["Heavy activity list, 5 MB (ms)", (r) => r.warm.activityValuesHeavy.median],
  ["Throughput, 8 clients (req/s)", (r) => r.load.rps],
  ["Latency under load, median (ms)", (r) => r.load.latency.median],
  ["Latency under load, p95 (ms)", (r) => r.load.latency.p95],
  [
    "Page burst after 20 s idle, 12 requests (ms)",
    (r) => r.burst?.wallMs.median,
  ],
  ["CPU seconds for the whole run", (r) => r.cpuSecondsTotal],
];
const fmt = (n) =>
  n === undefined || Number.isNaN(n)
    ? "-"
    : n >= 100
      ? n.toFixed(0)
      : n.toFixed(1);
console.log(
  `\n${prefix}: ${names.map((n) => `${n} (${runs[n].length} runs)`).join(", ")}\n`,
);
console.log(
  [
    "metric",
    ...names,
    ...names.slice(1).map((n) => `${n} vs ${names[0]}`),
  ].join(" | "),
);
for (const [label, pick] of rows) {
  const values = names.map((n) =>
    median(runs[n].map(pick).filter((v) => v !== undefined)),
  );
  const changes = values
    .slice(1)
    .map((v) =>
      values[0] ? `${(((v - values[0]) / values[0]) * 100).toFixed(0)}%` : "-",
    );
  console.log([label, ...values.map(fmt), ...changes].join(" | "));
}

const pagesFile = path.join(dir, `${prefix}-pages.json`);
if (fs.existsSync(pagesFile)) {
  const { summary, failures } = JSON.parse(fs.readFileSync(pagesFile, "utf8"));
  for (const metric of [
    "contentReadyMs",
    "busyUntilMs",
    "lcpMs",
    "settledMs",
    "longTaskMs",
    "requests",
    "apiRequests",
    "transferKB",
    "scriptKB",
    "jsHeapMB",
  ]) {
    console.log(`\n${metric}`);
    const keys = [
      ...new Set(
        Object.keys(summary).map((k) => k.split("|").slice(1).join("|")),
      ),
    ];
    console.log(
      [
        "profile|page",
        ...names,
        ...names.slice(1).map((n) => `${n} vs ${names[0]}`),
      ].join(" | "),
    );
    for (const key of keys) {
      const values = names.map((n) => summary[`${n}|${key}`]?.[metric]);
      const changes = values
        .slice(1)
        .map((v) =>
          values[0]
            ? `${(((v - values[0]) / values[0]) * 100).toFixed(0)}%`
            : "-",
        );
      console.log([key, ...values.map(fmt), ...changes].join(" | "));
    }
  }
  console.log(`\npage runs that failed or timed out: ${failures}`);
}
