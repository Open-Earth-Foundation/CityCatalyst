# NativeInputCatalog

Shared contract between the CityCatalyst Core producers that register durable
city inputs and the Climate Advisor capabilities that read them
([CC-636](https://linear.app/openearth/issue/CC-636/implement-the-nativeinputcatalog-foundation-in-citycatalyst-core)).
The row schema and lifecycle are in `app/src/models/NativeInputCatalog.ts` and
`app/src/backend/NativeInputCatalogService.ts`.

## Role

`NativeInputCatalog` is a CityCatalyst Core lookup table. It stores pointers and
scope metadata so consumers can discover durable city inputs and generated
artifacts. The owning module remains the source of truth for the underlying data
and files.

The catalog does not copy module content, grant access, or expose S3
credentials. Access continues through CityCatalyst authentication and module
capability boundaries.

## Producers

Producers register, withdraw and supersede rows through the internal routes
under `/api/v1/internal/native-input-catalog`. Every call must send a non-empty
`X-Service-Name` and an `X-Service-Key` equal to `CC_SERVICE_API_KEY`.

| Producer | Catalog kinds | Code | Repair |
|---|---|---|---|
| GHGI | `inventory_source_file`, `inventory_import`, `inventory_ocr` | `GHGINativeInputCatalogService.ts` | Import status polling and the OCR cron retry a failed registration without rerunning extraction or OCR |
| Legacy HIAP | `hiap_ranking`, `hiap_selection`, `hiap_action_plan` | `hiap/HiapNativeInputCatalogService.ts` | `npm run hiap-catalog-backfill` or the manual Kubernetes Job; the `check-hiap-jobs` polling cron does not repair the catalog |
| HIAP-MEED | `hiap_meed_ranking`, `hiap_meed_output_plan` | `meed/MeedNativeInputCatalogService.ts` | Same backfill runner, which scans MEED rankings and output plans in bounded, resumable pages |
| Ingestion pool | `ingest_document`, `ingest_extract` | `ingest/IngestDocumentPoolService.ts` | See [generic file ingestion](../app/docs/GenericFileIngestionArchitecture.md) |
| CNB | `cnb_upload` (identity is the Climate Advisor `upload_id`) | `ingest/cnb-path-b.ts` (through the ingestion pool) | As above |

Failed, pending, incomplete or temporary results are never registered. Inventory
and city deletion withdraw the GHGI, HIAP and HIAP-MEED rows before the owning
records are removed; withdrawn rows stay for audit.

### Catalog vs file reads

Registration alone does not make a row readable. The generic Climate Advisor
`native-inputs/discover` and `/read` routes serve only the kinds in
`app/src/backend/agentic/native-input-catalog/registry.ts` (GHGI inventory, HIAP
ranking, selection and action plan, HIAP-MEED ranking and output plan).
`ingest_document`, `cnb_upload`, `inventory_source_file` and OCR rows are not
readable through them. Climate Advisor reads CNB files by `upload_id` through
`/api/v1/internal/ca/concept-note-uploads/{uploadId}/markdown` and `/structured`;
the Markdown route returns opaque object-key metadata (`X-Markdown-S3-Key`), not
a credential or signed URL. The pool's `markMarkdownReady` is not called when OCR
completes, so `markdown_ready` is not an OCR lifecycle signal. Document retention
(`app/src/backend/ingest/document-retention.ts`) exempts `pdf-ocr/` objects.

## Climate Advisor read capabilities (CC-1060)

The capability inputs, limits and size budgets are in
`app/src/backend/agentic/{hiap,hiap-meed}/registry.ts` and `context.ts`.

- Paged results carry `counts.total`, `counts.offset`, `counts.returned` and
  `truncated`. Callers read the next page with `offset` = `counts.offset` +
  `counts.returned`; a page is also cut by its byte budget, so `counts.returned`
  can be below `limit`.
- Without `scope`, `hiap.inventory.context` keeps its pre-CC-1060 output (the
  city selection, else the ranked fallback).
- A plan row's `labels.display_name` is the content-free name shown by
  discovery. Registration adds a missing name to an existing row, so rows
  registered before CC-1060 get one when `npm run hiap-catalog-backfill` is
  rerun. Run it per environment only with David's go-ahead.

## Catalog access at city and project (CC-1060 PR 2)

Product decision (Carlos, #hiap-squad, 2026-10-20; confirmed by David): catalog
rows are scoped to the city and its project, not owned by the user who created
them. Nothing is private to the creator.

`authorizeCatalogScope` in `NativeInputCatalogCapabilityService.ts`:

- Resolves the row's city (the row's `cityId`, or its inventory's city) and that
  city's project from the database, and fails closed when the row, the request
  and the database disagree.
- Calls `PermissionService.checkAccess` with `{ cityId, projectId }`. A user
  passes as an organization admin of the project's organization, a project admin
  of that exact project, a collaborator of that exact city, or a system admin. A
  project admin of a sibling project does not pass.
- Makes every inventory and year of that city and project readable. The chat
  inventory is the default context; another year is read by discovering with its
  `inventoryId`.
- Ignores the row `userId`. The request `userId` must still equal the session
  user, and the discovery cursor is bound to it.
- Never passes the inventory to `PermissionService`, so public inventories grant
  no catalog access. HIAP-MEED data must not be public or downloadable (legal
  constraint from Product); routes, UI and exports outside the catalog must
  enforce that policy themselves.
- Returns the same 404 (`capability_unavailable`) for unauthorized, withdrawn
  and nonexistent rows, and omits them from discovery.

Rows without a city or inventory use per-dimension project/organization checks;
rows with neither a project nor an organization fail closed. GHGI import rows keep the uploader as `userId`
for provenance only, so colleagues with access to the city and project can read
them (accepted in the PR 3321 review). New HIAP rows carry no `userId`; older
rows keep a stale creator `userId` until superseded, which authorization
ignores.

### Scope backfill

From `app/`, `npm run native-input-catalog-scope-backfill` fills a missing
`projectId` from the row's city (or its inventory's city) and writes nothing
else. Rows without a resolvable city are left alone. It is idempotent and needs
no migration. `CATALOG_SCOPE_BACKFILL_DRY_RUN` defaults to true; set it to
`false` to write. Run it per environment only with David's go-ahead. Old rows
work without it, because the access check derives the project from the city.
