# CC PDF Extractor Service architecture

## What we are building

The **CC PDF Extractor Service** is a TypeScript backend inside CityCatalyst (CC). It reads a PDF that CC already stores, runs a versioned adapter for the requested data, and saves observations with evidence a caller can check against the original. The first release uses the greenhouse gas inventory (GHGI) adapter. The existing app process runs one background job at a time.

The service starts when an authorized caller submits a document reference. It finishes when it has saved the checked result and made it available to the caller. CC Core owns uploads, original file storage, duplicate handling and access. Each consuming module owns mapping observations into its records, review screens, approval and opening the PDF at the cited passage. Clima can later use the same source and result references through CC.

### Backend inputs and outputs

| When | What crosses the service boundary | Example payload |
| --- | --- | --- |
| A module submits a request | It sends the source `documentId` and version, the requesting module and destination, the categories to extract, the search scope and relevant context. A submission key allows safe retries. | [GHGI request](#extraction-request-payload) |
| The service accepts the request | It returns `202 Accepted` with the source reference and a list of queued jobs. Each job has a `runId`, its categories and the selected adapter version. | [Accepted response](#accepted-response-payload) |
| A caller checks the run | It supplies the `runId`. When the job completes, the status response includes a `resultRef` for the saved result and a summary of any review needs. | [Completed run](#completed-run-payload) |
| A caller retrieves the result | The checked result links each observation to its printed value, stable `observationId`, page and supporting quote or region. It includes verification outcomes, any supported conversions, coverage and unresolved issues. The source version and adapter version identify how the result was produced. | [Checked result with evidence](#checked-result-payload) |

**Design status.** This document proposes the backend and its integration with existing CC routes. The deployment and routing decisions date from 3 December 2026. The examples use proposed API names, schema versions, field IDs and values. The descriptions of existing behavior use the architecture PR, the extractor prototype and a CityCatalyst `develop` snapshot. The review also covered the CNB source tools, ingestion documentation, plugin registry, CRVA plugin and Clima catalog tools on `develop`. [Architecture PR #3474](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3474/changes) · [extractor prototype PR #3463](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3463) · [CityCatalyst `develop` snapshot](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/68619c154a79b0d99487c3b765aad2b6f384deed)

## Production service contract

**One PDF, one shared document ID within its access scope.** Core supplies the authorized source reference. The module chooses the data it needs. A feature flag at the module’s PDF extraction entry point controls when it uses the service.

For example, a city uploads its climate plan through GHGI. GHGI requests emissions from `doc-123` with the GHGI adapter. Later, the climate risk and vulnerability assessment (CRVA) module requests flood risks from `doc-123` with a different adapter. Clima can ask to reread page 89 using the same ID. Each extraction gets its own `runId`. Its result records the shared document ID, source version and adapter version, so a reviewer can trace each value to the file and the run that produced it. A simple page lookup can read existing evidence directly.

| Action | Who starts it and what they send | What happens next |
| --- | --- | --- |
| Start an extraction | The module sends the shared `documentId`, source version, requested data categories, destination and relevant context to the CC PDF Extractor Service. | The service checks access through Core, queues the work and returns a `runId` and adapter version for each extraction. |
| Check progress or open the result | The module or Clima sends the `runId`. | CC checks access to the source and destination, then returns the status. When the result is ready, the caller can open it, inspect unresolved issues and trace each value to its source, checks and conversions. |
| Prepare a draft for review | CC automatically delivers the saved result to the requesting module. | GHGI, for example, presents proposed inventory rows with links to the PDF. A reviewer selects which rows to approve. CC tracks delivery so an interruption can be retried. |
| Reread part of the document | The module or Clima specifies the shared `documentId`, source version, fields or pages, and any earlier result or draft. | CC starts a linked extraction for those fields or pages. The module reviews any proposed change to approved data. |
| Retry a failed job | The module supplies the failed `runId`. | CC records a new attempt linked to that job, using the same source and extraction settings. |

The target is one stored original per distinct PDF within its access scope. Core decides when an upload reuses an existing document. Current module upload paths differ, so this design does not assume that every upload already produces a single S3 object. The extractor reads the source through Core. Any provider working copy is temporary. An authorized external caller such as Climate Advisor uses the same CC document reference and access checks.

```mermaid
flowchart TD
    U["Module · Upload or select a PDF"] --> I["CC Core · Store or resolve the original and check access"]
    I -->|"documentId and source version"| M["Module · Add categories, destination and context"]
    M -->|"Submit extraction request"| R
    subgraph X["CC PDF Extractor Service"]
        R["Check access through Core and select adapter"] --> J["Queue run and return runId"]
        J --> E["Extract observations and save evidence"]
        E --> V["Verify evidence, then normalize accepted values"]
        V --> O["Save result with documentId, version and runId"]
    end
    O --> D["Module · Review and approve"]
    O --> C["Clima · Read evidence with permission"]
```

### Build order

| Implementation stage | What should work |
| --- | --- |
| First backend release · GHGI adapter | Use the backend API to submit an authorized GHGI document reference. Retrieve the run and its checked result. For a sample observation, verify that its stable ID, source version, page and evidence identify the reported value. Start with one background job at a time and one extraction pass per job. |
| Quality evaluation alongside development | Exercise the same extraction runner with [three run configurations](#three-run-configurations). David's exact table prompt is the first comparison. Benchmark output goes to an isolated test inventory. |
| Later GHGI product integration | Connect the saved result to GHGI review. When a reviewer approves a row, GHGI retains its observation references. From the saved row, the reviewer can open the supporting passage in the original PDF. |
| Additional modules and Clima | Use a population adapter to extract a number from a sentence. Let Clima look up evidence or ask CC to check particular pages again. Connect CRVA and CNB when their owners define how to review and save results. |
| Higher workload | Add caching, targeted automatic repair or independently scaled workers when measurements warrant each change. |

For implementation, start with [production submission](#submit-a-production-job), [the adapter contract](#production-adapter-contract), and [the artifacts retained at each step](#find-the-first-stage-where-a-row-was-lost).

## 1. Ownership and routing

GHGI already separates file upload from PDF extraction. Uploading a PDF saves the source and leaves the import pending extraction. The proposed routing decision happens when the user starts extraction at GHGI’s PDF-only `/extract` endpoint. Other modules can submit their own requests to the same extractor using a Core document reference. [GHGI upload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/route.ts#L570-L605) · [Current PDF endpoint](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/%5BimportedFileId%5D/extract/route.ts#L82-L110)

```mermaid
flowchart TD
    A["GHGI · Existing import flow"] -->|"Structured eCRF"| B["GHGI · Existing structured parser"]
    A -->|"PDF"| C["CC Core · Store original PDF"]
    C --> D{"GHGI /extract · Use the new extractor for this PDF?"}
    D -->|"Flag off or PDF ineligible"| E["Existing PDF OCR and inventory extraction"]
    D -->|"Flag on and PDF eligible"| F["GHGI · Resolve documentId and submit request"]
    F --> G["CC PDF Extractor Service"]
    E --> H["GHGI · Review proposed inventory rows"]
    G --> H
```

| Component | Responsibility |
| --- | --- |
| **CC Core** (shared backend) | Owns file upload, original storage, document identity, access and duplicate-file handling. It provides the authorized document reference used by modules and Clima. |
| **CC PDF Extractor Service** (`app/src/backend/pdf-extraction/`, proposed) | Records runs and their results, runs the selected adapter, calls the model provider, checks the evidence and converts supported values. The provider uses temporary working copies during a job. |
| **CC module** (for example, GHGI or CRVA) | Converts observations into the module’s record format, applies its business rules, presents the draft for review and saves approved changes where a record store exists. |
| **Climate Advisor** | Hosts the Clima conversation and manages the CNB chapter-drafting workflow. |

### What a module review draft is

A **review draft** contains proposed changes and the evidence a person needs to check them. For a GHGI import, the module turns the extraction result into proposed inventory rows. The reviewer chooses which rows to approve. GHGI writes those rows to the inventory. Connect the CC PDF Extractor Service to that review flow. The structured ingestion runner already shows how CC versions and approves drafts. Section 6 explains the extra check needed before replacing an approved value. [Existing review and approval flow](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestRunner.ts#L674)

### Fit with the current implementation

| Area | Verified in the repository | Proposed integration |
| --- | --- | --- |
| Shared source documents | Core’s document pool can reuse an active document by content hash and city, project and organization scope. It supports an S3 key and stored file content. CC has an access-checked route to reuse a pooled document by ID. [Document pool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/ingest/IngestDocumentPoolService.ts#L109-L149) · [Reuse by ID](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/modules/%5Bmodule%5D/ingest/from-document/%5BdocumentId%5D/route.ts#L71-L97) | Pass Core’s document reference to the extractor. Each module keeps its own import, assessment or run ID for its workflow. |
| GHGI structured imports | The registered GHGI runner handles eCRF and near-eCRF. It rejects PDF as an unknown format. [GHGI runner contract](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/docs/IngestSpineModuleInteraction.md#L73) | Keep the structured parser, routes and approval flow as they are. GHGI chooses the PDF extraction route only for PDF imports. |
| GHGI PDF imports | The upload saves the PDF in S3 and its S3 key on an `ImportedInventoryFile` database record. The PDF-only `/extract` route queues the existing optical character recognition (OCR) job. The PDF review and approval flow already writes inventory rows. [PDF extraction entry point](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/%5BimportedFileId%5D/extract/route.ts#L82) · [Inventory approval flow](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/approve/route.ts#L354) | Select the pipeline in `/extract`. For agentic extraction, resolve or link the existing import to a Core `documentId` using the file already in S3. Keep the import ID for the GHGI screen and review flow. Reuse the PDF review and approval code where its rules fit. Add a separate operation for correcting individual rows. |
| PDF background processing | Kubernetes calls an authenticated route in `cc-web`. That route claims leased jobs, runs OCR and GHGI extraction, and processes CNB delivery. `PdfOcrJob` has OCR output, attempt, lease and delivery fields. [Production timer definition](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/k8s/prod/cc-prod-process-pdf-ocr-jobs.yml#L7) · [OCR job processor](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/PdfOcrService.ts#L785) · [OCR job model](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/PdfOcrJob.ts#L29) | Use the same timer-to-app pattern. Give the agentic pipeline a small, authenticated scheduled route and its own durable job record in CC's database. Reuse applicable lease and retry patterns. This keeps agentic provider state and review handoff separate from legacy OCR and CNB delivery. |
| CRVA | `CcraIngestPlugin` has a draft shape and evidence checks. The registry does not register it, and its `commit` path throws because there is no CRVA system of record. [Plugin registry](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/registry.ts#L7) · [CRVA draft-only plugin](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/plugins/CcraIngestPlugin.ts#L150) | Prove multi-category extraction and review against the prototype in draft mode. Enable approved CRVA writes only after a CRVA owner defines the record store, permissions and write contract. |
| Clima | Climate Advisor uses CC Core’s catalog to find and read data according to its permissions. CNB already has a tool for asking questions about sources in a particular CNB run. [Clima catalog tools](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/native_input_catalog_tools.py#L265) · [CNB source tool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/concept_note_source_tools.py#L37) | Reuse authorization and catalog discovery. Let Clima read selected pages and look up evidence for a value. Give it a separate permission to request a correction draft. |
| CNB | CC stores and prepares source files. Climate Advisor owns run inputs and chapter evidence. [CNB integration](#7-concept-note-builder-integration) | Preserve CNB's evidence and chapter workflow. Add shared typed extraction only for a concrete field set. |
| FastCap | The current PDF flow and destination contract are still unconfirmed. | Defer routing changes until the owning implementation, accepted fields and review rules are verified. |

The agentic flag is off by default. Evaluate it when an eligible PDF extraction is first queued, starting with the GHGI PDF-only endpoint. Persist the chosen route on the import so it determines processing, status, and review for that import. Turning the flag off directs new PDFs to the existing PDF route. In-flight imports finish on their recorded route. An agentic failure is visible in the module and offers a retry on the same route. Structured files continue to use their existing parser and approval flow.

### First app deployment

```mermaid
flowchart LR
    A["CC app · GHGI PDF endpoint"] -->|"Queue and return 202"| Q[("CC DB · Agentic PDF jobs")]
    T["Kubernetes · Timer"] --> S["CC app · Claim one extraction job"]
    Q --> S
    S --> H["CC PDF Extractor Service · Advance one job"]
    H -->|"Save checked observations"| O[("CC DB · Extraction result")]
    O --> M["CC module · Create review draft"]
```

Store jobs in PostgreSQL. Across all running copies of the app, allow one active extraction job in the pilot. A job waiting for the model provider still counts as active. When an app process claims the job, the database grants it a **lease**, a time-limited right to work on that job. The process renews the lease while it works. If it stops, the next process resumes the provider run using its saved ID.

If the provider request timed out before CC saved the run ID, use the recorded submission key to check whether the provider started it. If the provider cannot tell, flag the job for investigation. Give agentic jobs their own authenticated scheduled route and time limit. Each call performs a limited amount of work and returns. The existing OCR timer prevents overlapping calls and limits each request to 585 seconds. Increase the interval between provider status checks while a job is pending. A provider completion notification can trigger the same handler earlier. [Production OCR timer](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/k8s/prod/cc-prod-process-pdf-ocr-jobs.yml#L7)

### Later scaling

```mermaid
flowchart LR
    A["CC web app · Queue jobs and serve review"] --> Q[("CC DB · Durable job state")]
    Q --> W["CC worker deployment · 1 to N replicas"]
    W --> H["Same TypeScript job handler"]
    H --> R[("CC DB · Results and review handoff")]
    R --> A
```

Write the job handler so either the app’s scheduled route or a separate worker can call it. Move the handler to a worker deployment if jobs regularly wait too long or extraction uses too much of the web app’s capacity. At that point, the workers claim jobs from the same queue and the app timer stops claiming new jobs. Leases protect active jobs. Repeating a save must return the existing result or draft. Scale workers and web servers independently, within provider and cost limits. Modules and Clima continue to use the same APIs.

## 2. Adapters and execution

### Proposed repository layout

The existing GHGI PDF pipeline uses three TypeScript files directly under `app/src/backend/`. The proposed `pdf-extraction/` folder sits beside them and contains the CC PDF Extractor Service. The pilot adds the GHGI adapter first. The population and CRVA folders show where later adapters would live. [Existing OCR coordinator](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/PdfOcrService.ts#L662-L726) · [Mistral OCR](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/MistralOcrService.ts#L243) · [GHGI row extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/InventoryExtractionService.ts#L683)

```text
CityCatalyst/
└── app/
    ├── src/backend/
    │   ├── PdfOcrService.ts             # Existing · Coordinates OCR jobs and GHGI extraction
    │   ├── MistralOcrService.ts         # Existing · Converts PDFs to Markdown
    │   ├── InventoryExtractionService.ts # Existing · Extracts GHGI rows from document content
    │   └── pdf-extraction/              # Proposed · CC PDF Extractor Service
    │       ├── service.ts                   # Submit a job, read status and retrieve its result
    │       ├── registry.ts                  # Match request metadata to a versioned adapter
    │       ├── runner.ts                    # Run each stage and record its output
    │       ├── contracts.ts                 # Shared job, observation, evidence and result types
    │       ├── store.ts                     # Persist job state and stage artifact references
    │       ├── verify-evidence.ts           # Check claims against source pages and regions
    │       ├── normalize.ts                 # Parse printed numbers and convert supported units
    │       ├── providers/
    │       │   └── openai-agents.ts         # Submit and resume hosted agent runs
    │       └── adapters/
    │           ├── ghgi-inventory/
    │           │   ├── adapter.json         # Routing, versions and resource references
    │           │   ├── prompt.md            # Primary extraction instructions
    │           │   ├── output.schema.json   # Printed observations and required evidence
    │           │   ├── prompts/
    │           │   │   └── notation-keys.md # Optional instructions selected by the manifest
    │           │   └── checks.ts            # GHGI-specific checks such as comparable totals
    │           ├── population/              # Reuses shared checks
    │           │   ├── adapter.json
    │           │   ├── prompt.md
    │           │   └── output.schema.json
    │           └── crva-risk/               # Later adapter for risk assessment fields
    ├── scripts/pdf-benchmark/
    │   └── profiles/
    │       ├── david-table.json
    │       ├── equivalent-json.json
    │       └── production.json          # References the same adapter used by the app
    └── tests/pdf-extraction/            # Service tests and adapter fixtures
```

Edit an adapter's `prompt.md` to change its instructions and `output.schema.json` to change the fields it returns. Keep an adapter-owned taxonomy beside its schema. When CC already maintains the taxonomy, reference the canonical resource from `adapter.json`, as GHGI can do with `app/src/util/GHGI/data/gpc-reference-table.json`. Module mapping and approval stay with the owning module. Clima's conversation tools stay in `climate-advisor/service/app/tools/`.

```mermaid
flowchart LR
    A["CC module · Choose target fields and case context"] --> B["CC app · Send authorized job request"]
    B --> C["CC PDF Extractor Service · Load the selected adapter version"]
    C --> D["Model provider · Read source and return candidates"]
    D --> E["CC PDF Extractor Service · Verify source and normalize"]
    E --> F["CC module · Check module rules and prepare a draft"]
```

An adapter describes **what to extract**. The same PDF can contain both population figures and climate risks. Two modules can use the same adapter when they need the same fields and evidence. In the CRVA prototype, users can select several categories for one file. CC can run the corresponding adapters and reuse the prepared pages. Confirm FastCap’s upload flow and required fields before connecting it.

Store each adapter and its version in the CC PDF Extractor Service. The module describes the data it needs and supplies relevant details, such as city and year. The registry selects a specific adapter version and records it with the job. Module owners maintain field definitions and examples. They also define how a checked observation becomes an approved module record.

Keep the job handler, adapters, model calls and evidence checks in the extraction package. Use CC’s existing APIs for storage and permissions. Keep the code that creates GHGI inventory rows alongside GHGI review and approval. CRVA and CNB can then use the same extractor with their own review processes.

| Resource | Purpose |
| --- | --- |
| Taxonomy | The agreed field names, IDs, categories and definitions. For example, GHGI uses the Global Protocol for Community-Scale Greenhouse Gas Inventories (GPC). Give the model the relevant entries and record which version it received. |
| Output contract | Describes the reply and how CC reads it. Production contracts are versioned JSON Schemas stored as data. Use the same schema to describe and validate the response. Use TypeScript and Zod for the stable CC job and result envelopes. The benchmark also accepts David's original text table through its existing parser. |
| Prompt | Instructions for the model. They describe what to look for, how to distinguish reporting periods or boundaries, and how to cite the source of a proposed value or classification. |
| Rules | Deterministic source, consistency, parsing and unit rules. Code runs them in the CC PDF Extractor Service. Module-specific import policy and database validation run in the calling module. |

### Production adapter contract

Each production adapter defines the request it handles, the context it accepts, its main prompt and the schema for its response. It can also specify additional instructions in a fixed order, a taxonomy, domain checks and unit conversions. CC checks response format and evidence for every production adapter. A population adapter can read a sentence without needing a taxonomy or a conversion rule.

Example production bundle. The routing metadata selects this adapter for a GHGI inventory request. Resource names are illustrative.

```json
{
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "matches": [{ "module": "ghgi", "category": "inventory_emissions" }],
  "contextSchema": "ghgi-inventory-context@1",
  "profile": "ghgi.source_observations@1",
  "prompt": "ghgi-pdf-reader@3",
  "additionalPrompts": ["reported-notation-keys@1"],
  "taxonomies": ["gpc-1.1"],
  "output": { "format": "json", "schema": "ghgi-observations@1", "parser": "source-observations@1" },
  "rules": "ghgi-source-and-normalization@2"
}
```

Start the model request with the shared instructions. Add the adapter’s main prompt and any additional instructions in their declared order, followed by the labelled taxonomy and job context. Identify the PDF as the source to read. Save the assembled request or the exact inputs and versions needed to rebuild it. Publish a new bundle version when a prompt fragment or taxonomy changes.

**Typed schemas.** Keep one versioned JSON Schema for each response format. Use it to describe the expected output and to validate the JSON received from the provider. For adapters used by TypeScript conversion or module code, generate the TypeScript type from that schema during the build. Treat the raw response as `unknown` until it passes validation.

Give the common job, evidence and result records their own shared types. An adapter using the common observation format can reuse both the type and its validator. When registering an adapter, check which schema features the provider supports. CC always validates the returned data against the full schema.

**Use a short prompt with a small output schema in production.** The prompt states the task. The schema describes what CC needs back. For example, a population adapter can ask for the reported population of a place and year. Its response contains observations with the printed value, relevant place and year, and evidence such as a physical page and a quote or region. A single sentence can supply them all. Allow an empty observations list when nothing is found, and allow unknown contextual fields or classifications. The schema checks format. CC checks source support separately.

### How to add an adapter

Keep the adapter manifest (its configuration file), prompt, taxonomy reference, output schema and test examples together in the CC repository. Adapters can share rules and schemas. Initially, load these resources when CC builds or starts, and release changes with the app. If the team later needs updates between releases, an editor can publish resources in the same format.

| Change requested by a module owner | Work required |
| --- | --- |
| Try new wording, more examples or a longer prompt | Add a prompt resource and a profile version that selects it. Declare any extra context inputs. Keep other resources pinned. |
| Add a field or an adapter that uses existing observation types | Update the schema and any taxonomy, select existing parsers and rules, and add a test example. For population, reuse the common format for place, year, count and page citation. A module can inspect results before it implements approval and storage. |
| Add nested data | Schemas can describe lists, objects and relationships. Keep stable observation IDs and evidence links for each claim. If the new shape no longer decodes into the common observation contract, register a small versioned decoder at that boundary. |
| Introduce new behavior | A new conversion algorithm, evidence type, domain check or destination write requires tested TypeScript in the owning package or module. Register it once under a versioned name so later profiles can reuse it. |

Check a bundle before registering it. Verify that each referenced resource exists, validate the schema, and run the parser and rules on example inputs and outputs. For population, include a reported number, a passage that gives no number, an ambiguous year and a broken evidence link. For GHGI, express the same example as David’s table and as JSON. Both must produce identical rows and totals for the benchmark. Reject an incompatible bundle before calling the provider. Record exact versions and content hashes so a retry or replay can use the original resources.

### Submit a production job

Once Core has resolved the source, the module submits the document ID and version, its destination, the requested categories and job context to the CC PDF Extractor Service. In the example, `ingestItemId` identifies the GHGI import item for review. CC checks that the caller can access both the source PDF and the destination, such as a city inventory. This example requests emissions from a PDF already stored for a GHGI import.

#### Extraction request payload

```json
{
  "contractVersion": "1",
  "requestingModule": "ghgi",
  "ingestItemId": "item_41",
  "idempotencyKey": "item_41:initial:1",
  "source": { "documentId": "doc-123", "version": 1 },
  "requestedCategories": ["inventory_emissions"],
  "documentType": "inventory_report",
  "scope": { "mode": "full_document" },
  "context": { "reportingYear": 2024, "inventoryBoundary": "citywide" }
}
```

CC looks up the enabled adapters for the requesting module and category. If an endpoint serves one purpose, it can supply a default category. Use document type to narrow the choice only if the adapter declares such a rule. Select the configured default version and check its required context. If a category is unsupported, two adapters match, or required context is missing, tell the caller which category needs attention and which choices are available. Resolve this before starting paid work. A filename alone cannot identify the requested task.

For a request with several categories, validate all categories first. Group categories that use the same adapter and can share a search scope. Queue one job per group and return all job IDs together. The jobs share the original file and each has its own status, result and issues. Repeating the same submission returns the same jobs. For a correction, CC can reuse the earlier adapter version after checking the requested scope and permissions.

#### Accepted response payload

The module endpoint responds with `202 Accepted`.

```json
{
  "source": { "documentId": "doc-123", "version": 1 },
  "jobs": [{
    "runId": "ext_A_01",
    "categories": ["inventory_emissions"],
    "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
    "status": "queued"
  }]
}
```

The endpoint returns immediately. The `runId` identifies the CC extraction job from submission through result delivery. Each job exposes its status and, once checked, a result reference. The [result and handoff contract](#4-what-we-store-and-how-the-result-reaches-the-module) describes storage, draft creation and Clima access. A user can retry a visible failure. Provider status checks run with backoff only while a job is pending.

**Document identity.** `documentId` is shared across authorized modules. Core supplies the source version and content hash used to identify the original. Pin that identity to each run and check it when reading the PDF and delivering the result. The submission key handles a repeated extraction request. Core handles a repeated file upload.

**Safe retries.** Save the job and its destination before returning `202 Accepted`. The `idempotencyKey` identifies one submission within the caller’s scope. If a request times out and the caller sends it again with the same key and inputs, return the original job. Reject a reused key if the inputs differ. Before contacting the model provider, record the planned submission. Store the provider’s run ID when it responds.

**Run limits and context.** Apply the adapter’s limits for pages, time, model usage and repair attempts. An experiment may supply a known inventory total. Extract the reported values independently, then compare them with that total in code. Keep the source values if they disagree. [Existing document identity](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestDocumentPoolService.ts#L115) · [Existing GPC reference data](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/util/GHGI/data/gpc-reference-table.json) · [Existing CRVA field definitions](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/plugins/ccra/draft-schema.ts#L7)

### Choose an adapter by the requested fields

The upload category suggests adapters. CC resolves the user's requested output and permissions before starting work. A climate risk and vulnerability assessment (CRVA) can contain a population table, an inventory and a bibliography. Each adapter can use the same source version. Start with one pass per coherent field set. Split a pass only when its expected output, coverage checks, or best source pages differ enough to justify a separate run.

| Adapter | Model task and raw output | Adapter checks in CC |
| --- | --- | --- |
| GHGI inventory | Find reported emissions wherever the report states them, including prose, lists, tables, figures and footnotes. Return the printed label, value or notation, unit, evidence and the context needed to interpret it. Allow an unresolved classification. | Check year, emissions basis, scope and unit where applicable. Reconcile comparable totals. A proposed GPC code must resolve to the pinned taxonomy. |
| CRVA assessment fields | Extract what the report says about each requested risk, hazard, group or sector. Preserve statements and their qualifiers. | Check allowed field IDs, evidence for each relationship and coverage by requested field and section. An unsupported link between a hazard and a group remains unresolved. |
| CRVA data sources / bibliography | Discover reference lists, continuations, captions and source credits. Return one source record per located entry with printed text, author/title/year where supported, and locations. | Check page or region coverage and independently identifiable entry blocks. An entry contains a `used_for` relationship only when the body or caption supports that relationship. |
| Population | Extract the printed population, geography, year, unit and estimate or census label. | Check the target geography, census versus projection and date. Reuse verified observations in CRVA or CNB when those definitions match. |

**References and provenance answer different questions.** A bibliography identifies a publication the report lists. Per-value provenance identifies where this PDF supports a particular claim. Run the bibliography adapter independently when the user needs a list or the list is long. Join to assessment observations only when there is a supported in-text citation or caption. Preserve unmatched references, source credits outside the bibliography, conflicting matches and missing links. A bibliography entry alone cannot support an emissions value. A dedicated adapter can use the same model and handler as GHGI.

The current CRVA benchmark finds recognized headings in OCR text, splits references, maps batches of 30 and merges uncovered sources from the main job. Missing a heading can skip both the list and caption sources. Counting and checking entries from the same OCR cannot detect entries that OCR missed. Use this case to test semantic discovery and explicit coverage before choosing a dedicated reference pass. [Reference finder](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/references.ts) · [Result merge](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/convert.ts)

Use the model for semantic decisions such as recognizing a list in an unfamiliar language, reading a table layout or proposing a taxonomy match. Use code for schema validation, stable IDs, page boundaries, literal comparisons, counts over reliable page regions, decimal arithmetic and deterministic conversions. A pattern may suggest a page to read. A missing heading or unusual citation style must never be sufficient to skip a page or synthesize a reference. If the document layout cannot provide a reliable count, record that uncertainty and offer the page for review.

The prototype also accepts a second PDF describing a taxonomy. In that mode the model proposes the fields, and the caller supplies no data schema to validate them. For production, an adapter that uses a taxonomy selects a reviewed version. The taxonomy defines allowed IDs and meanings. The schema specifies which fields to return, their types, how many values each allows, and how to record evidence or uncertainty. If a team wants to build a taxonomy from a PDF, it can use a separate authoring step. A domain owner reviews the proposed schema before registration. [Prototype input modes](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L193)

### Which model tools to try

Start with a short extraction request and let the agent choose how to read the PDF. A population figure in a paragraph can be supported by the quoted sentence and page. A value whose meaning comes from a table header also needs the relevant header. A figure can need a region and legend. Collect the context that supports the individual claim. A full table map, page-by-page model narrative or layout-specific prompt is optional. Introduce one only if replay identifies a repeated source-reading failure and the benchmark shows that the addition recovers verified observations at an acceptable cost.

The prototype already gives the hosted agent the original file, pdfplumber, pypdf, Pillow, Poppler and Tesseract in a network-disabled environment. Mistral text is an optional additional input. A second general-purpose code interpreter would duplicate much of that capability. The useful experiment is whether the model actually saw the relevant cells and headers. For the same table, compare its current tool route with explicit page-image input. Give either route the same page range and downstream verifier. [Prototype environment](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L211)

OpenAI’s Responses API can supply both text and page images from a PDF to a vision-capable model. If testing it, send selected pages or cropped regions and record their page numbers in the original file. The prototype uses the Agents sessions endpoint, so check the chosen endpoint and model together. Hosted File Search can suggest passages for a Clima question. Search results can miss an image table or a continuation page. For a full-document task, record which pages were covered. Compare tools by the additional verified values found, incorrect results, elapsed time and cost. [OpenAI PDF inputs](https://developers.openai.com/api/docs/guides/file-inputs) · [OpenAI File Search](https://developers.openai.com/api/docs/guides/tools-file-search)

## 3. Extraction, evidence verification and conversion

```mermaid
flowchart TD
    A["Model provider · Propose raw value, unit and citation"] --> B["CC PDF Extractor Service · Check output schema and page bounds"]
    B --> C["CC PDF Extractor Service · Match exact text and context"]
    C -->|"No exact match"| D["CC PDF Extractor Service · Search for nearby matches"]
    C -->|"Strong source match"| F["CC PDF Extractor Service · Parse and convert in code"]
    D --> E["CC PDF Extractor Service · Repair citation or flag for review"]
    E -->|"New candidate citation"| C
    F --> G["CC PDF Extractor Service · Check source consistency"]
    G -->|"Checks finished or run limit reached"| H["CC module · Check destination rules and review"]
    G -->|"Specific missing row or inconsistent total"| R["Model provider · Re-read named pages and propose a patch"]
    R --> B
    E -->|"Unresolved"| H
```

1. **Extract the printed value.** The model returns the value and unit exactly as printed, plus a quotation or image location. Every location identifies a document version and a **physical PDF page**, counted from the first page of the file. If the page has a printed label, save that too. For a table, include the row and column labels when needed. For an image, identify the relevant region. If the model receives only selected pages, translate its page numbers back to the original file.
2. **Verify in the CC PDF Extractor Service.** Use page text or layout obtained independently of the candidate response. Search the **cited page** for the complete supporting passage, exact first. A second exact comparison can normalize spaces, line breaks, ligatures, and soft hyphens. Preserve significant characters, especially digits, signs and separators. For tables, check the cell and its context. The unit may be in the header and the year in the column heading. A verbatim quote can still point to the wrong row or claim.
3. **Use fuzzy search to find evidence.** When exact matching fails, fuzzy search can point to a likely location for a repair or human review. One digit can change the meaning while leaving a high similarity score. A repaired citation goes through exact and context checks again. An unresolved fuzzy match, unclear table structure, or image-only chart reading stays flagged with the page or region. A reviewer can confirm the visual evidence and the verified observation can then go through the same conversion code.
4. **Parse and convert in the CC PDF Extractor Service.** Once the evidence is verified, code parses the printed number using the source's number format and known scale, then converts supported units using decimal arithmetic. Keep the printed value, printed unit, parsed amount and unit, normalized amount and unit, and the conversion rule. Unclear locale, units, scale, or gas basis produce an issue. GHGI can receive `100.000,00 kg CO₂e` as printed and `100 t CO₂e` as normalized. The app can format the normalized value for the user's locale.
5. **Check consistency and destination rules.** The extractor can check relationships within the result, such as sums for the same period, units and boundary. The CC module checks whether the candidate can be written to the target inventory or assessment, including permissions, inventory versions, duplicates, accepted classifications, and the effect on existing records. A verified number can still fail a module rule.

The CC extraction package checks the source evidence for every adapter. The current CRVA pipeline already checks quotations against page text. Reuse its limited text cleanup and add checks for the printed number and its context. If a citation looks fixable, CC can ask the model to check it again within the job’s limits. Send unclear passages or missing details to review. Prototype #3463 already checks response structure, page numbers and GHGI consistency. This design adds an independent source check and records how code converts a printed value into a standard unit. [Original PR provenance and check](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/9be591fb566f16e878668521fce93ea75d49d539/docs/PdfExtractionArchitecture.md#L214) · [CRVA quote verifier](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/plugins/ccra/verify-quotes.ts#L33) · [Prototype result validation](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L399)

Example of one observation with its evidence expanded for a reviewer. The stored result in section 4 uses evidence IDs to link individual claims to citations. The expanded view resolves those IDs from the same result.

```json
{
  "observationId": "obs_7",
  "fieldId": "stationary_energy.buildings.emissions",
  "printed": { "value": "100.000,00", "unit": "kg CO₂e" },
  "parsed": { "value": "100000.00", "unit": "kg_CO2e", "numberFormat": "de-DE" },
  "normalized": { "value": "100", "unit": "t_CO2e", "rule": "kg_to_t@1" },
  "evidence": [{
    "documentId": "doc-123",
    "version": 1,
    "page": 17,
    "printedPageLabel": "15",
    "kind": "table",
    "quote": "Buildings | 100.000,00",
    "locator": { "tableId": "p17_t2", "row": "Buildings", "column": "2024", "unitHeaderText": "kg CO₂e" },
    "artifactId": "art_A_v1_native_01"
  }],
  "verification": { "status": "verified", "method": "exact_cell_and_headers", "ruleVersion": "2" },
  "issues": []
}
```

The evidence outcome distinguishes `verified`, `needs_review`, and `failed`. Use issue codes such as `quote_not_on_page`, `number_not_in_quote`, `context_mismatch`, `ambiguous_number_format`, and `visual_review_required`. Track field coverage separately with states such as `found`, `not_found_in_scope`, `ambiguous`, and `not_searched`. A run can complete with review issues. A run with a provider, storage or contract failure gets a separate failure status.

### When the agent has done enough

For narrative observations, an exact quote check establishes that the passage exists on the cited page. Record separately whether the passage supports a proposed interpretation, such as a connection between a hazard and a vulnerable group. Route unresolved interpretations to module review. For text and notation values, record conversion as unnecessary and preserve the original wording.

**Start with one extraction pass.** The agent can read paragraphs, search text, open a page image or follow a reference to another page. It can read a long report in batches. CC saves the raw observations and any records of which pages its tools accessed. It checks the evidence and adapter rules on the combined result. Request another pass when CC can name a specific gap, such as a missing citation, a skipped appendix or a discrepancy between comparable totals. Where no independent check is available, record that coverage is uncertain.

```mermaid
flowchart TD
    A["CC PDF Extractor Service · Define field and page scope"] --> B["Model provider · Locate regions and read a batch"]
    B --> C["CC PDF Extractor Service · Save raw candidates and coverage"]
    C --> D{"CC PDF Extractor Service · Which checks remain open?"}
    D -->|"Known gap and time left"| E["Model provider · Re-read cited region or search missing section"]
    E -->|"Propose additions or corrections"| C
    D -->|"All applicable checks resolved"| F["CC app · Save checked result for module review"]
    D -->|"Cannot verify, no progress or limit reached"| G["CC app · Save partial result with named issues"]
```

| Signal | Action and stop rule |
| --- | --- |
| A table continues on another page, an expected cell has no recorded outcome, or part of a reference list is missing | Ask the agent to read that part. For a table cell, record the printed value or notation, an observed blank, or an unresolved reading. Never turn a missing number into zero. |
| The reported total differs from the sum of extracted rows | Check the source for each value and the total. Confirm the same period, units, boundary and gross or net basis. Check for double-counted subtotals and allow for rounding at the printed precision. If the difference remains, reread the relevant pages. The source itself may contain a discrepancy. Never use the difference to invent a missing value. Even a matching total can hide offsetting errors. |
| A section has no known item count | Record searched regions and remaining uncertainty. An independent layout check or a second pass over a specific region can test for omissions. It can establish completeness only within a defined, countable scope. |
| A repair returns changes | Preserve the previous candidates. Accept additions or replacements only with fresh supporting evidence. Re-run affected checks, including totals and uniqueness, and keep both revisions if they conflict. A model cannot discard a previously verified row by omitting it from its patch. |
| A reread finds no new verified item, covers no new region and resolves no issue, or the job reaches a page, time, token or turn limit | Stop and record the reason, open issue IDs and affected fields. Show which observations passed verification and which parts of the search remain unresolved. |

In the Seattle CRVA assessment, the model returned 28–43 of 216 reported references. The result shows that entries were missing. It does not tell us why the model stopped. For long lists, record where each batch ended so the next batch can continue there. Keep the same parent job ID even if another model session is required.

Test one pass, a targeted reread and voting across independent runs with comparable budgets. In the original GHGI study, repair improved row F1 (a score combining precision and recall) in two of 57 scored runs and reduced it in eleven, even though agreement with totals improved. [CRVA assessment](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/58e926aaad1bb8bf23e49106625d8eb358133e38/docs/PdfExtractionPipelineAssessment.md#the-reference-pass) · [GHGI before-and-after results](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/benchmarks/ORIGINAL_PDF_RESULTS.md#what-repair-did)

### A real table the verifier must handle

In Auckland's 2021 inventory, physical page 46 is printed page 38. Table A-1 is an image in an otherwise searchable PDF. The residential buildings row has GPC reference I.1, separate scope columns and a total column. Scope 1 reads **196,407**, Scope 2 **450,523**, Scope 3 **33,017** and the row total **679,947**. Keep the image region, row label, scope column, unit header and the table caption with the year. A centered quote containing only 196,407 would lose the scope. The module can map the first cell to I.1.1 using the printed row and column and a versioned mapping rule. The total belongs in a reconciliation check and must not be added again. A footnote points to Table 3-2 for the meaning of cell colours, so preserve that link when inclusion depends on colour. The Round 1 key distinguishes stored values, notation, excluded values and distractors. Keep the answer key on the evaluation side. [Auckland PDF, Table A-1](https://drive.google.com/file/d/1FBeqZI42Pfy23zqW44QFezhz6OKO3Fzk/view) · [Product answer key, C-008](https://docs.google.com/spreadsheets/d/1U_kmcA94N4fVNDHIVfSy6pHUarFor7GUblTgNHIjS6A/edit)

## 4. What we store and how the result reaches the module

An **envelope** is the versioned JSON response that CC returns to a caller. In the prototype’s schema mode, `result.data` contains the values, `result.fields` contains evidence and field outcomes, and `validation` contains the checks run by the host.

In the proposed service, the model first returns observations and citations for the requested fields. CC assigns each observation a stable ID, checks its evidence and converts supported values. CC saves that **checked extraction result**, including unresolved issues. The module then uses it to build a **review draft**. If several adapters read the same PDF, CC can return an index of their results and any relationships supported by evidence. Each result keeps its own field IDs, versions and issues.

### Checked result payload

The example below shows one cell from Auckland’s inventory. The row and column identify its classification. The header over the columns gives the unit. Each part of the observation links to the evidence that supports it. In production, the saved page record also gives the coordinates of each named region and explains the coordinate system. If code derives a field, save its input IDs and rule version. The document ID identifies the original file version and its content hash. CC records the check outcomes.

```json
{
  "contractVersion": "1",
  "runId": "ext_auckland",
  "source": { "documentId": "doc_auckland", "version": 1 },
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "observations": [{
    "observationId": "obs_residential_scope1",
    "fieldId": "ghgi.emissions_cell",
    "printed": { "value": "196,407", "rowLabel": "Residential buildings", "reference": "I.1", "scope": "Scope 1", "unit": "metric tonnes CO₂e", "year": "2021" },
    "claimEvidence": { "value": "ev_cell", "rowLabel": "ev_row", "reference": "ev_row", "scope": "ev_header", "unit": "ev_header", "year": "ev_caption" },
    "verification": { "status": "needs_review", "issue": "visual_review_required" },
    "normalized": null
  }],
  "evidence": [
    { "id": "ev_cell", "page": 46, "printedPageLabel": "38", "artifactId": "page46_v1", "region": "A1_I1_scope1", "quote": "196,407" },
    { "id": "ev_row", "page": 46, "artifactId": "page46_v1", "region": "A1_I1_label", "fragments": ["I.1", "Residential buildings"] },
    { "id": "ev_header", "page": 46, "artifactId": "page46_v1", "region": "A1_column_headers", "fragments": ["Scope 1", "metric tonnes CO₂e"] },
    { "id": "ev_caption", "page": 46, "artifactId": "page46_v1", "region": "A1_caption", "quote": "for 2021" }
  ],
  "coverage": { "scope": "Table A-1 residential Scope 1", "pagesRead": [46], "state": "assessed_in_scope" },
  "issues": [{ "id": "i1", "code": "visual_review_required", "observationId": "obs_residential_scope1" }],
  "qualityStatus": "needs_review",
  "lineage": { "rawBatchRef": "batch_46_1", "verificationRef": "check_46_1" }
}
```

Each citation refers to the document version named in the result. Include that document reference when returning an observation on its own or linking it to an approved record. OCR can support a number from a scanned table if CC can verify the printed cell and its headers. An estimate from an image annotation is ineligible for quantitative import. If a cell needs visual review, keep the raw reading and leave the converted amount empty until verification. [Source evidence requirements, CC-1128](https://linear.app/openearth/issue/CC-1128)

When combining results, use the source version, located region, field meaning and context to identify the same observation. Keep all contributing IDs for deduplication and aggregation. Repeated numbers at different locations can represent different claims. Preserve conflicting values as alternatives with their citations. Link a bibliography entry to a claim only with evidence for that relationship. Each approved module row should resolve to its contributing observations, including after re-extraction.

```mermaid
flowchart TD
    A["CC app · Source ID and version"] --> B["CC storage · Original PDF"]
    A --> C["CC storage · Optional page artifacts"]
    A --> D["CC storage · Job and immutable result"]
    D -->|"Send saved result to module"| E["CC app · Versioned review draft"]
    E --> F["CC module · Approved records and evidence history"]
```

| Data | Owner and storage | Read path |
| --- | --- | --- |
| Original PDF file and document ID | Core owns the original and its access scope. The target is one S3 original per distinct PDF in that scope. The extractor pins the shared document reference and source version. | A module, Clima or a worker asks CC for the document. CC checks permissions and returns the requested version. The catalog helps callers find it. |
| Derived page artifacts | CC stores reusable native page text, layout, OCR output, or selected rendered regions in S3. Index by source version, pages covered, artifact format and producer version. | Verifier and Clima ask CC for the needed pages or regions. Reuse artifacts produced by existing flows when their source identity and format match. |
| Extraction jobs and results | CC PostgreSQL holds agentic jobs, attempts, statuses and bounded, versioned JSON results. Keep the checked result immutable for that run. | CC links the extraction ID to the ingest item. Authorized module code and Clima tools read through CC. |
| Review drafts | CC ingestion storage keeps a versioned module draft with mapped values, evidence, issues and the extraction ID. | Module UI uses the review API. Clima can read a specific authorized draft when needed. |
| Approved results and history | The owning module persists approved data. CC's commit flow retains the supporting evidence, source identity, and history needed to audit a value after extractor results expire. | Clima uses authorized module lookup tools and follows evidence references through the CC source tools. |

The **OpenAI-hosted agent can read a PDF without producing a reusable OCR file for CityCatalyst**. Treat provider files and transcripts as temporary working material. When the verifier needs page text, the CC document preparation path can use existing native text or existing OCR, extract text from the original PDF, or run OCR on the needed pages. CC can persist that output for reuse. A separate full-document OCR pass is optional. Keep the coverage explicit so a cache that contains only page 17 never answers a whole-document search. Reuse CC's existing structured PDF format where it fits. [Structured page artifact format](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/StructuredDocumentArtifact.ts#L133) · [Document pool and catalog model](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/docs/IngestSpineModuleInteraction.md#L5)

Example page artifact manifest. The S3 object contains the page text and layout. CC's internal storage reference stays behind the API.

```json
{
  "artifactId": "art_A_v1_native_01",
  "documentId": "doc-123",
  "documentVersion": 1,
  "kind": "page_text_and_layout",
  "producer": "native_pdf_text@1",
  "schemaVersion": "1",
  "pageCoverage": [17]
}
```

When extraction finishes, CC saves the result reference and a record of the pending delivery in one database transaction. The module reads the result, maps its observations to proposed rows, saves a draft and sets the import status to `awaiting_review`. Identify the draft by extraction and destination so repeated delivery returns the same draft. If mapping fails, retry it with the saved result. On approval, save the evidence links with the approved records so Clima can still find the source after diagnostic job data expires.

Authorized callers can use the catalog to find an extraction result and its evidence status, or approved module data and its version. If a module later needs automatic updates, it can subscribe to a saved publication event. CC sends the dataset reference and version after approval. A completed extraction alone does not publish a new approved dataset.

Apply the source document’s permissions and retention rules to its page text, citations, cached results and access tools. A replaced file keeps its historical identity. For a new extraction, use the available version the user selected. If the original file has been removed or access withdrawn, mark the evidence link as unavailable. Apply the module’s existing removal policy to its approved records. [Document withdrawal and supersession](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/docs/IngestSpineModuleInteraction.md#L127)

### Completed run payload

This example shows a finished job. `completed` describes execution. Individual observations can still need review. Distinguish pages the model says it reviewed, pages a tool made available, and pages with verified evidence. Opening a page does not prove the agent found every relevant value on it.

```json
{
  "runId": "ext_A_01",
  "source": { "documentId": "doc-123", "version": 1 },
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "status": "completed",
  "resultRef": "extraction-result:ext_A_01",
  "reviewRequired": true,
  "counts": { "candidates": 15, "verified": 14, "needsReview": 1 },
  "coverage": { "requestedScope": "full_document", "documentPages": 93, "modelReportedReviewed": 93, "pagesWithVerifiedEvidence": 8 }
}
```

## 5. How Clima reads a page or re-reads a report

```mermaid
sequenceDiagram
    actor U as User
    participant C as Climate Advisor · Clima
    participant A as CC app · Source tools
    participant S as CC storage · Source and page artifacts
    U->>C: Find X on page 89 of PDF A
    C->>A: Search PDF A, page 89, for X
    A->>A: Authorize and resolve source version and page
    A->>S: Read existing page text and layout
    opt Page artifact is missing or inconclusive
        A->>S: Read original PDF for page 89
        A->>A: Render page or prepare text and layout
        A->>S: Save prepared page for reuse
    end
    A-->>C: Page text or image and references to the source page or region
    C-->>U: Answer with citation or report what remains unresolved
```

Climate Advisor owns the conversation. Give Clima separate permissions for reading sources and requesting a draft. Introduce these tools after the GHGI pilot can return an authorized observation, its review status and a working source link.

| User request | Route |
| --- | --- |
| “What is already recorded for X?” | Clima reads approved module values through CC. It can follow the evidence link to a source page. |
| “What does PDF A say about X on page 89?” | Clima calls an authorized CC page search or read tool. If needed, CC prepares page 89 from the original PDF. Clima can interpret a returned image through its own model tools and identify what still needs confirmation. |
| “Search all pages of PDF A for X.” | Clima asks CC to search the document. CC can use saved page text to find likely matches first. For an exhaustive search, run a background scan within the job limits. Report which pages were searched and which were skipped or unreadable. |
| “Find X and add it to the assessment” or “re-extract all inventory rows.” | Clima asks CC to run the registered adapter for the specified fields, pages or whole document. The module puts the proposed changes in a review draft. |

If CC has no saved text or image for page 89, it can open that page from the original PDF while the file is available. An empty search result may mean the page was never prepared or OCR missed the table. For a broad search, record which pages CC searched and where it stopped. A full reread produces a new draft so a person can compare it with the approved data before applying changes.

For a question outside a module’s defined fields, Clima first uses its source-reading tools. If users frequently ask questions that require reading a whole report, CC can add an `evidence.question` adapter. It takes a question and page range and returns citations and a record of the pages searched. Clima supplies the question as data. The registered adapter supplies the instructions and schema. An experimental schema needs separate review before production use. Clima can cite the answer in chat. To save it in a module, match it to an allowed field and create a review draft.

Example input to a proposed Clima source tool. If page 89 was provided as a printed page label, resolve it to a physical page before searching. Ask for clarification if the label is ambiguous.

```json
{
  "source": { "documentId": "doc-123", "version": 1 },
  "scope": { "mode": "pages", "physicalPages": [89] },
  "query": "Reported emissions from municipal buildings"
}
```

## 6. Correct or add values through Clima

```mermaid
sequenceDiagram
    actor U as User
    participant C as Climate Advisor · Clima
    participant A as CC app · Ingestion and review
    participant X as CC PDF Extractor Service · Background handler
    participant M as CC module · Approved records
    U->>C: Values 7 and 9 are wrong in PDF A
    C->>A: Request a draft for the specified corrections
    A->>M: Resolve stable row IDs and current revision
    A->>X: Run adapter for those fields and source pages
    X-->>A: Checked candidates, evidence and issues
    A-->>U: Show old and proposed values for review
    U->>A: Approve selected changes and draft version
    A->>M: Compare target revision and apply changes atomically
    M-->>A: Saved new revision or conflict
```

- **“Values 16–19 are missing.”** CC identifies the requested fields using the current result and the module taxonomy. It reads the pages the user named or searches for likely pages. The job proposes additions with evidence. If value 19 is still missing, the draft shows that. At approval, the module checks its record identifiers for duplicates and saves only the additions the reviewer accepted.
- **“Values 7 and 9 are wrong.”** CC matches those labels to stored row IDs. If a label matches several rows, ask which one the user means. Save the current values, citations and record revision. Reread the source with the relevant paragraph or table headings. Show the reviewer the old and proposed values, both citations and any totals affected. Keep the previous values and evidence in the record history.

Example targeted request excerpt. CC resolves the source and extraction scope. The base revision and approved row IDs belong to the CC review record. The extractor receives the source, requested fields, page scope, adapter and typed context.

```json
{
  "operation": "replace",
  "source": { "documentId": "doc-123", "version": 1 },
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "scope": {
    "mode": "fields_in_pages",
    "fields": ["stationary_energy.buildings.emissions"],
    "physicalPages": [17, 18]
  },
  "target": { "inventoryId": "inventory_24", "rowIds": ["row_7"], "baseRevision": 31 },
  "context": { "reportingYear": 2024, "inventoryBoundary": "citywide" }
}
```

### What CityCatalyst checks at approval

The **draft version** identifies exactly what the user reviewed. CC already tracks it in `reviewDraftVersion`. The **target revision** identifies the version of the approved records used to prepare the correction. At approval, the module checks permissions, source version, target, business rules and target revision in the same transaction that saves the changes. It saves the history and increments the revision together with the updated values. An approval idempotency key lets the module return the same result if the reviewer clicks twice. If the revision covers a whole inventory, even an unrelated edit can require another review. [Existing draft version checks](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestRunner.ts#L957)

```json
{
  "draftId": "draft_41",
  "reviewDraftVersion": 3,
  "expectedTargetRevision": 31,
  "approvedChangeIds": ["change_row_7"],
  "idempotencyKey": "draft_41:3:approval"
}
```

If another person changed the inventory from revision `31` to `32` while the draft was open, CC returns `409 Conflict` with `target_revision_changed` and the current revision. No proposed changes are committed. A new comparison must account for the latest state before it can be approved.

A revision check works only if every relevant change updates the revision. Verify that in GHGI, including changes made through legacy routes. If GHGI has no suitable revision, save the relevant row state with the draft. At approval, lock those rows, compare them with the saved state and write only if they still match. For additions, use existing uniqueness rules where they identify the same business record. Choose an approach that requires no change to structured imports.

## 7. Concept Note Builder integration

### What CNB does today

```mermaid
flowchart TD
    A["CC app · Register CNB upload and store PDF"] --> B["Existing CC OCR worker · Prepare page Markdown and structured OCR"]
    B --> C["CC app · Send file references and status"]
    C --> D["Climate Advisor · Fetch and verify source artifacts"]
    D --> E["CNB · Build summaries and chapter evidence"]
    D --> F["CNB · Answer run-scoped source questions"]
    E --> G["CNB · Persist context bundle and draft chapters"]
```

1. CC requests an upload ID from Climate Advisor, saves the PDF in S3 and queues OCR. Once CC accepts and stores the file, it registers the source in its document pool. Uploaded Markdown files follow a separate path. [CNB upload route](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/api/v1/concept-notes/%5BrunId%5D/uploads/route.ts#L277)
2. When the source is ready, the CC worker sends Climate Advisor its status, file format, storage references and information for checking file integrity. It can send references to both Markdown and structured OCR. Climate Advisor verifies the files it receives. [Delivery payload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/PdfOcrDeliveryService.ts#L41) · [Climate Advisor delivery verification](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/routes/concept_note_markdown.py#L326)
3. CNB reads the verified source text in page or Markdown sections. It saves summaries and excerpts for individual chapters and can reuse them when the source and analysis rules match. For a user question, its tool checks the run and document ID, reads the relevant source sections and checks each returned excerpt against the cited text. Visual annotations can help describe a figure. Exact numerical claims from those annotations remain unverified. [Context bundle and reuse](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/services/cnb/context_bundle.py#L186) · [Chapter evidence](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/services/cnb/source_analysis.py#L338) · [CNB source-query tool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/concept_note_source_tools.py#L37)

### Recommended integration

```mermaid
flowchart LR
    A["CC app · Authorized source APIs"] --> B["CNB · Current source analysis and chapter drafting"]
    B -->|"When a defined field set is needed"| C["CC app · Submit a typed extraction job"]
    C --> D["CC PDF Extractor Service · Run shared adapter"]
    D --> E["CC app · Expose checked fields and citations"]
    E --> F["CNB · Use accepted fields as linked chapter inputs"]
```

Use CNB’s existing workflow to read a whole source, select evidence for chapters and answer questions about that source. It already handles PDFs and native Markdown, checks excerpts and reuses analyses. Use the CC PDF Extractor Service when CNB needs specific fields that other modules could also use. This keeps narrative material available for drafting.

First give CC’s document and page API access to the existing CNB source files under their current permissions. Climate Advisor keeps ownership of CNB runs and uploads. For example, CNB can ask CC for population and census year for a city profile. It sends the run ID, document reference and requested fields. CC checks that the run can use the source, selects the registered adapter and returns a result reference with values, citations and verification status. CNB records which values it accepts and keeps their evidence links. CNB decides how to use them in a chapter. The same document can also supply narrative evidence.

## 8. Logging, trace IDs and stage contracts

When CC accepts a request, assign a **trace ID**. Clima, the CC app, the extractor and any worker use that same ID in their logs so support can follow one request. Each stage logs when it starts and how it ends. Record the owner, attempt, elapsed time, outcome, input and output IDs, schema or rule version, and any error code. Record provider usage and estimated cost separately from the provider’s bill. Save approval decisions in the module’s audit history.

| Stage and owner | What the stage receives | What it returns or saves | What to log |
| --- | --- | --- | --- |
| Resolve source and choose route · CC Core and requesting module | Existing module import or shared document reference, caller permissions and destination | Authorized `documentId`, source version and selected route | Source ID, version, route and access outcome |
| Select adapter and queue job · CC PDF Extractor Service | Authorized document reference, requested fields or pages, job context, adapter selection and submission key | `runId` and status, or reason for rejection | Job and attempt IDs, component versions, scope, budget and whether CC reused a job |
| Prepare page · CC app or its document worker | Source version, page set, preparation format | Artifact ID and coverage, or page-read issue | Pages requested and prepared, native or OCR method, cache hit, latency, unreadable page count |
| Extract candidate · CC PDF Extractor Service | Pinned adapter, job context, authorized PDF or page references | Candidate result reference with coverage, or provider/contract error | Model, provider run ID, token usage, pages inspected, elapsed time, attempt, result schema version |
| Verify and repair · CC PDF Extractor Service | Candidate references and independently obtained page artifacts | Verification outcomes, issues, or revised candidate reference | Counts by evidence kind and issue code, rule version, repair round and stop reason |
| Normalize and check consistency · CC PDF Extractor Service | Verified printed values, units, locale and adapter rules | Normalized values or conversion and consistency issues | Conversion rule IDs, counts, ambiguous locale or units, consistency outcome |
| Map observations and prepare review · CC app and module | Saved extraction result, destination record and its revision | Versioned review draft or mapping issues | Result and draft IDs, number of additions or changes, open issues and destination revision |
| Ask or request a repair · Climate Advisor and CC app | Authorized source or module lookup, field scope or page scope | Citation references or new extraction ID | Interaction type, resolved IDs, scope, coverage, cache use, job link or reason for no result |
| Approve and commit · CC module | Draft version, target revision, selected changes and reviewer identity | New record revision, audit entry or conflict | Approved change IDs or counts, old and new revisions, decision, conflict code, audit reference |

General logs contain IDs, statuses and counts. Store PDF text, quotations, questions, prompts and raw responses in access-controlled storage with a retention period. Keep credentials and signed storage URLs out of logs. Show the user an issue code and a message explaining what happened and what they can do. Support can use the trace ID to investigate without asking for the PDF again.

```json
{
  "event": "pdf_extraction.verify.completed",
  "traceId": "trace_A_41",
  "service": "citycatalyst",
  "component": "pdf-extraction",
  "runId": "ext_A_01",
  "attempt": 1,
  "inputRef": "candidate:ext_A_01:1",
  "outputRef": "verification:ext_A_01:1",
  "documentId": "doc-123",
  "documentVersion": 1,
  "adapter": "ghgi.report_rows@1.0.0",
  "ruleVersion": "2",
  "durationMs": 184,
  "outcome": "completed_with_issues",
  "counts": { "verified": 14, "needsReview": 1 },
  "issuesByCode": { "visual_review_required": 1 }
}
```

### Find the first stage where a row was lost

In a saved Masterton development run, the model returned 34 proposed GHGI rows. Nine already had a number, a page and a quotation supporting that number. All nine lacked a GPC reference in the raw response. The benchmark reader keeps the data rows and the mapper passes the empty reference onward. Before treating any of the nine as a missed inventory row, compare it with the source and the import decision. Masterton was outside the seven-case benchmark. [Reader allow-list](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/rows-dir.ts#L262) · [Mapper](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts#L52)

An **artifact** is the saved output of a step: for example, the model’s original reply or the list of evidence checks. Save a version of each artifact with the job. Put large batches and page files in access-controlled object storage. In CC’s database, record the artifact ID, version, content hash and the IDs of the inputs that produced it. Logs can use these IDs. The next stage can rerun from a saved reply without a new model call.

Save each stage’s output before the next stage uses it. Link it to the job, attempt, stage version and inputs. If a stage fails, record its inputs, the error and any partial output. On retry or repair, save a new attempt and keep the original. A small artifact can be a database record. A large one can be a reference to a file in object storage.

For offline testing, one folder per run is enough. Include an index of the files and save each output as JSON or text. In the app, store the same types of records through CC. The plain-table and equivalent-JSON benchmark profiles save their raw replies, parsed rows, test import decisions and scores. Mark evidence verification and unit conversion as inapplicable for those profiles because the model returned standard units and the task did not ask for citations. The production profile also saves evidence checks and conversions. When testing a new parser or rule on an old response, link the new run to the original and record both versions.

| Artifact | What a reviewer or benchmark can establish |
| --- | --- |
| File and page index | Which file CC received (identified by its content hash), whether CC accepted it, and why. Record page count, available text or images, reported reads, unreadable pages and pages still to check. A rendered page shows only that the image was available. |
| Resolved request | Document version, adapter, prompt, taxonomy, schema and rule versions, request scope, model and settings. Save the rendered request or the exact inputs needed to reconstruct it. |
| Raw model response per turn | Preserve the exact returned content before parsing or filtering, including malformed or partial responses. |
| Parsed observations | Stable candidate IDs and source pointers into the raw response, printed values, proposed classifications and citations. Record parse errors here. |
| Evidence verification | For each candidate, record the source artifact, check outcome and reason. Keep each repair patch and its decision as a linked revision. |
| Conversion | Verified input IDs, printed value and unit, parsed amount, normalized value and unit, and conversion rule version. Record ambiguity, failed conversion or no conversion required. |
| Module mapping and import decisions | For each observation record mapped, held, excluded from total, information only, merged, superseded or rejected, with reason and output IDs. For combined rows store every input. A whole-import hold retains the individual rows and its blocking reason. |
| Review draft | Draft version, mapped input IDs, proposed changes, unresolved issues and destination revision presented to the reviewer. |
| Approval and stored result | Reviewed changes, stored module IDs, effective GPC reference/scope, amount, total inclusion and input IDs. Benchmark replay records scorer version and matched key groups separately from product data. |

```mermaid
flowchart LR
    A["CC PDF Extractor Service · Raw response"] --> P["CC PDF Extractor Service · Parsed observations"]
    P --> B["CC PDF Extractor Service · Evidence checks"]
    B --> N["CC PDF Extractor Service · Converted values"]
    N --> C["GHGI module · Mapping decisions"]
    C --> D["GHGI module · Held or committed rows"]
    D --> E["Offline benchmark · Compare stored rows to key"]
    A -.-> E
    B -.-> E
    C -.-> E
```

Record what happened to every input. As a check, collect the input IDs from all recorded outcomes and compare them with the IDs the stage received. They must match, including after a retry. For example, keep a verified emissions amount even when its GPC code is missing. The mapper can use the taxonomy and source context, request another classification attempt within the job limits, or hold the row for review. Record which action it took.

```json
{
  "stage": "ghgi.map",
  "inputIds": ["obs_72"],
  "outputIds": [],
  "disposition": "held",
  "reason": "gpc_reference_unresolved",
  "evidenceRef": "ev_72",
  "draftId": "draft_41"
}
```

**Before changing a prompt, locate the loss.** Run saved GHGI responses through the current parser, mapper, approval step and scorer. For each group in the answer key, look for the original label, amount, year and source location where available. A raw observation can match the source even if its GPC code is empty. Follow its IDs through evidence checks, conversion, grouping and storage. Record the first step at which the value went missing or changed incorrectly, and any later problems. If a match is ambiguous or an old artifact is missing, record the cause as unknown. Only the evaluator can access the answer keys. Report totals for held-out cases and use separate development cases to investigate examples.

## 9. Rollout and decisions

### Three run configurations

A **run profile** is a small versioned configuration file. It selects the prompt, any taxonomy supplied to the model, the response format, its parser and the checks to run. Start with three checked-in profiles for GHGI. The shared runner resolves the profile, supplies its declared inputs, saves the raw reply and invokes the named parser. Downstream code receives typed records.

| GHGI profile | What the model receives and returns | How CC processes the reply |
| --- | --- | --- |
| A · Plain table | David's exact PDF, task, city/year and output instructions. One response containing the seven-column table and three summary lines. | David's fixed parser produces benchmark rows and totals. Score through the existing isolated import. |
| B · Equivalent JSON | Use the same PDF, task and context. Ask for JSON with the same seven fields, meanings, allowed blanks, units and three summary values. | Validate the JSON and convert it into the same benchmark rows and totals as A. Use the same import and scorer. |
| C · Source observations | A short extraction request, pinned domain definitions and the production JSON Schema. Return printed values, units, relevant context and citations. | Verify evidence, convert supported values in code and map into module rows. In a benchmark, send those rows and totals to the same isolated import and scorer. In the flagged app, stage a module review draft. |

Use the identical PDF file, model, reasoning effort, tools, case context, number of attempts and budget for each profile in the first comparison. Set automatic repair to zero. A and B receive only the domain guidance in David’s task. Record any differences between the API settings and the consumer chats. Comparing A and B tests the output format. Comparing B and C measures the combined effect of the production requirements. Use the saved outputs to find where any rows were lost.

The registry maps each versioned output contract to a parser and the record type it produces. A and B produce GHGI benchmark rows. C produces source observations. CC chooses the destination from the calling context. The benchmark uses an isolated inventory even when it exercises the real approval code. The production PDF route accepts only an approved evidence-bearing profile and always runs its required checks before module review.

For the offline comparison, an experiment file can select the two benchmark profiles and reference the production profile. For example:

```json
{
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "caseSet": "ghgi-development@1",
  "execution": "matched-model-tools-and-budget@1",
  "maxRepairTurns": 0,
  "destination": "isolated-ghgi-benchmark@1",
  "profiles": [
    {
      "profile": "ghgi.david_table@1",
      "prompt": "david-plain-table@1",
      "taxonomies": [],
      "output": { "format": "text", "schema": null, "parser": "david-table@1" }
    },
    {
      "profile": "ghgi.equivalent_json@1",
      "prompt": "david-plain-json-format@1",
      "taxonomies": [],
      "output": { "format": "json", "schema": "ghgi-seven-fields-and-summary@1", "parser": "ghgi-benchmark-json@1" }
    },
    { "useProfile": "ghgi.source_observations@1" }
  ]
}
```

Before submission, record exactly which resources and settings each profile will use. With an empty taxonomy list, the model receives only the domain guidance in the prompt. In A, the schema is null because David’s parser checks the text format. For JSON, use the provider’s structured output feature if it supports the schema, or request JSON and validate the returned data locally. Record which method was used. If parsing fails, keep the original reply and apply the same benchmark failure policy as for David’s parser.

### How to decide whether the new path is better

Use the [three run configurations](#three-run-configurations) with the same benchmark import and scorer. Freeze the profiles before running the blind comparison.

1. **Keep the comparison consistent.** Fix the documents, reporting years, answer-key versions, import rules, tolerances and scorer before comparing runs. Use development cases to investigate errors and adjust adapters. Once the design is fixed, evaluate it on held-out documents whose answers were not used for tuning. Under the benchmark rules, a refusal, timeout or import held for review counts as zero delivered recall. Report precision for scored outputs and state the denominator. Report fully verified keys separately from keys checked only on a sample. Also show results for accepted inputs so readers can see the effect of upload failures.
2. **Locate losses before buying more runs.** On development cases compare raw source recall, evidence-verified recall, correctly normalized recall and actual stored-row recall. Use compatible matching rules and report how many items could be matched at each boundary. Source-row metrics may count cells while import groups can sum several cells. Link members and evaluate group values at the import boundary. Count wrong source values, wrong mappings, suppressed parents, conflicts, missing provenance and false positives. Record cases where the stage of loss cannot be assigned.
3. **Compare like with like.** Start with profile A using David's parser. Run B and C on the same API setup and retain the raw and final results for each. Match model and reasoning effort to the chat setup as closely as possible and document any difference. If a gap persists, change one factor per follow-up experiment. Report per-document recall and precision, verified citations where collected, cost and elapsed time. Repeat finalist variants before choosing a default. [David's prompts and scoring method](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)
4. **Measure GHGI quality at two milestones.** The first is **at least 80% end-to-end recall on held-out rows**. Recall is the share of expected rows that reach the inventory with the correct classification and value. Precision is the share of scored stored groups that match the key. For the same eligible cases, require precision to stay at least as high as CC’s baseline. CC measured 92% precision on the six PDFs it processed. To claim better performance than a consumer chat, measure both metrics again on the same blind set. The comparison to beat was 85% chat recall on seven documents. Claude’s precision was 97% on the six processed documents. Report F1, per-document outcomes and variation across documents and repeats. Passing 80% recall alone would fall short of the published Claude recall.
5. **Check evidence quality and CRVA results separately.** Reopen approved quantitative values and check that their links still lead to the correct version of the source. Audit a blind sample of verified values, headers and conversions. Report how many values were verified, how many passed incorrectly and how many needed review. For CRVA, report the share judged correct and the omissions for each field. Show results with and without the bibliography field (A1.2a) and test a fresh report. Agree on quality targets for each adapter before evaluating release candidates.

These are build and evaluation decisions. The target TypeScript pipeline has no measured recall or precision result yet. The benchmark figures above belong to the existing implementations.

- **Code boundary.** Add one reusable TypeScript extraction package next to CC's existing ingestion and PDF code. Reuse document access, provider utilities, validation patterns and module review where they fit. Keep prompts, taxonomy, schemas, evidence rules and destination writes modular. Validate TypeScript PDF text extraction, page rendering and table provenance on representative native and scanned files before relying on it for the pilot.
- **Deployment.** Run the flagged pilot in the existing CC app with one concurrent agentic job. Measure app resource use, queue age, and provider limits before deciding when to move execution to independently scaled CC workers. Define ownership, access, retention and cleanup for provider copies before the pilot. Treat document contents as data throughout.
- **Reliability and cost.** Bound model usage, elapsed time and pages per job. Start with idempotent submissions and explicit review of unresolved items. Enable bounded automatic repair only when a measured failure warrants it. Later, key result reuse to authorized scope, source version, profile and resource digests, case context, requested scope, model and execution settings. Each benchmark replicate requests a fresh extraction. It may reuse the original document and deterministic page artifacts.
- **GHGI backend pilot acceptance.** Submit an authorized source reference with the flag enabled. Check the accepted response, retrieve the completed run and follow its result reference. Verify that a saved observation resolves to the correct PDF version and passage. Check that an unresolved observation retains its evidence and issue. The later GHGI integration test starts with an approved inventory row and follows its saved observation reference back to the source.
- **Release gates by feature.** For GHGI, test source authorization, duplicate and interrupted submissions, partial results, misleading quote matches, and locale and unit parsing. When GHGI integrates review, also test reopening a citation from an approved row. Exercise legacy PDF and structured imports with the flag both on and off. Check that changing the flag only affects new eligible jobs. Before enabling Clima corrections, test run-scoped access and a concurrent module write. Before enabling automated repair, compare initial and final row accuracy as well as totals. [Prototype repair results](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/benchmarks/ORIGINAL_PDF_RESULTS.md#L24)

## Evidence behind the design

### What the December benchmark changes

The first pilot must tell us **where each missing row went**. At present a correct source observation can disappear between the model response and GHGI approval. A better prompt can increase the number of candidates and still deliver fewer correct inventory rows. The design therefore requires a source observation with evidence, a separate mapping decision and a recorded outcome for every candidate. The proposed quality gates apply to what reaches the module. [Code assessment, PR #3500](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/58e926aaad1bb8bf23e49106625d8eb358133e38/docs/PdfExtractionPipelineAssessment.md) · [GHGI comparison](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0) · [Benchmark discussion](https://openearthfoundation.slack.com/archives/D0BDQF106TF/p1796328820625259)

| Mean GHGI row recall, through the same import and approval scorer | CC agent | Claude plain / with skill | ChatGPT plain / with skill |
| --- | ---: | ---: | ---: |
| Seven fully held-out PDFs as supplied, including a refused upload | 64% | 84% / 85% | 80% / 76% |
| Six fully held-out PDFs processed by CC | 75% | 84% / 87% | 83% / 80% |
| Four fully verified keys, C-033 to C-036, as supplied | 50% | 74% / 78% | 68% / 64% |

On the six processed PDFs, row **precision** was 92% for CC, 97% for both Claude variants, and 95% / 93% for ChatGPT. Missing key rows per run were 19 for CC, 9 for both Claude variants, and 10 / 14 for ChatGPT. CC also dropped 19 candidate rows lacking a GPC reference and 13 lacking both a value and a notation key. These groups need tracing. A dropped candidate could be a duplicate, an irrelevant row or a real omission. Adding the counts would misstate how many rows can be recovered. [CC-1341 comparison and metric definitions](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

Worcester opens without a password, but the prototype rejects files marked as encrypted. In a controlled rerun, an authorized decrypted copy scored 71% recall for Worcester and raised the seven-case average to 75%. Record whether Core accepted the upload and whether the extractor could read the authorized source. Keep those outcomes separate when scoring the run.

Long Beach was outside the seven fully held-out cases. The import stopped because rows disagreed about which values belonged in the total. Replaying the import without the conflicting rows produced only 41% recall. Keep those rows available for review and keep the module’s approval checks. [Prototype input handling](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/api.py) · [Held-out report](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/docs/ingestion-accuracy-runs/heldout-agent-baseline-2026-12-01.md) · [Controlled reruns](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

The benchmark establishes an end-to-end gap. The models, reasoning settings, PDF readers and output contracts differed. The chats had one attempt per case and the pipeline had three. The chats used a simple table and the CC run had optional Mistral OCR disabled. A more detailed skill added one recall point for Claude and lost four for ChatGPT on the seven. These data do not isolate a model, prompt, OCR or schema effect. [Comparison method and limitations](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

### What the code actually implements

| Path checked | Behavior that matters for the design |
| --- | --- |
| Shared Python prototype | The model writes `extraction.json`. The host checks the contract, leaf evidence, physical page bounds and reported coverage. The GHGI v2 rules also check signs, scope, notation and conditional reconciliation against a source total. The API defaults automatic repair to off, defaults the limit to three when enabled and accepts limits from one to five. Its job history already records each candidate, changed paths and issue changes. A clean shape or a list of pages the model says it read cannot establish recall. [Provider](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L399) · [GHGI checks](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/ghgi.py#L18) · [Job history and repair](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/jobs.py#L223) |
| GHGI benchmark | Three independent attempts measure variability. Each goes through the real import separately. The benchmark reader selects data rows and omits the leaf evidence. The mapper skips information rows and marks excluded rows to keep them out of the total. Import can combine, suppress or hold rows. The score measures stored reference/scope groups and their values. [Benchmark reader](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/rows-dir.ts) · [Mapper](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts#L52) · [Import rules](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ECRFImportService.ts) |
| CRVA benchmark | Three parallel jobs are combined by a two-of-three vote. Existing quote checks use cached OCR. The reference pass is run once and its items are shared across jobs, so agreement on those items is not independent. An earlier prompt gained roughly 3–6 percentage points in share correct from voting on two cities, at about three times the input tokens. PR #3500 quotes an earlier 65.9% / 56.7% result. PR #3443 reports a later combined evaluation at 67.7% / 57.9% for Buenos Aires / Seattle. With the bibliography field excluded, those scores were 57.5% / 14.3%. Share correct is a judged CRVA item metric and needs its own scorecard. [CRVA evaluation and dated results](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3443) · [Run orchestration](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/run-agentic-refs.ts) · [Conversion](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/convert.ts) |
