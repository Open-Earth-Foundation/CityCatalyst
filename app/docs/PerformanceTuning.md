> Review update (10 December 2026): the measurements below were taken with Next.js 16.4.3. The merged lockfile uses 16.5.1, which fixes built-in route-response compression and strips route-provided Content-Encoding. This branch's own JSON gzip wrapper (added in `3a9cfd9d9`) then compressed API responses a second time once `develop` was merged; the wrapper has been removed. The weak ETag on `/api/v1/modules` is added by this PR. The benchmark was rerun on 16.5.1: see "Re-measured on 2026-12-11".

# Performance tuning, December 2026

What was changed to make the web app faster and lighter, what each change is worth, what
was tried and dropped, and how to measure it again. Goals of the work: 50% faster and 33%
less server memory, without removing or changing a feature.

The results below describe the pre-merge build against `94eb1b2df`. After merging
`develop`, login uses OpenEarth Identity, local password/2FA code is removed, and
translation preloading lives in `modules/shared/i18n/client.ts`. The benchmark now
mints a local fixture session; the historical form-login timings do not describe the
Identity login flow. The measurements were repeated after the merge; see the next section.

## Re-measured on 2026-12-11

Base `develop` at `015406976` (the merge base of this PR) against this branch at `f5b951fc0`,
both built with the Dockerfile's `release` target and both on Next.js 16.5.1, which gzips API
JSON in both images (checked: one gzip layer, body decodes once). Five server rounds per
image, alternating, on the production-like stack. Each image ran against its own migrated
copy of the same fixture: `develop`'s migrations, or those plus this PR's three index
migrations. Median of the five rounds, range in brackets.

|                                                        | `develop`             | Branch                 | Change |
| ------------------------------------------------------ | --------------------- | ---------------------- | ------ |
| Typical API call, warm (median of 29 endpoints)        | 51.5 ms (50.9-52.6)   | 26.2 ms (21.9-26.6)    | −49%   |
| Ready after container start                            | 9.7 s (9.1-12.0)      | 8.5 s (6.0-10.0)       | −12%   |
| Memory held, idle 20 s after start                     | 156 MiB (155-157)     | 110 MiB (80-112)       | −29%   |
| First request to each of 36 routes after start, total  | 19.1 s (18.1-21.8)    | 12.7 s (11.8-15.3)     | −33%   |
| Throughput, 8 concurrent clients                       | 11.5 req/s (9.6-12.9) | 32.5 req/s (31.0-37.8) | +183%  |
| 12 parallel requests of one page after 20 idle seconds | 1,164 ms (871-1,875)  | 434 ms (368-487)       | −63%   |

Page loads (five per page and profile, interleaved): content ready 18% sooner without network
delay and 20% sooner at 10 Mbps (mean over the eight ordinary pages).

How to read these:

- **Start-up is not a reliable gain.** The ranges overlap, and the branch came out in two
  groups: 8.5-10.0 s in rounds 1-3 and 6.0-6.3 s in rounds 4-5. Five rounds do not show which
  is typical.
- **Idle memory is sampled before any route is loaded.** The branch loads routes on first
  use and `develop` preloads them, so the two servers hold different amounts of code at that
  moment. After every route has been used once the comparison is like for like: 262 MiB
  (240-269) against 201 MiB (194-208), 23% less. The branch's idle figure is also 80 or about
  110 MiB depending on whether V8's idle collection ran first.
- **Start-up and memory include the Dockerfile changes**, not only application code: the
  branch starts `node` directly instead of through `npm` (one process fewer) and uses
  jemalloc.

Against the goals: a typical API call takes 49% less time (the goal was 50%), the server
handles 2.8 times the load, an idle pod holds 29% less memory and a pod that has served
every route 23% less (the goal was 33%). The verdicts in the "Results" table below were
written for the 16.4.3 numbers and no longer hold as stated.

The sections below are historical results from Next.js 16.4.3, when this branch compressed
API JSON and the base did not.

## Results

Images built with the Dockerfile from `develop` (94eb1b2df) and from this branch, measured
on the production-like stack. Three server runs per image; five page loads per page and
profile.

