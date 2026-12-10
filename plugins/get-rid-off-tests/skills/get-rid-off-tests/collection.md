# Collect test cases

Use the repository's existing dependencies and configuration. The commands below assume `reports` is an existing absolute directory for artifacts, `q` is the absolute path to the bundled `scripts/audit_queue.py`, and the shell starts at the repository root.

## CityCatalyst examples

Collect Jest cases with the app's normal script. To narrow to a folder, add `--testPathPatterns=tests/backend/` or the requested path. Collection imports the suite modules without running the test bodies or hooks.

```bash
(cd app && npm run jest -- --collectTests --runInBand --json \
  --outputFile="$reports/jest.json")
```

List Playwright cases with the intended feature flags. If the scope includes Concept Note Builder, set both flags below. Also inspect the configs under `app/e2e` and collect any cases unique to the requested scope.

```bash
(cd app && NEXT_PUBLIC_FEATURE_FLAGS=CONCEPT_NOTE_BUILDER,CA_SERVICE_INTEGRATION \
  npx playwright test --list --reporter=json > "$reports/playwright.json")
```

For each in-scope Python project, use its documented environment and test root. Include the actual exit status and log location as a queue gap if a collection fails or gets interrupted. Standard pytest collection lists parametrized IDs. Check source for per-case skip and xfail markers during review.

```bash
(cd hiap && python -m pytest --collect-only -q > "$reports/hiap.txt" 2>&1)
```

Initialize the queue with only the reports that belong to the requested scope. The collector flags are repeatable. For additional runners, pass `--inventory` with a JSON array containing one object per case. Each object has a repository-relative `path`, full `name`, `runner` and `status`, with optional `line` and `variant` fields. If configs overlap, avoid importing the same case twice unless it represents a distinct run configuration. Use the variant field to identify distinct configurations in a manual inventory. Compare runner output against test files and document collection failures, missing dependencies and config exclusions that leave part of the requested scope unaccounted for. Add `--gap "reason"` for each unresolved exclusion.

```bash
python3 "$q" --queue "$reports/queue.json" init \
  --jest "$reports/jest.json" --playwright "$reports/playwright.json" \
  --pytest hiap "$reports/hiap.txt"
python3 "$q" --queue "$reports/queue.json" next
python3 "$q" --queue "$reports/queue.json" record "$reports/results.json"
python3 "$q" --queue "$reports/queue.json" report > "$reports/report.json"
```
