# Load tests

k6 scripts for CityCatalyst. [Install k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) separately; the npm dependencies only provide its TypeScript types. `npm run load` runs the general `city_catalyst.ts` script against `BASE_URL` (default `http://localhost:3000`).

## HIAP cron regression load test

`hiap_cron.js` calls the internal `GET /api/v1/cron/check-hiap-jobs` endpoint at a constant arrival rate and checks the polling-only response contract. The environment settings (`BASE_URL`, `CRON_API_KEY`, `RATE`, `DURATION`, `PRE_ALLOCATED_VUS`, `MAX_VUS`) and the k6 thresholds are at the top of the script.

### Local Docker dataset

From `load-test`, start a disposable PostgreSQL instance and apply the application's migrations. Install application dependencies first (see [`app/README.md`](../app/README.md)). Port 5432 must be available:

```powershell
docker compose -f .\docker-compose.hiap.yml up -d --wait
cd ..\app
$env:NODE_ENV = "development"
$env:DATABASE_HOST = "127.0.0.1"
$env:DATABASE_NAME = "citycatalyst_loadtest"
$env:DATABASE_USER = "citycatalyst"
$env:DATABASE_PASSWORD = "local-loadtest"
$env:DATABASE_USE_SSL = "false"
$env:CC_CRON_JOB_API_KEY = "local-loadtest-key"
npm run db:migrate
$env:HIAP_LOAD_TEST_RANKINGS = "1000"
$env:HIAP_LOAD_TEST_PLANS = "1000"
$env:HIAP_LOAD_TEST_JSON_BYTES = "32768"
npm run seed-hiap-load-test
cd ..\load-test
```

The fixture creates synthetic successful rankings, three ranked actions per ranking, and action plans with controlled JSONB content (`HIAP_LOAD_TEST_JSON_BYTES` sets the length of the `subactions.content` string, not total storage). By default, every rerun deletes and recreates the fixture rankings and plans under the reserved `ZZ-CC752-LOAD` prefix, plus the catalog entries for the fixed fixture inventory. Use only a disposable database; `HIAP_LOAD_TEST_RESET=false` skips that cleanup.

Start the web application separately with the same database settings and `CC_CRON_JOB_API_KEY`. These SUCCESS-only fixtures exercise polling over a large completed dataset; they do not exercise pending-job checks or queued batch starts. The endpoint queries all jobs in the target database.

### Running

Run it only against a disposable local or approved staging/prod-like target. The endpoint can advance HIAP work, so prepare the target dataset first and do not point this test at production without an explicit change approval.

```powershell
$env:BASE_URL = "http://localhost:3000"
$env:CRON_API_KEY = "local-loadtest-key" # Match the target app's CC_CRON_JOB_API_KEY
$env:RUN_ID = "cc-752-fixed-2026-08-21"
New-Item -ItemType Directory -Force .\results | Out-Null
k6 run --summary-export .\results\cc-752-fixed-summary.json .\hiap_cron.js
```

Besides the k6 thresholds, a passing run needs no increase in web pod restarts and stable pod memory. `collect-hiap-cron-evidence.ps1` runs k6 itself and collects those signals; it requires `kubectl` with the correct current cluster context, namespace and pod selector. Pass `-BaseUrl` and `-CronApiKey`; a remote target also needs `-AllowRemoteTarget`, used only after approval. Restarts and memory are reviewed by hand; they are not k6 thresholds. HTTP 200 and a valid response shape do not prove that individual HIAP jobs succeeded.

Use `cc-752-evidence-table.template.md` to turn the run artifacts into a comparison table without presenting incident data as a controlled baseline.