| Goal            | Result                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 50% faster      | **Met on the server:** a typical API call takes 59% less time, the server handles 2.2 times the load, and a pod is ready 62% sooner. **Not met for page loads:** content is on screen 19% sooner without network delay and 32% sooner on a 10 Mbps connection (mean of eight pages). What is left of a page load is the browser downloading and running about 900 KB of JavaScript, which this work only touched at the edges. |
| 33% less memory | **Met when idle, not under use:** an idle pod holds 33% less, a pod left alone after use 29% less (its Node process 34% less), a pod in use 25-27% less.                                                                                                                                                                                                                                                                       |

### Server

|                                                             | `develop`  | Branch     | Change |
| ----------------------------------------------------------- | ---------- | ---------- | ------ |
| Typical API call, warm (median of 29 endpoints)             | 48.9 ms    | 20.2 ms    | −59%   |
| The same 29 calls, one after another                        | 1,638 ms   | 773 ms     | −53%   |
| Page HTML (median of 4 pages)                               | 102 ms     | 67 ms      | −35%   |
| Throughput, 8 concurrent clients                            | 16.3 req/s | 36.1 req/s | +121%  |
| Latency under that load, median                             | 343 ms     | 150 ms     | −56%   |
| Latency under that load, 95th percentile                    | 1,434 ms   | 674 ms     | −53%   |
| 12 parallel requests of one page after 20 idle seconds      | 978 ms     | 351 ms     | −64%   |
| First request to each of 36 routes after start, total       | 15.3 s     | 12.1 s     | −21%   |
| Ready after container start                                 | 13.0 s     | 5.0 s      | −62%   |
| Sector results with all activities, 17 MB, no network delay | 2,291 ms   | 2,769 ms   | +21%   |
| Activity list of one sub-sector, 5 MB                       | 1,330 ms   | 1,194 ms   | −10%   |

The one slower row is the cost of compressing 17 MB on a 1-CPU pod for a client on the
same machine. Over a 10 Mbps connection the same response arrives about 13 s sooner.

Some endpoints: `GET /city/{id}` 63 → 14 ms, `/inventory/{id}` 106 → 29 ms,
`/user/permissions` 44 → 15 ms, `/inventory/{id}/progress` 71 → 32 ms, city dashboard data
150 → 78 ms, liveness probe 32 → 14 ms.

### Memory held by the web container

|                                 | `develop` | Branch  | Change |
| ------------------------------- | --------- | ------- | ------ |
| Idle, 20 s after start          | 168 MiB   | 112 MiB | −33%   |
| After every route was used once | 274 MiB   | 201 MiB | −27%   |
| After the warm timing runs      | 336 MiB   | 246 MiB | −27%   |
| Peak during 30 s of 8 clients   | 339 MiB   | 254 MiB | −25%   |
| Left alone for 100 s afterwards | 204 MiB   | 145 MiB | −29%   |
| Node process RSS at that point  | 308 MiB   | 202 MiB | −34%   |

Idle memory of the branch comes out at either 80 or 112 MiB depending on whether V8's idle
collection has run before the sample; the earlier comparison of host-built images measured
166 → 80 MiB.

### Pages: time until the last loading indicator disappears

Desktop Chromium, cold browser cache, warm server.

| Page                                         | No network delay    | 10 Mbps, 40 ms       |
| -------------------------------------------- | ------------------- | -------------------- |
| `/` (lands on the cities home)               | 4.5 → 2.8 s (−38%)  | 4.9 → 3.4 s (−31%)   |
| City home                                    | 3.4 → 2.7 s (−21%)  | 3.9 → 3.1 s (−22%)   |
| City dashboard                               | 8.4 → 6.7 s (−21%)  | 22.8 → 8.2 s (−64%)  |
| GHGI inventory home                          | 4.0 → 4.1 s (+2%)   | 5.3 → 3.4 s (−36%)   |
| Data entry, sector step                      | 2.8 → 2.2 s (−22%)  | 3.2 → 2.2 s (−31%)   |
| Data entry, sub-sector with 4 activities     | 3.6 → 2.4 s (−33%)  | 4.1 → 3.6 s (−12%)   |
| Data entry, sub-sector with 2,880 activities | 21.7 → 23.6 s (+9%) | 27.3 → 22.5 s (−18%) |
| HIAP                                         | 3.9 → 3.5 s (−11%)  | 4.8 → 3.1 s (−35%)   |
| Settings                                     | 1.7 → 1.8 s (+6%)   | 2.5 → 2.3 s (−5%)    |
| Login (until the main thread is idle)        | 2.0 → 1.6 s (−21%)  | 2.3 → 1.8 s (−24%)   |

