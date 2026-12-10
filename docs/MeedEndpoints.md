# MEED+ endpoint inventory

Source-verified on 2026-12-10. The Actions & Plans v2 frontend calls
CityCatalyst routes, which use hiap-meed for ranking and normalized reference
data, and the Global API for the remaining legacy reference proxies. Live
service availability and city coverage were not tested.

## 1. Frontend → CityCatalyst API

Base `/api/v1/`. RTK endpoints are declared in `app/src/services/api.ts`.
Handlers authorise access before service/database operations; some parse inputs
first. All successful route responses use `{ data: ... }`, unwrapped by RTK.

### Canonical MEED routes

All paths below are relative to `city/{cityId}/meed/`.

| Method | Path | Purpose | Guard |
| ------ | ---- | ------- | ----- |
| GET | `actions` | Action catalog | `canAccessCity` |
| GET | `city-attributes` | Socioeconomic context | `canAccessCity` |
| GET | `policy-scores` | Policy-alignment scores per action | `canAccessCity` |
| GET | `feasibility-scores` | Mitigation feasibility scores | `canAccessCity` |
| GET | `finance/feasibility` | Climate-finance feasibility | `canAccessCity` |
| GET | `finance/opportunities?sector=&financeRoute=` | Funding opportunities | `canAccessCity` |
| GET | `finance/projects?actionId=` | Comparable projects | `canAccessCity` |
| GET | `rank?inventoryId={uuid}` | Stored ranking | `canAccessInventory` |
| POST | `rank` | Run and store ranking | `canAccessInventory` |
| POST | `exclusions-preview` | Service exclusion preview | `canAccessCity` |
| POST | `actions/translate` | Translate and save ranked-action explanations | `canAccessInventory` |
| GET | `generate-plan?inventoryId={uuid}&actionId=&language=` | Latest saved report; language filter optional | `canAccessInventory` |
| POST | `generate-plan` | Generate a report for one action | `canAccessInventory` |
| GET | `state?inventoryId={uuid}` | Saved preferences | `canAccessInventory` |
| POST | `state` | Create or update preferences | `canAccessInventory` |

Inventory-guarded handlers use the body/query `inventoryId`; they do not check
that it belongs to the city in the URL. Their authorisation scope is the inventory.
State, preview, translation and feasibility-score routes exist without RTK
endpoints in `app/src/services/api.ts`.

The funding query parameter is **`financeRoute`**, forwarded to hiap-meed as
`route`. Both `sector` and `financeRoute` must be nonempty; `actionId` is required
for projects.

Reference-data bodies use hiap-meed's snake_case domain fields with `meta` and
`warnings`. `getFinanceProjects` normalises an upstream 404 to an empty
`projects` response. Ranking responses come from CityCatalyst models and use
camelCase; the frontend adapts them in
`app/src/app/[lng]/cities/[cityId]/MEED/meedRankingAdapter.ts`.

Cache tags: reference queries use `"Meed"`; ranking uses `"MeedRanking"`;
report queries/generation use `"MeedPlan"`. Running a ranking invalidates
`"MeedRanking"`, but not reference or report queries.

### Remaining `modules/meed/*` proxies

Only `city/{cityId}/modules/meed/{actions,city-attributes,policy-scores}`
remain. Screens still use these three Global API proxies; finance screens use
the canonical hiap-meed routes. The old finance feasibility and follow-link
routes, `useGetMeedFinanceLinkQuery`, and `MeedGlobalApiService.followLink` have
been removed. These remaining proxies authorise through `UserService.findUserCity`.

Changing their URLs requires adapting payloads: the Global API catalog returns
camelCase (`actionId`, `timelineForImplementation`), while hiap-meed returns
snake_case (`action_id`, `implementation_timeline`). `buildActionIndex` accepts
`actionId` and `ActionID`, but not `action_id`, so directly substituting the new
catalog silently drops rows. It already normalises both emissions casings and
reads both i18n-map casings; this does not cover the action ID, name, timeline
or co-benefit boundary. See
`app/src/app/[lng]/cities/[cityId]/MEED/[inventory]/results/components/actionCatalog.ts`.

### Shared CityCatalyst endpoints used by MEED screens

| Path | Used for |
| ---- | -------- |
| `inventory/{inventoryId}` | Inventory and city, including locode |
| `inventory/{inventoryId}/results` | Emissions totals |
| `inventory/{inventoryId}/results/{sector}` | Sector breakdown |
| `city/{cityId}` | City record |
| `city/{cityId}/inventory` | Inventory selection |
| `/user` | Session user |

## 2. CityCatalyst → hiap-meed

Base `HIAP_MEED_API_URL` plus `/v1/`, called from
`app/src/backend/MeedApiService.ts`. Paths below include `/v1/` once.

