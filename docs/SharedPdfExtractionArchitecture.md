# CC PDF Extractor Service architecture

## What we are building

The CC PDF Extractor Service accepts an authorized reference to a PDF already stored by CityCatalyst, the data categories a caller needs, and the context for the request. It selects a versioned adapter and returns a `runId`. When the run finishes, the caller can retrieve the printed observations, their source evidence, verification outcomes, supported conversions and unresolved issues. The first release delivers this contract with the greenhouse gas inventory (GHGI) adapter.

Build the **CC PDF Extractor Service** in TypeScript inside CityCatalyst (CC). **CC Core** owns uploads, source storage, duplicate handling and access. A **consumer module**, such as the **GHGI module** or the **CRVA module**, requests data and owns its destination records. An **adapter** belongs to the CC PDF Extractor Service. For example, the **GHGI adapter** defines inventory fields, instructions and checks. The service returns checked observations with stable IDs. The GHGI module decides which observations to map, approve, store and count.

### Backend inputs and outputs

The first backend release is complete when an authorized caller can submit a PDF reference, retrieve the checked result, trace a verified observation to its source and inspect an unresolved observation and its reason. Completion also records a pending notification with `runId` and `resultRef`. A consumer module can read the result independently of its review interface.

| When | What crosses the service boundary | Example payload |
| --- | --- | --- |
| A consumer module submits a request | It sends the source `documentId` and version, the requesting module and destination, the categories to extract, the search scope and relevant context. A submission key allows safe retries. | [GHGI module request](#extraction-request-payload) |
| The service accepts the request | It returns `202 Accepted` with the source reference and a list of queued jobs. Each job has a `runId`, its categories and the selected adapter version. | [Accepted response](#accepted-response-payload) |
| A caller checks the run | It supplies the `runId`. When the job completes, the status response includes a `resultRef` for the saved result and a summary of any review needs. | [Completed run](#completed-run-payload) |
| A caller retrieves the result | The checked result links each observation to its printed value, stable `observationId`, page and supporting quote or region. It includes verification outcomes, any supported conversions, coverage and unresolved issues. The source version and adapter version identify how the result was produced. | [Checked result with evidence](#checked-result-payload) |

**Design status.** This document proposes the backend and its integration with existing CC routes. The deployment and routing decisions date from 3 December 2026. The examples use proposed API names, schema versions, field IDs and values. The descriptions of existing behavior use the architecture PR, the extractor prototype and a CityCatalyst `develop` snapshot. The review also covered the Concept Note Builder (CNB) module’s source tools, ingestion documentation, plugin registry, CRVA plugin and Clima catalog tools on `develop`. [Architecture PR #3474](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3474/changes) · [extractor prototype PR #3463](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3463) · [CityCatalyst `develop` snapshot](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/68619c154a79b0d99487c3b765aad2b6f384deed)

## From document reference to checked result

For the pilot, the GHGI module’s PDF entry point uses a feature flag to select the extraction route. A failed request has an explicit status and issue. Repeating the same submission safely returns the existing run. See [submission and retry behavior](#submit-a-production-job).

For example, a city uploads its climate plan through the GHGI module. The module requests emissions from `doc-123` with the GHGI adapter. Later, the climate risk and vulnerability assessment (CRVA) module requests flood risks from `doc-123` with a CRVA adapter. Clima can ask to reread page 89 using the same ID. Each extraction gets its own `runId`. Its result records the shared document ID, source version and adapter version, so a reviewer can trace each value to the file and the run that produced it. A simple page lookup can read existing evidence directly.

```mermaid
flowchart TD
    U["Consumer module · Upload or select a PDF"] --> I["CC Core · Store or resolve the original and check access"]
    I -->|"documentId and source version"| M["Consumer module · Add categories, destination and context"]
    M -->|"Submit extraction request"| R
    subgraph X["CC PDF Extractor Service"]
        R["Check access through Core and select adapter"] --> J["Queue run and return runId"]
        J --> E["Extract observations and save evidence"]
        E --> V["Verify evidence, then normalize accepted values"]
        V --> O["Save result with documentId, version and runId"]
    end
    O -.->|"Later product integration"| D["Consumer module · Review and approve"]
    O -.->|"Later source access"| C["Clima · Read evidence with permission"]
```

### Build order

| Implementation stage | What should work |
| --- | --- |
| First backend release · GHGI adapter | Use the backend API to submit an authorized GHGI document reference. Retrieve the run and its checked result. For a sample observation, verify that its stable ID, source version, page and evidence identify the reported value. Start with one background job at a time and one extraction pass per job. |
| Verify that each observation can be traced · first backend release | Use a saved response and a known PDF passage as a test fixture. Include a reported emissions value with an unclear scope. Follow it from the raw reply through parsing, evidence verification and unit conversion to the API result. Check that the result keeps the verified value and citation, marks the scope as unresolved and explains why. |

Start with [the extraction pipeline](#3-extraction-evidence-verification-and-conversion), [existing GHGI improvements](#where-existing-ghgi-improvements-belong) and [the artifacts retained at each step](#find-the-first-stage-where-a-row-was-lost).

## 1. Ownership and routing

The GHGI module already separates file upload from PDF extraction. Uploading a PDF saves the source and leaves the import pending extraction. The proposed routing decision happens when the user starts extraction at the module’s PDF-only `/extract` endpoint. Other modules can submit their own requests to the CC PDF Extractor Service using a Core document reference. [GHGI upload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/route.ts#L570-L605) · [Current PDF endpoint](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/%5BimportedFileId%5D/extract/route.ts#L82-L110)

```mermaid
flowchart TD
    A["GHGI module · Existing import flow"] -->|"Structured eCRF"| B["GHGI module · Existing structured parser"]
    A -->|"PDF"| C["CC Core · Store original PDF"]
    C --> D{"GHGI module /extract · Route to CC PDF Extractor Service?"}
    D -->|"Flag off or PDF ineligible"| E["Existing PDF OCR and inventory extraction"]
    D -->|"Flag on and PDF eligible"| F["GHGI module · Resolve documentId and submit request"]
    F --> G["CC PDF Extractor Service"]
    E --> H["GHGI module · Review proposed inventory rows"]
    G -.->|"Later GHGI module integration"| H
```

| Component | Responsibility |
| --- | --- |
| **CC Core** (shared backend) | Owns file upload, original storage, document identity, access and duplicate-file handling. It provides the authorized document reference used by modules and Clima. |
| **CC PDF Extractor Service** (`app/src/backend/pdf-extraction/`, proposed) | Records runs and their results, runs the selected adapter, calls the model provider, checks the evidence and converts supported values. The provider uses temporary working copies during a job. |
| **Consumer module** (for example, the GHGI module or the CRVA module) | Converts observations into the module’s record format, applies its business rules, presents the draft for review and saves approved changes where a record store exists. |
| **Climate Advisor** | Hosts the Clima conversation and manages chapter drafting for the CNB module. |

### Fit with the current implementation

| Area | Verified in the repository | Owner and integration stage |
| --- | --- | --- |
| Shared source documents | Core’s document pool can reuse an active document by content hash and city, project and organization scope. It supports an S3 key and stored file content. CC has an access-checked route to reuse a pooled document by ID. [Document pool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/ingest/IngestDocumentPoolService.ts#L109-L149) · [Reuse by ID](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/modules/%5Bmodule%5D/ingest/from-document/%5BdocumentId%5D/route.ts#L71-L97) | Pass Core’s document reference to the CC PDF Extractor Service. Each consumer module keeps its own import, assessment or run ID for its workflow. |
| GHGI structured imports | The GHGI module’s existing structured ingest runner handles eCRF and near-eCRF. It rejects PDF as an unknown format. [GHGI runner contract](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/docs/IngestSpineModuleInteraction.md#L73) | Keep the structured parser, routes and approval flow as they are. The GHGI module selects an extraction route only for PDFs. |
| GHGI PDF imports | The upload saves the PDF in S3 and its S3 key on an `ImportedInventoryFile` database record. The PDF-only `/extract` route queues the existing optical character recognition (OCR) job. The PDF review and approval flow already writes inventory rows. [PDF extraction entry point](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/%5BimportedFileId%5D/extract/route.ts#L82) · [Inventory approval flow](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/approve/route.ts#L354) | **GHGI module backend, at routing rollout** — select the pipeline in `/extract` and resolve the existing import to a Core `documentId`. **Later GHGI module integration** — consume the checked result in the review flow and support corrections to individual rows. |
| PDF background processing | Kubernetes calls an authenticated route in `cc-web`. That route claims leased jobs, runs OCR and legacy inventory extraction, and delivers source artifacts for the CNB module. `PdfOcrJob` has OCR output, attempt, lease and delivery fields. [Production timer definition](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/k8s/prod/cc-prod-process-pdf-ocr-jobs.yml#L7) · [OCR job processor](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/PdfOcrService.ts#L785) · [OCR job model](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/PdfOcrJob.ts#L29) | Use the same timer-to-app pattern. Give the agentic pipeline a small, authenticated scheduled route and its own durable job record in CC's database. Reuse applicable lease and retry patterns. This keeps agentic provider state and review handoff separate from legacy OCR and delivery to the CNB module. |
| CRVA module | `CcraIngestPlugin` has a draft shape and evidence checks. The registry does not register it, and its `commit` path throws because there is no CRVA system of record. [Plugin registry](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/registry.ts#L7) · [CRVA draft-only plugin](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/plugins/CcraIngestPlugin.ts#L150) | **Later CRVA module integration** — agree on fields for a CRVA adapter and test its results against the prototype. The CRVA module team defines review, permissions and storage for approved records. |
| Clima | Climate Advisor uses CC Core’s catalog to find and read data according to its permissions. The CNB module already has a tool for asking questions about sources in a particular CNB run. [Clima catalog tools](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/native_input_catalog_tools.py#L265) · [CNB source tool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/concept_note_source_tools.py#L37) | **Later Climate Advisor integration** — reuse authorization and catalog discovery. Let Clima read selected pages and look up evidence for a value. Give it a separate permission to request a correction draft. |
| CNB module | CC stores and prepares source files. Climate Advisor owns run inputs and chapter evidence. [CNB integration](#5-how-other-components-use-the-cc-pdf-extractor-service) | **Later CNB module integration** — preserve its evidence and chapter workflow. Add shared typed extraction only for a concrete field set. |
| FastCap module | The current PDF flow and destination contract are still unconfirmed. | Defer routing changes until the owning implementation, accepted fields and review rules are verified. |

The agentic flag is off by default. Evaluate it when an eligible PDF extraction is first queued, starting with the GHGI module’s PDF-only endpoint. Persist the chosen route on the import so it determines processing, status, and review for that import. Turning the flag off directs new PDFs to the existing PDF route. In-flight imports finish on their recorded route. An agentic failure is visible in the module and offers a retry on the same route. Structured files continue to use their existing parser and approval flow.

### First app deployment

```mermaid
flowchart LR
    A["Authorized caller · Backend request"] --> B["CC PDF Extractor Service · Queue run and return 202"]
    B --> Q[("CC database · Extraction jobs")]
    T["Kubernetes · Timer"] --> S["CC PDF Extractor Service · Claim one job in the app process"]
    Q --> S
    S --> H["CC PDF Extractor Service · Advance one job"]
    H -->|"Save in one transaction"| O[("CC database · Checked result and pending completion notification")]
    O --> M["CC PDF Extractor Service · Checked result available by API"]
```

This is the pilot handoff. A connected consumer module can receive the completion notification and read the saved result. The consumer module owns subsequent mapping, review and approval.

Store jobs in PostgreSQL. Across all running copies of the app, allow one active extraction job in the pilot. A job waiting for the model provider still counts as active. When an app process claims the job, the database grants it a **lease**, a time-limited right to work on that job. The process renews the lease while it works. If it stops, the next process resumes the provider run using its saved ID.

If the provider request timed out before the CC PDF Extractor Service saved the run ID, use the recorded submission key to check whether the provider started it. If the provider cannot tell, flag the job for investigation. Give agentic jobs their own authenticated scheduled route and time limit. Each call performs a limited amount of work and returns. The existing OCR timer prevents overlapping calls and limits each request to 585 seconds. Increase the interval between provider status checks while a job is pending. A provider completion notification can trigger the same handler earlier. [Production OCR timer](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/k8s/prod/cc-prod-process-pdf-ocr-jobs.yml#L7)

### Later extractor improvements

| Improvement | When to implement it |
| --- | --- |
| Independent workers | When queue delay or app resource use warrants it, run the same job handler in a separate CC worker deployment. Workers claim leased jobs from the existing queue. |
| Reuse across separate extraction requests | Consider this when repeated equivalent work costs enough to justify it. Match authorized scope, source version, request scope and context, adapter resources, model and settings. The pilot already saves each run and handles retries of the same submission. Core owns duplicate PDF uploads. |
| Targeted automatic rereading | Test a bounded second pass when the one-pass result identifies a specific gap. Enable it only after measuring verified rows recovered, errors introduced and extra cost. See [repair triggers and stop rules](#later-quality-experiment-for-targeted-rereading). |

## 2. Adapters and execution

### What can be swapped

| Change | Who makes it and what it affects |
| --- | --- |
| Choose legacy or new PDF extraction | At routing rollout, the **GHGI module** evaluates its feature flag for a new eligible PDF import. It records the chosen route. In-flight imports finish on their recorded route. |
| Change an extraction task or test a variation | Inside the **CC PDF Extractor Service**, select a versioned adapter or run profile. Change its prompt, taxonomy or response schema, or select a supported model and settings in the provider configuration. Pin the versions for each run. Production profiles must provide evidence and pass the required checks. |
| Use a new provider or PDF-reading method | Implement and test the provider or reader behind the **CC PDF Extractor Service** interface. Adapt its output to the checked-result contract and evaluate it on the same cases. |

For the same extraction task and public contract version, the **GHGI module** sends the same request and reads the same checked-result format when the service changes its internal approach. An incompatible change to the public fields or their meaning requires a new contract version. Raw model responses can differ between benchmark profiles.

### Proposed repository layout

The existing GHGI PDF pipeline uses three TypeScript files directly under `app/src/backend/`. The proposed `pdf-extraction/` folder sits beside them and contains the CC PDF Extractor Service. The pilot adds the GHGI adapter first. The example folders show where a population adapter and a CRVA adapter could live in the same service. [Existing OCR coordinator](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/PdfOcrService.ts#L662-L726) · [Mistral OCR](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/MistralOcrService.ts#L243) · [GHGI row extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/InventoryExtractionService.ts#L683)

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
    │   └── profiles/                # Examples for later benchmark comparisons
    │       ├── david-table.json         # Optional table benchmark
    │       ├── equivalent-json.json     # Optional format comparison
    │       └── production.json          # References the same adapter used by the app
    └── tests/pdf-extraction/            # Service tests and adapter fixtures
```

Edit an adapter's `prompt.md` to change its instructions and `output.schema.json` to change the fields it returns. Keep an adapter-owned taxonomy beside its schema. When CC already maintains the taxonomy, reference the canonical resource from `adapter.json`, as the GHGI adapter can do with `app/src/util/GHGI/data/gpc-reference-table.json`. Module mapping and approval stay with the owning module. Clima's conversation tools stay in `climate-advisor/service/app/tools/`.

```mermaid
flowchart LR
    A["Consumer module · Choose target fields and case context"] --> B["Consumer module · Submit authorized extraction request"]
    B --> C["CC PDF Extractor Service · Load the selected adapter version"]
    C --> D["Model provider · Read source and return candidates"]
    D --> E["CC PDF Extractor Service · Verify source and normalize"]
    E -.->|"Later consumer integration"| F["Consumer module · Map observations and prepare a draft"]
```

An adapter describes **what to extract**. The same PDF can contain both population figures and climate risks. Two modules can use the same adapter when they need the same fields and evidence. In the CRVA module prototype, users can select several categories for one file. The CC PDF Extractor Service can run the corresponding adapters and reuse the prepared pages. Confirm the FastCap module’s upload flow and required fields before connecting it.

Store each adapter and its version in the CC PDF Extractor Service. The consumer module describes the data it needs and supplies relevant details, such as city and year. The registry selects a specific adapter version and records it with the job. Consumer module owners maintain field definitions and examples. They also define how a checked observation becomes an approved module record.

Keep the job handler, adapters, model calls and evidence checks in the CC PDF Extractor Service. Use CC Core’s existing APIs for storage and permissions. The GHGI module creates inventory rows and owns review and approval. The CRVA module and the CNB module can use the same service with their own review processes.

| Resource | Purpose |
| --- | --- |
| Taxonomy | The agreed field names, IDs, categories and definitions. For example, the GHGI adapter references the Global Protocol for Community-Scale Greenhouse Gas Inventories (GPC). Give the model the relevant entries and record which version it received. |
| Output contract | Describes the reply and how the CC PDF Extractor Service reads it. Production contracts are versioned JSON Schemas stored as data. Use the same schema to describe and validate the response. Use TypeScript and Zod for the stable CC job and result envelopes. The benchmark also accepts David's original text table through its existing parser. |
| Prompt | Instructions for the model. They describe what to look for, how to distinguish reporting periods or boundaries, and how to cite the source of a proposed value or classification. |
| Rules | Deterministic source, consistency, parsing and unit rules. Code runs them in the CC PDF Extractor Service. Module-specific import policy and database validation run in the calling module. |

### Production adapter contract

Each production adapter defines the request it handles, the context it accepts, its main prompt and the schema for its response. It can also specify additional instructions in a fixed order, a taxonomy, domain checks and unit conversions. The CC PDF Extractor Service checks response format and evidence for every production adapter. A population adapter can read a sentence without needing a taxonomy or a conversion rule.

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

Give the common job, evidence and result records their own shared types. An adapter using the common observation format can reuse both the type and its validator. When registering an adapter, check which schema features the provider supports. The service validates the returned data against the full schema.

**Use a short prompt with a small output schema in production.** The prompt states the task. The schema describes what CC needs back. For example, a population adapter can ask for the reported population of a place and year. Its response contains observations with the printed value, relevant place and year, and evidence such as a physical page and a quote or region. A single sentence can supply them all. Allow an empty observations list when nothing is found, and allow unknown contextual fields or classifications. The schema checks format. The service checks source support separately.

### How to add an adapter

Keep the adapter manifest (its configuration file), prompt, taxonomy reference, output schema and test examples together in the CC repository. Adapters can share rules and schemas. Initially, load these resources when CC builds or starts, and release changes with the app. If the team later needs updates between releases, an editor can publish resources in the same format.

| Change requested by a module owner | Work required |
| --- | --- |
| Try new wording, more examples or a longer prompt | Add a prompt resource and a profile version that selects it. Declare any extra context inputs. Keep other resources pinned. |
| Add a field or an adapter that uses existing observation types | Update the schema and any taxonomy, select existing parsers and rules, and add a test example. For a population adapter, reuse the common format for place, year, count and page citation. A module can inspect results before it implements approval and storage. |
| Add nested data | Schemas can describe lists, objects and relationships. Keep stable observation IDs and evidence links for each claim. If the new shape no longer decodes into the common observation contract, register a small versioned decoder at that boundary. |
| Introduce new behavior | Implement new conversions, evidence types and domain checks inside the CC PDF Extractor Service. Register reusable rules by version. Implement destination writes in the consumer module. |

Check a bundle before registering it. Verify that each referenced resource exists, validate the schema, and run the parser and rules on example inputs and outputs. For a population adapter, include a reported number, a passage that gives no number, an ambiguous year and a broken evidence link. If a benchmark compares table and JSON formats, test both parsers with the same example first. Equivalent inputs must produce identical benchmark rows and totals. Reject an incompatible bundle before calling the provider. Record exact versions and content hashes so a retry or replay can use the original resources.

### Submit a production job

Once Core has resolved the source, the module submits the document ID and version, its destination, the requested categories and job context to the CC PDF Extractor Service. In the example, `ingestItemId` identifies the GHGI import item for review. The CC PDF Extractor Service uses CC Core to check that the caller can access both the source PDF and the destination, such as a city inventory. This example requests emissions from a PDF already stored for a GHGI import.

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

The CC PDF Extractor Service looks up the enabled adapters for the requesting module and category. If an endpoint serves one purpose, it can supply a default category. Use document type to narrow the choice only if the adapter declares such a rule. Select the configured default version and check its required context. If a category is unsupported, two adapters match, or required context is missing, tell the caller which category needs attention and which choices are available. Resolve this before starting paid work. A filename alone cannot identify the requested task.

For a request with several categories, validate all categories first. Group categories that use the same adapter and can share a search scope. Queue one job per group and return all job IDs together. The jobs share the original file and each has its own status, result and issues. Repeating the same submission returns the same jobs. For a correction, the service can reuse the earlier adapter version after checking the requested scope and permissions.

#### Accepted response payload

The submission endpoint responds with `202 Accepted`.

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

| Adapter | Model task and raw output | Checks run by the CC PDF Extractor Service |
| --- | --- | --- |
| GHGI adapter · inventory | Find reported emissions wherever the report states them, including prose, lists, tables, figures and footnotes. Return the printed label, value or notation, unit, evidence and the context needed to interpret it. Allow an unresolved classification. | Check year, emissions basis, scope and unit where applicable. Reconcile comparable totals. A proposed GPC code must resolve to the pinned taxonomy. |
| CRVA adapter · assessment fields | Extract what the report says about each requested risk, hazard, group or sector. Preserve statements and their qualifiers. | Check allowed field IDs, evidence for each relationship and coverage by requested field and section. An unsupported link between a hazard and a group remains unresolved. |
| CRVA bibliography adapter | Discover reference lists, continuations, captions and source credits. Return one source record per located entry with printed text, author/title/year where supported, and locations. | Check page or region coverage and independently identifiable entry blocks. An entry contains a `used_for` relationship only when the body or caption supports that relationship. |
| Population adapter | Extract the printed population, geography, year, unit and estimate or census label. | Check the target geography, census versus projection and date. Reuse verified observations in the CRVA module or the CNB module when those definitions match. |

**References and provenance answer different questions.** A bibliography identifies a publication the report lists. Per-value provenance identifies where this PDF supports a particular claim. Run the bibliography adapter independently when the user needs a list or the list is long. Join to assessment observations only when there is a supported in-text citation or caption. Preserve unmatched references, source credits outside the bibliography, conflicting matches and missing links. A bibliography entry alone cannot support an emissions value. A dedicated adapter can use the same model and handler as the GHGI adapter.

The current CRVA benchmark finds recognized headings in OCR text, splits references, maps batches of 30 and merges uncovered sources from the main job. Missing a heading can skip both the list and caption sources. Counting and checking entries from the same OCR cannot detect entries that OCR missed. Use this case to test semantic discovery and explicit coverage before choosing a dedicated reference pass. [Reference finder](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/references.ts) · [Result merge](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/convert.ts)

Use the model for semantic decisions such as recognizing a list in an unfamiliar language, reading a table layout or proposing a taxonomy match. Use code for schema validation, stable IDs, page boundaries, literal comparisons, counts over reliable page regions, decimal arithmetic and deterministic conversions. A pattern may suggest a page to read. A missing heading or unusual citation style must never be sufficient to skip a page or synthesize a reference. If the document layout cannot provide a reliable count, record that uncertainty and offer the page for review.

The prototype also accepts a second PDF describing a taxonomy. In that mode the model proposes the fields, and the caller supplies no data schema to validate them. For production, an adapter that uses a taxonomy selects a reviewed version. The taxonomy defines allowed IDs and meanings. The schema specifies which fields to return, their types, how many values each allows, and how to record evidence or uncertainty. If a team wants to build a taxonomy from a PDF, it can use a separate authoring step. A domain owner reviews the proposed schema before registration. [Prototype input modes](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L193)

## 3. Extraction, evidence verification and conversion

The Python service on `mr/pdf-taxonomy-extraction` is a working reference for the hosted agent session, PDF tools and candidate-file contract. Production implements the runner and provider interface inside the TypeScript backend. Its first GHGI adapter also draws on the existing CC inventory extractor. The same provider can serve other adapters. [Python agent implementation](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py) · [Existing CC inventory extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/InventoryExtractionService.ts#L683)

```mermaid
flowchart TD
    A["Runner · Load authorized PDF, adapter and context"] --> B["Provider · Read PDF and propose observations and classifications with evidence"]
    B --> C["Runner · Save raw reply, parse schema and assign observation IDs"]
    C --> D{"Verifier · Which claims does the page evidence support?"}
    D -->|"Amount, unit and scale verified"| E["Normalizer · Parse and convert the amount"]
    D -->|"Any unresolved claim"| F["Verifier · Keep the observation and flag the field"]
    E --> G["GHGI adapter · Check coverage and comparable totals"]
    F --> G
    G --> H["Runner · Save checked result, issues and stage artifacts"]
```

If a response is unusable, retain the raw output and record the failed stage. A technical retry may recover an interrupted or truncated response within the retry budget. The first release makes one content-extraction pass and records remaining gaps.

1. **Extract the printed value.** The model returns the value and unit exactly as printed, plus a quotation or image location. Every location identifies a document version and a **physical PDF page**, counted from the first page of the file. If the page has a printed label, save that too. For a table, include the row and column labels when needed. For an image, identify the relevant region. If the model receives only selected pages, translate its page numbers back to the original file.
2. **Verify in the CC PDF Extractor Service.** Use page text or layout obtained independently of the candidate response. Search the **cited page** for the complete supporting passage, exact first. A second exact comparison can normalize spaces, line breaks, ligatures, and soft hyphens. Preserve significant characters, especially digits, signs and separators. For tables, check the cell and its context. The unit may be in the header and the year in the column heading. A verbatim quote can still point to the wrong row or claim.
3. **Use fuzzy search to find evidence.** When exact matching fails, fuzzy search can point to a likely location for a repair or human review. One digit can change the meaning while leaving a high similarity score. A repaired citation goes through exact and context checks again. An unresolved fuzzy match, unclear table structure, or image-only chart reading stays flagged with the page or region. A reviewer can confirm the visual evidence and the verified observation can then go through the same conversion code.
4. **Parse and convert in the CC PDF Extractor Service.** Once the amount, unit and any required scale or basis are verified, code parses the printed number using the source's number format and known scale, then converts supported units using decimal arithmetic. Keep the printed value, printed unit, parsed amount and unit, normalized amount and unit, and the conversion rule. Unclear locale, units, scale, or gas basis produce an issue. The GHGI module can receive `100.000,00 kg CO₂e` as printed and `100 t CO₂e` as normalized. The app can format the normalized value for the user's locale.
5. **Check completeness and consistency.** Apply the adapter’s checks to the candidate set. The GHGI adapter compares only values with matching period, units, scope and reporting boundary. Record missing expected observations, unmatched totals and unknown coverage. Destination validation takes place when the module consumes the result.

The CC PDF Extractor Service checks the source evidence for every adapter. The current CRVA pipeline already checks quotations against page text. Reuse its limited text cleanup and add checks for the printed number and its context. The pilot records an unresolved citation as an issue. A later targeted reread can propose a repair. Send unclear passages or missing details to review. Prototype #3463 already checks response structure, page numbers and GHGI consistency. This design adds an independent source check and records how code converts a printed value into a standard unit. [Original PR provenance and check](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/9be591fb566f16e878668521fce93ea75d49d539/docs/PdfExtractionArchitecture.md#L214) · [CRVA quote verifier](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/plugins/ccra/verify-quotes.ts#L33) · [Prototype result validation](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L399)

### When only part of an observation is clear

In this illustrative example, the PDF gives a buildings emissions amount and unit but leaves the scope unclear. The CC PDF Extractor Service verifies the amount against the cell and the unit against its header. It can convert kilograms to tonnes. It leaves the scope open and returns the supporting page with the observation. This example expands the evidence inline. The [checked result payload](#checked-result-payload) shows how stored observations reference evidence by ID.

```json
{
  "observationId": "obs_7",
  "fieldId": "stationary_energy.buildings.emissions",
  "printed": { "value": "100.000,00", "unit": "kg CO₂e", "scope": null },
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
  "verification": {
    "status": "needs_review",
    "fields": {
      "value": { "status": "verified", "method": "exact_cell" },
      "unit": { "status": "verified", "method": "exact_header" },
      "scope": { "status": "needs_review", "issue": "scope_unresolved" }
    },
    "ruleVersion": "2"
  },
  "issues": [{ "field": "scope", "code": "scope_unresolved" }]
}
```

If the unit itself is unclear, keep the printed amount and set `normalized` to `null`. Each operation uses the fields it depends on. The overall `needs_review` status tells the caller to inspect the field outcomes.

The evidence outcome distinguishes `verified`, `needs_review`, and `failed`. Use issue codes such as `quote_not_on_page`, `number_not_in_quote`, `context_mismatch`, `ambiguous_number_format`, and `visual_review_required`. Track field coverage separately with states such as `found`, `not_found_in_scope`, `ambiguous`, and `not_searched`. A run can complete with review issues. A run with a provider, storage or contract failure gets a separate failure status.

### Where existing GHGI improvements belong

The GHGI adapter can ask the model to propose a GPC reference, scope, row type and whether the **report** includes the row in its total. Keep the printed fields, the basis for each proposal and any unresolved claims. The GHGI module can use a supported proposal directly when its inventory rules allow it. It owns the final mapping and arithmetic for **the city inventory**. For example, the adapter can identify a subtotal and its component rows. The module decides which approved rows contribute to each scope total and prevents counting the subtotal twice. The CC PDF Extractor Service may sum comparable observations to flag a discrepancy with the PDF’s own total. That check belongs to source verification.

| Existing behavior | Placement in the TypeScript design |
| --- | --- |
| Auckland inventory extraction separates scope cells, distinguishes detail rows from totals, and handles years and units. [CC-1008](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3289) | The **GHGI adapter prompt and schema** request each printed cell, its role, year, unit and context. Use shared parsing and conversion after verification. Preserve reported totals as observations. Test page selection separately on held-out PDFs before adopting it. A subset of pages can add up to a total and still omit real rows. |
| Masterton reports activities without an explicit scope. Existing code derives a GPC reference and scope from an activity class, while preserving a printed reference. [CC-1162](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3408) | The **GHGI adapter** captures the source wording and proposed activity class. Reuse the existing GHGI rule and taxonomy for a derived classification. Record its rule version and evidence separately from the printed fields. The GHGI module decides whether to use that classification in an inventory row. |
| The existing GHGI import code distinguishes gross, net and removals totals. A match to gross can hide missing forestry removals. [CC-1161](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3403) | **GHGI adapter checks** flag incompatible totals or a reported removals subtotal without supporting line items. Keep unresolved observations visible. The GHGI module decides how the reported values count in the approved inventory. |
| A cut-off model response previously looked like a valid shorter list. The legacy reader detects truncation and bounds retries. [CC-1191](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3364) | The **shared provider and runner** inspect the provider’s completion signal, validate the returned artifact, record incomplete attempts and apply a bounded technical retry. Verify the corresponding signals on the selected agent API. |
| Inventory import handles unsplit subsectors, parent and child rows, and exclusions from totals. The preview explains whether scope was printed or derived. [CC-1311](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3453) · [CC-1262](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3423) | The **GHGI adapter** identifies reported parent totals and child rows when the PDF supports that relationship. The **GHGI module** applies its import rules to decide which rows to store and which to include in the inventory total. The module records the contributing observation IDs for each mapping decision. |
| The GHGI benchmark scores precomputed outputs through the real approval and storage path. [CC-1295](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3452) | **Evaluation** reuses the existing harness for the final inventory score and separately measures observations at the CC PDF Extractor Service output. |

When the GHGI adapter cannot resolve a classification, the CC PDF Extractor Service keeps the observed amount and evidence and marks the code unresolved. This allows the evaluator to distinguish a reading failure from a classification or import failure.

Auckland and Masterton illustrate known failures in scope cells, classification and gross versus net totals. Keep these as focused regression checks alongside cases for other known failures. Use the [broader GHGI gold-set evaluation](#ghgi-evaluation-corpus) to decide whether a change improves extraction quality.

### Later quality experiment for targeted rereading

For narrative observations, an exact quote check establishes that the passage exists on the cited page. Record separately whether the passage supports a proposed interpretation, such as a connection between a hazard and a vulnerable group. Route unresolved interpretations to the consumer module for review. For text and notation values, record conversion as unnecessary and preserve the original wording.

The initial pass can inspect several pages and read long reports in batches. In the pilot, record an open issue when code detects a specific missing row, skipped appendix or incompatible total. Where completeness cannot be checked independently, record the uncertainty. The diagram and rules below describe a later experiment that uses these issues to request a bounded second pass.

```mermaid
flowchart TD
    A["CC PDF Extractor Service · Define field and page scope"] --> B["Model provider · Locate regions and read a batch"]
    B --> C["CC PDF Extractor Service · Save raw candidates and coverage"]
    C --> D{"CC PDF Extractor Service · Which checks remain open?"}
    D -->|"Experimental repair enabled and budget available"| E["Model provider · Re-read cited region or search missing section"]
    E -->|"Propose additions or corrections"| C
    D -->|"All applicable checks resolved"| F["CC PDF Extractor Service · Save checked result"]
    D -->|"Cannot verify, no progress or limit reached"| G["CC PDF Extractor Service · Save partial result with named issues"]
```

| Signal | Action and stop rule |
| --- | --- |
| A table continues on another page, an expected cell has no recorded outcome, or part of a reference list is missing | Ask the agent to read that part. For a table cell, record the printed value or notation, an observed blank, or an unresolved reading. Never turn a missing number into zero. |
| The reported total differs from the sum of extracted rows | Check the source for each value and the total. Confirm the same period, units, boundary and gross or net basis. Check for double-counted subtotals and allow for rounding at the printed precision. If the difference remains, reread the relevant pages. The source itself may contain a discrepancy. Never use the difference to invent a missing value. Even a matching total can hide offsetting errors. |
| A section has no known item count | Record searched regions and remaining uncertainty. An independent layout check or a second pass over a specific region can test for omissions. It can establish completeness only within a defined, countable scope. |
| A repair returns changes | Preserve the previous candidates. Accept additions or replacements only with fresh supporting evidence. Re-run affected checks, including totals and uniqueness, and keep both revisions if they conflict. A model cannot discard a previously verified row by omitting it from its patch. |
| A reread finds no new verified item, covers no new region and resolves no issue, or the job reaches a page, time, token or turn limit | Stop and record the reason, open issue IDs and affected fields. Show which observations passed verification and which parts of the search remain unresolved. |

In the Seattle CRVA assessment, the model returned 28–43 of 216 reported references. The result shows that entries were missing. It does not tell us why the model stopped. For long lists, record where each batch ended so the next batch can continue there. Keep the same parent job ID even if another model session is required.

If saved results suggest repeated omissions, a later experiment can compare one pass, a targeted reread and voting across independent runs with comparable budgets. In the original GHGI study, repair improved row F1 (a score combining precision and recall) in two of 57 scored runs and reduced it in eleven, even though agreement with totals improved. [CRVA assessment](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/58e926aaad1bb8bf23e49106625d8eb358133e38/docs/PdfExtractionPipelineAssessment.md#the-reference-pass) · [GHGI before-and-after results](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/benchmarks/ORIGINAL_PDF_RESULTS.md#what-repair-did)

### A real table the verifier must handle

In Auckland's 2021 inventory, physical page 46 is printed page 38. Table A-1 is an image in an otherwise searchable PDF. The residential buildings row has GPC reference I.1, separate scope columns and a total column. Scope 1 reads **196,407**, Scope 2 **450,523**, Scope 3 **33,017** and the row total **679,947**. Keep the image region, row label, scope column, unit header and the table caption with the year. A centered quote containing only 196,407 would lose the scope. The GHGI module can map the first cell to I.1.1 using the printed row and column and a versioned mapping rule. The total belongs in a reconciliation check and must not be added again. A footnote points to Table 3-2 for the meaning of cell colours, so preserve that link when inclusion depends on colour. The Round 1 key distinguishes stored values, notation, excluded values and distractors. Keep the answer key on the evaluation side. [Auckland PDF, Table A-1](https://drive.google.com/file/d/1FBeqZI42Pfy23zqW44QFezhz6OKO3Fzk/view) · [Product answer key, C-008](https://docs.google.com/spreadsheets/d/1U_kmcA94N4fVNDHIVfSy6pHUarFor7GUblTgNHIjS6A/edit)

## 4. What we store and how the result reaches the module

An **envelope** is the versioned JSON response that CC returns to a caller. In the prototype’s schema mode, `result.data` contains the values, `result.fields` contains evidence and field outcomes, and `validation` contains the checks run by the host.

In the proposed service, the model first returns observations and citations for the requested fields. The CC PDF Extractor Service assigns each observation a stable ID, checks its evidence and converts supported values. The service saves that **checked extraction result**, including unresolved issues. A connected consumer module can use it to build a **review draft**. If several adapters read the same PDF, the service can return an index of their results and any relationships supported by evidence. Each result keeps its own field IDs, versions and issues.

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

Each citation refers to the document version named in the result. Include that document reference when returning an observation on its own or linking it to an approved record. OCR can support a number from a scanned table if CC can verify the printed cell and its headers. An estimate from an image annotation is ineligible for quantitative import. If the amount or unit needs visual review, keep the raw reading and leave the converted amount empty until the required fields are verified. [Source evidence requirements, CC-1128](https://linear.app/openearth/issue/CC-1128)

When combining results, use the source version, located region, field meaning and context to identify the same observation. Keep all contributing IDs for deduplication and aggregation. Repeated numbers at different locations can represent different claims. Preserve conflicting values as alternatives with their citations. Link a bibliography entry to a claim only with evidence for that relationship. Each approved module row should resolve to its contributing observations, including after re-extraction.

```mermaid
flowchart TD
    A["CC Core · Source ID and version"] --> B["CC storage · Original PDF"]
    A --> C["CC storage · Optional page artifacts"]
    A --> D["CC storage · Job and immutable result"]
    D -.->|"Later integration: retrieve checked result"| E["Consumer module · Versioned review draft"]
    E --> F["Consumer module · Approved records and evidence history"]
```

| Data | Owner and storage | Read path |
| --- | --- | --- |
| Original PDF file and document ID | Core owns the original and its access scope. The CC PDF Extractor Service pins the shared document reference and source version. | A module, Clima or a worker asks CC for the document. CC checks permissions and returns the requested version. The catalog helps callers find it. |
| Derived page artifacts | CC stores reusable native page text, layout, OCR output, or selected rendered regions in S3. Index by source version, pages covered, artifact format and producer version. | Verifier and Clima ask CC for the needed pages or regions. Reuse artifacts produced by existing flows when their source identity and format match. |
| Extraction jobs and results | CC PostgreSQL holds agentic jobs, attempts, statuses and bounded, versioned JSON results. Keep the checked result immutable for that run. | CC links the run ID to the source version and requesting destination. Authorized module code and Clima tools read through CC. |
| Review drafts | CC ingestion storage keeps a versioned module draft with mapped values, evidence, issues and the extraction ID. | The consumer module’s UI uses its review API. Clima can read a specific authorized draft when needed. |
| Approved results and history | The owning module persists approved data. CC's commit flow retains the supporting evidence, source identity, and history needed to audit a value after extractor results expire. | Clima uses authorized module lookup tools and follows evidence references through the CC source tools. |

The **OpenAI-hosted agent can read a PDF without producing a reusable OCR file for CityCatalyst**. Treat provider files and transcripts as temporary working material. When the verifier needs page text, the CC document preparation path can use existing native text or existing OCR, extract text from the original PDF, or run OCR on the needed pages. The pilot verifier obtains or prepares the cited page independently of the model response. If it cannot establish support, return `needs_review` with the reason. CC can persist prepared pages for reuse. A separate full-document OCR pass is optional. Keep the coverage explicit so a page artifact that covers only page 17 never answers a whole-document search. Reuse CC's existing structured PDF format where it fits. [Structured page artifact format](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/StructuredDocumentArtifact.ts#L133) · [Document pool and catalog model](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/docs/IngestSpineModuleInteraction.md#L5)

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

When a run finishes, save its immutable result and a pending completion notification in one database transaction. The notification carries `runId` and `resultRef`. A consumer can receive it more than once and retrieve the same authorized result. The backend acceptance test reads the saved result through the API. Draft creation, approval and publication are separate consumer actions.

Apply the source document’s permissions and retention rules to its page text, citations, saved results and access tools. A replaced file keeps its historical identity. For a new extraction, use the available version the user selected. If the original file has been removed or access withdrawn, mark the evidence link as unavailable. Apply the module’s existing removal policy to its approved records. [Document withdrawal and supersession](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/docs/IngestSpineModuleInteraction.md#L127)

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

<a id="5-how-other-components-use-the-extractor"></a>

## 5. How other components use the CC PDF Extractor Service

| Owner | Integration task and timing |
| --- | --- |
| CC Core and ingestion | Supply an authorized source reference and access to the original. The GHGI module’s import ID may need a link to its Core document ID for the pilot. Core owns upload and duplicate handling. |
| GHGI module backend and frontend | When enabling product review, map checked observations to proposed inventory rows and retain observation IDs on approval. The frontend can follow those links to the original passage. Retry delivery by run and destination so it cannot create a second draft. |
| Domain owners and CC PDF Extractor Service team | Add a versioned adapter when a consumer defines the required fields, evidence and test documents. A CRVA adapter could extract risk statements. A population adapter could serve both the CRVA module and the CNB module. The registry supports multiple adapters from day one. |
| Climate Advisor and Clima | When connecting chat, authorize source reading separately from requesting a scoped extraction. For “what does page 89 say?”, use CC’s page tools. If the page has no prepared text, read or render the authorized original and report coverage. For “find the missing values on page 89”, request a linked extraction with the document version, page and requested fields. |
| CNB module and Climate Advisor | Keep the existing source-reading, chapter evidence and narrative drafting workflow. Request shared extraction for defined fields and retain citations with the accepted chapter inputs. [CNB upload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/api/v1/concept-notes/%5BrunId%5D/uploads/route.ts) · [Existing CNB source tool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/concept_note_source_tools.py) |

For a correction, the **extractor request** carries the authorized source, pinned adapter, fields, page scope and case context. An example scope is `{"mode":"fields_in_pages","fields":["stationary_energy.buildings.emissions"],"physicalPages":[17,18]}`. Save the checked candidates as a linked run and preserve the previous result. A correction to an approved value also needs a **module review record** with the affected row IDs, proposed edits and target revision. The consumer module checks the reviewed revision and applies selected changes atomically. If a concurrent edit changed the target, refresh the comparison before approval. These review rules are owned by the consuming module. [Existing CC review checks](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestRunner.ts#L957)

## 6. Logging, trace IDs and stage contracts

When the CC PDF Extractor Service accepts a request, assign a **trace ID**. The service, its caller and any worker use that same ID in their logs so support can follow one request. Each stage logs when it starts and how it ends. Record the owner, attempt, elapsed time, outcome, input and output IDs, schema or rule version, and any error code. Record provider usage and estimated cost separately from the provider’s bill. Save approval decisions in the module’s audit history.

| Stage and owner | What the stage receives | What it returns or saves | What to log |
| --- | --- | --- | --- |
| Resolve source and choose route · CC Core and requesting module | Existing module import or shared document reference, caller permissions and destination | Authorized `documentId`, source version and selected route | Source ID, version, route and access outcome |
| Select adapter and queue job · CC PDF Extractor Service | Authorized document reference, requested fields or pages, job context, adapter selection and submission key | `runId` and status, or reason for rejection | Job and attempt IDs, component versions, scope, budget and whether CC reused a job |
| Prepare page · CC app or its document worker | Source version, page set, preparation format | Artifact ID and coverage, or page-read issue | Pages requested and prepared, native or OCR method, page artifact reuse, latency, unreadable page count |
| Extract candidate · CC PDF Extractor Service | Pinned adapter, job context, authorized PDF or page references | Candidate result reference with coverage, or provider/contract error | Model, provider run ID, token usage, pages inspected, elapsed time, attempt, result schema version |
| Verify evidence · CC PDF Extractor Service | Candidate references and independently obtained page artifacts | Verification outcomes, issues, or, in a later repair run, a revised candidate reference | Counts by evidence kind and issue code, rule version, repair round and stop reason |
| Normalize and check consistency · CC PDF Extractor Service | Verified printed values, units, locale and adapter rules | Normalized values or conversion and consistency issues | Conversion rule IDs, counts, ambiguous locale or units, consistency outcome |
| Map observations and prepare review · Consumer module backend | Saved extraction result, destination record and its revision | Versioned review draft or mapping issues | Result and draft IDs, number of additions or changes, open issues and destination revision |
| Ask or request a repair · Climate Advisor and CC app | Authorized source or module lookup, field scope or page scope | Citation references or new extraction ID | Interaction type, resolved IDs, scope, coverage, source artifact reuse, job link or reason for no result |
| Approve and commit · Consumer module | Draft version, target revision, selected changes and reviewer identity | New record revision, audit entry or conflict | Approved change IDs or counts, old and new revisions, decision, conflict code, audit reference |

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

For offline testing, one folder per run is enough. Include an index of the files and save each output as JSON or text. In the app, store the same types of records through CC. If a benchmark uses the plain-table or equivalent-JSON format, save its raw replies, parsed rows, test import decisions and scores. Mark evidence verification and unit conversion as inapplicable for those profiles because the model returned standard units and the task did not ask for citations. The production profile also saves evidence checks and conversions. When testing a new parser or rule on an old response, link the new run to the original and record both versions.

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

Record what happened to every input. As a check, collect the input IDs from all recorded outcomes and compare them with the IDs the stage received. They must match, including after a retry. For example, keep a verified emissions amount even when its GPC code is missing. The GHGI module records whether it mapped or held the observation and why. If it later requests a new classification attempt, link that run to the original observation.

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

## 7. Quality evaluation and release criteria

For the first backend release, a developer must be able to follow one observation from the raw model reply through parsing, evidence verification and conversion to the API result. Each stage records its input and output IDs, its decision and the reason for any unresolved field or skipped conversion. When the GHGI module or benchmark maps the result to inventory rows, it records its own decision against the same observation IDs. See [the stage artifacts and an example mapping decision](#find-the-first-stage-where-a-row-was-lost).

Once the backend works, inspect the saved outputs and choose the next question to test. If a correct value disappears during mapping, replay the saved result through the mapper. If the raw reply missed a value, a new extraction comparison may help. Choose any new paid runs at that point.

<a id="three-run-configurations"></a>

### Possible evaluation profiles

A **run profile** is a small versioned configuration file. It selects the prompt, any taxonomy supplied to the model, the response format, its parser and the checks to run. The table gives examples the team may use or replace. The first release must deliver checked observations with source evidence, as illustrated by C. Each benchmark comparison is optional. The shared runner resolves the profile, supplies its declared inputs, saves the raw reply and invokes the named parser. Downstream code receives typed records.

| GHGI profile | What the model receives and returns | How CC processes the reply |
| --- | --- | --- |
| A · Plain table | Give the runner the same PDF and instructions David gave Claude Chat. For the named city and year, return one row per reported emissions source or subsector in a seven-column table, followed by the reported total, total type and reporting year. | David's fixed parser produces benchmark rows and totals. Score through the existing isolated import. |
| B · Equivalent JSON | Use the same PDF, task and context. Ask for JSON with the same seven fields, meanings, allowed blanks, units and three summary values. | Validate the JSON and convert it into the same benchmark rows and totals as A. Use the same import and scorer. |
| C · Source observations | A short extraction request, pinned domain definitions and the production JSON Schema. Return printed values, units, relevant context and citations. | The CC PDF Extractor Service verifies evidence, converts supported values and returns checked observations. The benchmark mapper sends rows and totals to the same isolated import and scorer. In production, the GHGI module maps observations when its review integration is enabled. |

Choose profiles according to the question. A and B can test whether asking for the same fields in a table or in JSON changes the delivered rows. A and C can compare the simple chat task with the full production workflow. B and C can explore the combined effect of asking for source evidence and applying the production checks. For a comparison of output contracts, use the same PDF, model, reasoning effort, tools, case context, number of attempts and budget. Disable automatic repair and record any differences from the consumer chat setup.

The registry maps each versioned output contract to a parser and the record type it produces. A and B produce GHGI benchmark rows. C produces source observations. CC chooses the destination from the calling context. The benchmark uses an isolated inventory even when it exercises the real approval code. The production PDF route accepts only an approved evidence-bearing profile and always runs its required checks before module review.

If the team selects those profiles for an offline comparison, the experiment file could look like this.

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

### Which model tools to try

Start with a short extraction request and let the agent choose how to read the PDF. A population figure in a paragraph can be supported by the quoted sentence and page. A value whose meaning comes from a table header also needs the relevant header. A figure can need a region and legend. Collect the context that supports the individual claim. A full table map, page-by-page model narrative or layout-specific prompt is optional. Introduce one only if replay identifies a repeated source-reading failure and the benchmark shows that the addition recovers verified observations at an acceptable cost.

The prototype already gives the hosted agent the original file, pdfplumber, pypdf, Pillow, Poppler and Tesseract in a network-disabled environment. Mistral text is an optional additional input. A second general-purpose code interpreter would duplicate much of that capability. If saved outputs suggest the model missed cells or headers, one possible experiment is to compare its current tool route with explicit page-image input. Give either route the same page range and downstream verifier. [Prototype environment](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L211)

OpenAI’s Responses API can supply both text and page images from a PDF to a vision-capable model. If testing it, send selected pages or cropped regions and record their page numbers in the original file. The prototype uses the Agents sessions endpoint, so check the chosen endpoint and model together. Hosted File Search can suggest passages for a Clima question. Search results can miss an image table or a continuation page. For a full-document task, record which pages were covered. Compare tools by the additional verified values found, incorrect results, elapsed time and cost. [OpenAI PDF inputs](https://developers.openai.com/api/docs/guides/file-inputs) · [OpenAI File Search](https://developers.openai.com/api/docs/guides/tools-file-search)

### GHGI evaluation corpus

When measuring overall GHGI quality, evaluate the GHGI adapter on the full available set of distinct GHGI PDF cases with gold answer keys. Keep a versioned case list that records the PDF and key versions, supported metrics, key verification level and whether the case was used to develop any reader, prompt or rule. Reconcile the shared case manifest with the later study manifests by case ID and source version. For each planned case, record its outcome or the reason it could not be scored. Keep refused and failed attempts visible under the benchmark’s failure policy.

| Use | Which cases and what to report |
| --- | --- |
| Development and regression | Use available development cases across the corpus to investigate losses and compare changes. Auckland and Masterton are examples of specific regressions. Add a focused check whenever another report exposes a failure. Cases used to choose a prompt, rule or page-selection method remain development cases. |
| Release and baseline comparison | Freeze prompts, rules and settings before running all eligible held-out cases. Compare the CC PDF Extractor Service, the legacy inventory reader and available chat baselines on the same documents, answer-key versions and scorer. Report how many cases each comparison covers. If previously held-out cases informed a change, disclose that exposure and use fresh unseen cases for an independent claim. |
| Metrics supported by the key | For row-keyed cases, report recall and precision at the checked-result and stored-inventory stages wherever the key supports matching. For total-only cases, report total accuracy within the agreed tolerance. Report fully hand-verified keys separately from sample-verified keys, with per-document results, denominators and failure counts. |

The `develop` manifest reviewed for this design lists 27 GHGI cases, including five marked total-only. A later historical study evaluated nine cases and identified seven as fully held out for that comparison. The lists overlap. These counts describe those snapshots. Use the current versioned corpus for each new evaluation. [Benchmark case manifest](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/benchmarks/pdf/cases.json) · [Held-out study and case definitions](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/docs/ingestion-accuracy-runs/heldout-agent-baseline-2026-12-01.md)

### How to decide whether the new path is better

For a comparison that measures stored inventory rows, use the same isolated benchmark import, approval rules and scorer for each selected approach. Freeze the configurations before scoring the held-out documents.

1. **Keep the comparison consistent.** Fix the documents, reporting years, answer-key versions, import rules, tolerances and scorer before comparing runs. Use development cases to investigate errors and adjust adapters. Once the design is fixed, evaluate it on held-out documents whose answers were not used for tuning. Under the benchmark rules, a refusal, timeout or import held for review counts as zero delivered recall. Report precision for scored outputs and state the denominator. Report fully verified keys separately from keys checked only on a sample. Also show results for accepted inputs so readers can see the effect of upload failures.
2. **Locate losses before buying more runs.** On development cases compare raw source recall, evidence-verified recall, correctly normalized recall and actual stored-row recall. Use compatible matching rules and report how many items could be matched at each boundary. Source-row metrics may count cells while import groups can sum several cells. Link members and evaluate group values at the import boundary. Count wrong source values, wrong mappings, suppressed parents, conflicts, missing provenance and false positives. Record cases where the stage of loss cannot be assigned. At the checked-result boundary, report precision and recall where the key supports matching. Keep verified-source and stored-inventory denominators explicit.
3. **Compare like with like.** Save the raw and final results for each selected approach. If the question concerns the gap to Claude Chat, one option is to repeat its table task on the new runner with David’s parser. Match the model and reasoning effort as closely as possible and document any difference. If a gap persists, change one factor per follow-up experiment. Report per-document recall and precision, verified citations where collected, cost and elapsed time. Repeat finalist variants before choosing a default. [David's prompts and scoring method](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)
4. **Measure the GHGI quality goal after the backend works.** The target is **at least 80% end-to-end recall on held-out rows**, measured after the benchmark applies the GHGI module’s mapping and approval rules. Recall is the share of expected rows that reach the inventory with the correct classification and value. Precision is the share of scored stored groups that match the key. For the same eligible cases, require precision to stay at least as high as CC’s baseline. CC measured 92% precision on the six PDFs it processed. To claim better performance than a consumer chat, measure both metrics again on the same blind set. The comparison to beat was 85% chat recall on seven documents. Claude’s precision was 97% on the six processed documents. Report F1, per-document outcomes and variation across documents and repeats. Passing 80% recall alone would fall short of the published Claude recall.
5. **Check evidence quality and CRVA results separately.** Reopen approved quantitative values and check that their links still lead to the correct version of the source. Audit a blind sample of verified values, headers and conversions. Report how many values were verified, how many passed incorrectly and how many needed review. When evaluating a CRVA adapter, report the share judged correct and the omissions for each field. Show results with and without the bibliography field (A1.2a) and test a fresh report. Agree on quality targets for each adapter before evaluating release candidates.

These are build and evaluation decisions. The target TypeScript pipeline has no measured recall or precision result yet. The benchmark figures above belong to the existing implementations.

### Release checks by owner

| Owner and milestone | What to verify |
| --- | --- |
| CC PDF Extractor Service · first backend release | Through the API alone, submit an authorized document reference, retrieve the checked result and follow a verified observation to its PDF page and passage. Check that unresolved observations retain their evidence and reason. Test denied access, duplicate and interrupted submissions, partial results, misleading quote matches, and locale and unit conversion. |
| CC PDF Extractor Service team and benchmark owners · after the first working backend | Inspect saved stage outputs and agree on the question to answer. Replay saved results when possible. For a comparison that needs new extraction runs, choose the relevant profiles and cases. Report supported observations at the service output and stored inventory rows after mapping wherever the answer keys support both measures. |
| GHGI module backend · when enabling PDF routing | Exercise legacy PDF and structured imports with the feature flag on and off. Verify that only newly submitted eligible PDF jobs change route and that in-flight jobs finish on their recorded route. |
| GHGI module backend and frontend · when enabling review | Follow an approved inventory row back through its observation ID to the correct source passage. Check that the module records the reason for a held or excluded observation. |
| Climate Advisor and consuming module · before enabling corrections | Climate Advisor checks run-scoped access. The module checks the target revision at approval and handles a concurrent edit. |
| CC PDF Extractor Service · before enabling automatic rereading | Compare verified row recall, precision and agreement with comparable totals before and after repair. [Prototype repair results](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/benchmarks/ORIGINAL_PDF_RESULTS.md#L24) |

## Evidence behind the design

### What the December benchmark changes

The first pilot must tell us **where each missing row went**. At present a correct source observation can disappear between the model response and approval in the GHGI module. A better prompt can increase the number of candidates and still deliver fewer correct inventory rows. The design therefore requires a source observation with evidence, a separate mapping decision and a recorded outcome for every candidate. The proposed quality gates apply to what reaches the module. [Code assessment, PR #3500](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/58e926aaad1bb8bf23e49106625d8eb358133e38/docs/PdfExtractionPipelineAssessment.md) · [GHGI comparison](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0) · [Benchmark discussion](https://openearthfoundation.slack.com/archives/D0BDQF106TF/p1796328820625259)

| Mean GHGI row recall, through the same import and approval scorer | CC agent | Claude plain / with skill | ChatGPT plain / with skill |
| --- | ---: | ---: | ---: |
| Seven fully held-out PDFs as supplied, including a refused upload | 64% | 84% / 85% | 80% / 76% |
| Six fully held-out PDFs processed by CC | 75% | 84% / 87% | 83% / 80% |
| Four fully verified keys, C-033 to C-036, as supplied | 50% | 74% / 78% | 68% / 64% |

On the six processed PDFs, row **precision** was 92% for CC, 97% for both Claude variants, and 95% / 93% for ChatGPT. Missing key rows per run were 19 for CC, 9 for both Claude variants, and 10 / 14 for ChatGPT. CC also dropped 19 candidate rows lacking a GPC reference and 13 lacking both a value and a notation key. These groups need tracing. A dropped candidate could be a duplicate, an irrelevant row or a real omission. Adding the counts would misstate how many rows can be recovered. [CC-1341 comparison and metric definitions](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

Worcester opens without a password, but the prototype rejects files marked as encrypted. In a controlled rerun, an authorized decrypted copy scored 71% recall for Worcester and raised the seven-case average to 75%. Record whether Core accepted the upload and whether the CC PDF Extractor Service could read the authorized source. Keep those outcomes separate when scoring the run.

Long Beach was outside the seven fully held-out cases. The import stopped because rows disagreed about which values belonged in the total. Replaying the import without the conflicting rows produced only 41% recall. Keep those rows available for review and keep the module’s approval checks. [Prototype input handling](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/api.py) · [Held-out report](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/docs/ingestion-accuracy-runs/heldout-agent-baseline-2026-12-01.md) · [Controlled reruns](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

The benchmark establishes an end-to-end gap. The models, reasoning settings, PDF readers and output contracts differed. The chats had one attempt per case and the pipeline had three. The chats used a simple table and the CC run had optional Mistral OCR disabled. A more detailed skill added one recall point for Claude and lost four for ChatGPT on the seven. These data do not isolate a model, prompt, OCR or schema effect. [Comparison method and limitations](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

### What the code actually implements

| Path checked | Behavior that matters for the design |
| --- | --- |
| Shared Python prototype | The model writes `extraction.json`. The host checks the contract, leaf evidence, physical page bounds and reported coverage. The GHGI v2 rules also check signs, scope, notation and conditional reconciliation against a source total. The API defaults automatic repair to off, defaults the limit to three when enabled and accepts limits from one to five. Its job history already records each candidate, changed paths and issue changes. A clean shape or a list of pages the model says it read cannot establish recall. [Provider](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L399) · [GHGI checks](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/ghgi.py#L18) · [Job history and repair](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/jobs.py#L223) |
| GHGI benchmark | Three independent attempts measure variability. Each goes through the real import separately. The benchmark reader selects data rows and omits the leaf evidence. The mapper skips information rows and marks excluded rows to keep them out of the total. Import can combine, suppress or hold rows. The score measures stored reference/scope groups and their values. [Benchmark reader](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/rows-dir.ts) · [Mapper](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts#L52) · [Import rules](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ECRFImportService.ts) |
| CRVA benchmark | Three parallel jobs are combined by a two-of-three vote. Existing quote checks use cached OCR. The reference pass is run once and its items are shared across jobs, so agreement on those items is not independent. An earlier prompt gained roughly 3–6 percentage points in share correct from voting on two cities, at about three times the input tokens. PR #3500 quotes an earlier 65.9% / 56.7% result. PR #3443 reports a later combined evaluation at 67.7% / 57.9% for Buenos Aires / Seattle. With the bibliography field excluded, those scores were 57.5% / 14.3%. Share correct is a judged CRVA item metric and needs its own scorecard. [CRVA evaluation and dated results](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3443) · [Run orchestration](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/run-agentic-refs.ts) · [Conversion](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/6b050b970/app/scripts/crva-agentic-extraction/convert.ts) |