Single page cells vary by about ±20% between repeats of the same build (five loads each on
a shared machine), so read the rows together: the mean change over the eight ordinary pages
is −19% without delay and −32% at 10 Mbps. Of that, the server-side changes alone account
for −13% and −14%, measured with an image that has only those.

Other page effects: API transfer per page fell by 50-90% (city home 48 → 21 KB, dashboard
17.2 MB → 1.3 MB), redirect responses during a page load from 13-20 to 2-14, and form login
to the settled city home took 4.1 s instead of 6.0 s.

Every page was checked to show the same text on both builds after loading. The measured
branch image was built just before two last edits (a refactor that was reverted, and
formatting); the final tree was built and checked again: same page content, typical API
call 46 → 20 ms.

## How it was measured

Everything was measured on a local stand-in for the deployed environment, described in
`app/scripts/perf/prodlike/README.md`:

- the Dockerfile's `release` image, in a container with the deployment's limits (1 CPU,
  2 GiB), started the way the pod starts it;
- PostgreSQL 15 with 1 CPU and 1 GiB, as in `k8s/cc-db-deploy.yml`;
- an nginx proxy in front, behaving like the ingress controller: HTTP/2 and TLS towards the
  browser, HTTP/1.1 keep-alive towards the app, no gzip;
- the feature flags of the dev deployment, including `HIGHLIGHT_ENABLED`;
- a synthetic fixture: one user, a city with ten inventories and a 20,160-activity
  Stationary Energy sector, a second city without inventories.

Server numbers are medians of three runs per image, each from a fresh container, with the
images alternating. Page numbers are medians of five cold-cache loads per page in desktop
Chromium (1440x900, no CPU slowdown), on a no-delay profile and a 10 Mbps, 40 ms profile,
with the builds interleaved.

Limits of the setup:

- One machine runs the app, the database, the proxy and the browser. Absolute times are
  higher than on a real desktop talking to the cluster; the comparison between builds is
  what carries over.
- Calls to the Global API, HIAP, Climate Advisor and OpenClimate fail fast (closed port),
  in every build. Pages show the same error or empty state for those parts.
- The containers cannot reach the internet, so the Highlight SDK's export requests fail
  instead of completing. Its per-request work on the server (spans, hooks) still runs.
- The dev cluster's own traffic is almost only health probes and cron calls (seven days of
  dev logs), so a pod is idle most of the time. The measurements therefore weight
  single-request latency, the first load after an idle spell and idle memory over peak
  throughput.
- "Memory held" is the container's anonymous plus kernel memory. The kubelet's working set
  adds about 65 MiB of file pages for the Node binary in both builds.

## What changed, and what each change is worth

The sections are ordered by how much they moved the measurements. To attribute the gains,
four images were measured side by side (host-built, three runs each): the base commit, the
base commit with only the module-resolution cache, that plus the runtime settings, and the
branch before its last two changes (translation namespaces loaded together, gzip level for
large bodies).

| Step                      | Typical API call | Throughput, 8 clients | Median latency under load | Memory held idle / after warm runs |
| ------------------------- | ---------------- | --------------------- | ------------------------- | ---------------------------------- |
| Base                      | 46.6 ms          | 15.0 req/s            | 383 ms                    | 166 / 346 MiB                      |
| + module-resolution cache | 31.5 ms          | 23.4 req/s            | 227 ms                    | 165 / 345 MiB                      |
| + runtime settings        | 29.5 ms          | 30.6 req/s            | 163 ms                    | 84 / 287 MiB                       |
| + application changes     | 27.9 ms          | 29.6 req/s            | 160 ms                    | 80 / 240 MiB                       |

### 1. Module-resolution cache (the largest single gain)

`src/instrumentation.ts`, `src/lib/server/module-resolution-cache.ts`