| Method | Path | Called by canonical route |
| ------ | ---- | ------------------------- |
| POST | `/v1/prioritize` | `POST rank` |
| GET | `/v1/action-pathways` | `actions` |
| GET | `/v1/cities/{locode}/attributes` | `city-attributes` |
| GET | `/v1/cities/{locode}/action-policy-scores` | `policy-scores` |
| GET | `/v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=` | `feasibility-scores` |
| GET | `/v1/cities/{locode}/climate-finance/feasibility?country_code=` | `finance/feasibility` |
| GET | `/v1/climate-finance/opportunities?country_code=&sector=&route=` | `finance/opportunities` |
| GET | `/v1/climate-finance/projects?country_code=&action_id=` | `finance/projects` |
| POST | `/v1/prioritize/exclusions/preview` | `exclusions-preview` |
| POST | `/v1/reports/output-plan` | `POST generate-plan` |
| POST | `/v1/explanations/translate` | `actions/translate` |

POST calls use `{ requestData: ..., meta: { requestId } }` envelopes.
`runRanking` enriches the request with `locode`, `countryCode`, `populationSize`
and `cityEmissionsData` built from the database using `inventoryId`; the frontend
must not supply these fields. It persists ranking versions, ranked/removed rows
and the current request/response snapshot.

`getExclusionsPreview` returns the upstream `results` array. The pre-flight
screen still computes catalog exclusions locally; route availability does not
mean that screen calls the preview service.

Report generation sends one `actionId`, requested `languages` (as upstream
`language`) and the stored ranking snapshot. It waits synchronously for the
service. Debug-only output is returned without storage; empty output is rejected.
Nonempty reports are stored as new versions, while complete reports with the
required sources are eligible for native-catalog registration. GET reads the
latest saved version and can filter by language. Translation reads canonical
explanations from stored ranked actions, calls hiap-meed and saves translations.
State GET/POST use the CityCatalyst database without an upstream call.

The service endpoints are implemented in
`hiap-meed/app/modules/reference_data/api.py` and
`hiap-meed/app/modules/prioritizer/api.py`.

## 3. CityCatalyst → Global API

Base `GLOBAL_API_URL`, via `app/src/backend/meed/MeedGlobalApiService.ts`.
Its fetch helper returns `null` on non-success HTTP responses or caught fetch/JSON
errors, allowing empty states. Route-level validation and access errors still fail.

| Path | Feeds |
| ---- | ----- |
| `/api/v1/action-pathways` | Legacy action catalog proxy |
| `/api/v0/city_attributes/{locode}` | Legacy socioeconomic context proxy |
| `/api/v1/cities/{locode}/action-policy-scores?top_evidence_limit=5` | Legacy policy proxy; default evidence limit |
| `/api/v1/population/{actorId}` | Best-effort population lookup through `app/src/backend/global-api-city-population.ts` |

- **`city_attributes` is `v0`.** The path agrees with
  `global-api/routes/legacy/city_attribute.py`; an empty state does not establish
  that a version is wrong. Current live coverage for São Paulo was not tested.
- **The remaining proxy layer exposes no follow-link method.** Reference finance
  calls go through `MeedApiService` and named hiap-meed endpoints.
- **`action-pathways` is fetched without `lang`.** The checked-in Global API
  defaults to English and resolves `actionName`/`description` to strings, while
  returning i18n maps separately (`global-api/routes/legacy/actions_pathway.py`).
  It does not implement a special `lang=all` map-valued name contract. The frontend
  resolves separate maps using the page language.

## 4. Frontend integration and persistence

The frontend lives under `app/src/app/[lng]/cities/[cityId]/MEED/`, with
inventory screens in `[inventory]/`. `MEEDClientLayout.tsx` gates access through
`useModuleAccessLayout` and `Modules.MEED.id`; there is no `MEED_MODULE` feature
flag. `MEED_MOCK_RANKING` remains a local-review option, not an access control.

Keep ranking reads in `useMeedRanking.ts`. It fetches the server ranking through
RTK Query, normalizes it with `meedRankingAdapter.ts`, and combines it with the
local input fingerprint to detect staleness. A stored ranking remains a fallback;
mock mode skips the server query. `MeedRankSnapshot` stores the upstream
request/response used for report generation, and `MeedActionReport` stores
generated report versions.

Wizard preferences, exclusions, step acknowledgements and input fingerprints
still use `meedLocalState.ts` and inventory-keyed browser storage. The database
`MeedState` model and state GET/POST routes exist, but those routes have not
replaced the wizard helpers. Their existence does not make the entire workflow
portable across browsers.

`scoringWeights.ts` supplies initial slider defaults. Displayed result weights
come from the ranking's `metadata.weights`, read by `readRankingWeights` in
`[inventory]/results/components/rankingFacts.ts`; they must not be inferred
from slider defaults.

### Remaining implementation boundaries

Full migration of wizard state to the database and background report jobs are
not implemented; report generation is synchronous as described above. The
shared module-provider contract remains a separate
[interoperability proposal](MeedModuleMigration-Interop.md). The repository
does not establish completion of the old bulk municipality-onboarding plan or
retirement of the external prototype. Removing those migration notes does not
mark their remaining proposals as delivered.
