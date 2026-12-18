# CRVA service contract (v1, mock)

This is the contract between the CRVA front end ("Work with Clima", Plan > Risk Assessment) and whatever serves it. Today a mock in [`crva/`](../crva) serves every path from fixtures. Later each path moves to its real owner, with no front-end change.

- Machine-readable contract: [`crva/openapi.json`](../crva/openapi.json), generated from the Pydantic models in `crva/app/contract/`. Request and response examples for the main shapes come from the Riverton fixtures (`crva/app/contract/examples.py`); a test checks each one against its model.
- TypeScript types: `app/src/backend/crva/contract.ts`, generated from `openapi.json` (`npm run crva:types` in `app/`).
- Run the mock, scenarios, fixtures: [`crva/README.md`](../crva/README.md).
- Document and extraction shapes follow [PR #3504](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3504) (shared PDF extraction architecture, open and proposed). If that PR changes before it merges, this contract follows in a later PR. The result carries `contractVersion: "1"`.
- [`RapidCRVAAgenticFlowArchitecture.md`](./RapidCRVAAgenticFlowArchitecture.md) is superseded by this contract for the user-upload path: use this document instead of its Endpoints section. That file is not edited.

## How a call travels

```
browser -> /api/v1/city/{cityId}/crva/{path}      (app proxy)
        -> {CRVA_API_URL}/{path}                   (mock today)
```

The front end calls one module API. The proxy checks the session, the city id (a UUID, lowercased before use) and city access, and the role for City Manager actions (below), then forwards the call. The `CRVA_SERVICE` feature flag must be on, or the proxy returns `404`.

What the proxy sends upstream:

| Header            | Value                                                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authorization`   | `Bearer <user token>` (see Auth)                                                                                                                                                         |
| `X-City-Id`       | The `{cityId}` of the route, lowercased, after the city access check. Mock only and transitional: the real service takes the city from the CRVA token (see Auth) and ignores this header |
| `content-type`    | Copied from the request (multipart passes through unchanged)                                                                                                                             |
| `X-Mock-Scenario` | Copied from the request only when the app sets `CRVA_FORWARD_MOCK_SCENARIO=1` (local dev and the dev deploy). Only the mock uses it                                                      |

For `POST /crva` the proxy also replaces `cityId` in the JSON body with the route city. A path segment that is `.`, `..`, or contains `/`, `\` or `:` returns `400`.

City Manager actions: deleting a CRVA (`DELETE crva/{id}`) and marking it Ready to Report (`POST crva/{id}/ready-to-report`) need the City Manager role, as the CRVA roles and stages doc says. Until that role exists, an org admin or project admin stands in; anyone else gets `403` "Only a city manager can do this". Creating a CRVA (`POST crva`) only needs access to the city. Per-CRVA access (CC-1411) will narrow create to City Managers and City Users with edit access to the CRVA. The check is `isCrvaManagerAction` in the route table file.

Proxy status codes of its own:

| Status | When                                                                                      |
| ------ | ----------------------------------------------------------------------------------------- |
| `401`  | Not signed in                                                                             |
| `403`  | No access to the city, or a City Manager action without an org or project admin role      |
| `404`  | `CRVA_SERVICE` flag off, or a path no service owns                                        |
| `400`  | City id that is not a UUID, invalid path segment (or, on `POST /crva`, invalid JSON body) |
| `502`  | Upstream unreachable. The proxy logs the error with the owner and base URL                |
| `504`  | Upstream timed out (timeout 60 s). Logged the same way                                    |

Other upstream statuses and bodies pass through.

Proxy code: `app/src/app/api/v1/city/[city]/crva/[...path]/route.ts`. Route table: `app/src/backend/crva/route-table.ts`.

## Ownership and route table

The route table decides, by path, which service owns a call. Rules are checked in order and the first match wins. Unknown paths return `404`. In this PR every owner resolves to `CRVA_API_URL`.

| Order | Path (after `/crva/` in the app URL)            | Owner key        | Production owner (target)                           |
| ----- | ----------------------------------------------- | ---------------- | --------------------------------------------------- |
| 1     | `crva/{id}/documents` (and `.../documents/...`) | `core-documents` | CC Core document pool (PR #3504)                    |
| 2     | `documents/{documentId}`                        | `core-documents` | CC Core document pool (PR #3504)                    |
| 3     | `extraction-runs/{runId}[/result]`              | `pdf-extractor`  | CC PDF Extractor Service, `crva` adapter (PR #3504) |
| 4     | `crva/...`, `terms/...` (everything else)       | `crva-service`   | CRVA Python service                                 |

Chat is not in this contract and not in the route table. The front end uses the existing Climate Advisor routes, `/api/v1/chat/threads` and `/api/v1/chat/messages`, with CA's current SSE format.

Switching an owner means changing one row. For an owner inside the app (rows 1-3), the row calls the in-app service instead of HTTP. After a switch the Python contract suite runs against the new upstream and the Jest proxy tests keep passing.

## Endpoints

Paths are relative to the upstream. Every contract route of the mock needs `Authorization: Bearer` (else `401`) and `X-City-Id` (else `422`); `/health` and `/mock/reset` need neither. The real service needs the CRVA token instead (see Auth). A CRVA, document or run that belongs to another city returns `404`. Ids are opaque strings; do not parse them. Times are ISO 8601. Errors use FastAPI's `{detail}`. Lists are bare arrays with no pagination.

| Area        | Method and path                            | Success | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assessment  | `GET /crva`                                | 200     | Hub list of the city's CRVAs: `id, title, status, mode, partProgress, resumeStep, ...`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
|             | `POST /crva`                               | 201     | `{cityId, title, mode: clima\|manual, aiConsent}`. The `X-City-Id` header wins over `cityId`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
|             | `GET /crva/{id}`                           | 200     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
|             | `PATCH /crva/{id}`                         | 200     | `title`, `resumeStep`. Any other field, `status` included, is `422`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
|             | `POST /crva/{id}/generate`                 | 200     | Freezes the CRVA as a new version and returns `{version, createdAt, unconfirmed, readyAt}`. Synchronous. Allowed with missing or unconfirmed answers: `unconfirmed` lists the answer keys still `confirmed: false`. `draft` or `generated` becomes `generated`; `409` once `ready_to_report`                                                                                                                                                                                                                                          |
|             | `GET /crva/{id}/versions`                  | 200     | The generated versions, newest first; `[]` before the first Generate                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|             | `GET /crva/{id}/versions/{v}`              | 200     | One version with its frozen inputs: `crva, answers, levels, keyRisks, priorityRiskIds, adaptiveFactors, terms`. Later edits do not change it. Unknown version is `404`                                                                                                                                                                                                                                                                                                                                                                |
|             | `POST /crva/{id}/ready-to-report`          | 200     | City Manager only (see the proxy). Marks the latest version Ready to Report and returns `{version, readyAt}`. Only a `generated` CRVA becomes `ready_to_report`, else `409`. The real service also refuses with `409` while the CRVA is incomplete: a Core answer missing or not confirmed, or fewer than 4 enabling or 4 inhibiting factors (D1). The mock does not check completeness. The CRVA ends here: submission to GCoM belongs to the Report module, so there is no GCoM reference                                           |
|             | `DELETE /crva/{id}`                        | 204     | City Manager only (see the proxy). Only a `draft` CRVA can be deleted; any other status is `409`                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Reference   | `GET /crva/taxonomy`                       | 200     | Pick lists: hazards, key sectors, group options, IPCC terms, levels, timescales, scenarios, areas, languages, licences, feature types, the 13 essential sources                                                                                                                                                                                                                                                                                                                                                                       |
|             | `GET /crva/fields?step=`                   | 200     | Field catalog: `[{step, key, kind: field\|list\|level, label, requirement}]` for one step, or every step without `step`. `key` is a pattern such as `c12.{hazard}.{subSector}.impact`. `requirement` is `core`, `supporting` or `context` from the C40 Guideline Requirements; `null` until the catalog follows that document. A draft for product to check                                                                                                                                                                           |
| Documents   | `POST /crva/{id}/documents`                | 202     | Multipart `file` and optional JSON string `details`. Returns `{document, source, jobs[]}`. The mock accepts PDFs only (an MVP limit; the contract's file field is type-agnostic), up to 20 MB, and 50 documents per CRVA; anything else is `422`. No pagination: a CRVA holds a handful of documents                                                                                                                                                                                                                                  |
|             | `GET /crva/{id}/documents`                 | 200     | Newest first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
|             | `GET /documents/{documentId}`              | 200     | `{documentId, version, file, details, checks[], latestRun}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
|             | `PATCH /documents/{documentId}`            | 200     | Edits details; resets the CRVA's coverage validation to `idle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
|             | `DELETE /documents/{documentId}`           | 204     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Extraction  | `GET /extraction-runs/{runId}`             | 200     | Run progress; `counts`, `coverage` and `resultRef` fill in once `completed`                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
|             | `GET /extraction-runs/{runId}/result`      | 200     | Checked result. `409` until the run is `completed`, and `409` with the error when it `failed`                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Coverage    | `POST /crva/{id}/source-coverage/validate` | 202     | `{status: running}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
|             | `GET /crva/{id}/source-coverage`           | 200     | 13 rows plus `covered`, `total`, `validation: idle\|running\|completed`                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
|             | `POST /crva/{id}/source-requests`          | 201     | `{coreSource, toName, toEmail, message}`. Marks the row `requested`; no email is sent                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Suggestions | `GET /crva/{id}/suggestions?step=`         | 200     | Drafts for one of the 19 steps (`a1` ... `e2`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Answers     | `GET /crva/{id}/answers?step=`             | 200     | `{key: {value, origin: aiDraft\|city\|user, edited, confirmed, sourceLink}}` for one step, or every step without `step`                                                                                                                                                                                                                                                                                                                                                                                                               |
|             | `PUT /crva/{id}/answers?step=`             | 200     | Merges. Every key must start with `{step}.`, else `422`. An answer with `origin: user` or `edited: true` must have `confirmed: true`, else `422`                                                                                                                                                                                                                                                                                                                                                                                      |
|             | `GET /crva/{id}/levels?step=`              | 200     | `{key: {value, naReason, reason, confidence}}` for the saved levels of one step, or of every step without `step`. `{}` when none are saved. Unknown `step` is `422`                                                                                                                                                                                                                                                                                                                                                                   |
|             | `PUT /crva/{id}/levels/{key}`              | 200     | `{value, naReason, reason, confidence}`. `value` is a taxonomy level id or `N/A`; `N/A` needs `naReason` in the same call, so the client keeps an unexplained `N/A` until the reason is typed. A timescale (`b22.{scenario}.{hazard}.timescale`) is not a level: save it as an answer                                                                                                                                                                                                                                                 |
| Risks       | `GET /crva/{id}/key-risks`                 | 200     | The saved list, `[]` when none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
|             | `PUT /crva/{id}/key-risks`                 | 200     | List of `{id, name, hazardId, sectorIds, groupIds, basisCells, expertNote, cascading, linkedRiskIds}`. Exactly one hazard (two hazards on the same sector or group are two key risks) and at least one sector or group (taxonomy sub-sector and group ids). `basisCells` are the C impact level keys the risk rests on. `linkedRiskIds` are other key risks in the list and need `cascading: true`. Replaces the list and drops saved priority ids that are no longer key risks. An unknown id, a repeated id or a self link is `422` |
|             | `GET /crva/{id}/priority-risks`            | 200     | `{ids}`, `{ids: []}` when none are saved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
|             | `PUT /crva/{id}/priority-risks`            | 200     | `{ids}`: ordered, at least 5, no repeats, each a saved key risk id (else `422`). E2 ranks the E1 key risks: there is no second list                                                                                                                                                                                                                                                                                                                                                                                                   |
| Factors     | `GET /crva/{id}/adaptive-factors`          | 200     | The saved D1 list, `[]` when none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
|             | `PUT /crva/{id}/adaptive-factors`          | 200     | List of `{id, name, effect: helps\|holds, categoryId, hazardIds}`. `categoryId` is a taxonomy `factorCategories` id; `hazardIds` (optional) are the hazards the factor affects. Replaces the list. Unknown category or hazard, or a repeated id, is `422`                                                                                                                                                                                                                                                                             |
| Terms       | `POST /terms/map`                          | 200     | `{crvaId}` returns `[{term, where {documentId, page}, ipccTerm, kind, status: ok\|choose, choices}]`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|             | `GET /crva/{id}/terms`                     | 200     | The saved `{mappings, confirmed}`; `{mappings: [], confirmed: false}` when nothing is saved                                                                                                                                                                                                                                                                                                                                                                                                                                           |
|             | `PUT /crva/{id}/terms`                     | 200     | `{mappings, confirmed}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Ops         | `GET /health`                              | 200     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
|             | `POST /mock/reset`                         | 204     | Mock only. Not in the contract or the proxy. Off unless the mock runs with `CRVA_MOCK_ALLOW_RESET=1` (else `404`); off on dev                                                                                                                                                                                                                                                                                                                                                                                                         |

Coverage row `status` is one of:

| Status      | Meaning                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `provided`  | OEF provides the source (for example census or boundary). Counts as covered                                                                   |
| `covered`   | The uploaded documents hold the source. Counts as covered                                                                                     |
| `limited`   | The documents hold it only in part                                                                                                            |
| `notFound`  | Validation looked in the documents and found nothing                                                                                          |
| `requested` | The city asked someone for it with `POST /crva/{id}/source-requests`. Wins over every other status                                            |
| `pending`   | Not checked: before validation completes. After `completed` the mock still returns `pending` for the rows its fixture leaves open (3, 12, 13) |

`matchedDocs` and `notFoundIn` hold document ids. The mock emits the id of the uploaded document when its file name matches a fixture document, and otherwise the prototype's file name (for example `weather_station_records_2024.pdf`), because that document was not uploaded.

Run statuses are `queued | running | completed | failed`, as in PR #3504. The UI shows "Reading..." for `running`.

Not in the contract: chat and quick answers. Chat is read-only: Clima answers and cites, and does nothing the UI already does, such as setting a level. Quick answers stay client-side, and Brian's Clima UX patterns may remove them: a list per step of `{id, label, message}` built from i18n keys, as in `app/src/components/StationaryEnergyDraft/stationary-energy-chat-suggestions.tsx`. Clicking one sends its `message` through the existing Climate Advisor chat.

### Ticket mapping (CC-1381)

| Ticket endpoint                                               | Where it went                                                                                               |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `POST /documents`, `GET /documents/{id}`                      | `POST /crva/{id}/documents`, `GET /documents/{documentId}`                                                  |
| `GET /documents/{id}/extraction`                              | `GET /extraction-runs/{runId}` and `GET /extraction-runs/{runId}/result`, reached through `latestRun.runId` |
| `GET /source-coverage`, `GET /suggestions`, `POST /terms/map` | Same names, scoped as in the table above                                                                    |
| `POST /chat`                                                  | Climate Advisor chat (`/api/v1/chat/...`). No CRVA endpoint                                                 |
| Quick answers                                                 | Client-side chips, see above                                                                                |

The ticket's statuses `queued -> reading -> done` become `queued -> running -> completed`.

### Acceptance criterion 7, reworded

The ticket says the swap needs no front-end change. The wording here is: "the front end does not change; switching = route table + env". After each switch the Python contract suite runs against the new upstream, and the Jest proxy tests keep passing. For in-app owners (documents and extraction) the contract test runs against the in-app route through the proxy with a mocked session. The PR that makes that switch writes that Jest test.

## Conventions

- JSON is camelCase everywhere.
- Answer, level and suggestion keys are `{step}.{entityId}.{field}`, for example `b12.extreme_heat.likelihood`. Entity ids are slugs from `GET /crva/taxonomy`, or the id of a saved key risk (E1, E2) or adaptation factor (D1). `GET /crva/fields` lists the keys of each step; no client keys a field by its on-screen label.
- Key risks and adaptation factors are lists the city builds. The client chooses each item's id (a slug unique in the CRVA). An item Clima proposes comes with an id and the same shape as the saved item, so keeping it is a `PUT` of that value. Its levels and texts use the id: `e1.{keyRiskId}.today`, `e1.{keyRiskId}.in_2050`, `e1.{keyRiskId}.cascading_description`, `d1.{factorId}.strength`, `d1.{factorId}.description`.
- An impact grid (C1.1, C1.2, C2.1, C2.2) has one column per taxonomy group or sub-sector and one level per cell: `c12.{hazardId}.{subSectorId}.impact`.
- Future steps are per scenario, the scenario id right after the step: `b22.{scenarioId}.{hazardId}.likelihood`, `c21.{scenarioId}.{hazardId}.{groupId}.impact`, as `b21` and `c23` already were. The C40 Guideline requires at least the medium scenario (B2.2c); Clima drafts for `medium`.
- Every answer records its source and whether the city confirmed it, as the C40 CRVA Guideline Requirements (UI field specs) ask. `origin` is `aiDraft` (Clima drafted it), `city` (OEF city data filled it) or `user` (the city wrote it). A draft or city value stays `confirmed: false` until the user accepts it (`confirmed: true`, `edited: false`) or edits it (`edited: true`, which is confirmed). The front end saves a kept draft with `confirmed: false`; the review screen lists the unconfirmed ones, Generate works with unconfirmed answers and lists them in the version; Ready to Report needs the Core answers confirmed (the real service refuses with `409`; the mock does not check completeness). Suggestions are never answers on their own: until the front end saves a draft, the CRVA has no answer for that key.
- Clima drafts a level's reason as a field ending in `_reason` (for example `b12.extreme_heat.likelihood_reason`). It is saved as the level's `reason`, not as an answer.
- The front end sends the upload `details` with the `POST`, since the prototype asks for them before "Add sources", and uses `PATCH /documents/{documentId}` only for edits. A cancelled upload so leaves no document behind. `details` and all its fields stay optional in the contract: `title, publisher, year, area, language, licence, covers[]`.
- An essential source is identified by its number `n` (1-13) everywhere: `essentialSources[].n` in the taxonomy, `covers[]` in upload details, coverage rows and `coreSource` in source requests.
- `checks[]` are quick checks on the details given: `year` (not older than 10 years), `area` (not wider than the city), `licence` (shareable). Each is `{kind, ok, message}`.

## Shared shapes

**Citation** — where a value comes from. Aligned with the PR #3504 evidence entry.

| Field                                                                     | Meaning                                                                                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`                                                                    | `document` (a page of an uploaded file), `provided` (a source OEF provides, such as census or boundary) or `answer` (the city's own earlier answer) |
| `documentId`, `documentVersion`, `evidenceId`, `page`, `pageEnd`, `quote` | Nullable. Filled for `document`                                                                                                                     |
| `label`                                                                   | Display text, for example "CAP 2020 · p. 14-16"                                                                                                     |

**Suggestion item** — `{key, kind: field|listItem|evidence, value, citation, noEvidence}`. `listItem` items that share a key form one list, in order. `evidence` is the "Sources say" note beside a level. When nothing is found, `noEvidence` is `true` and `value` and `citation` are `null`; the UI shows "No evidence found". Suggestions carry no AI confidence: only the user sets confidence, on levels. Only `verified` extraction values become suggestions; a `needs_review` value is returned as `noEvidence`, so the UI has two states, not three.

**Extraction run** — `{runId, source {documentId, version}, adapter {id, version}, status, error, resultRef, reviewRequired, counts {candidates, verified, needsReview}, coverage {requestedScope, documentPages, modelReportedReviewed, pagesWithVerifiedEvidence}}`. `counts`, `coverage` and `resultRef` are `null` and `reviewRequired` is `false` until `completed`.

**Extraction result** (PR #3504 checked result, `crva` adapter `crva.risk_fields`):

```json
{
  "contractVersion": "1",
  "runId": "...",
  "source": { "documentId": "...", "version": 1 },
  "adapter": { "id": "crva.risk_fields", "version": "0.1.0" },
  "observations": [
    {
      "observationId": "...",
      "fieldId": "A1.1",
      "printed": { "value": "..." },
      "claimEvidence": { "value": "ev_1" },
      "verification": { "status": "verified" },
      "normalized": null
    }
  ],
  "evidence": [
    { "id": "ev_1", "page": 14, "printedPageLabel": "12", "quote": "..." }
  ],
  "coverage": {
    "requestedScope": "full_document",
    "documentPages": 48,
    "pagesRead": [3, 14],
    "fields": [
      { "fieldId": "A1.1", "state": "found" },
      { "fieldId": "D1.2a", "state": "not_found_in_scope" }
    ],
    "state": "assessed_in_scope"
  },
  "issues": [
    {
      "id": "i1",
      "code": "not_supported_by_quote",
      "observationId": null,
      "fieldId": "C1.2a",
      "page": 22,
      "quote": "..."
    }
  ],
  "qualityStatus": "needs_review",
  "lineage": { "ocrModel": "...", "extractionModel": "..." }
}
```

`fieldId` is one of the 12 v0 field IDs. `coverage.fields` has one row per expected field, with the PR #3504 field coverage states: `found`, `not_found_in_scope` (looked in the pages searched and found nothing; the value may still be elsewhere in the PDF), `ambiguous` or `not_searched` (not checked). `verification.status` is `verified` or `needs_review` (with `issue`). `artifactId` and `region` from PR #3504 are optional and the mock omits them.

## Adapter bundle to PR #3504 result

The app's current CRVA adapter (`app/src/backend/ingest/plugins/ccra/draft-schema.ts`) produces a draft bundle. These calls map it to the result above. The TS ingest pipeline itself (`CcraIngestPlugin`, `/api/v1/ingest/...`) is not changed or called by this work.

| Adapter bundle                             | PR #3504 result                                                                                                                  |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `values[]`                                 | `observations[]` plus `evidence[]`                                                                                               |
| `values[].source {file, page, quote}`      | An `evidence[]` entry `{id, page, quote}`                                                                                        |
| `uncoveredFields`                          | `coverage.fields` rows with `not_found_in_scope`; a field only in `dropped[]` is `ambiguous`, one in neither list `not_searched` |
| `dropped[] {fieldId, page, quote, reason}` | `issues[]` with `fieldId`, `page`, `quote`; `reason` becomes `code`                                                              |
| `pageCount`                                | `coverage.documentPages`                                                                                                         |
| `ocrModel`, `extractionModel`              | `lineage`                                                                                                                        |
| `figures`                                  | Left out; no screen uses it                                                                                                      |

## What the 12 v0 fields can feed today

The prototype has 19 steps. The mock serves suggestions for all of them from fixtures, because the UI needs them. The v0 adapter can feed only some. The rest need new extraction or OEF data. This table is a reading of the field labels, not a tested mapping.

| Step               | Draft                           | Fed by v0 fields                     |
| ------------------ | ------------------------------- | ------------------------------------ |
| a1                 | Area description                | A1.1 boundary description            |
| a21                | Location and natural features   | A2.1a, A2.1b                         |
| a22                | Population                      | None (OEF data)                      |
| a23                | Socio-economic indicators       | None (OEF data)                      |
| a24                | Key sectors                     | A2.4a                                |
| a25                | Vulnerable groups               | A2.5a                                |
| b11                | Climate trends today            | None (OEF data)                      |
| b12                | Hazards today                   | B1.2a (descriptions only; no levels) |
| b21, b22           | Climate and hazards in 2050     | None                                 |
| c11                | Impact per hazard and group     | C1.1a                                |
| c12                | Impact per hazard and sector    | C1.2a                                |
| c13, c21, c22, c23 | Areas, and impacts in 2050      | None                                 |
| d1                 | Enabling and inhibiting factors | D1.1a, D1.2a                         |
| e1                 | Key risks                       | E1.1a                                |
| e2                 | Priority risks                  | None                                 |

A1.2a (data sources with year) feeds no step. It could inform document details and source coverage.

## Auth

Today the proxy issues a user-scoped token with the Climate Advisor helper, `issueClimateAdvisorUserToken` (`app/src/backend/climate-advisor-token.ts`), and sends it as `Authorization: Bearer`, with the city in `X-City-Id`. That token has no city in it, so the header is the only link between a request and a city. This is enough for the mock, which only checks that a Bearer token is present and trusts the header: the proxy checks access first, and the mock has no ingress.

The real CRVA service needs a CRVA token instead. The proxy sends it as `Authorization: Bearer`:

| Claim     | Value                                                                             |
| --------- | --------------------------------------------------------------------------------- |
| `aud`     | `crva`                                                                            |
| `sub`     | The CityCatalyst user id                                                          |
| `city_id` | The route city, after the proxy's access check                                    |
| `role`    | The user's role for that city (`ORG_ADMIN`, `PROJECT_ADMIN`, `COLLABORATOR`, ...) |
| `exp`     | Short expiry, a few minutes: the proxy issues one per request                     |

The service verifies the token's signature, `aud` and `exp`, and takes the city and role from it. It never trusts `X-City-Id`, which is mock only and transitional. The role lets the service enforce the City Manager and Draft-only rules itself, not only through the proxy.

This PR defines the token in the contract only. Who issues it and how the service verifies it (a shared key, or the Core identity route `api/v1/internal/ca/auth/identity` that `climate-advisor/service/app/utils/citycatalyst_auth.py` uses) comes with the real service.

## Known limits of the proxy

- The forwarded bearer is the Climate Advisor user token, and the city travels in `X-City-Id`. Until the CRVA token (see Auth) exists, `CRVA_API_URL` must point only at a trusted service.
- The 60 s upstream timeout also covers streamed response bodies, not only the first byte.
- `apiHandler` rejects non-admin writes for a frozen organisation before the feature-flag check runs, so such a write can return that error even with the flag off.

## Agreed with the front end

Tatiana's answers on PR #3514 (8 Dec):

- Ownership: David owns the contract, the mock, its tests and the real services; Tatiana owns the front end and the typed client. Contract changes are PRs to `crva/` with Tatiana as reviewer; she can open small fixture PRs. Her repository generates types from `crva/openapi.json` at a pinned commit. The contract moves to platform-contracts when drop 1 ships.
- Term `choices` and the read-back GETs stay.
- Team table (A1) is report content, saved as answers (`a1.team.*`). Share and invites belong to CityCatalyst. City data (population, boundary) comes from CityCatalyst directly.
- Chat citations use the Citation shape above, in a `citations` event after the text and before `done`. Not the concept note builder's evidence links: they have no `documentId` or page.
- Results and the dashboard are built in the front end from the city's own levels and risks. The back end keeps versions (Generate, `GET /versions`) and Ready to Report.

## Agreed with product

From the #gcom-crva thread (Magdalena, Maureen, Brian, 8-9 Dec), Brian and Magdalena's answers relayed by Tatiana on PR #3514 (10 Dec), Mirco on PR #3504 (9 Dec) and Stefania (9 Dec):

- A key risk has exactly one hazard. River and surface flooding on the same group are two key risks.
- Each D1 factor has its own level. A city lists at least 4 enabling and at least 4 inhibiting factors, and can list more. This is a completeness rule for Ready to Report, like the Core answers; saving the list does not check it.
- The MVP accepts only finished CRVAs as uploads (Brian and Magdalena, 9 Dec). A city may upload several to add historical data, and 50 documents per CRVA is enough (10 Dec).
- Uploads are PDF only in the MVP. No size limit is decided; the mock keeps 20 MB until one is.
- Clima chat is read-only (10 Dec): it does nothing the UI already does, including setting levels. CC-1414 plans no chat-driven actions.
- The A1 team table stays report content in the MVP. Making team rows CRVA members, so the table gives access, is for V2 of the prototype.
- CRVA ends at Ready to Report (Magdalena, 11 Dec). Submission to GCoM belongs to the Report module. `POST /crva/{id}/submit` became `POST /crva/{id}/ready-to-report`, and status `submitted` became `ready_to_report`.
- Field coverage (Mirco, PR #3504): `coverage.fields`, one row per requested field, with the four states above. #3504's checked-result example uses the same shape. Coverage stays separate from verification, so a found value keeps its citation even when part of it needs review.
- Sharing (Stefania, CC-1411 MVP proposal): the City Manager, or a City User with access to the app, shares one CRVA with a named person as view, comment, or comment and edit, and can withdraw it. Sharing gives no right to move stages or mark Ready to Report; those follow the role. It is one Share feature for all Plan products (GHGI, CRVA, CAP), built in the RBAC ticket that comes out of CC-1411. Expiry dates and access requests come after the MVP.
- Roles (roles and stages MVP doc; Magdalena, 11 Dec): only the City Manager deletes a CRVA (only in Draft) and marks it Ready to Report. The City Manager can create a CRVA, and so can a City User whom the City Manager gives edit access to the CRVA app. Until per-CRVA access exists (CC-1411), anyone with access to the city may create.

## Open questions

- A Climate Advisor capability for CRVA context, following the `internal/ca/capabilities/...` pattern: CC-1414, needed by 23 Feb: one thread per CRVA step (`/api/v1/chat/threads` takes `crvaId` and `step`, and a step's thread can be found again); no write access for Clima in the MVP; Clima reads only this CRVA's documents, only when `aiConsent` is true, plus OEF data. Read-only is confirmed (see above).
- When per-CRVA access lands: CityCatalyst grants access per city only, and the RBAC that adds sharing (see above) targets March. A smaller sharing slice before 26 Jan depends on the other workstreams' load (Milan, 9 Dec); until it lands, the front end ships Share as "Coming soon", which Milan confirmed is fine because first user testing does not need it. Meanwhile "a City User with edit access may create" is not enforced: the proxy lets anyone with access to the city create.
- Essential sources: since the MVP accepts only finished CRVAs, does the list of 13 essential sources (`GET /crva/{id}/source-coverage`) stay in the MVP?
- Taxonomy: Brian and Maureen are re-reviewing hazards, sectors and the rest, since the taxonomy changed. The mock's taxonomy fixture may change with it.
- Sector impacts (C1.2, C2.2): the contract has one level per cell and one sub-sector per column. The prototype's "Critical & Social Infrastructure" column has no taxonomy id (the fixture maps it to `energy`), and each of its cells asks two levels. Which sectors and sub-sectors are columns, and is one level per cell enough?
- Which CityCatalyst or Global API endpoint feeds the climate charts?
- Who issues the CRVA token (see Auth), and how the real service verifies it. Decided with the real service in CC-1422.
- Rating scales: the Guideline Requirements name separate probability, intensity, magnitude and degree scales, defined in the CRVA PRD. The contract has one six-step `levels` list, and calls probability `likelihood`.
- The field catalog (`GET /crva/fields`) comes from the prototype. The Guideline Requirements list more fields per screen (for example per-sector informal workforce and digital dependency, per-hazard scale and spatial distribution) and which inputs are Core; the catalog should follow that document, which also fills `requirement`.