- **Before:** a CPU profile of the server answering ordinary API calls showed 53% of its
  busy time inside `require()`. `next start` calls `require()` on its manifest files and on
  the compiled proxy several hundred times per request. Node normally answers a repeated
  `require` from a cache without resolving the path. The Highlight SDK's OpenTelemetry hook
  (require-in-the-middle) replaces `require` with a wrapper that resolves the path first on
  every call, and each resolution walks up the directory tree with `stat` calls. A liveness
  call whose handler took 1 ms took 37 ms end to end.
- **Now:** the resolution of an absolute path is remembered. Production only: a build's
  files do not change while the server runs. Highlight keeps working as before.
- **Effect:** typical API call 46.6 → 31.5 ms, throughput 15.0 → 23.4 requests per second,
  median latency under load 383 → 227 ms. `require` fell from 53% to 10% of server CPU.
  Every request pays this, including the 60 to 100 script and asset requests of a page load.

### 2. Runtime settings

`Dockerfile`, `next.config.mjs`

| Setting                                                                             | Before → now                                                                                                                                                    | Effect                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| jemalloc instead of musl's allocator (`LD_PRELOAD`, two arenas, background purging) | Alpine's allocator is slow for Node's allocation pattern.                                                                                                       | Screening runs: about 25% more throughput, start-up 9.8 → about 6 s, idle memory 110 → 83 MiB. With default settings jemalloc did not hand memory back when idle; `narenas:2` and `background_thread:true` fix that (it sizes itself from the host's CPUs, not the pod's limit). |
| Routes loaded on first use (`preloadEntriesOnStart: false`)                         | The server loaded the code of all 344 pages and API routes at start: 8 of the 10.8 s until the first probe answered. Now each route loads on its first request. | Memory after typical use about 60 MiB lower, start-up faster. The first request to a route pays for loading it: alone this made first requests about 14% slower, with jemalloc they are faster than before (16.1 → 13.2 s for 36 routes).                                        |
| `node` started directly instead of `npm run start`                                  | npm stayed alive as a parent process.                                                                                                                           | About 12 MiB less memory, about 1 s less start-up.                                                                                                                                                                                                                               |
| `--keepAliveTimeout 65000`                                                          | Node closed idle connections after 5 s, the ingress keeps them for 60 s and can reuse one Node has just closed.                                                 | No measurable latency change; removes a known source of sporadic 502s.                                                                                                                                                                                                           |

Together: throughput 23.4 → 30.6 requests per second, memory held idle 165 → 84 MiB and
after warm runs 345 → 287 MiB, a page-sized burst of 12 requests after 20 idle seconds
1,264 → 407 ms. A separate short test of each setting alone was too noisy to split the
burst gain between them.

### 3. Fewer database round trips per request

`src/backend/permissions/**`, `UserService.ts`, `ProjectsService.ts`, `InventoryService.ts`,
`src/lib/auth/session-cache.ts`, `src/models/index.ts`

| Change                                   | Before → now                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Effect                                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Permission check in two queries          | A check ran 3 to 7 sequential queries (inventory, city with its boundary geometry, project, then three role lookups). Now one lean join for the inventory's organization and one statement with three `EXISTS` for the role. Same decision order and outcomes for every role, with one exception: without a city in the context, a collaborator no longer gets the role in another organization (see "Found along the way"). A role-matrix test covers every outcome. | `GET /inventory/{id}` 17 → 5 queries, 60.7 → 31.2 ms. `/user/permissions` 7 → 2 queries, 28.5 → 17.7 ms. |
| Membership checked in memory first       | `findUserCity` and `findUserInventory` ran the organization-admin and project-admin queries before looking at the member list they had already loaded.                                                                                                                                                                                                                                                                                                                | 3 → 1 query for a city member, on about 36 call sites.                                                   |
| City members reduced to their id         | The member list joined full user rows, and they were serialised into responses: see "Found along the way".                                                                                                                                                                                                                                                                                                                                                            | Smaller rows and responses (`GET /city/{id}` 1,698 → 838 bytes).                                         |
| `/user/projects`                         | An unused user lookup removed; cities no longer load their boundary geometry.                                                                                                                                                                                                                                                                                                                                                                                         | 4 → 3 queries.                                                                                           |
| Session memo                             | Every API call ran next-auth's full session handler (decrypt, callbacks, re-encode). Now its answer is remembered per session cookie until the token expires.                                                                                                                                                                                                                                                                                                         | About 1.3 ms → 0.1 ms per authenticated call.                                                            |
| Database connections kept open           | The pool closed connections after 10 s idle, so with light traffic most page loads opened new ones. Now two stay open and extras live 5 minutes. The maximum stays 5 per pool; a pod has two pools (API routes and server-rendered pages are compiled separately).                                                                                                                                                                                                    | Part of the after-idle burst improvement; not separable in the measurements.                             |
| HIAP selection sync writes only on drift | Every read of ranked actions rewrote all rows of the ranking (120 rows on the fixture). Now it writes only rows whose value changes, normally none.                                                                                                                                                                                                                                                                                                                   | 3 statements → 1 and 15-24 ms → 3-4 ms per call; `/hiap/status` 61.6 → 37.9 ms; no dead rows from reads. |

