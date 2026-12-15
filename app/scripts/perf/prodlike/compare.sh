#!/usr/bin/env bash
# Compares images side by side on the production-like stack.
#
#   compare.sh <prefix> <rounds> <name>=<image> [<name>=<image> ...]
#
# Server part: <rounds> full measure.sh runs per image, alternating images so slow drift on
# the machine lands on all of them. Browser part: every image running at once, page-bench in
# interleaved rounds over HTTPS and HTTP/2, on the "local" and "broadband" profiles.
# Results: $PERF_HOME/results/<prefix>-<name>-<round>.json and <prefix>-pages.json.
# Print them with summarize.mjs. PAGE_ROUNDS (default 5) and SKIP_PAGES=1 adjust the browser part.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PERF_HOME="${PERF_HOME:-$HOME/.cache/citycatalyst-perf2}"
prefix="$1" rounds="$2"
shift 2
specs=("$@")

for round in $(seq 1 "$rounds"); do
  for spec in "${specs[@]}"; do
    name="${spec%%=*}" image="${spec#*=}"
    "$HERE/measure.sh" a "$image" "$prefix-$name-$round"
    "$HERE/stack.sh" web-down a
  done
done

[ -n "${SKIP_PAGES:-}" ] && exit 0
slots=(a b c d)
bases=""
i=0
for spec in "${specs[@]}"; do
  name="${spec%%=*}" image="${spec#*=}" slot="${slots[$i]}"
  "$HERE/stack.sh" web-up "$slot" "$image" >/dev/null
  # Load every route once so no build pays for a cold server in the browser runs.
  node "$HERE/api-bench.mjs" --base "$("$HERE/stack.sh" url "$slot")" --phase first >/dev/null
  bases+="${bases:+,}$name=$("$HERE/stack.sh" url-tls "$slot")"
  i=$((i + 1))
done
(cd "$HERE/../../.." && node "$HERE/page-bench.mjs" --bases "$bases" --rounds "${PAGE_ROUNDS:-5}" \
  --profiles local,broadband --out "$PERF_HOME/results/$prefix-pages.json")
i=0
for spec in "${specs[@]}"; do "$HERE/stack.sh" web-down "${slots[$i]}"; i=$((i + 1)); done
