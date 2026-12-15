# Application performance benchmarks

Use these scripts to compare [the dashboard and sector changes](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3505)
and [the server and page changes](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3525).
The benchmark branch contains only the tools. Run them against the application revision you want to measure.

From the repository root in a clean checkout of each revision, copy the same scripts into both builds.

```bash
git fetch origin perf/app-benchmarks
git restore --source=FETCH_HEAD --worktree -- app/scripts/perf
```

- For container memory, API timings and page loads over HTTP/2, follow the
  [production-like stack guide](prodlike/README.md). Use a dedicated local Docker environment.
- For dashboard, sector results, chat and onboarding, follow the instructions below.
- The [December report](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/178a8c394a009d9606c47f58d9fe32fc08810705/app/docs/PerformanceTuning.md)
  records earlier builds and their limitations.

## Setup

Use a dedicated database whose name contains `perf`. The seeder refuses any other name.

```bash
cd app
DATABASE_NAME=cc_app_perf npm run db:migrate
DATABASE_NAME=cc_app_perf npm run db:seed
mkdir -p ~/.cache/citycatalyst-perf
DATABASE_NAME=cc_app_perf PERF_FIXTURE_OUTPUT=~/.cache/citycatalyst-perf/fixtures.json \
  npx tsx scripts/perf/seed-app-perf-fixture.ts
```

The fixture is synthetic: one user, a populated city with ten inventories (a 20,160-activity
Stationary Energy sector in 2024, a 2,100-activity one in 2023), and a city without
inventories. `fixtures.json` lists the ids.

Measure a production build, never the dev server:

```bash
npx next build
DATABASE_NAME=cc_app_perf PLAYWRIGHT_TEST=1 GLOBAL_API_URL=http://127.0.0.1:3210 npx next start -p 3000
node scripts/perf/login.mjs http://localhost:3000 state.json
```

`login.mjs` does not sign in: credentials login is gone (CC-1283), so it mints a NextAuth
session for the fixture user with the server's `NEXTAUTH_SECRET` (from the environment, or
`app/.env`), as the E2E suite does. It only accepts localhost.

`PLAYWRIGHT_TEST=1` switches off the 200 requests per minute limiter, which otherwise turns
back-to-back browser runs into timeouts. Pointing `GLOBAL_API_URL` at a closed local port
keeps the CCRA widget's upstream call deterministic; `dashboard.mjs` starts a stub on that
port for its `slow` and `failing` modes.

## Scripts

| Script                                                                | Measures                                                                                                                                                                                     |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboard.mjs <normal\|slow\|failing> [api\|desktop\|mobile] [runs]` | Dashboard endpoint (serial and three in flight), time to city header and to last widget. `slow` and `failing` are synthetic CCRA scenarios.                                                  |
| `sector-results.mjs`                                                  | `PHASE=before\|after`, `MODE=api\|browser\|details`. Endpoint time and bytes for small, medium, and heavy sectors, time until totals appear, and a comparison of full and summary responses. |
| `sector-results-db.ts`                                                | Query plans and per-stage service timers for the sector breakdown.                                                                                                                           |
| `chat-and-onboarding.mjs`                                             | JavaScript loaded before chat is opened, first click to usable input, onboarding heading and artwork paint. `HOVER_DWELL_MS` adds a synthetic pointer dwell.                                 |
| `request-survey.mjs <paths...>`                                       | Every request a cold page load makes, redirects, and repeated API calls. A survey, not a benchmark.                                                                                          |
| `desktop-matrix.mjs <plan.json>`                                      | Desktop-only comparison of several builds, each on its own port, in interleaved rounds: the scenarios above on a no-delay profile and a 10 Mbps profile, with per-run request counts.        |

Each script documents its options in its header and prints JSON. Set `BASE_URL`, and
`STORAGE_STATE` (or `STATE` for `chat-and-onboarding.mjs`) to the file written by `login.mjs`.
`desktop-matrix.mjs` takes its builds, ports, session file, and output file from the plan
instead, and writes its results to that file after every run.

## Protocol

- Same build mode, fixture, and settings before and after a change. Report the median and
  the run count.
- Desktop profile: 1440x900, no throttling. Mobile profile: 390x844, device scale factor 3,
  4x CPU slowdown, 150 ms latency, 1.6 Mbps down, 750 kbps up.
- Cold browser cache (new context per run), warm server.
- Run one benchmark at a time. A concurrent build or test run distorts the timings.
- To compare builds, run them side by side and interleave the runs (`desktop-matrix.mjs`).
  Two servers running the same build can differ by a few tenths of a second, so include a
  second server for one build as a control.
- `next start` listens on every interface. Pass `-H 127.0.0.1` for benchmark servers.
- The dashboard's HIAP read path writes selection state, so use a private copy of the
  database if others share the fixture.

## Compare sector totals

In `app/`, use the same synthetic fixture for both servers. Keep storage files
outside the checkout. The commands below assume both local servers share a
fixture session secret and use HTTP. Use separate session files if they differ.

```bash
export PERF_DIR="$HOME/.cache/citycatalyst-perf"
export STORAGE_STATE="$PERF_DIR/state.json"
node scripts/perf/login.mjs http://localhost:3100 "$STORAGE_STATE" >/dev/null
BASE_URL=http://localhost:3100 PHASE=before MODE=api node scripts/perf/sector-results.mjs
BASE_URL=http://localhost:3101 PHASE=after MODE=api node scripts/perf/sector-results.mjs
```

The second run checks full responses and summary totals for six sectors across two inventories.