### 4. Indexes

`migrations/20261208120000`, `...120100`, `...120200` (all `CREATE INDEX CONCURRENTLY`)

| Index                                                                                                              | Effect, measured on a copy of the fixture extended with gas values and versions                                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ActivityValue (inventory_value_id, created) INCLUDE (datasource_id, co2eq)`                                       | The sector breakdown's per-value lookup: 21 sequential scans, 118-161 ms → index probes, 4-6 ms.                                                                |
| `GasValue (activity_value_id)`, `GasValue (inventory_value_id)`, `DataSourceEmissionsFactor (emissions_factor_id)` | Activity list SQL 289 → 173-211 ms. Deleting an inventory value with 960 activities: 11.1 s → 40 ms (the foreign-key check scanned GasValue once per activity). |
| `Version (inventory_id, entry_id, created)`, `Version (previous_version_id)`                                       | The previous-version lookup on every save: 44-72 ms → 1-3 ms with 122,000 versions.                                                                             |
| `EmissionsFactor (methodology_name, gpc_reference_number) WHERE inventory_id IS NULL`                              | Catalogue lookup when an activity form opens: 12-28 ms → 0.5 ms at 39,000 rows. No effect while the table is small.                                             |

The benchmark fixture has no gas values or versions, so the headline numbers show little of
this. The gain grows with data volume.

### 5. JSON transport compression belongs to Next.js

The original measurements used Next.js 16.4.3, which stored route headers as arrays
and skipped API JSON compression. The original wrapper reduced large response sizes
but no longer works with the merged dependency version.

Next.js 16.5.1 fixes the header representation and compresses API responses itself.
It also removes route-provided `Content-Encoding` and `Content-Length`. This branch's
own wrapper (added in `3a9cfd9d9`) kept returning precompressed bytes from `apiHandler`,
so once `develop`'s 16.5.1 was merged the payload was compressed twice while advertising
only one gzip layer, breaking inventory JSON parsing and onboarding. The wrapper is
removed; handlers return plain bodies and Next negotiates the wire encoding. This PR adds
a weak ETag to `/api/v1/modules`, with `Vary: Accept-Encoding`, also on conditional 304s.
`e2e/api-transport.spec.ts` checks that a large authenticated response decodes once
through the real server. The custom compression levels are no longer used; the
2026-12-11 re-measurement above has Next's own gzip in both builds.

### 6. Page loads: requests start earlier and in fewer stages

| Change                                                                 | Before → now                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Early data (`src/modules/shared/early-data.ts`, root layout)           | The first API request of a page left about 2 to 3 s after navigation, once the JavaScript had downloaded, run and hydrated. Now a small inline script in `<head>` starts the requests the page is certain to make (decided from the URL alone), and RTK Query takes over those responses. They leave at 0.3 s. A response is used once, only within 15 s of the page start, and never after the page has sent a write. |
| Page mounts during the access check (`ClientRootLayout`)               | The whole page waited for `/user` and `/user/access-status` before it mounted, so its own requests formed a second stage. Now it mounts hidden while the check runs, for sessions whose role always passes the check, and is revealed in place.                                                                                                                                                                        |
| Page queries keyed on the URL (GHGI home, data step, sub-sector, HIAP) | Requests waited for an earlier response although their arguments were in the URL: the sub-sector page's activity list was the fourth stage. Now they start with the first stage.                                                                                                                                                                                                                                       |
| Translation namespaces loaded together (`src/i18n/preload.ts`)         | Each namespace was fetched when the first component using it rendered, and that component suspended meanwhile: five waves of small downloads after hydration on the city home. Now a page's known namespaces are requested together when the i18n module starts.                                                                                                                                                       |
| Navigation drawer at idle                                              | The closed drawer mounted with every page and fetched `/user/projects` (three nested queries). Now its code and data load when the browser is idle, or on hover, focus or click.                                                                                                                                                                                                                                       |
| Landing redirect on the server                                         | After login the browser loaded and hydrated a page whose only job was to fetch the user's projects and navigate again. Now the server redirects users with at most one project directly.                                                                                                                                                                                                                               |
| Fewer redirects                                                        | Signed-out visit to a city page: 3 redirects → 1. `/`: 4 → 2. next-auth's client calls no longer take a 308 each (4 fewer round trips on login). Probes and cron jobs call slash-terminated paths (2 requests per probe → 1).                                                                                                                                                                                          |
| Less JavaScript up front                                               | jsPDF (133 KB gzipped) loads on export, the forecast and ranking charts load with their section, decimal.js left the root bundle, the language flags are served locally instead of from a third-party host.                                                                                                                                                                                                            |

### 7. Server code loaded when needed

`src/util/lazy-import.ts` and callers

The cron routes run every minute on every pod and pulled in the Excel, zip, S3, OpenAI and
email libraries although they usually find no work. They now run their "is there work"
query first. The email stack, the S3 SDK, qrcode, the Swagger generator and the OpenAI SDK
load on first use. Memory after every route was used once: 237 → 202 MiB.

## Tried and not adopted

Measured unless marked otherwise.

| Idea                                                                                                                                                                                                                                                           | Result                                                                                                                                                         | Why not                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--optimize-for-size`                                                                                                                                                                                                                                          | Memory after warm runs 259 → 147 MiB, throughput 29 → 13 requests per second. Also slow with a normal young generation (`--max-semi-space-size=16`: 17 req/s). | Halves memory and speed.                                                                                                                                               |
| `--heap-growing-percent`                                                                                                                                                                                                                                       | 30: no effect. 15: memory 266 → 230 MiB, throughput 25.5 → 20.4.                                                                                               | Costs more speed than it saves memory.                                                                                                                                 |
| `--max-semi-space-size=4`                                                                                                                                                                                                                                      | No change in memory or speed.                                                                                                                                  | Nothing to gain.                                                                                                                                                       |
| Faster jemalloc purging (`dirty_decay_ms` 1000 or 0)                                                                                                                                                                                                           | Memory after warm runs about 10-15% lower, throughput about 20% lower in the same runs.                                                                        | Not worth the CPU.                                                                                                                                                     |
| mimalloc                                                                                                                                                                                                                                                       | As fast as jemalloc, memory after warm runs 429 MiB (base 334).                                                                                                | More memory.                                                                                                                                                           |
| glibc base image (`node:22-bookworm-slim`)                                                                                                                                                                                                                     | As fast as jemalloc on Alpine, memory 379 MiB.                                                                                                                 | More memory, and a base image change for no extra gain.                                                                                                                |
| Node compile cache (`NODE_COMPILE_CACHE`)                                                                                                                                                                                                                      | No change in start-up or first requests.                                                                                                                       | Turbopack's chunks are lazily compiled functions the cache does not cover.                                                                                             |
| Loading activity gas values in separate queries                                                                                                                                                                                                                | Not faster (4.6 s vs 4.5 s for 2,880 activities), and the response gained a field.                                                                             | The time is in Sequelize building objects, not in SQL.                                                                                                                 |
| Gating the Highlight server SDK on `HIGHLIGHT_ENABLED`                                                                                                                                                                                                         | Not measured.                                                                                                                                                  | Production does not set the flag but the SDK runs there anyway; gating it would switch off monitoring that works today. A product decision, see "Found along the way". |
| `Cache-Control: max-age` on `/api/v1/modules`                                                                                                                                                                                                                  | Not built.                                                                                                                                                     | An admin editing modules would see the old list from the browser cache. An ETag with `no-cache` was used instead (304 without a body, never stale).                    |
| Caching project boundaries in the browser                                                                                                                                                                                                                      | Not built.                                                                                                                                                     | The response depends on membership and lists each city's latest inventory; a cached copy would hide a new city or inventory.                                           |
| Passing the server session to next-auth's `SessionProvider`                                                                                                                                                                                                    | Not built.                                                                                                                                                     | The client's session request is what renews the session cookie; without it sessions would expire for people who use the app daily.                                     |
| Linking module cards straight to the latest inventory                                                                                                                                                                                                          | Not built.                                                                                                                                                     | The link would be computed from cached data that creating an inventory does not invalidate, so it could open an older inventory.                                       |
| Throttling refetch-on-focus in the Concept Note workspace                                                                                                                                                                                                      | Not built.                                                                                                                                                     | Any throttle shows older data than today.                                                                                                                              |
| A static prerendered page shell (Partial Prerendering)                                                                                                                                                                                                         | Not built. 613 of 616 prerendered shells are empty because the root layout reads runtime env and the session.                                                  | Time to first byte is 40-100 ms already; the wait is JavaScript, not HTML. Large change for little.                                                                    |
| A Suspense boundary around data-entry content                                                                                                                                                                                                                  | Built, then replaced.                                                                                                                                          | React renders content revealed by a Suspense retry at low priority; the 2,880-activity table took 8 s longer. A plain "namespace loaded" check keeps normal priority.  |
| Splitting `components/icons.tsx` into one file per icon                                                                                                                                                                                                        | Built, then reverted. The build still ships the whole icon chunk (82 KB) to every page that uses one icon.                                                     | Turbopack does not prune the re-exporting index; 71 new files for no gain.                                                                                             |
| Parallel queries in `/user/projects` and membership checks                                                                                                                                                                                                     | Built, then reverted in review.                                                                                                                                | Three pooled connections per request with a pool of five; sequential is safer and nearly as fast.                                                                      |
| Rasterising the 816 KB not-found background                                                                                                                                                                                                                    | Not built.                                                                                                                                                     | A fixed-size raster changes how it looks on large screens; no SVG optimiser is installed.                                                                              |
| Warm-up of hot routes at start, V8 flags via `NODE_OPTIONS`, lower `cacheMaxMemorySize`, `pg-native`, PgBouncer, prepared statements, raising the thread pool, lowering bcrypt cost, font subsetting, splitting the RTK Query slice, trimming the Chakra theme | Checked by reading code or by a short test.                                                                                                                    | Each is either not allowed (`--optimize-for-size` is refused in `NODE_OPTIONS`), changes behaviour or security, or saves well under 1%.                                |

