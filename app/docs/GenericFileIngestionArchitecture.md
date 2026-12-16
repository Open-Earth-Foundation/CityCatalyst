# Generic File Ingestion Architecture

This document covers the shared ingest spine under `app/src/backend/ingest/`: which records a stored file produces, who owns them, how review, delete and reuse behave, and where each module leaves the spine. The code (`plugin.ts`, `types.ts`, `IngestRunner.ts`, `registry.ts`) is the reference for the stage order and the plugin interface.

Related: [NativeInputCatalog](../../docs/NativeInputCatalog.md) · [ConceptNoteBuilderArchitecture](../../docs/ConceptNoteBuilderArchitecture.md) · [CrvaIngestAdapter](./CrvaIngestAdapter.md)

## One-line intent

A stored file is a **city asset** when it was uploaded in a city's context; the person who uploaded it is the author, not the owner. Every imported value stays traceable to its source document, because GPC asks for transparency on data sources and methods.

## Durable source lifecycle

A PDF can be rejected, wait for review, or feed more than one module. In every one of those states it keeps a discoverable, access-controlled identity. Unapproved structured rows do not enter a module system of record (SoT).

| Record | What it is | When it exists | Catalog |
| --- | --- | --- | --- |
| **Source document** | Bytes in the document pool (`IngestDocument`). Content hash, city/org scope, uploader as audit | After a non-dry-run store. Remains if later review rejects the extract | **Path B**, as soon as the bytes are durable. Kind is `ingest_document` for generic pool uploads or `cnb_upload` for CNB. Readiness is recorded at registration |
| **OCR / Markdown** | OCR output associated with a source document | When its separate OCR pipeline completes; no structured module extract is implied | GHGI publishes a separate `pdf_ocr_job` identity. CNB readiness is not propagated after registration (see [CC and Climate Advisor](#cc-and-climate-advisor)) |
| **Module extract** | Canonical rows in that module's SoT (GHGI activities, …) | Only after taxonomy validation and Decide = commit | **Path A**, one `ingest_extract` per committed runner item (`sourceId = item.id`), pointing at the source content hash. Other producers use their own identities |

"Visible" below means visible to the readers named in [Document ownership](#document-ownership). A concept-note working attachment is visible to that note's collaborators, not to every city user, until someone marks it as a city document.

| Document state | Path B visible to those readers | Module SoT rows |
| --- | --- | --- |
| Stored, not yet reviewed | Yes | None |
| `awaiting_review` | Yes | None |
| Rejected (`unknown_format`, policy reject, user reject) | Yes. The file remains in its visibility class | None |
| Committed for one module | Yes | That module's Path A only |
| Dry-run | No catalog row | None |
| `withdrawn` | The row stays so values can name it. Availability is `withdrawn`. It is not offered for a new ingest | Imported values stay. They are removed only when the user confirms "delete including data" |
| `superseded` | The old row points at the replacement via `supersededById` | Unchanged. The user is asked whether to re-import |

## Document ownership

Product decision D7: the city owns documents uploaded in its context, and the user who uploaded a document is recorded as its **author**, not its owner. Inventories are team work and outlive individual users; if the user were the owner, documents would be orphaned when someone leaves, and cross-module reuse only works if the document belongs to the city.

| Case | Owner | Who can see it | Other modules and Clima |
| --- | --- | --- | --- |
| Inventory file (Excel, PDF) uploaded in GHGI | City | Users with access to the city | Yes |
| City document uploaded in CNB (action plan, report) | City | Users with access to the city | Yes |
| Working attachment of a concept note (draft, internal note) | City, visible only inside that concept note | Collaborators of that concept note | No, until a user marks it as a city document |
| Document not tied to a city (org or project) | Organization or project | Members with access to that org or project | Yes, inside that scope |

- `uploadedByUserId` stores the author. It is not an ACL. The pool records scope and uses the visibility values `city`, `run`, `org` or `project`; it does not invent a second scope model.
- Concept-note uploads are run-scoped (`visibility = run`) until `POST /api/v1/ingest/documents/{id}/promote` moves them to `city`. Promotion is an explicit user action.
- There is no city-admin role; `CityUser` is membership. Read and reuse require city access. Withdraw, replace and delete-including-data are allowed for a global admin, the author, or an org or project admin of the document's scope (`assertCanManageIngestDocument` in `access.ts`).
- There is no per-document ACL: city collaborators see city documents, and attachments stay on the concept note.
- Not yet implemented: documents record `coverageYears`, and the product requirement is that a value used for an inventory of a different year says so ("this value is from 2019, your inventory is 2022"). Neither the review summary nor Clima discloses the mismatch today.

## Review drafts

While an item is `awaiting_review`, the review draft lives on `IngestItem.reviewDraft`, not in memory, so approve after a restart commits the bundle the reviewer saw. The envelope (`IngestReviewDraftEnvelope` in `types.ts`) holds the plugin payload, `version`, `bundleDigest`, `sourceContentHash`, `targetBinding` (city and inventory), `expiresAt` (seven days) and the decision.

- Commit loads and hydrates the stored draft. It does not re-parse the file and does not accept a fresh in-memory bundle.
- Confirming the same version twice is a no-op success once the item is `completed`; the SoT is not written again.
- A confirm whose version, source hash, digest or target binding does not match, or that arrives after expiry, returns `stale_review_draft` and does not commit.
- Editors can resume a saved review. Only one person edits at a time. `IngestItem` stores the editor and lock time in `reviewLockedByUserId` and `reviewLockedAt`. GET and PATCH refresh the editor's lock. A public preview is read-only and leaves the lock unchanged. The lock expires after five minutes of inactivity and clears on completion.

## Delete, replace, and versioning

Product decision D9: deleting or replacing a document does not delete or change the inventory data imported from it, and the link between them is kept. After an import the inventory is often edited, so a cascade delete would destroy that work; re-importing a new version automatically would change emission values without review.

| Action | Document | Imported inventory data | What the user sees |
| --- | --- | --- | --- |
| Replace with a corrected version | Marked `superseded`, `supersededById` points at the new version | Not changed | "A newer version of the source is available. Re-import?" |
| Delete (default) | Marked `withdrawn`. Bytes kept for a retention period | Not changed | On the value's source info: "Source document withdrawn" |
| Delete including data (exception, for example a wrong file) | Marked `withdrawn` | Imported values removed, only after explicit confirmation, and recorded in version history | Confirmation that shows how many values will be removed |

A new ingest from a withdrawn or superseded document is refused (`document_withdrawn` / `document_superseded`). The Path B row stays, marked `withdrawn` or `superseded`, so a value can still name its source.

- **Retention.** `purgeWithdrawnDocumentBytes` uses `INGEST_WITHDRAWN_DOCUMENT_DAYS` (default 365). It runs only with `GDPR_RETENTION_ENABLED=true`; `GDPR_RETENTION_DRY_RUN=true` logs without purging. It clears pool/item bytes and non-`pdf-ocr/` S3 objects; `pdf-ocr/` objects are exempt. Catalog rows remain. See `document-retention.ts` and `app/src/util/gdpr/retention-config.ts`.
- **Data-delete boundary.** `DELETE /api/v1/ingest/documents/{id}` with `{ "deleteImportedData": true }` withdraws all module extracts and removes inventory values sourced only from that document, with their activities and gases, recording the deletion in version history. Values shared with another source are refused with `ambiguous_imported_data`.

## Cross-module reuse

One zip is never dispatched to several plugins. Reuse is explicit: `POST /api/v1/modules/{module}/ingest/from-document/{documentId}`.

- No new multipart body and no new Path B row. The runner resolves the pool object, skips store, and runs optional matching before coarse detect. The target module needs a registered plugin; withdrawn, superseded or unavailable documents are refused.
- The document must be a city document, or an org/project document inside that scope. A concept-note working attachment is refused until a user marks it as a city document.
- The caller needs access to the document and permission to write to the destination. An explicit target replaces the source scope. All supplied IDs must belong to the same hierarchy. With no target, the job uses the document's scope.
- The committing module owns the conversion. A CAP stored as a city document in CNB can later be ingested by GHGI. GHGI’s plugin writes GHGI rows and GHGI’s Path A pointer.
- Reuse still requires a format supported by the destination plugin. A CNB PDF cannot pass the GHGI format check.

## CC and Climate Advisor

Concept-note uploads keep the Climate Advisor identity and use a separate Path B integration (`cnb-path-b.ts`), outside the runner.

| Record | Authoritative owner | Identity |
| --- | --- | --- |
| `concept_note_uploads` row, immutable `upload_id`, run binding, authenticated read of that upload | **Climate Advisor** | `upload_id` |
| Bytes, OCR job, S3 objects (`pdf-ocr/sources/concept_note_upload/{upload_id}/…` and the result key) | **CityCatalyst** | OCR job id, content hash. `sourceType = concept_note_upload`, `sourceId = upload_id` |
| Path B catalog pointer for that file | **CityCatalyst** | `kind = cnb_upload`. `sourceId` is the CA `upload_id`, not a new ingest id |
| Chapter text and other CNB product rows | **Climate Advisor** workflow, after user confirm | Outside the ingest spine; no Path A row |

Climate Advisor never receives S3 keys and does not own the files. CityCatalyst does not keep a second CNB upload record: `IngestJob` / `IngestItem` may reference `upload_id`, but never mint a replacement id, and agent and UI reads of a concept-note file use the authenticated `upload_id` path.

- A later upload of the same bytes reuses an unwithdrawn pool row only within the same city/project/organization scope. Reuse keeps the existing visibility, so requesting `run` does not demote a promoted row. The new catalog row still uses its own `upload_id`, and the pool row's `catalogId` is set only when it is empty, so a second catalog row does not replace the first link.
- `markdownReady` is stored at registration: false for a PDF, true for Markdown. Finishing OCR does not update it; `markMarkdownReady` exists on the pool but has no production caller.

Order and failure handling in `app/src/app/api/v1/concept-notes/[runId]/uploads/route.ts`:

| Step | On failure |
| --- | --- |
| 1. Create the upload in Climate Advisor with the `upload_id` (a new UUID, or the persisted id of an initial upload being replayed) | A CA rejection is forwarded unchanged. An invalid CA response marks the CA upload `failed` (`ca_upload_response_invalid`) and returns 502. An idempotent create that finds a failed row re-queues it |
| 2. Store the PDF and enqueue OCR, or register the Markdown | The CA upload is marked `failed` (`source_storage_failed`, `ocr_enqueue_failed` or `markdown_registration_failed`); 503. A replay that finds a failed OCR job retries it |
| 3. Store on the pool and publish Path B (`visibility = run`) | The CA upload is marked `failed` (`path_b_registration_failed`); 503. A retry with the same `upload_id` reuses the existing catalog row |

## Module interactions

Modules share `IngestDocument` and `NativeInputCatalog` and keep their own systems of record. Generic uploads publish `ingest_document` at durable store; CNB publishes `cnb_upload` under its CA upload id. The runner publishes `ingest_extract` after commit, once per item. The default plugin factory (`registry.ts`) registers `ghgi` and `test` only.

### Greenhouse gas inventory

`GhgiIngestPlugin` is the registered runner plugin. It accepts eCRF (including CIRIS with an eCRF sheet), near-eCRF and NICCDIES, commits through `InventoryImportService.importECRFData`, and tags new `InventoryValue` rows with `sourceDocumentId`. Core then publishes Path A `ingest_extract`.

The wizard and the runner differ. Wizard eCRF and near-eCRF approval, and Chile bulk, commit through `ingestGhgiBuffer`, but the wizard's `/import` upload still stores `ImportedInventoryFile` and waits for approval. A non-dry-run PDF submitted to the runner is stored and published as Path B first, then Core rejects it with `unsupported_extension` before calling the GHGI plugin. Dry-run skips the pool and both catalog publications.

```mermaid
sequenceDiagram
  actor Caller
  participant Runner as Ingest runner
  participant Pool as IngestDocument
  participant Cat as NativeInputCatalog
  participant Plugin as GhgiIngestPlugin
  participant SoT as InventoryValue

  Caller->>Runner: Enqueue ghgi item
  Runner->>Pool: Store bytes
  Runner->>Cat: Path B kind ingest_document
  Runner->>Plugin: detect, adapt, validate
  alt Supported structured format passes validation and approval policy
    Plugin->>SoT: importECRFData
    Runner->>Cat: Path A kind ingest_extract
  else Structured format fails detection or validation
    Plugin-->>Runner: reject
    Note over Pool,Cat: Path B remains. No inventory rows.
  end
```

### Climate risk

`CcraIngestPlugin` implements the plugin contract for a CRVA PDF, but `createIngestPlugin` does not return it, so generic HTTP enqueue cannot select `ccra`; direct callers must supply the plugin. Its policy is `review` and `commit` throws, because there is no CRVA system of record. See [CrvaIngestAdapter](./CrvaIngestAdapter.md).

### Concept notes

CNB uses `cnb-path-b.ts` outside the runner (see [CC and Climate Advisor](#cc-and-climate-advisor)). Chapters remain in the Climate Advisor workflow; this integration creates no Path A extract.

### Where each module stops

```mermaid
flowchart LR
  s1["1 Receive"] --> s2["2 Store"]
  s2 --> s3["3 Path B"]
  s3 --> s4["4 Detect"]
  s4 --> s5["5 Adapt"]
  s5 --> s6["6 Validate"]
  s6 --> s7["7 Decide"]
  s7 --> s8["8 Commit SoT"]
  s8 --> s9["9 Path A"]

  cnbStop["Concept notes stop at 3"] -.-> s3
  crvaStop["Climate risk plugin stops at 7 (not registered)"] -.-> s7
  ghgiStop["GHGI eCRF can reach 9"] -.-> s9
```

HIAP and MEED catalog rows (`hiap_ranking`, `hiap_meed_artifact` and related kinds) are lookup pointers. They are not files in this pool and do not use the runner.
