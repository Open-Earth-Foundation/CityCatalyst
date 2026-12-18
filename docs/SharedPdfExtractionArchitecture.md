# CC PDF Extractor Service architecture

## What we are building

The CC PDF Extractor Service accepts an authorized reference to a PDF already stored by CityCatalyst, the data categories a caller needs, and the context for the request. The caller submits this request through `submitExtraction(request)`. The service selects a registered adapter for each requested category and returns a `runId` for each queued job. When the run finishes, the caller can retrieve the printed observations, their source evidence, verification outcomes, supported conversions and unresolved issues. The first release delivers this contract with the greenhouse gas inventory (GHGI) adapter.

Build the **CC PDF Extractor Service** in TypeScript inside CityCatalyst (CC). **CC Core** owns uploads, source storage, duplicate handling and access. A **consumer module**, such as the **GHGI module** or the **CRVA module**, requests data and owns its destination records. An **adapter** belongs to the CC PDF Extractor Service. For example, the **GHGI adapter** defines inventory fields, instructions and checks. The service returns checked observations with stable IDs. The GHGI module decides which observations to map, approve, store and count.

### Backend inputs and outputs

When a run completes, the service records a pending notification with `runId` and `resultRef`. A consumer module can retrieve the result through the API before it implements a review interface.

| When | What crosses the service boundary | Example payload |
| --- | --- | --- |
| A consumer module submits a request | Its request carries the source `documentId` and version, the requesting module and destination, the categories to extract, the search scope and relevant context. A [submission key](#safe-submission-retries) allows safe retries. | [GHGI module request](#extraction-request-payload) |
| The service accepts the request | It returns `202 Accepted` with the source reference and a list of queued jobs. Each job has a `runId`, its categories and the selected adapter version. | [Accepted response](#accepted-response-payload) |
| A caller checks the run | It supplies the `runId`. When the job completes, the status response includes a `resultRef` for the saved result and a summary of any review needs. | [Completed run](#completed-run-payload) |
| A caller retrieves the result | The checked result links each observation to its printed value, stable `observationId`, page and supporting [quote or region](#quotes-and-source-locations). It includes verification outcomes, any supported conversions, coverage and unresolved issues. The source version and adapter version identify how the result was produced. | [Checked result with evidence](#checked-result-payload) |

**Design status.** API names, schema versions and payloads are proposed. Existing behavior refers to the linked CityCatalyst snapshot and prototypes. [Architecture PR #3474](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3474/changes) · [extractor prototype PR #3463](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3463) · [CityCatalyst `develop` snapshot](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/68619c154a79b0d99487c3b765aad2b6f384deed)

## From document reference to checked result

For example, a city uploads its climate plan through the GHGI module. The module requests emissions from `doc-123` with the GHGI adapter. Later, the climate risk and vulnerability assessment (CRVA) module requests flood risks from `doc-123` with a CRVA adapter. Clima can ask to reread page 89 using the same ID. Each extraction gets its own `runId`. Its result records the shared document ID, source version and adapter version, so a reviewer can trace each value to the file and the run that produced it. A simple page lookup can read existing evidence directly.

```mermaid
flowchart TD
    U["Consumer module · Upload or select a PDF"] --> I["CC Core · Store or resolve the original and check access"]
    I -->|"documentId and source version"| M["Consumer module · Add categories, destination and context"]
    M -->|"Submit extraction request"| R
    subgraph X["CC PDF Extractor Service"]
        R["Check access through Core and resolve registered adapter"] --> J["Queue run and return runId"]
        J --> E["Extract observations and save evidence"]
        E --> V["Verify evidence, then normalize accepted values"]
        V --> O["Save result with documentId, version and runId"]
    end
    O -.->|"Later product integration"| D["Consumer module · Review and approve"]
    O -.->|"Later source access"| C["Clima · Read evidence with permission"]
```

### Build order

The first release runs the GHGI adapter behind a feature flag, with one active background job and one extraction pass per job. Verify it through the backend API with a saved model response and a known PDF passage.

1. Submit an authorized PDF reference and retrieve the checked result. Follow a verified observation by ID from the raw reply through parsing, evidence verification and supported unit conversion to the result. Its source version, page and citation must identify the printed value.
2. Include a reported emissions amount whose scope is unclear. Verify that the result keeps the amount and evidence and gives a reason for the unresolved scope.

Start with [the extraction pipeline](#3-extraction-evidence-verification-and-conversion), [GHGI extraction and inventory responsibilities](#how-the-ghgi-adapter-and-ghgi-module-handle-reported-emissions) and [the artifacts retained at each step](#find-the-first-stage-where-a-row-was-lost).

## 1. Ownership and routing

The GHGI module stores an uploaded PDF in S3 and records the storage key on `ImportedInventoryFile`. At routing rollout, its PDF-only `/extract` endpoint resolves that import to an authorized Core `documentId` and version when selecting the CC PDF Extractor Service. Other modules can submit a Core document reference directly. [GHGI upload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/route.ts#L570-L605) · [Current PDF endpoint](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/%5BimportedFileId%5D/extract/route.ts#L82-L110)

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
| **CC Core** | Owns uploads, original storage and access. Its document pool can reuse an active document by content hash within the same city, project and organization scope. It accepts a storage key or stored content and checks access when a caller reuses a document by ID. [Document pool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/ingest/IngestDocumentPoolService.ts#L109-L149) · [Reuse by ID](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/app/api/v1/modules/%5Bmodule%5D/ingest/from-document/%5BdocumentId%5D/route.ts#L71-L97) |
| **CC PDF Extractor Service** (`app/src/backend/pdf-extraction/`, proposed) | Records runs and their results, runs the selected adapter, calls the model provider, checks the evidence and converts supported values. The provider uses temporary working copies during a job. |
| **Consumer module** (for example, the GHGI module or the CRVA module) | Converts observations into the module’s record format, applies its business rules, presents the draft for review and saves approved changes where a record store exists. |
| **Climate Advisor** | Hosts the Clima conversation and manages chapter drafting for the Concept Note Builder (CNB) module. |

The GHGI module evaluates the flag when it first queues an eligible PDF. The default is off. Save the selected route on the import and use it for processing, status, review and retries. Turning the flag off affects new imports. In-flight imports finish on their saved route. A failed extraction is visible and can be retried.

The existing PDF route uses optical character recognition (OCR) and inventory extraction. Structured eCRF and near-eCRF files keep their existing parser and approval flow. [Existing OCR coordinator](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/PdfOcrService.ts#L662-L726) · [Mistral OCR](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/MistralOcrService.ts#L243) · [GHGI row extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/InventoryExtractionService.ts#L683) · [GHGI runner contract](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/docs/IngestSpineModuleInteraction.md#L73)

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

Kubernetes already calls an authenticated route in `cc-web` to process leased `PdfOcrJob` records and deliver source artifacts for the CNB module. Reuse the timer and lease pattern. Give the CC PDF Extractor Service its own scheduled route and durable job record for provider state and completion notifications. [OCR job processor](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/PdfOcrService.ts#L785) · [OCR job model](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/PdfOcrJob.ts#L29)

Store jobs in PostgreSQL. The pilot runs the job handler in `cc-web` with a deployment-wide concurrency limit of one. A database transaction claims the job and reserves capacity so concurrent timer calls on different app replicas cannot both start work. A job waiting for the model provider still counts as active. When an app process claims the job, the database grants it a **lease**, a time-limited right to work on that job. The process renews the lease while it works. If it stops, the next process takes over the same active job from its saved checkpoint. Expiring a handler lease does not release capacity for a different job while provider work is pending.

If the provider request timed out before the CC PDF Extractor Service saved the run ID, use the recorded submission key to check whether the provider started it. If the provider cannot tell, flag the job for investigation. Limit the work and execution time of each authenticated call. The existing OCR timer prevents overlapping calls and limits each request to 585 seconds. Increase the interval between provider status checks while a job is pending. A provider completion notification can trigger the same handler earlier. [Production OCR timer](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/k8s/prod/cc-prod-process-pdf-ocr-jobs.yml#L7)

### Later extractor improvements

| Improvement | When to implement it |
| --- | --- |
| More concurrent jobs | Increase the shared limit when the 95th percentile (p95) of queue wait repeatedly exceeds the agreed wait target and the app has resource headroom. Until the team sets a target from pilot traffic, use a sustained queue wait longer than a typical extraction as a signal to investigate. Check sample size, provider request/token limits and the spend budget before raising the limit. |
| Separate worker deployment | Move the same handler when extraction strains app CPU or memory, or slows web requests. Keep the same queue, leases and concurrency limit during the move. Choose either change first based on the measured bottleneck. |
| Reuse a previous extraction to save processing cost | Consider this when repeated equivalent work costs enough to justify it. Match authorized scope, source version, request scope and context, adapter resources, model and settings. The pilot already saves each run and handles retries of the same submission. Core owns duplicate PDF uploads. |
| Targeted automatic rereading | Test a bounded second pass when the one-pass result identifies a specific gap. Enable it only after measuring verified rows recovered, errors introduced and extra cost. See [repair triggers and stop rules](#later-quality-experiment-for-targeted-rereading). |

## 2. Adapters and execution

### What can be swapped

| Change | Who makes it and what it affects |
| --- | --- |
| Choose legacy or new PDF extraction | At routing rollout, the **GHGI module** evaluates its feature flag for a new eligible PDF import. It records the chosen route. In-flight imports finish on their recorded route. |
| Change an extraction task or test a variation | The service team updates a typed adapter or provider settings and pins the versions used by each run. Benchmark owners can compare prompts or formats in an isolated test inventory. Production always applies evidence checks. |
| Change how a PDF is extracted | Implement `PdfDataExtractionMethod` for a different provider, direct PDF input, OCR, page images or a combination. Each method returns candidate data for the same CC verification and conversion stages. |

For the same extraction task and public contract version, the **GHGI module** sends the same request and reads the same checked-result format when the service changes its internal approach. An incompatible change to the public fields or their meaning requires a new contract version. Raw model responses can differ between benchmark profiles.

### Replaceable PDF data extraction method

The adapter defines **what** to extract. The method owns **how** to get from the authorized PDF to candidate observations. For example, one method can send the original PDF directly to a provider. Another can run OCR, select page images and send them to a different model. Both return printed values, proposed classifications and available citations in the adapter's output shape. The runner saves the raw output, validates the candidates and records any missing evidence.

```ts
interface PdfDataExtractionMethod {
  start(input: ExtractionMethodInput, submissionKey: string): Promise<ExtractionStep>;
  resume(input: ExtractionMethodInput, checkpoint: MethodCheckpoint): Promise<ExtractionStep>;
}

type ExtractionStep =
  | { state: "pending"; checkpoint: MethodCheckpoint }
  | { state: "complete"; rawOutput: ArtifactRef; candidates: unknown }
  | { state: "failed"; issue: ExtractionIssue; rawOutput?: ArtifactRef };
```

`ExtractionMethodInput` carries the authorized document version, requested scope, context and pinned adapter resources. A checkpoint identifies the last durable step and any provider job that can be resumed. For a multi-step method, save the planned submission before each paid call and checkpoint its outcome before starting the next step. Preserve raw artifacts from intermediate steps and link them to the run. The runner validates `candidates` against the adapter schema, then runs the independent evidence verifier and deterministic conversions. Adapters and the runner use no vendor SDKs.

Configure one default method per CC deployment for the pilot. At submission, pin its ID and version, provider, model, settings and tool configuration on the run. In-flight jobs resume with their pinned configuration. Benchmarks can select another method without changing the deployment default or consumer API.

### Proposed repository layout

The proposed `app/src/backend/pdf-extraction/` folder contains the CC PDF Extractor Service. The GHGI adapter ships first. The population and CRVA adapter folders illustrate where future adapters would live.

```text
CityCatalyst/
└── app/
    ├── src/backend/pdf-extraction/
    │   ├── service.ts                   # submitExtraction(request), run status and result lookup
    │   ├── registry.ts                  # Import adapters and resolve by consumer module and category
    │   ├── runner.ts                    # Run each stage and record its output
    │   ├── contracts.ts                 # Adapter, extraction method, request and result types
    │   ├── store.ts                     # Persist job state and stage artifact references
    │   ├── verify-evidence.ts           # Check claims against source pages and regions
    │   ├── normalize.ts                 # Parse printed numbers and convert supported units
    │   ├── methods/
    │   │   └── openai-agents.ts         # First method: hosted PDF tools, SDK calls and checkpoints
    │   └── adapters/
    │       ├── ghgi-inventory/
    │       │   ├── adapter.ts           # Typed definition with version, resources and checks
    │       │   ├── prompt.md            # Primary extraction instructions
    │       │   ├── schemas.ts           # Context and model-output Zod schemas
    │       │   ├── prompts/
    │       │   │   └── notation-keys.md # Optional instructions selected by the adapter
    │       │   └── checks.ts            # GHGI-specific checks such as comparable totals
    │       ├── population/              # Reuses shared checks
    │       │   ├── adapter.ts
    │       │   ├── prompt.md
    │       │   └── schemas.ts
    │       └── crva-risk/               # Later adapter for risk assessment fields
    ├── scripts/pdf-benchmark/
    │   └── profiles/                # Examples for later benchmark comparisons
    │       ├── david-table.ts         # Optional table benchmark
    │       ├── equivalent-json.ts     # Optional format comparison
    │       └── production.ts          # References the same adapter used by the app
    └── tests/pdf-extraction/            # Service tests and adapter fixtures
```

Edit `prompt.md` to change the instructions and `schemas.ts` to change the expected fields. Keep shared taxonomies in their existing locations. The GHGI adapter can import CC’s GPC reference table from `app/src/util/GHGI/data/gpc-reference-table.json`. Package the Markdown resources with the app and resolve them relative to their adapter. Clima’s conversation tools stay in `climate-advisor/service/app/tools/`.

An adapter defines which fields to extract. For example, a CRVA report can contain both risk statements and population figures. One request can select several categories and reuse the same prepared pages across adapters.

Consumer module owners define the fields and examples they need. The CC PDF Extractor Service owns the adapter and records its ID and version on each job. The consumer module owns final mapping and approval.

| Resource | Purpose |
| --- | --- |
| Taxonomy | The agreed field names, IDs, categories and definitions. For example, the GHGI adapter references the Global Protocol for Community-Scale Greenhouse Gas Inventories (GPC). Give the model the relevant entries and record which version it received. |
| Output contract | A Zod schema defines the expected model response. Infer the TypeScript type from it, derive the provider’s JSON Schema from it, and validate each raw response in CC. The service also validates its public request and result contracts. |
| Prompt | Instructions for the model. They describe what to look for, how to distinguish reporting periods or boundaries, and how to cite the source of a proposed value or classification. |
| Rules | Deterministic source, consistency, parsing and unit rules. For each quantitative field that needs normalization, the adapter declares the target unit used by the corresponding CC reporting or import contract. The service runs the conversion in code. Module-specific import policy and database validation run in the calling module. |

### Production adapter contract

A consumer module calls the typed service function with the [extraction request](#extraction-request-payload). Inside the service, `registry.ts` explicitly imports the supported adapters. `resolveAdapter(requestingModule, category)` selects the default registered version for one requested category. The shared runner uses that definition to read the PDF, verify the evidence and convert supported values.

This follows the existing ingestion registry’s explicit selection and the GHGI capability registry’s typed definitions with direct schema references. The extractor uses its own `ExtractionAdapter` interface because review, approval and writes belong to the consumer module. [Ingestion registry](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/ingest/registry.ts) · [Ingestion plugin interface](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/ingest/plugin.ts) · [GHGI capability registry](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/agentic/ghgi/inventory/registry.ts)

Example from the proposed `adapters/ghgi-inventory/adapter.ts`. The service loads this definition from the repository. The GHGI module sends only its extraction request.

```ts
import type { ExtractionAdapter } from "../../contracts";
import gpcTaxonomy from "@/util/GHGI/data/gpc-reference-table.json";
import { contextSchema, observationsSchema } from "./schemas";
import { checkComparableTotals } from "./checks";

export const ghgiAdapter = {
  id: "ghgi.report_rows",
  version: "1.0.0",
  matches: [{ module: "ghgi", category: "inventory_emissions" }],
  contextSchema,
  outputSchema: observationsSchema,
  prompt: "prompt.md",
  additionalPrompts: ["prompts/notation-keys.md"],
  taxonomies: [gpcTaxonomy],
  checks: [checkComparableTotals],
} satisfies ExtractionAdapter;
```

`ExtractionAdapter` types the routing keys, schemas, prompt resources, taxonomies and domain-check functions. Optional checks run on the shared observation contract. Every production run includes the service’s evidence checks. Compose the model input from shared instructions, the adapter prompt and any additional prompts in order, then the relevant taxonomy entries, job context and authorized PDF. Save the assembled request or the exact inputs needed to rebuild it.

**Runtime validation.** Define the model-output schema in Zod and derive its TypeScript type with `z.infer`. The provider integration converts that schema to its supported JSON Schema format. Check compatibility when registering the adapter. Treat the raw response as `unknown` until CC validates it against the original Zod schema.

Share the job, evidence and checked-result types across adapters. Increment the adapter version when a prompt, schema, taxonomy, decoder or rule changes. Record resource hashes and the code revision, including shared checks, so a retry can use the same behavior.

**Use a short prompt with a small output schema in production.** The prompt states the task. The schema describes what CC needs back. For example, a population adapter can ask for the reported population of a place and year. Its response contains observations with the printed value, relevant place and year, and evidence such as a physical page and a quote or region. A single sentence can supply them all. Allow an empty observations list when nothing is found, and allow unknown contextual fields or classifications. The schema checks format. The service checks source support separately.

### How to add an adapter

Add an `adapter.ts` that implements `ExtractionAdapter`, a prompt, schemas and test fixtures. Import the adapter explicitly in `registry.ts` and declare which consumer modules and categories can use it. Release adapter code and resources with the CC app. An adapter can reuse a shared schema and check functions.

| Change requested by a module owner | Work required |
| --- | --- |
| Try new wording or examples | Edit the prompt file or add an ordered prompt resource in `adapter.ts`. Update the context schema if new inputs are required. Pin the new adapter version. |
| Add a field or an adapter that uses existing observation types | Update the schema and any taxonomy, select existing parsers and rules, and add a test example. For a population adapter, reuse the common format for place, year, count and page citation. A module can inspect results before it implements approval and storage. |
| Add nested data | Schemas can describe lists, objects and relationships. Keep stable observation IDs and evidence links for each claim. If the new shape no longer decodes into the common observation contract, reference a typed, versioned decoder from the adapter to produce common observations. |
| Introduce new behavior | Implement new conversions, evidence types and domain checks inside the CC PDF Extractor Service. Reference shared functions directly and record their versions. Implement destination writes in the consumer module. |

Check each adapter at registration. Verify that each referenced resource exists, validate the schema, and run the parser and rules on example inputs and outputs. For a population adapter, include a reported number, a passage that gives no number, an ambiguous year and a broken evidence link. If a benchmark compares table and JSON formats, test both parsers with the same example first. Equivalent inputs must produce identical benchmark rows and totals. Reject an incompatible adapter before calling the provider. Record exact versions and content hashes so a retry or replay can use the original resources.

### Submit a production job

Once Core has resolved the source, the consumer module calls `submitExtraction(request)` with the document ID and version, its destination, the requested categories and job context. An authorized HTTP handler parses the same request and calls the same function. In the example, `ingestItemId` identifies the GHGI import item for review. The CC PDF Extractor Service uses CC Core to check that the caller can access both the source PDF and the destination, such as a city inventory. This example requests emissions from a PDF already stored for a GHGI import.

#### Extraction request payload

```json
{
  "contractVersion": "1",
  "requestingModule": "ghgi",
  "ingestItemId": "item_41",
  "idempotencyKey": "02df9383-aeed-4523-86b8-33c085e01851",
  "source": { "documentId": "doc-123", "version": 1 },
  "requestedCategories": ["inventory_emissions"],
  "documentType": "inventory_report",
  "scope": { "mode": "full_document" },
  "context": { "reportingYear": 2024, "inventoryBoundary": "citywide" }
}
```

For a new submission, call `resolveAdapter(requestingModule, category)` for each requested category and validate the context with the selected adapter’s schema. A single-purpose endpoint can supply a default category. When a route declares a document-type restriction, check it against the request metadata. If no enabled adapter matches, several match, or required context is missing, return the category and the reason before starting paid work. Keep routing keys separate from the authorization check.

For a request with several categories, validate all categories first. Group categories that use the same adapter and can share a search scope. Queue one job per group and return all job IDs together. The jobs share the original file and each has its own status, result and issues. Repeating the same submission returns the same jobs. Queued jobs and retries load their pinned adapter ID and version. If that version is unavailable, return a visible issue. For a correction, the service can reuse the earlier adapter version after checking the requested scope and permissions.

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

#### Safe submission retries

The consumer module generates a UUID once for each deliberate submission. It saves the key and the complete request together before the first call. After a timeout or restart, it resends that saved request. The user never has to manage the key.

| Request | CC PDF Extractor Service response |
| --- | --- |
| New key and valid request | In one PostgreSQL transaction, save the submission, its input fingerprint and all queued jobs. Return their run IDs. |
| Same key and same inputs, including simultaneous retries | Return the original run IDs and their current statuses, even after a configuration change. A failed run keeps its status. Starting another attempt requires an explicit retry action. |
| Same key and different inputs | Return HTTP `409 Conflict` with code `idempotency_key_reused`. Queue no work. The caller can inspect the original run if authorized. |

For example, the GHGI module submits reporting year 2023 with key K1. If the response is lost, it resends 2023 with K1. If the user edits the year to 2024 and submits again, the module creates K2. Receiving 2024 with K1 signals a mismatch. CC cannot infer which year the user intended, so a client must never automatically replace a key after a conflict.

Enforce uniqueness on the authorized Core access scope (for example, the city), the authenticated consumer module and the key. Check source and destination permissions on every call. The destination, including `ingestItemId` where present, belongs in the input fingerprint, along with the contract version, document ID and version, document type, categories, search scope and context. Use a stable representation so JSON property order and the order of a category set do not cause a conflict. A new PDF version requires a new submission key. A user session, trace ID or current provider setting does not change submission identity.

#### Submission and result retention

Keep the submission key, input fingerprint and run IDs while any job in the submission is active and for at least 90 days after the last job finishes, including failures. During that same window, an authorized caller can retrieve each successful run’s final response by `runId`: the printed observations, citations, verification outcomes, conversions and unresolved issues. For example, if the GHGI module misses a completion notification and retries on day 10 with the same key and inputs, it gets the original run ID and can read the saved result without another extraction.

The source document’s access and retention rules take precedence. Deny access when permission is withdrawn. If the source policy requires early removal of the result, report that it is unavailable to callers authorized to see the run, and keep the retry from starting another extraction. Raw provider responses and debug logs may expire sooner. Keep any evidence the final response needs for as long as that response is available.

After the guaranteed window, the caller checks its saved run IDs. If it never received them, it reconciles the earlier submission before deliberately starting another. Provider calls use their own recorded submission keys and checkpoints as described under [First app deployment](#first-app-deployment).

**Run limits and context.** Apply the adapter’s limits for pages, time, model usage and repair attempts. An experiment may supply a known inventory total. Extract the reported values independently, then compare them with that total in code. Keep the source values if they disagree. [Existing document identity](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestDocumentPoolService.ts#L115) · [Existing GPC reference data](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/util/GHGI/data/gpc-reference-table.json) · [Existing CRVA field definitions](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/plugins/ccra/draft-schema.ts#L7)

### Choose an adapter by the requested fields

The requested fields determine the extraction task. The registry can route more than one consumer module to the same adapter. A climate risk and vulnerability assessment (CRVA) can contain a population table, an inventory and a bibliography. Each adapter can use the same source version. Start with one pass per coherent field set. Split a pass only when its expected output, coverage checks, or best source pages differ enough to justify a separate run.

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

The Python service on `mr/pdf-taxonomy-extraction` is a working reference for the hosted agent session, PDF tools and candidate-file contract. Production implements the runner and `PdfDataExtractionMethod` inside the TypeScript backend. Its first GHGI adapter also draws on the existing CC inventory extractor. The same provider can serve other adapters. [Python agent implementation](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py) · [Existing CC inventory extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/f1fe3e896b7a92c2c0303dfe017285bc6a9b50f3/app/src/backend/InventoryExtractionService.ts#L683)

```mermaid
flowchart TD
    A["Runner · Load authorized PDF, adapter and context"] --> B["Extraction method · Read PDF and return printed observations, classifications and citations"]
    B --> C["Runner · Save raw reply, validate output with the adapter schema and assign observation IDs"]
    C --> D{"Verifier · Which claims does the page evidence support?"}
    D -->|"Amount, unit and scale verified"| E["Normalizer · Parse and convert the amount"]
    D -->|"Any unresolved claim"| F["Verifier · Keep the observation and flag the field"]
    E --> G["GHGI adapter · Check coverage and comparable totals"]
    F --> G
    G --> H["Runner · Save checked result, issues and stage artifacts"]
```

If a response is unusable, retain the raw output and record the failed stage. A technical retry may recover an interrupted or truncated response within the retry budget. The first release makes one content-extraction pass and records remaining gaps.

### Quotes and source locations

A **quote** is text copied verbatim from one passage or cell in the cited document version. For prose, quote enough of the sentence to identify what the value measures. For a table, quote the cell exactly, even if it contains only a number. Cite the row label, column heading, unit and reporting period separately wherever they are printed. **Provenance** includes those source locations and the verified relationship between them. If the verifier cannot establish which label or header applies to the cell, keep the observation and mark the affected field `needs_review`.

1. **Extract the printed value.** The model returns the value and unit exactly as printed, plus a quotation or image location. Every location identifies a document version and a **physical PDF page**, counted from the first page of the file. If the page has a printed label, save that too. For a table, include the row and column labels when needed. For an image, identify the relevant region. If the model receives only selected pages, translate its page numbers back to the original file.
2. **Verify in the CC PDF Extractor Service.** Use page text or layout obtained independently of the candidate response. Search the **cited page** for the complete supporting passage, exact first. A second exact comparison can normalize spaces, line breaks, ligatures, and soft hyphens. Preserve significant characters, especially digits, signs and separators. Within the matched passage or cited table cell, compare the claimed amount with the whole printed number, including its sign and separators. For tables, check the cell and its context. The unit may be in the header and the year in the column heading. A verbatim quote can still point to the wrong row or claim.
3. **Use fuzzy search to find evidence.** When exact matching fails, fuzzy search can point to a likely location for a repair or human review. One digit can change the meaning while leaving a high similarity score. A repaired citation goes through exact and context checks again. An unresolved fuzzy match, unclear table structure, or image-only chart reading stays flagged with the page or region. A reviewer can confirm the visual evidence and the verified observation can then go through the same conversion code.
4. **Parse and convert in the CC PDF Extractor Service.** Once the amount, unit and any required scale or basis are verified, code parses the printed number using the source's number format and known scale, then converts supported units using decimal arithmetic. Keep the printed value, printed unit, parsed amount and unit, normalized amount and unit, and the conversion rule. Unclear locale, units, scale, or gas basis produce an issue. Use the field’s declared target unit. If the target or conversion is undefined, preserve the printed value, return `normalized: null` and record the reason. The app can format the normalized value for the user's locale.
5. **Check completeness and consistency.** Apply the adapter’s checks to the candidate set. The GHGI adapter compares only values with matching period, units, scope and reporting boundary. Record missing expected observations, unmatched totals and unknown coverage. Destination validation takes place when the module consumes the result.

**Numeric evidence acceptance test.** Use a page containing the passage “Residential buildings: 1,200 tCO₂e”. Give the verifier the same correct page and quotation in both cases. Change only the amount the model claims to have read.

| Model’s claimed amount | Quote check | Expected result for the amount |
| --- | --- | --- |
| `1,200` | The complete quote is on the page. | The whole printed number matches. Mark the amount as verified. |
| `1,800` | The complete quote is on the page. | Record `number_not_in_quote`, retain the candidate and evidence, and leave `normalized` as `null`. |

A claim of `200` also fails against `1,200` because it matches only part of the printed number.

**Acceptance case for repeated numbers.** In a test table, put `196,407` in both the Scope 1 and Scope 2 columns of the residential buildings row. Submit a Scope 1 claim with the Scope 2 cell as its evidence. The printed-number check passes for the cited cell. The scope check fails with `context_mismatch` because that cell is under Scope 2. Record both outcomes, retain the observation for review and leave the Scope 1 claim unverified.

The CC PDF Extractor Service checks the source evidence for every adapter. The current CRVA pipeline already checks quotations against page text. Reuse its limited text cleanup and add checks for the printed number and its context. The pilot records an unresolved citation as an issue. A later targeted reread can propose a repair. Send unclear passages or missing details to review. Prototype #3463 already checks response structure, page numbers and GHGI consistency. This design adds an independent source check and records how code converts a printed value into a standard unit. [Original PR provenance and check](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/9be591fb566f16e878668521fce93ea75d49d539/docs/PdfExtractionArchitecture.md#L214) · [CRVA quote verifier](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/plugins/ccra/verify-quotes.ts#L33) · [Prototype result validation](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/provider.py#L399)

### When only part of an observation is clear

**Example output from the CC PDF Extractor Service after verification and conversion.** The model supplies the printed amount, unit and citation. Service code verifies the cell and its unit header, then adds `verification`, `issues`, `parsed` and `normalized` to the result. For total emissions, the GHGI import field `totalCO2e` expects metric tonnes of CO₂e. With the printed unit and number format verified, extractor code parses `100.000,00 kg CO₂e` as `100000.00 kg CO₂e` and returns `100 t CO₂e`. On approval, the GHGI importer multiplies the tonnes by 1,000 to store `100000 kg CO₂e` in `co2eq`. The module passes `100` to the importer. The scope remains unresolved. Evidence is shown inline here. The [checked result payload](#checked-result-payload) references stored evidence by ID. [GHGI import units](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/InventoryImportService.ts#L528-L537) · [Legacy PDF unit rules](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/InventoryExtractionService.ts#L1673-L1707)

The legacy PDF reader accepts an empty unit as tonnes for older rows and does not convert kilograms. For new extractions, apply the explicit kilogram-to-tonne rule only when the source establishes the unit and CO₂e basis. Test that the normalized amount reaches the GHGI importer in tonnes and that the storage conversion happens once.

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
    "quote": "100.000,00",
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

The evidence outcome distinguishes `verified`, `needs_review`, and `failed`. Use issue codes such as `quote_not_on_page`, `number_not_in_quote`, `context_mismatch`, `ambiguous_number_format`, and `visual_review_required`. Record one `coverage.fields` entry for each field requested from the adapter in this run. Use `found` when the extraction identifies a candidate, `ambiguous` when the source leaves competing readings unresolved, `not_found_in_scope` when the field was searched for and no evidence was found within the scope actually checked, and `not_searched` when the field was never checked. A missing observation alone does not establish that the field was searched. Keep candidates and their citations even when verification flags a claim for review. A run can complete with review issues. A run with a provider, storage or contract failure gets a separate failure status.

### How the GHGI adapter and GHGI module handle reported emissions

| Owner | Responsibility |
| --- | --- |
| Agent using the GHGI adapter | Start with a short prompt. Find reported emissions and totals in text, tables and notes. Cite the evidence and identify which observations the report presents as components of each total. Distinguish a printed scope or GPC reference from an interpretation. Preserve the amount and leave unsupported classifications unresolved. |
| CC PDF Extractor Service | Verify each printed value and its context, convert supported units and check proposed codes against the pinned taxonomy. A lookup establishes what a code means. Its assignment to a passage still needs evidence. Sum comparable observations using decimal arithmetic and record their IDs, the reported total and any difference. Preserve every candidate, its evidence and the outcome of each check. |
| GHGI module | Map checked observations to inventory rows and apply review, approval and aggregation rules. When the PDF reports a subtotal and its components, the extractor preserves both. The GHGI module decides which approved rows count toward the inventory total and records the contributing observation IDs. [Parent and child rows](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3453) · [Printed and derived scope](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3423) |

For example, a report gives a total of 100 and three components of 40, 35 and 20 for the same period and boundary. Code records a sum of 95 and a gap of 5. The agent may find another component or a footnote explaining the gap as it reads. An additional observation needs its own citation. If the source gives no explanation, return all four reported values with the open issue. Agreement with a total alone cannot establish complete coverage or justify excluding other pages.

**Regression cases.** Auckland tests whether distinct scope values, years and units survive extraction. Masterton tests whether a verified amount survives an unclear classification and whether gross, net and removals are distinguished when comparing totals. A reported subtotal remains a valid observation even when the report gives no breakdown. [Auckland extraction](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3289) · [Masterton classification](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3408) · [Removals and net totals](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3403)

**When to adopt a fix.** Trace a missed row to the first stage that lost it. If the raw reply contains the right value, replay the downstream stages and fix the parser, verifier or module mapping responsible. Put documented rules with established inputs in code, such as a unit conversion or the runner’s handling of a truncated reply. If interpretation repeatedly fails across different reports, test the smallest prompt or reading change against the short baseline. Check both recovered and newly missed rows, recall and precision on the [broader GHGI evaluation corpus](#ghgi-evaluation-corpus) before adopting a wording or layout heuristic. [Truncation handling](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3364) · [Benchmark replay through approval](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3452)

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

The Auckland example below uses the [quote and source location rules](#quotes-and-source-locations) to link each field to its evidence. The saved page artifact gives the coordinates and coordinate system for each named region. The document ID and version identify the original file and its content hash. For a derived field, also save its input IDs and rule version.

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
  "coverage": {
    "scope": "Table A-1 residential Scope 1",
    "pagesRead": [46],
    "fields": [{ "fieldId": "ghgi.emissions_cell", "state": "found" }],
    "state": "assessed_in_scope"
  },
  "issues": [{ "id": "i1", "code": "visual_review_required", "observationId": "obs_residential_scope1" }],
  "qualityStatus": "needs_review",
  "lineage": { "rawBatchRef": "batch_46_1", "verificationRef": "check_46_1" }
}
```

This run requested one field, `ghgi.emissions_cell`. Its coverage is `found` because the extractor located the cell. The observation still needs visual verification, so the result keeps its citations and leaves `normalized` empty. For a CRVA search limited to page 17, `not_found_in_scope` means “no evidence found on page 17.” Other pages may contain the requested information.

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
| Extraction jobs and results | CC PostgreSQL holds agentic jobs, attempts, statuses and bounded, versioned JSON results. Keep the checked result immutable and retrievable for the [submission and result retention window](#submission-and-result-retention). | CC links the run ID to the source version and requesting destination. Authorized module code and Clima tools read through CC. |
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
| CC Core and ingestion | Provide the authorized document reference and access to the original using the [routing contract](#1-ownership-and-routing). Each consumer module retains its own workflow ID. |
| GHGI module backend and frontend | When enabling product review, map checked observations to proposed inventory rows and retain observation IDs on approval. The frontend can follow those links to the original passage. Retry delivery by run and destination so it cannot create a second draft. [Inventory approval flow](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/app/api/v1/city/%5Bcity%5D/inventory/%5Binventory%5D/import/approve/route.ts#L354) |
| Domain owners and CC PDF Extractor Service team | Add a versioned adapter when a consumer defines the required fields, evidence and test documents. A CRVA adapter could extract risk statements. A population adapter could serve both the CRVA module and the CNB module. The registry supports multiple adapters from day one. |
| CRVA module | `CcraIngestPlugin` defines a draft and evidence checks. It is unregistered and has no store for approved records. Before integration, agree on adapter fields, review permissions and storage, and check results against the prototype. [Plugin registry](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/registry.ts#L7) · [CRVA draft-only plugin](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ingest/plugins/CcraIngestPlugin.ts#L150) |
| Climate Advisor and Clima | When connecting chat, reuse Core catalog access. Authorize source reading separately from requesting a scoped extraction. For “what does page 89 say?”, use CC’s page tools. If the page has no prepared text, read or render the authorized original and report coverage. For “find the missing values on page 89”, request a linked extraction with the document version, page and requested fields. [Clima catalog tools](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/native_input_catalog_tools.py#L265) |
| CNB module and Climate Advisor | CC prepares source files. Climate Advisor manages run inputs, source questions, chapter evidence and drafting. In follow-up with the CNB module owner, identify which PDF types and fields could use an adapter and how Climate Advisor would consume its citations. Chapter drafting stays with Climate Advisor. [CNB upload](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/api/v1/concept-notes/%5BrunId%5D/uploads/route.ts) · [Existing CNB source tool](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/service/app/tools/concept_note_source_tools.py) |
| FastCap module | With the FastCap module owner, confirm PDF types, the current extraction path, requested fields and how results would be used before choosing an integration. Both consultations can proceed independently of the GHGI pilot. |

For a correction, the **extractor request** carries the authorized source, pinned adapter, fields, page scope and case context. An example scope is `{"mode":"fields_in_pages","fields":["stationary_energy.buildings.emissions"],"physicalPages":[17,18]}`. Save the checked candidates as a linked run and preserve the previous result. A correction to an approved value also needs a **module review record** with the affected row IDs, proposed edits and target revision. The consumer module checks the reviewed revision and applies selected changes atomically. If a concurrent edit changed the target, refresh the comparison before approval. These review rules are owned by the consuming module. [Existing CC review checks](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/src/backend/ingest/IngestRunner.ts#L957)

### Follow-up: sharing approved values across modules

The pilot ends when the authorized caller can retrieve checked observations and their evidence by run ID. The CC PDF Extractor Service stores that result with stable observation IDs and the source document version. The consumer module owns approval. Cross-module discovery and publication are separate follow-up work.

Start that follow-up with **fully approved values only**. An authorized second module can reference the same approved record and its provenance when the definition, geography and source year fit its purpose. For example, a 2021 census count approved for a 2023 GHGI inventory is still a 2021 count. The CRVA module can use that record directly if a 2021 count is suitable. Each module can record its own use without copying the approved value or asking for the same fact to be approved twice.

The approved record lives with the component responsible for that data. If the team uses `NativeInputCatalog` for discovery, it should point to that record after approval. The pilot requires no new catalog kind, catalog publication of checked observations or lookup across modules. [Existing file and committed-data catalog flow](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/68619c154a79b0d99487c3b765aad2b6f384deed/app/docs/IngestSpineModuleInteraction.md#L5-L8)

## 6. Logging, trace IDs and stage contracts

When the CC PDF Extractor Service accepts a request, assign a **trace ID**. The service, its caller and any worker use that same ID in their logs so support can follow one request. Each stage logs when it starts and how it ends. Record the owner, attempt, elapsed time, outcome, input and output IDs, schema or rule version, and any error code. Record provider usage and estimated cost separately from the provider’s bill. Save approval decisions in the module’s audit history.

Record when each job was queued, first started and finished. Measure queue wait separately from active duration, including provider wait, evidence verification and conversion. Report p50 (median) and p95 timings with job counts, queue depth, oldest waiting job, retries, failures, tokens and estimated cost. Compare these with app CPU, memory and web request latency when reviewing the concurrency limit.

| Stage and owner | What the stage receives | What it returns or saves | What to log |
| --- | --- | --- | --- |
| Resolve source and choose route · CC Core and requesting module | Existing module import or shared document reference, caller permissions and destination | Authorized `documentId`, source version and selected route | Source ID, version, route and access outcome |
| Select adapter and queue job · CC PDF Extractor Service | Authorized document reference, requesting module, categories, scope, context and submission key | `runId`, status and pinned adapter ID/version, or a rejection reason | Job and attempt IDs, matched module/category, component versions, scope, budget and whether CC reused a job |
| Prepare page · CC app or its document worker | Source version, page set, preparation format | Artifact ID and coverage, or page-read issue | Pages requested and prepared, native or OCR method, page artifact reuse, latency, unreadable page count |
| Extract candidate · CC PDF Extractor Service | Pinned adapter, job context, authorized PDF or page references | Candidate result reference with coverage, or provider/contract error | Extraction method and version, provider, model, settings, tools, checkpoint or provider run ID, token usage, pages inspected, elapsed time, attempt and result schema version |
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

#### Example offline run

The filenames below are illustrative. Each stage saves its output before the next stage reads it. The index links each artifact to its run, attempt and input artifacts. The CC PDF Extractor Service finishes at `checked-result.json`.

```text
runs/ext_001/
├── index.json                          # Artifact IDs, versions, hashes and input links
├── events.jsonl                        # One structured log event per line
├── extractor/attempt-01/
│   ├── 01-request/
│   │   ├── request.json                # Authorized source, requested fields and context
│   │   └── resolved-adapter.json       # Adapter and resource versions used
│   ├── 02-source/
│   │   ├── document-ref.json           # Original PDF reference, version and hash
│   │   ├── page-017.txt                # Independent page text used to check the quote
│   │   └── coverage.json               # Pages inspected and any gaps
│   ├── 03-extraction/
│   │   ├── model-request.json          # Prompt, settings and source references
│   │   └── raw-response.json           # Exact reply before parsing
│   ├── 04-parsing/observations.json
│   ├── 05-verification/checks.json
│   ├── 06-conversion/conversions.json
│   └── 07-result/checked-result.json
├── ghgi-module/mapping-decisions.json  # Optional downstream mapping
└── benchmark/score.json                # Optional downstream scoring
```

For example, follow `obs_007` from its source in the raw reply through parsing, verification and conversion to the checked result. If the GHGI module holds its verified `1,200 tCO₂e` because the scope is unresolved, the mapping decision records `obs_007` and the reason.

| Artifact | What a reviewer or benchmark can establish |
| --- | --- |
| File and page index | Which file CC received (identified by its content hash), whether CC accepted it, and why. Record page count, available text or images, reported reads, unreadable pages and pages still to check. A rendered page shows only that the image was available. |
| Resolved request | Document version, adapter, prompt, taxonomy, schema and rule versions, code revision and resource hashes, request scope, model and settings. Save the rendered request or the exact inputs needed to reconstruct it. |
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

After the [first backend milestone](#build-order), inspect the saved outputs and choose the next evaluation. Replay a mapping issue using the saved result. A value missing from the raw reply may justify a new paid extraction run.

<a id="three-run-configurations"></a>

### Possible evaluation profiles

A benchmark **run profile** is a versioned TypeScript definition under `scripts/pdf-benchmark/`. It references the prompt, taxonomy, parser and checks needed for one comparison. The production comparison uses the registered GHGI adapter. The team can select or replace any of these experiments after it inspects the working backend. CC already uses typed definitions for benchmark scoring profiles. [Existing scoring profiles](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/ec4bd5ff5e7c9beec04066d513d1a7c34ce80e14/app/src/backend/ingestion-benchmark/profiles.ts)

| GHGI profile | What the model receives and returns | How CC processes the reply |
| --- | --- | --- |
| A · Plain table | Use the original PDF, the **plain prompt**, city, year and shared output-format block from the CC-1341 baseline. For the named city and year, return one row per reported emissions source or subsector in a seven-column table, followed by the reported total, total type and reporting year. | Use David's fixed parser, then score through the existing isolated import. The exact input and scoring procedure are under “Details → How we measured it.” [Baseline prompt and method](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0) |
| B · Equivalent JSON | Use the same PDF, task and context. Ask for JSON with the same seven fields, meanings, allowed blanks, units and three summary values. | Validate the JSON and convert it into the same benchmark rows and totals as A. Use the same import and scorer. |
| C · Source observations | A short extraction request, pinned domain definitions and the provider JSON Schema derived from the GHGI adapter’s output schema. Return printed values, units, relevant context and citations. | The CC PDF Extractor Service verifies evidence, converts supported values and returns checked observations. The benchmark mapper sends rows and totals to the same isolated import and scorer. In production, the GHGI module maps observations when its review integration is enabled. |

Choose profiles according to the question. A and B can test whether asking for the same fields in a table or in JSON changes the delivered rows. A and C can compare the simple chat task with the full production workflow. B and C can explore the combined effect of asking for source evidence and applying the production checks. For a comparison of output contracts, use the same PDF, model, reasoning effort, tools, case context, number of attempts and budget. Disable automatic repair and record any differences from the consumer chat setup.

The benchmark harness selects the table or JSON parser for A and B and scores the resulting rows in an isolated inventory. C calls the same GHGI adapter and runner as production. Only registered production adapters are available through `submitExtraction(request)`. The service applies its required evidence and conversion stages before returning the checked result.

Record the selected resource versions, parser, model settings and whether the provider enforced the requested response format. CC validates production responses locally in every case. Preserve the raw reply on a parse failure and apply the same benchmark failure policy across profiles.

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
| CC PDF Extractor Service · first backend release | In addition to the [backend acceptance checks](#build-order), test denied access, duplicate and interrupted submissions, partial results, misleading quote matches, and locale and unit conversion. |
| CC PDF Extractor Service team and benchmark owners · after the first working backend | Inspect saved stage outputs and agree on the question to answer. Replay saved results when possible. For a comparison that needs new extraction runs, choose the relevant profiles and cases. Report supported observations at the service output and stored inventory rows after mapping wherever the answer keys support both measures. |
| GHGI module backend · when enabling PDF routing | Exercise legacy PDF and structured imports with the feature flag on and off. Verify that only newly submitted eligible PDF jobs change route and that in-flight jobs finish on their recorded route. |
| GHGI module backend and frontend · when enabling review | Follow an approved inventory row back through its observation ID to the correct source passage. Check that the module records the reason for a held or excluded observation. |
| Climate Advisor and consuming module · before enabling corrections | Climate Advisor checks run-scoped access. The module checks the target revision at approval and handles a concurrent edit. |
| CC PDF Extractor Service · before enabling automatic rereading | Compare verified row recall, precision and agreement with comparable totals before and after repair. [Prototype repair results](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/benchmarks/ORIGINAL_PDF_RESULTS.md#L24) |

## Evidence behind the design

The GHGI benchmark scored stored inventory rows after import and approval. Its reader omitted per-value evidence, and import could merge, suppress or hold rows. A final score alone could not show whether the model missed a value or the GHGI module dropped it. Keep the raw observations, evidence and mapping decisions linked by ID. [Benchmark reader](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/rows-dir.ts) · [Mapper](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts#L52) · [Import rules](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/app/src/backend/ECRFImportService.ts)

A PDF refused before extraction also counted as zero delivered recall. Record Core’s upload outcome and the extractor’s ability to read the authorized file separately. The benchmark compared different models, prompts and reading methods, so use its results as a baseline. [Held-out report](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/453582110686507cc235784d1e0f8efd251fa023/docs/ingestion-accuracy-runs/heldout-agent-baseline-2026-12-01.md) · [Comparison method and limitations](https://app.notion.com/p/42beb557728b81499b55ebd61215eaa0)

For prototype behavior, including provider validation and repair history, see [Code assessment, PR #3500](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/58e926aaad1bb8bf23e49106625d8eb358133e38/docs/PdfExtractionPipelineAssessment.md) and [Job history and repair](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/dc595f6b93e5f2900c8b92516bd7df17610801b8/pdf-extraction/extractor/jobs.py#L223). The CRVA evaluation used cached OCR for quote checks and shared reference results between runs. Its judged field scores measure a different outcome from GHGI stored-row recall. [CRVA evaluation and dated results](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3443)
