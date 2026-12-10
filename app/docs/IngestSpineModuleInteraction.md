# How modules interact with the ingest spine

Companion to [GenericFileIngestionArchitecture.md](./GenericFileIngestionArchitecture.md).

The spine is the shared document pool (`IngestDocument`) and the catalog (`NativeInputCatalog`). Modules do not share a system of record. Each module enters through its own door, and Core publishes catalog rows at two moments:

- **Path B** when the file bytes are durable. A document-oriented row for the file (CNB uses its upload identity).
- **Path A** when that module commits its own rows. An extract row for the committed ingest item, owned by that module.

```mermaid
flowchart LR
  subgraph doors [Module doors]
    cnbDoor["Concept-note upload"]
    ghgiDoor["GHGI runner"]
    fromDoc["From existing document"]
    ccraDoor["CRVA plugin"]
  end

  subgraph spine [Ingest spine]
    pool["IngestDocument<br/>bytes, hash, visibility"]
    pathB["Path B catalog row"]
    runner["Stage runner<br/>IngestJob / IngestItem"]
    pathA["Path A catalog row"]
  end

  subgraph records [What stays outside the pool]
    ca["Climate Advisor<br/>upload id and chapters"]
    inventory["InventoryValue"]
    review["Review draft only"]
  end

  cnbDoor --> pool
  pool --> pathB
  ghgiDoor --> runner
  fromDoc --> runner
  ccraDoor --> runner
  runner --> pool
  runner --> pathA
  pathB --> ca
  pathA --> inventory
  runner --> review
```

Visibility on the pool row is `city`, `run`, `org`, or `project`. A concept-note working file is `run` until `POST /api/v1/ingest/documents/{id}/promote` sets it to `city`.

## Concept notes

Concept notes do not enter the runner. `POST /api/v1/concept-notes/{runId}/uploads` writes the pool after Climate Advisor has accepted the upload id.

```mermaid
sequenceDiagram
  actor User
  participant CC as CityCatalyst upload route
  participant CA as Climate Advisor
  participant Pool as IngestDocument
  participant Cat as NativeInputCatalog

  User->>CC: POST /concept-notes/{runId}/uploads
  CC->>CA: Create upload
  CA-->>CC: upload_id accepted
  CC->>CC: Store PDF bytes in S3
  CC->>Pool: store bytes, visibility run
  CC->>Cat: Path B kind cnb_upload
  Note over Cat: sourceId is the CA upload_id<br/>owningModule cnb
  CC->>CA: OCR or markdown handoff
  Note over Pool,CA: Chapter text stays in Climate Advisor.<br/>No Path A row.
```

A later upload of the same bytes reuses an unwithdrawn pool row only within the same city/project/organization scope. Reuse preserves existing visibility; requesting `run` does not demote a previously promoted row. The new catalog row still uses its own `upload_id`. `catalogId` on the pool row is set only when it is empty, so a second catalog row does not replace the first link.

`markdownReady` is stored with the file at registration. For a PDF that flag is false. Finishing OCR does not update it.

## Greenhouse gas inventory

`GhgiIngestPlugin` is the registered runner plugin (`createIngestPlugin("ghgi")`). It accepts eCRF (including CIRIS with an eCRF sheet), near-eCRF, and NICCDIES, commits through `InventoryImportService.importECRFData`, and tags new `InventoryValue` rows with `sourceDocumentId`. Core then publishes Path A `ingest_extract`.

Wizard eCRF and near-eCRF approval, and Chile bulk, commit through `ingestGhgiBuffer`. The `/import` upload still stores `ImportedInventoryFile` and waits for approval. A non-dry-run PDF submitted to the runner stores Path B, then Core rejects it with `unsupported_extension` before calling the GHGI plugin. Dry-run skips the pool and both catalog publications.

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
  else other format
    Plugin-->>Runner: reject
    Note over Pool,Cat: Path B remains. No inventory rows.
  end
```

## Climate risk

`CcraIngestPlugin` implements the plugin contract for a CRVA PDF. `approvalPolicy` is `review`. `commit` throws because there is no CRVA system of record. `createIngestPlugin` does not return this plugin, so a runner job cannot select `ccra` yet.

```mermaid
flowchart TD
  pdf["CRVA PDF"] --> detect["detect: PDF only, 20 MiB"]
  detect --> draft["parse and adapt to a review draft"]
  draft --> hold["awaiting_review"]
  hold --> stop["commit throws"]
  stop --> none["No Path A row"]
```

## Second module, same file

`POST /api/v1/modules/{module}/ingest/from-document/{documentId}` does not upload bytes again and does not publish another Path B row. The runner skips store and Path B, then runs optional matching before coarse detect. Reuse also refuses withdrawn, superseded, or unavailable documents and requires document access and a registered module plugin. The committing module adds its own Path A row.

```mermaid
flowchart TD
  doc["Existing IngestDocument"] --> vis{Visibility}
  vis -->|run| refuse["Refused until promote"]
  vis -->|city, org, or project| reuse["from-document"]
  reuse --> detect["Coarse detect, then the module plugin"]
  detect --> commit["Module commit"]
  commit --> pathA["New Path A row<br/>same content hash"]
  pathB["Original Path B row"] --- doc
```

Withdraw retains the catalog row with withdrawn availability and keeps imported values; callers can opt into withdrawing module extracts. `DELETE` with `{ "deleteImportedData": true }` withdraws the document and all module extracts, removes inventory values sourced only from that document (and their activities/gases), and records version history. It rejects accumulated values shared with another source document (`ambiguous_imported_data`). A `run` attachment is not offered to another module until promote.

## Where each module stops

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

HIAP and MEED catalog rows (`hiap_ranking`, `hiap_meed_artifact`, and the related kinds) are lookup pointers. They are not files in this pool and they do not use the runner.
