#!/usr/bin/env bash
# One full server measurement of an image, from a fresh container:
#
#   measure.sh <slot> <image> <label> [docker run args...]
#
#   1. start the container with the deployment's limits; time until the liveness probe answers
#   2. memory after 20 idle seconds
#   3. first request to every endpoint (api-bench first)
#   4. serial warm timings (api-bench warm)
#   5. memory after warm use
#   6. 30 s of 8 concurrent clients (api-bench load), memory sampled every second
#   7. five page-sized bursts of 12 parallel requests, each after 20 idle seconds
#   8. memory at the end (about 100 s after the load stopped)
#
# Writes $PERF_HOME/results/<label>.json. RUNS, CONC, SECS override the api-bench defaults.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PERF_HOME="${PERF_HOME:-$HOME/.cache/citycatalyst-perf2}"
slot="$1" image="$2" label="$3"
shift 3
out="$PERF_HOME/results/$label"
mkdir -p "$PERF_HOME/results"
url="$("$HERE/stack.sh" url "$slot")"

ready="$("$HERE/stack.sh" web-up "$slot" "$image" "$@")"
sleep 20
mem_idle="$("$HERE/stack.sh" mem "$slot")"

node "$HERE/api-bench.mjs" --base "$url" --phase first --out "$out.first.json"
mem_first="$("$HERE/stack.sh" mem "$slot")"
node "$HERE/api-bench.mjs" --base "$url" --phase warm --runs "${RUNS:-30}" --out "$out.warm.json"
mem_warm="$("$HERE/stack.sh" mem "$slot")"

samples="$out.memsamples"
: >"$samples"
(while true; do "$HERE/stack.sh" mem "$slot" >>"$samples" 2>/dev/null || true; sleep 1; done) &
sampler=$!
node "$HERE/api-bench.mjs" --base "$url" --phase load --conc "${CONC:-8}" --secs "${SECS:-30}" --out "$out.load.json"
kill "$sampler" 2>/dev/null || true
wait "$sampler" 2>/dev/null || true
mem_load_end="$("$HERE/stack.sh" mem "$slot")"
node "$HERE/api-bench.mjs" --base "$url" --phase burst --out "$out.burst.json"
# The burst phase is mostly idle time (about 100 s), so this is the memory of a pod that
# was used and then left alone, which is what a pod looks like most of the day.
mem_settled="$("$HERE/stack.sh" mem "$slot")"
cpu="$(docker exec "ccperf-web-$slot" cat /sys/fs/cgroup/cpu.stat | awk '$1=="usage_usec"{print $2}')"

node - "$out" "$label" "$image" "$ready" "$mem_idle" "$mem_first" "$mem_warm" "$mem_load_end" "$mem_settled" "$cpu" <<'EOF'
const fs = require("fs");
const [out, label, image, ready, idle, first, warm, loadEnd, settled, cpu] = process.argv.slice(2);
const read = (suffix) => JSON.parse(fs.readFileSync(`${out}.${suffix}.json`, "utf8"));
const samples = fs.readFileSync(`${out}.memsamples`, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const peak = (key) => Math.max(...samples.map((s) => s[key]));
const f = read("first"), w = read("warm"), l = read("load"), b = read("burst");
const result = {
  label, image, at: new Date().toISOString(),
  readyMs: JSON.parse(ready).readyMs,
  memory: {
    idleAfterBoot: JSON.parse(idle), afterFirstHits: JSON.parse(first), afterWarm: JSON.parse(warm),
    loadPeakHeldMiB: peak("heldMiB"), loadPeakWorkingSetMiB: peak("workingSetMiB"), loadPeakRssMiB: peak("processRssMiB"),
    loadEnd: JSON.parse(loadEnd), settledAfterLoad: JSON.parse(settled),
  },
  cpuSecondsTotal: Math.round(Number(cpu) / 1e4) / 100,
  first: f.first, firstTotalMs: f.firstTotalMs,
  warm: w.warm, warmSumOfMediansMs: w.warmSumOfMediansMs,
  load: l.load,
  burst: b.burst,
};
fs.writeFileSync(`${out}.json`, JSON.stringify(result, null, 1));
for (const s of ["first", "warm", "load", "burst"]) fs.unlinkSync(`${out}.${s}.json`);
fs.unlinkSync(`${out}.memsamples`);
const m = result.memory;
console.log(JSON.stringify({
  label, readyMs: result.readyMs,
  heldMiB: { idle: m.idleAfterBoot.heldMiB, firstHits: m.afterFirstHits.heldMiB, warm: m.afterWarm.heldMiB, loadPeak: m.loadPeakHeldMiB, settled: m.settledAfterLoad.heldMiB },
  workingSetMiB: { idle: m.idleAfterBoot.workingSetMiB, firstHits: m.afterFirstHits.workingSetMiB, warm: m.afterWarm.workingSetMiB, loadPeak: m.loadPeakWorkingSetMiB, settled: m.settledAfterLoad.workingSetMiB },
  rssMiB: { idle: m.idleAfterBoot.processRssMiB, warm: m.afterWarm.processRssMiB, loadPeak: m.loadPeakRssMiB, settled: m.settledAfterLoad.processRssMiB },
  firstTotalMs: result.firstTotalMs, warmSumOfMediansMs: result.warmSumOfMediansMs,
  load: { rps: result.load.rps, p50: result.load.latency.median, p95: result.load.latency.p95, errors: result.load.errors },
  burstMs: result.burst.wallMs.median,
}));
EOF