## Left for later

- **After PR #3505 merges** (it changes the same files): run the dashboard's HIAP and
  tail queries concurrently and fetch the action catalogue once per request
  (`ModuleDashboardService`); read the full-activities sector breakdown as raw rows
  (`ResultsService`: about 190 ms of object building and 300 ms of serialisation for
  20,160 activities); load the sector chart on demand in `ReportResults` (77 KB gzipped);
  start analytics when the browser is idle; replace the second `GLOBAL_API_URL` definition
  in `services/api.ts` with a re-export of `util/global-api-url.ts`.
- **Sub-sector pages with thousands of activities** take about 20 s of main-thread time to
  render (1,922 table rows, 33,000 elements for 2,880 activities), in every build. The fix
  is to render fewer rows at a time (pagination or windowing), which changes the page.
- **The activity list response** is 5 MB for one sub-sector of the fixture because each
  activity repeats its inventory value and each gas value its data sources. Trimming it
  changes the response shape.
- **The ~45 other permission checks whose result is discarded** still load the resource
  and its emissions total. Skipping that needs a route-by-route look at what an admin gets
  for a missing inventory.
- **`GasToCO2Eq` and the module list** could be remembered per process
  (`CalculationService.loadGasToCO2Eqs`).
- **Gzip at the ingress** instead of in the pod would move the CPU off the 1-CPU
  container. It needs the controller's `use-gzip` setting, which is not in this
  repository.
