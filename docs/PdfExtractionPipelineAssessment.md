# Agentic PDF extraction pipeline: technical assessment

**Status:** draft, for discussion with Mirco.
**Owner:** David · **Last updated:** 2026-12-02
**Companion docs:** [`PdfExtractionArchitecture.md`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/david/cc-1364-document-the-pdf-extraction-architecture/docs/PdfExtractionArchitecture.md) (CC-1364, PR #3474, not yet in `develop`) · [`PdfBenchmark.md`](./PdfBenchmark.md)

> **When to use this file:**
>
> - Read before changing the agentic extractor, the GHGI or CRVA benchmark flows, or the CRVA reference pass.
> - Read during the CC-1364 architecture review: it describes what the code does today, with diagrams, and the open issues.

This is a snapshot of the code as of the commits below. It is not a design: decisions belong in [`PdfExtractionArchitecture.md`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/david/cc-1364-document-the-pdf-extraction-architecture/docs/PdfExtractionArchitecture.md).

| Piece            | Where                                                                                                                                          | Branch / PR                            | Commit      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------- |
| Shared extractor | `pdf-extraction/`                                                                                                                              | `mr/pdf-taxonomy-extraction`, PR #3463 | `dc595f6b9` |
| GHGI flow        | `app/scripts/ghgi-agentic-extraction/`, `app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts`, approve route, `ECRFImportService.ts` | CC-1370, PR #3484                      | `453582110` |
| CRVA flow        | `app/scripts/crva-agentic-extraction/`                                                                                                         | `develop` (merged in PR #3443)         | `6b050b970` |

Both flows are benchmark scripts. Neither runs in production. Both use the extractor unchanged.

## Overview

Read it top to bottom. The extractor turns one PDF into an envelope; each flow then uses that envelope its own way. GHGI imports it into an inventory; CRVA checks quotes and votes across 3 jobs.

```mermaid
flowchart TB
  PDF["City PDF"] --> AG
  PDF -- "OCR text, CRVA only" --> C0

  subgraph EX["Shared extractor (pdf-extraction)"]
    direction TB
    AG["1. Agent reads the PDF<br/>Agents API, gpt-6.1-sol"]
    VAL["2. Code checks the result<br/>schema, page numbers, evidence"]
    OK{"Problems found?"}
    ENV["3. Envelope<br/>data + page and quote per value"]
    AG --> VAL --> OK
    OK -- "yes: repair, at most 3 times" --> AG
    OK -- "no, or repair limit reached" --> ENV
  end

  C0["CRVA reference pass<br/>gpt-5.6-luna, outside the extractor"]

  ENV --> G1
  ENV --> C1
  C0 -- "reference list items" --> C1

  subgraph GHGI["GHGI flow: emissions inventory"]
    direction TB
    G1["map-envelope.ts<br/>rows to ExtractedRow<br/>page and quote dropped"]
    G2["Approve route<br/>ECRFImportService"]
    G3["Benchmark score<br/>recall and precision"]
    G1 --> G2 --> G3
  end

  subgraph CRVA["CRVA flow: climate risk, 3 jobs per PDF"]
    direction TB
    C1["convert.ts<br/>quote check, dedupe"]
    C2["combine.ts<br/>keep values in 2 of 3 jobs"]
    C3["Judge score<br/>share correct"]
    C1 --> C2 --> C3
  end
```

## 1. Shared extractor (`pdf-extraction/`, dc595f6b9)

```mermaid
sequenceDiagram
  participant C as Client (Python CLI or script)
  participant API as FastAPI service :8080
  participant M as Mistral OCR (optional)
  participant F as OpenAI Files API
  participant AG as OpenAI Agents API session
  participant J as JobController (SQLite)
  C->>API: POST /v1/extractions (PDF, JSON Schema, prompts, auto_repair)
  opt OCR on
    API->>M: /v1/ocr (mistral-ocr-4-1), page text + tables
  end
  API->>F: upload city.pdf, data.schema.json, ocr-context.json
  API->>AG: POST /v1/agents/sessions (gpt-6.1-sol, medium, no network)
  API->>J: register job
  loop every 3 s
    J->>AG: inspect session and root turn
    AG-->>J: turn completed, artifact /workspace/outputs/extraction.json
    J->>J: validate contract, page bounds, evidence per leaf, JSON Schema, GHGI consistency
    alt issues and repairs under max_repairs (3)
      J->>AG: repair.md + issues JSON (same session, idempotency key)
    else no issues or limit reached
      J->>J: status completed (checks_passed / issues_flagged / limit_reached)
    end
  end
  C->>API: GET /v1/extractions/{id}/result
  API-->>C: envelope
```

**Inputs.** One city PDF per job, plus either a taxonomy PDF or a JSON Schema (both flows use JSON Schema mode). Optional Mistral OCR output (`mistral-ocr-4-1`) is uploaded as `ocr-context.json` as a search aid. The system prompt is `prompts/extract.md` with `prompts/contract.md` appended (the contract cannot be edited away). The user prompt comes from the caller. Every input is uploaded to the Files API with purpose `user_data`.

**Agent run.** `provider.py` is a thin REST adapter for the beta OpenAI Agents API (`POST /v1/agents/sessions`). Model `gpt-6.1-sol`, reasoning `medium`, one hosted container with network disabled, no subagents. The container has `pdfplumber`, `pypdf`, `Pillow`, `jsonschema`, Poppler and Tesseract (eng, spa, por). The agent reads the PDF itself, renders pages when needed, and must write one JSON file to `/workspace/outputs/extraction.json`. OpenAI keeps the session; our service keeps only the controller state.

**Validation and repair loop.** `jobs.py` polls the session. On each completed turn it reads the artifact and runs code checks, not model judgment (`models.py`, `schema.py`, `ghgi.py`):

- the result contract (Pydantic, extra fields forbidden);
- every page reference within the PDF;
- every populated data leaf has a field outcome with evidence; a null leaf with evidence must be `ambiguous`;
- `data` against the caller's JSON Schema (Draft 2020-12);
- for the GHGI schema only (`$id` `urn:oef:ghgi-extraction:2`): signs vs `row_role`, scope vs `scope_basis`, removals in gross totals, and included rows summing to the printed total within the declared tolerance;
- a warning when the agent did not report reviewing every page;
- each field with status `ambiguous`, `unreadable` or `not_searched`.

If anything is found and `auto_repair` is on, the controller sends `prompts/repair.md` plus the issue list to the same session as a new turn, up to `max_repairs` (3 in both flows). Each repair message is saved before it is sent and reuses an idempotency key, so a crash does not send it twice. The loop ends with `checks_passed`, `issues_flagged` or `limit_reached`.

**Output envelope.** `{job_id, preprocessing, requires_review: true, validation, result}`. `validation` carries the check outcomes and always says `source_accuracy: "not_independently_verified"`. `result` has `data` (the typed payload matching the caller's schema) and `fields`: one record per data leaf, keyed by JSON Pointer (`/rows/3/emissions_tco2e`), with `status`, `searched_pages`, `explanation` and `observations[]`. Each observation holds the original value string, unit, year, geography and `evidence[]` of `{pdf_page, printed_page, quote}`. Value, page and quote come from the same agent pass. There is no document field: a job has one PDF.

## 2. GHGI flow (CC-1370)

```mermaid
flowchart TB
  K[benchmarks/pdf/cases.json<br/>held-out C-027..C-036 minus C-032] --> RUN
  P[inputs.ts<br/>ghgi.md + case_context line] --> RUN
  SC[ghgi.schema.json<br/>urn:oef:ghgi-extraction:2] --> RUN
  RUN[run.ts<br/>3 attempts per case, OCR off, max 3 repairs<br/>ledger jobs.json, cap US$25] -->|Python client| EXT[Shared extractor]
  EXT --> ENV[results/case-attempt.json<br/>+ manifest.json]
  ENV --> RD[rows-dir.ts<br/>reads allow-list: data, usage, status<br/>fields evidence NOT read]
  RD --> ME[map-envelope.ts<br/>row to ExtractedRow<br/>drops information rows<br/>excluded to omitFromTotal]
  ME --> MX[markExtracted<br/>stores rows on ImportedInventoryFile<br/>as PdfOcrService would]
  MX --> AP[approve route<br/>ImportResultBuilder]
  AP --> EC[ECRFImportService.fromExtractedRows<br/>GPC ref and scope lookup, held rows]
  EC --> IM[InventoryImportService.importECRFData]
  IM --> SCR[read back and score<br/>summary.ts]
```

**Run (`run.ts`, `inputs.ts`).** Runs the extractor's Python client on each held-out GHGI case. The user prompt is the extractor's own `benchmarks/prompts/ghgi.md` plus a `case_context` line (city, year, neutral guidance; no answer-key data). For cases in Mirco's catalogue it is byte-identical to his. Settings are fixed: `gpt-6.1-sol` medium, Mistral OCR off, auto-repair with 3 repairs, 7200 s client timeout. A ledger (`jobs.json`) and a lock make sure no paid job is submitted twice; a cost cap stops new submits.

**Mapping (`map-envelope.ts`).** Field by field, with no repair or inference. `information` rows are dropped. `emission`, `removal` and `notation` rows become `ExtractedRow` with `gpcRefNo`, `scope`, `totalCO2e`, `notationKey`, `scopeBasis` and `totalInclusion`. A row marked `excluded` becomes `omitFromTotal: true`. Before mapping, `rows-dir.ts` picks only an allow-list from the envelope (`data`, `usage`, status, info). **`fields` (page, quote) is never read**, so `ExtractedRow.page` and `ExtractedRow.source` stay unset, although the type and the review data (`ECRFRowReviewData.page`, `.source`) have slots for them.

**Approve and import.** The benchmark stores the mapped rows on the uploaded file as the real OCR worker would, then calls the real approve route. The route builds the import through `ImportResultBuilder` and `ECRFImportService.fromExtractedRows` (GPC reference and scope lookup, parent/child rules from CC-1311, held rows for review) and writes with `InventoryImportService.importECRFData`. So the GHGI flow tests the production import path with agent rows in place of the current extraction.

**Result.** Held-out baseline: 53% recall (64% on the 7 fully held-out cases), 85% precision.

## 3. CRVA flow (CC-1307)

```mermaid
flowchart TB
  IN[inputs.ts<br/>JSON Schema: 12 v0 fields, item arrays<br/>A1.2a = author, title, year, used_for<br/>user prompt = v0 rules + field guide] --> PLAN
  PLAN[run-agentic-refs.ts<br/>run-plan.json, PDF and OCR hashes] --> J1[Job 1]
  PLAN --> J2[Job 2]
  PLAN --> J3[Job 3]
  J1 & J2 & J3 -->|same schema and prompt| EXT[Shared extractor<br/>gpt-6.1-sol, max 3 repairs]
  OCR[(Harness OCR cache<br/>Mistral, per page)] --> REF
  subgraph REF[Reference pass - references.ts, outside the extractor]
    direction TB
    H[Find heading References / Referencias / Bibliografia<br/>split entries in code: count known] --> L[gpt-5.6-luna, strict JSON<br/>batches of 30 to author, title, year<br/>count must match, 1 retry, regex fallback]
    CAP[Caption and Source: lines] --> RI
    L --> RI[A1.2a items<br/>quote = entry first line, page]
  end
  EXT --> CV[convert.ts per job<br/>leaves to items, quote check vs OCR cache<br/>longest passing quote, v0 dedupe]
  RI --> CV
  OCR --> CV
  CV --> CB[combine.ts<br/>vote: strict majority 2 of 3<br/>fuzzy match per field]
  CB --> BUN[CRVA draft bundle run-1.json]
  BUN --> SCO[score-run.ts<br/>LLM judge vs gold]
```

**Inputs (`inputs.ts`).** One JSON Schema (Draft 2020-12) with the 12 v0 fields, each an array of items in the v0 shape, except A1.2a, which is `{author, title, year, used_for}` because the gold keeps the title. The user prompt is the extractor's default plus the v0 value, detail and granularity rules and a field guide. The Buenos Aires gold examples were removed from the prompt on 2026-11-30.

**Jobs (`run-agentic-refs.ts`).** Three extractor jobs in parallel by default, with the same full schema and prompt. A plan file with PDF and OCR fingerprints is written first, so saved results can be recombined without paying again (`--results-dir`).

**Conversion (`convert.ts`).** The extractor reports evidence per leaf (`/C1.1a/0/hazard`). The converter groups leaves into one v0 value per item, tries each quote and keeps the longest one that passes the v0 quote check (`verifyQuotes`: normalized quote must occur on the cited page of the harness OCR cache, minimum length), then dedupes as v0 does. Items whose outcomes are all `ambiguous` are counted, not kept.

**Vote (`combine.ts`).** A value is kept when a strict majority of the planned jobs support it (2 of 3). Matching is fuzzy: word overlap thresholds, hazard and group/sector matched separately for C1, same year for A1.2a.

**Result.** One run per city with the current prompt (3 jobs, vote 2 of 3, 2026-11-30): 65.9% share correct in Buenos Aires, 56.7% in Seattle. Later commits changed the vote; these numbers have not been rescored on the PR head.

### The reference pass

**What it is.** `references.ts` is a separate step outside the extractor and outside the Agents API. It reads the harness OCR cache (Mistral page text), not the PDF. Code finds the reference section by heading (`References`, `Referencias`, `Bibliografía`, ...) and splits it into entries, so the expected number of references is known before any model call. A plain chat completion (`gpt-5.6-luna`, own prompt `referencePrompt`, own strict schema `REFERENCE_ANSWER_SCHEMA`) maps batches of 30 entries to `{author, title, year}`. The answer must have exactly one item per entry; otherwise one retry, then a regex fallback. A second scan adds sources named in table/figure captions and `Source:` lines. Each item keeps the page and the first line of its entry as the quote, so provenance is produced in the same pass. In the default `union` mode, A1.2a = all reference-pass items plus the job's own A1.2a items that the pass does not cover.

**Why it was added.** It fixes omissions, not provenance. A1.2a (data sources) is 43% of the Buenos Aires gold rows and 64% of Seattle's. The agent finds a few entries and stops: in Seattle it returned 28–43 of 216 references; in one report it caught 2 of 27. The repair loop cannot catch this, because it checks structure, schema and evidence, not how many items a list should have. History (share correct, BA / Seattle):

| Stage                                        | BA    | Seattle | Note                                                |
| -------------------------------------------- | ----- | ------- | --------------------------------------------------- |
| Wave 1.5, agent only                         | 67.8% | 61.1%   |                                                     |
| Wave 2.5, reference pass only for A1.2a      | 71.7% | 54.5%   | Seattle lost the sources outside its reference list |
| Wave 2.6, reference pass + job items (union) | 72.6% | 62.5%   | kept                                                |

In Madrid the heading `## 7. Referencias bibliográficas` was not matched, so the pass did not run; the heading rule was fixed afterwards (CC-1289).

**Should it stay?** Keep what it does, change where it lives.

- Keep: a specialized schema and prompt for one kind of data, and a count that code knows before the model answers. This is the direction Mirco described on 2 Dec 2026 (one schema per data type, run in parallel), and it is the only completeness check we have today.
- It does not conflict with "no separate provenance run": page and quote come from the same pass as the value.
- Change: today it is CRVA-only harness code with its own model, its own client and no repair loop, and it depends on English/Spanish heading regexes and on the Mistral OCR cache. As a module, it should be an extractor job type (or a module of the shared service) with its own schema and prompt, and with the code-side entry count fed to the validation step, so a short list triggers a repair like any other issue.

## 4. Open issues

| Issue                 | Today                                                                                                                                                                                                                                                                                                                                                                                                  | Proposal                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Completeness**      | The extractor checks structure, schema, page bounds, evidence and GHGI consistency. It never checks how many items a list should have. GHGI has a partial check: included rows must sum to the printed total, only when a tolerance is known. CRVA has none inside the extractor; the reference pass works around it for A1.2a only.                                                                   | Per-module expected counts computed by code (reference entries, table rows, printed totals) as a validation issue that triggers a repair.                                                  |
| **Provenance**        | Evidence is `{pdf_page, printed_page, quote}` per value, in the same pass. No document field (one PDF per job), which breaks when a city uploads many PDFs. GHGI drops evidence entirely in `rows-dir.ts` / `map-envelope.ts`, so imported rows have no page or quote although `ExtractedRow` and the review data have `page` and `source`. CRVA keeps page and quote in the draft value, no document. | Add a document ID to evidence; map `fields` evidence to `ExtractedRow.page` / `.source` in GHGI. Tracked in [CC-1128](https://linear.app/openearth/issue/CC-1128).                         |
| **Quote check**       | Only CRVA checks that the quote is on the cited page, in `convert.ts` after the run, against a separate OCR cache. A failing value is dropped, not repaired. The extractor reports `source_accuracy: not_independently_verified`. GHGI checks neither the quote nor that the number appears in it.                                                                                                     | Run the quote (and number-in-quote) check in the service as one more validation step that can trigger a repair, so every module gets it (open decision in `PdfExtractionArchitecture.md`). |
| **Cost and variance** | CRVA runs 3 jobs per PDF to vote out run-to-run variance: about 34–44M input tokens (about 96% cached) and 20–28 min per PDF.                                                                                                                                                                                                                                                                          | Decide whether specialized modules reduce variance enough to drop the vote.                                                                                                                |
| **Model mix**         | Extractor `gpt-6.1-sol`; reference pass and v0 `gpt-5.6-luna`. CRVA comparisons with v0 mix model and pipeline.                                                                                                                                                                                                                                                                                        | State the model per module in the architecture doc.                                                                                                                                        |
| **Version**           | All runs use `dc595f6b9` (18 Nov).                                                                                                                                                                                                                                                                                                                                                                     | Confirm there is no newer extractor version outside git.                                                                                                                                   |

## Questions for the review

1. Should the reference pass become a module of the shared service (own schema and prompt, code-side count in validation), or stay CRVA harness code until the product schemas are agreed?
2. Where should completeness and quote checks run: in the service as repair triggers, or in `app` after the result?
3. Is a document ID in evidence part of CC-1364, or does it wait for CC-1128?
