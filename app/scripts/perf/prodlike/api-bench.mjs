#!/usr/bin/env node
// Server timings for one running build, from Node (no browser).
//
//   node scripts/perf/prodlike/api-bench.mjs --base http://localhost:3200 --phase first,warm,load --out base.json
//
// Phases:
//   first  one request per endpoint, in list order. Run it on a server that has just started
//          to see what the first visitor after a deploy or restart waits for.
//   warm   --runs (default 30) serial requests per endpoint after 3 discarded ones.
//   load   --conc (default 8) clients take turns over the weighted mix for --secs (default 30).
//   burst  12 requests of one page load at once, after --burst-idle (default 20) idle seconds,
//          --burst-rounds (default 5) times: the wait of the first visitor after a quiet spell.
//
// Endpoints come from endpoints.json: the requests the signed-in pages make, found with
// page-bench.mjs --survey. "load": 0 keeps an endpoint out of the mix.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fill, login, parseArgs, stats } from "./lib.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const options = parseArgs(process.argv.slice(2), {
  base: "http://localhost:3200",
  phase: "warm",
  runs: "30",
  conc: "8",
  secs: "30",
  endpoints: path.join(dir, "endpoints.json"),
  only: "",
  "burst-rounds": "5",
  "burst-idle": "20",
});
const base = options.base.replace(/\/$/, "");
const phases = options.phase.split(",");
const endpoints = JSON.parse(fs.readFileSync(options.endpoints, "utf8"))
  .map((e) => ({
    method: "GET",
    expect: 200,
    load: 1,
    auth: true,
    ...e,
    path: fill(e.path),
  }))
  .filter((e) => !options.only || options.only.split(",").includes(e.name));

const session = await login(base);

async function hit(endpoint) {
  const started = performance.now();
  const response = await fetch(base + endpoint.path, {
    method: endpoint.method,
    redirect: "manual",
    headers: {
      ...(endpoint.auth ? { cookie: session.header } : {}),
      "accept-encoding": "gzip, br",
      ...(endpoint.body ? { "content-type": "application/json" } : {}),
    },
    body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
  });
  const headersAt = performance.now();
  const body = Buffer.from(await response.arrayBuffer());
  const ended = performance.now();
  return {
    ms: ended - started,
    ttfbMs: headersAt - started,
    status: response.status,
    bytes: body.length,
    encoding: response.headers.get("content-encoding") ?? "identity",
    ok: response.status === endpoint.expect,
  };
}

const result = { base, at: new Date().toISOString(), options };

if (phases.includes("first")) {
  result.first = {};
  for (const endpoint of endpoints) {
    const r = await hit(endpoint);
    result.first[endpoint.name] = {
      ms: Math.round(r.ms),
      status: r.status,
      bytes: r.bytes,
    };
    if (!r.ok) console.error(`first ${endpoint.name}: HTTP ${r.status}`);
  }
  result.firstTotalMs = Object.values(result.first).reduce(
    (a, r) => a + r.ms,
    0,
  );
}

if (phases.includes("warm")) {
  result.warm = {};
  for (const endpoint of endpoints) {
    for (let i = 0; i < 3; i++) await hit(endpoint);
    const runs = [];
    for (let i = 0; i < Number(options.runs); i++)
      runs.push(await hit(endpoint));
    const bad = runs.filter((r) => !r.ok).length;
    result.warm[endpoint.name] = {
      ...stats(runs.map((r) => r.ms)),
      status: runs[0].status,
      bytes: runs[0].bytes,
      encoding: runs[0].encoding,
      errors: bad,
    };
    if (bad)
      console.error(
        `warm ${endpoint.name}: ${bad} unexpected statuses (${runs[0].status})`,
      );
  }
  const medians = Object.values(result.warm).map((r) => r.median);
  result.warmSumOfMediansMs =
    Math.round(medians.reduce((a, b) => a + b, 0) * 10) / 10;
}

if (phases.includes("load")) {
  const mix = endpoints.flatMap((e) => Array(e.load).fill(e));
  const deadline = performance.now() + Number(options.secs) * 1000;
  const latencies = [];
  const perEndpoint = {};
  let errors = 0;
  let cursor = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: Number(options.conc) }, async () => {
      while (performance.now() < deadline) {
        const endpoint = mix[cursor++ % mix.length];
        const r = await hit(endpoint);
        latencies.push(r.ms);
        (perEndpoint[endpoint.name] ??= []).push(r.ms);
        if (!r.ok) errors++;
      }
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  result.load = {
    concurrency: Number(options.conc),
    seconds: Math.round(seconds * 10) / 10,
    requests: latencies.length,
    rps: Math.round((latencies.length / seconds) * 10) / 10,
    errors,
    latency: stats(latencies),
    perEndpoint: Object.fromEntries(
      Object.entries(perEndpoint).map(([name, list]) => [name, stats(list)]),
    ),
  };
}

if (phases.includes("burst")) {
  // What one page load asks for at once, after the server has sat idle: connections
  // to the database have been closed by then unless the pool keeps them.
  const names = [
    "user",
    "accessStatus",
    "modules",
    "userOrganizations",
    "city",
    "cityPopulation",
    "cityOrganization",
    "cityGhgi",
    "projectModules",
    "organization",
    "inventory",
    "inventoryProgress",
  ];
  const burst = endpoints.filter((e) => names.includes(e.name));
  const walls = [];
  for (let round = 0; round < Number(options["burst-rounds"]); round++) {
    await new Promise((resolve) =>
      setTimeout(resolve, Number(options["burst-idle"]) * 1000),
    );
    const started = performance.now();
    const results = await Promise.all(burst.map(hit));
    walls.push(performance.now() - started);
    if (results.some((r) => !r.ok)) console.error("burst: unexpected status");
  }
  result.burst = {
    requests: burst.length,
    idleSeconds: Number(options["burst-idle"]),
    wallMs: stats(walls),
  };
}

const text = JSON.stringify(result, null, 1);
if (options.out) fs.writeFileSync(options.out, text);
else console.log(text);