- **The Global API through its in-cluster Service** instead of the public hostname would
  save a TLS handshake per cold call. Deployment configuration, not in this repository.

## Found along the way

- **Other members' user rows leave the server.** City members are loaded as full user
  rows and serialised into responses of `GET /city/{id}`, `/inventory/{id}/progress`,
  `/organization`, `/hiap`, `/hiap/status`, `/populations`, `/notation-keys`, `/cdp` and
  the city file routes. On `develop` the password and two-factor columns are already gone
  (`20261123120000-cc-1283-drop-as-and-credentials`), but each entry still carries the
  member's name, email, role, title and preferences. Fixed here: member entries hold
  `userId` only. No client code read the removed fields.
- **A collaborator of any city passed inventory checks in other organizations.**
  On `develop`, `RoleChecker.isCollaboratorInOrg` never filtered by organization: the filter sat on a
  nested include that Sequelize turns into an outer join. In inventory, project and
  organization contexts, a user with any city membership got the collaborator role, so
  `canAccessInventory` and `canEditInventory` granted read and write on private inventories
  of other organizations. **Fixed here.** This and the bulk-locations fix below are the
  authorization changes in this work. The collaborator check in the role SQL now joins CityUser to City and Project and
  keeps only cities of the organization being checked. The role-matrix test expects 403
  for a collaborator of another organization's city.
