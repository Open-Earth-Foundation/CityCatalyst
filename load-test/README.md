# Setup

- [Install k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) separately; npm dependencies only provide k6 TypeScript types.

# Running

```bash
cd load-test
npm run load
```

_OR_ (for manual parameter selection)

```bash
k6 run --vus 30 --duration 10s city_catalyst.ts
```

The general script defaults to `http://localhost:3000` (override `BASE_URL`).
It requests the home page and CSRF endpoint, then posts hardcoded test
credentials to `/api/auth/signin`; status checks do not establish a successful
authenticated session.

## HIAP cron regression load test

### Local Docker dataset

From `load-test`, start a disposable PostgreSQL instance and apply the
application's migrations. Install application dependencies first (see
[`app/README.md`](../app/README.md)). Port 5432 must be available:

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

The fixture creates synthetic successful rankings, three ranked actions per
ranking, and action plans with controlled JSONB content. Counts and content
are repeatable; row UUIDs are random. `HIAP_LOAD_TEST_JSON_BYTES` controls the
length of the `subactions.content` string, not total JSONB storage size.
By default, rerunning deletes and recreates fixture rankings and plans under
the reserved `ZZ-CC752-LOAD` prefix, plus catalog entries for the fixed fixture
inventory. Use only a disposable database; `HIAP_LOAD_TEST_RESET=false` skips
that cleanup.

Start the web application separately with the same database settings and
`CC_CRON_JOB_API_KEY`. These SUCCESS-only fixtures exercise polling with a
large completed dataset; they do not exercise pending-job checks or queued
batch starts. The endpoint queries all jobs in the target database.

`hiap_cron.js` exercises the internal `GET /api/v1/cron/check-hiap-jobs`
endpoint at a constant arrival rate. It verifies the polling-only response
contract and records latency, HTTP errors, 5xx responses, and unexpected
backfill fields.

Run it only against a disposable local or approved staging/prod-like target.
The endpoint can advance HIAP work, so prepare the target dataset first and do
not point this test at production without an explicit change approval.

```powershell
$env:BASE_URL = "http://localhost:3000"
$env:CRON_API_KEY = "local-loadtest-key" # Match the target app's CC_CRON_JOB_API_KEY
$env:RUN_ID = "cc-752-fixed-2026-08-21"
New-Item -ItemType Directory -Force .\results | Out-Null
k6 run --summary-export .\results\cc-752-fixed-summary.json .\hiap_cron.js
```

Defaults are five minutes at one request per second, with a maximum of 20
virtual users. Override `RATE`, `DURATION`, `PRE_ALLOCATED_VUS`, or `MAX_VUS`
only when the target's capacity and test objective justify it.

The expected fixed-build evidence is:

- `http_req_failed < 1%`, `hiap_cron_errors < 1%`, and `hiap_cron_5xx == 0`;
- p95 HTTP request duration below 2 seconds and p99 below 5 seconds;
  `hiap_cron_duration` also measures HTTP duration, not response `durationMs`;
- zero unexpected backfill fields in the response;
- no increase in Web pod restarts during the run;
- stable pod memory, collected alongside k6 with
  `collect-hiap-cron-evidence.ps1` when Kubernetes metrics are available.

The collector runs k6 itself and requires `kubectl`, the correct current
cluster context, namespace and pod selector. Pass `-BaseUrl` and `-CronApiKey`;
remote targets additionally require `-AllowRemoteTarget` after approval.
Pod restart and memory signals require manual review; they are not k6
thresholds. HTTP 200 and a valid response shape do not prove individual HIAP
jobs succeeded.

Use `cc-752-evidence-table.template.md` to turn the run artifacts into a
card-ready comparison without claiming incident data was a controlled
baseline.
