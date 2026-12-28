# MEED+ integration boundary

The Actions & Plans v2 frontend under `app/src/app/[lng]/cities/[cityId]/MEED/`
calls CityCatalyst routes under `/api/v1/city/{cityId}/meed/`. Those routes call
hiap-meed (`app/src/backend/MeedApiService.ts`) for ranking, reports and
normalized reference data. Three legacy proxies still call the Global API. This
document covers the contracts that span those layers; the route tree, the RTK
endpoints in `app/src/services/api.ts` and `MeedApiService.ts` give the paths.

## Frontend → CityCatalyst

Inventory-guarded routes (`rank`, `generate-plan`, `actions/translate`, `state`)
authorise the `inventoryId` sent in the body or query. Callers must send an
inventory of the city named in the path.

Screens still read the action catalog, city attributes and policy scores through
the Global API proxies `city/{cityId}/modules/meed/{actions,city-attributes,policy-scores}`
(`useGetMeedActionsQuery` and friends on the context, policy, finance and results
pages). Moving them to the canonical `meed/` routes requires adapting payloads:
the Global API catalog returns camelCase (`actionId`, `timelineForImplementation`),
hiap-meed returns snake_case (`action_id`, `implementation_timeline`).
`buildActionIndex` in `[inventory]/results/components/actionCatalog.ts` accepts
`actionId` and `ActionID` but not `action_id`, so substituting the new catalog
silently drops rows. Names, timelines and co-benefits need the same mapping.

## CityCatalyst → hiap-meed reports and reference data

Report generation (`POST generate-plan` → `/v1/reports/output-plan`) sends one
`actionId`, the requested `languages` (as upstream `language`) and the stored
ranking snapshot from `MeedRankSnapshot`, and waits synchronously. Debug-only
output (`debugContextOnly`) is returned without storage; empty output is
rejected. Nonempty reports are stored as new `MeedActionReport` versions, and
complete reports with the required sources are eligible for native-catalog
registration. `GET generate-plan` reads the latest saved version, optionally
filtered by language. Translation reads canonical explanations from stored
ranked actions, calls hiap-meed and saves the merged result.

The snapshot fixes the ranking basis, but hiap-meed refetches the remaining
report context live on every run, so it may differ from the data seen at
ranking time. Each hiap-meed pod admits three reports at a time
(`OUTPUT_PLAN_MAX_CONCURRENT_REPORTS`); further callers wait up to 120 s
(`OUTPUT_PLAN_QUEUE_TIMEOUT_SECONDS`) and then get `429`. Admitted reports
generate chapters in an eight-worker pool. A `debugContextOnly` request still
takes a slot and refetches context.

The seven reference-data GET routes guarantee the same rules on current data,
not reuse of a snapshot: GET, ranking and report requests may each see newer
Global API data. Callers cannot set `top_evidence_limit`, `eligible_actor`,
catalogue or project limits. Errors:

- `422` for invalid input. Routes with strict query models (action pathways,
  mitigation and financial scores, opportunities, projects) also reject unknown
  query keys; city attributes and policy scores ignore them.
- `404` when the city lookup fails or upstream has no project resource
  (`getFinanceProjects` turns the latter into an empty `projects` response).
- `502` for an invalid upstream payload or unmapped upstream status, `503` after
  exhausted retries or a connection error, `504` on timeout or upstream `408`.
- A missing policy, mitigation or financial score release returns `200` with an
  empty data section and a warning.

Example payloads for every route are in
`hiap-meed/tests/unit/test_reference_data_examples.py`.

## Wizard state and persistence

`useMeedRanking.ts` fetches the server ranking, normalizes it with
`meedRankingAdapter.ts` and compares it with a local input fingerprint to detect
staleness. The ranking (`MeedRanking`, `MeedRankSnapshot`) and reports
(`MeedActionReport`) are persisted, but wizard preferences, exclusions, step
acknowledgements and the fingerprint still live in `meedLocalState.ts`
(inventory-keyed browser storage). The `MeedState` model and the `state`
GET/POST routes exist but no wizard screen calls them, so the workflow is not
portable across browsers. The pre-flight screen likewise matches exclusions
locally (`[inventory]/preflight/exclusionProposals.ts`) and does not call
`POST exclusions-preview`. Displayed result weights come from the ranking's
`metadata.weights` (`readRankingWeights` in `rankingFacts.ts`), not from the
slider defaults in `scoringWeights.ts`.