- **`GET /api/v1/bulk-locations` listed every city for an organization.** It had the same
  nested-include mistake: the organization filter sat on Project inside an include that was
  not required. Fixed here: the include is required, and the route checks access to the
  scope whose cities it lists (the project when one is given).
- **`GET /api/v1/city/{id}` has no access check** (`findUserCity(..., isReadOnly=true)`).
  Public dashboards may rely on it, so it is reported, not changed.
- **The Highlight server SDK runs in every environment**, with a hard-coded default
  project id when `NEXT_PUBLIC_HIGHLIGHT_PROJECT_ID` is unset, whether or not
  `HIGHLIGHT_ENABLED` is on. Production and test do not set the flag.
- **The image build ignores its build arguments.** The workflows pass
  `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_OPENCLIMATE_API_URL` as build args; the Dockerfile
  declares no `ARG`.
- **The original 16.4.3 build emitted a security notice.** The merged lockfile now uses
  16.5.1; the earlier warning is not evidence about the current build.
- **`dataSources[].DataSourceEmissionsFactor` is always `{}`** in the activity list: the
  join alias is 77 characters and PostgreSQL truncates it to 63.

## Behaviour changes to know about

- Next.js negotiates API compression. Route handlers return unencoded bodies; ETags
  and decoded JSON are independent of the selected wire encoding.
- City member entries in API responses hold `userId` only; `GET /city/{id}` has no `users`.
- A city collaborator no longer gets the collaborator role in other organizations when
  the check has no city in its context. Calls that relied on it now get 403.
- `GET /bulk-locations` lists only the cities of the organization or project it checks.
  With a `projectId`, access is checked on that project, so an `organizationId` plus
  another organization's `projectId` now gets 403.
- `/assets/*` is cached for an hour (`max-age=3600, stale-while-revalidate=86400`): a
  replaced asset can show its old version for that long.
- City boundaries are cached in the browser for a day.
- `/api/v1/modules` sends an ETag and answers `304` to a matching `If-None-Match`.
- A personal access token's `lastUsedAt` is written at most once a minute.
- `HighImpactActionRanked.last_updated` changes when a selection changes, not on every read.
- With the new indexes PostgreSQL may return rows of queries without `ORDER BY` in another
  order: activities in a sub-sector table can appear in a different sequence.
- The first request to a route after a pod starts loads that route's code (tens to a few
  hundred ms, once per pod and route).
- The image needs the `jemalloc` Alpine package (installed in the release stage).
- Pool settings can be overridden with `DATABASE_POOL_MAX`, `DATABASE_POOL_MIN` and
  `DATABASE_POOL_IDLE_MS`.
