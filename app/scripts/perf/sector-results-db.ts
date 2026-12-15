// From app/: ~/.cache/citycatalyst-perf/exclusive.sh agent2-db node --env-file=.env --import tsx scripts/perf/sector-results-db.ts
// The app's production listener is measured by sector-results.mjs. This script
// runs the same service and route serialization directly to isolate their costs.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Decimal from "decimal.js";
import { QueryTypes } from "sequelize";
import { NextResponse } from "next/server";
import {
  getEmissionsBreakdown,
  type SectorNamesInFE,
} from "../../src/backend/ResultsService";
import { db } from "../../src/models";
import { ActivityValue } from "../../src/models/ActivityValue";

async function main() {
  const shared =
    process.env.PERF_DIR ?? join(homedir(), ".cache/citycatalyst-perf");
  const {
    populatedCity: { latestInventoryId: latest, mediumInventoryId: medium },
  } = JSON.parse(readFileSync(join(shared, "fixtures.json"), "utf8"));
  const summary = process.env.PHASE === "after";
  await db.initialize();
  const sequelize = db.sequelize!;
  const loggingOptions = (
    sequelize as unknown as {
      options: { logging: false | ((message: string) => void) };
    }
  ).options;
  const queries: string[] = [];
  let hydrationMs = 0;
  let servicePlusCalls = 0;
  let additionMs = 0;
  let queryMs = 0;
  const queryStarts = new WeakMap<object, number>();
  sequelize.addHook("beforeQuery", (_options, query) => {
    queryStarts.set(query, performance.now());
  });
  sequelize.addHook("afterQuery", (_options, query) => {
    queryMs += performance.now() - queryStarts.get(query)!;
  });
  const bulkBuild = ActivityValue.bulkBuild;
  ActivityValue.bulkBuild = function (
    this: typeof ActivityValue,
    ...args: Parameters<typeof bulkBuild>
  ) {
    const started = performance.now();
    const instances = Reflect.apply(bulkBuild, this, args);
    hydrationMs += performance.now() - started;
    return instances;
  } as typeof bulkBuild;
  const plus = Decimal.prototype.plus;
  Decimal.prototype.plus = function (this: Decimal, value: Decimal.Value) {
    servicePlusCalls++;
    const started = performance.now();
    const result = plus.call(this, value);
    additionMs += performance.now() - started;
    return result;
  };
  loggingOptions.logging = (message) =>
    queries.push(message.replace(/^Executing \(default\): /, ""));

  try {
    const results: Record<string, unknown> = {};
    for (const [label, id, sector] of [
      ["small", latest, "transportation"],
      ["medium", medium, "stationary-energy"],
      ["heavy", latest, "stationary-energy"],
    ] as [string, string, SectorNamesInFE][]) {
      const samples = [];
      let statements: string[] = [];
      for (let i = 0; i < 13; i++) {
        queries.length = 0;
        hydrationMs = servicePlusCalls = additionMs = queryMs = 0;
        const started = performance.now();
        // Reflect.apply also allows this profiler to run on the baseline, which
        // has no third argument.
        const result = await Reflect.apply(getEmissionsBreakdown, undefined, [
          id,
          sector,
          !summary,
        ]);
        const serviceMs = performance.now() - started;
        const serializedAt = performance.now();
        NextResponse.json({ data: result });
        const serializationMs = performance.now() - serializedAt;
        statements = queries.slice();
        if (i >= 3)
          samples.push({
            serviceMs,
            queryMs,
            hydrationMs,
            servicePlusCalls,
            additionMs,
            serializationMs,
          });
      }
      loggingOptions.logging = false;
      const plans = [];
      const databaseMs = [];
      for (let i = 0; i < 10; i++) {
        let totalMs = 0;
        for (const statement of statements) {
          const rows = await sequelize.query<
            Record<"QUERY PLAN", [{ "Execution Time": number }]>
          >(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement}`, {
            type: QueryTypes.SELECT,
          });
          const plan = rows[0]["QUERY PLAN"][0];
          totalMs += plan["Execution Time"];
          if (i === 0) plans.push(plan);
        }
        databaseMs.push(totalMs);
      }
      results[label] = { samples, databaseMs, plans };
      loggingOptions.logging = (message) =>
        queries.push(message.replace(/^Executing \(default\): /, ""));
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await sequelize.close();
  }
}

void main();
