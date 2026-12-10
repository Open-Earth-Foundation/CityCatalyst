# Agentic PDF extraction pipeline: technical assessment

**Status:** historical technical assessment (2026-12-02), originally a draft for discussion with Mirco.
**Owner:** David · **Last updated:** 2026-12-02
**Companion docs:** [`PdfExtractionArchitecture.md`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/david/cc-1364-document-the-pdf-extraction-architecture/docs/PdfExtractionArchitecture.md) (CC-1364, PR #3474; external branch reference recorded at assessment time) · [`PdfBenchmark.md`](./PdfBenchmark.md)

> **When to use this file:**
>
> - Read before changing the agentic extractor, the GHGI or CRVA benchmark flows, or the CRVA reference pass.
> - Read during the CC-1364 architecture review: it describes the inspected snapshot, with diagrams and the issues identified then.

This is a snapshot of the code as of the commits listed under [Code read](#code-read). It is not a design: decisions belong in [`PdfExtractionArchitecture.md`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/david/cc-1364-document-the-pdf-extraction-architecture/docs/PdfExtractionArchitecture.md).

## Checkout verification (2026-12-10)

The diagrams, external-service details and measurements below describe the historical commits in [Code read](#code-read), not a newly executed benchmark. In this checkout:

- `pdf-extraction/` and `app/scripts/ghgi-agentic-extraction/` are absent. The shared extractor's internals, taxonomy mode, repair outcomes and the GHGI runner's ledger/cost cap cannot be verified here. The linked architecture document is also absent locally; its remote branch and merge status have not been checked.
- The CRVA integration is present in `app/scripts/crva-agentic-extraction/`. `run-agentic.ts` invokes an external Python client and checks the service configuration for `gpt-6.1-sol` with `medium` effort. `run-agentic-refs.ts` defaults to three full-schema jobs, a majority vote and reference union, but also supports one job, union and five field-group jobs. `combine.ts` requires a strict majority of the planned jobs both to complete and to support each accepted value; later voting changes were not reflected in the historical scores below.
- `references.ts` still detects and splits bibliography sections, maps batches of 30 with one retry and a text-parsing fallback, and adds caption sources only when a list is found. The reference model is configurable (`--reference-model`, default `gpt-5.6-luna`). `convert.ts` checks quotes against the separate OCR cache before retaining values. Those checks do not prove that the cache came from the same PDF bytes.
- The current GHGI precomputed path is `app/src/backend/ingestion-benchmark/pipelines/rows-dir.ts` → `map-envelope.ts`, used by `app/scripts/pdf-benchmark/`. It reads `result.data` and selected execution/usage metadata, discards evidence fields, and maps rows for the real approve/import path. See [`PdfBenchmark.md`](./PdfBenchmark.md) for this available benchmark.

No external service, benchmark or deployment was run for this verification. Historical score, token, timing and tuning-history claims have not been independently reproduced; treat them as exploratory reported results, not current performance guarantees. The CRVA [runner README](../app/scripts/crva-agentic-extraction/README.md) records answer-key exposure in earlier prompts and gold-version differences that limit comparisons.

## In short

- **One extractor, two flows.** An agent reads one PDF and returns data with a page and quote per value. GHGI and CRVA both use it unchanged.
- **Not in production.** Both flows are benchmark scripts.
- **Repairs check shape, not completeness.** A short list passes.
- **GHGI drops the page and quote.** Only CRVA checks that a quote is on its page.
- **Reference pass.** A CRVA-only step that fixes missing references. Recommendation: keep the idea, move it into the shared service.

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

## 1. Shared extractor

One job takes one PDF.

```mermaid
flowchart TB
  IN["Input<br/>PDF + JSON Schema + prompts"] --> AG["Agent reads the PDF<br/>writes extraction.json"]
  AG --> CHK["Our code checks the file"]
  CHK -- "problems, up to 3 repairs" --> AG
  CHK -- "done" --> OUT["Envelope<br/>data + evidence + check results"]
```

**Input**

- A city PDF, plus a JSON Schema (both flows) or a taxonomy PDF.
- System prompt `prompts/extract.md` + `prompts/contract.md`; the caller sends the user prompt.
- Optional Mistral OCR text as a search aid.

**Agent**

- OpenAI Agents API (beta), `gpt-6.1-sol`, reasoning `medium`.
- Hosted container with no network and PDF and OCR tools.

**Checks** (code, no model)

- Result format and the caller's JSON Schema.
- Page numbers exist; every filled value has evidence.
- Every page reported as reviewed; fields marked `ambiguous`, `unreadable` or `not_searched`.
- GHGI schema only: signs, scopes, removals, and rows adding up to the printed total (when a tolerance is known).

**Repair.** The issue list goes back to the same session, at most 3 times. It ends as `checks_passed`, `issues_flagged` or `limit_reached`.

**Output**

- `data`: the values, in the caller's schema.
- `fields`: for each value, `pdf_page`, `printed_page` and `quote`, from the same agent pass.
- `validation`: check results. It always says `source_accuracy: "not_independently_verified"`.
- No document ID: a job has one PDF.

Code: `provider.py` (API calls), `jobs.py` (loop), `models.py`, `schema.py`, `ghgi.py` (checks).

## 2. GHGI flow (CC-1370)

Question it answers: can agent rows go through the real inventory import?

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart TB
  A["<b>1. run.ts: starts the test</b><br/>Uses held-out PDFs, not used to tune the prompt<br/>Runs each PDF 3 times, since answers can differ<br/>A ledger and a cost cap stop duplicate or runaway paid jobs"]
  B["<b>2. Shared extractor: reads the PDF</b><br/>Gets the GHGI prompt, city and year, with OCR off<br/>Returns an envelope: data + page and quote per value<br/>The only step where the agent works"]
  C["<b>3. map-envelope.ts: translates the format</b><br/>Envelope rows to ExtractedRow, field by field, no guessing<br/>information rows are dropped<br/>excluded rows are stored out of the total<br/>Page and quote are lost: rows-dir.ts never reads fields"]
  D["<b>4. Approve route + ECRFImportService: real import</b><br/>Same path as production, not a simulation<br/>Looks up GPC reference and scope, applies parent/child rules<br/>Holds some rows for review"]
  E["<b>5. summary.ts: scores the run</b><br/>Recall: how much of the expected data was found<br/>Precision: how much of the delivered data is right"]
  A --> B --> C --> D --> E
```

**Result:** 53% recall (64% on the 7 fully held-out cases) and 85% precision. What it delivers is mostly right, but it misses a lot. This is a benchmark, not production.

## 3. CRVA flow (CC-1307)

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart TB
  A["<b>1. inputs.ts: builds the request</b><br/>The 12 v0 fields, each one a list<br/>A1.2a is data sources: author, title, year, used_for"]
  B["<b>2. Shared extractor: reads the PDF</b><br/>Same extractor as GHGI<br/>3 independent jobs per PDF, in parallel"]
  R["<b>Reference pass: extra step for A1.2a</b><br/>The agent stops early on long reference lists<br/>Code finds the list in OCR text and counts it<br/>gpt-5.6-luna maps the entries, outside the extractor"]
  C["<b>3. convert.ts: checks the quotes</b><br/>The quote must be on the cited page of a separate OCR cache<br/>Otherwise the value is dropped<br/>A1.2a: pass items + job items the pass does not cover"]
  D["<b>4. combine.ts: votes</b><br/>Keeps values found in at least 2 of the 3 jobs<br/>Fuzzy matching: near-identical texts count as the same"]
  E["<b>5. score-run.ts: scores the run</b><br/>An LLM judge compares the values with the gold answers<br/>Share correct: how much of the result is right"]
  A --> B --> C
  R --> C
  C --> D --> E
```

- **Why 3 jobs.** Output varies between runs. In an offline test on 2026-11-20, voting raised share correct over the single-run mean (Buenos Aires 65.9% to 72.1%, Seattle 63.5% to 66.6%) and lowered misattributed values. This was one vote result per city, with an earlier prompt, at about 3 times the input tokens.
- **Result.** 65.9% share correct in Buenos Aires, 56.7% in Seattle (one run per city, 2026-11-30). Not rescored after later vote changes.

### The reference pass

**Problem.** The agent stops early on long lists: 28 to 43 of 216 references in Seattle, 2 of 27 in one report. Data sources (A1.2a) are 43% of gold rows in Buenos Aires and 64% in Seattle.

**How it works** (`references.ts`, outside the extractor). It reads the OCR text of the report, once per run. Only one step calls a model.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart TB
  A["<b>1. Find the list (code, regex)</b><br/>Start: a markdown heading that is only References, Referencias, Referências,<br/>Bibliography, Bibliografía, Works cited or Literature cited, numbered or not<br/>End: the next heading, or an Annex or Appendix title<br/>With several such sections, the one with the most entries wins"]
  Q{"Any entries?"}
  N["<b>No pass for this report</b><br/>Only the jobs' own A1.2a items are used<br/>Captions and Source: lines are not read either"]
  B["<b>2. Split into entries (code)</b><br/>A blank line, an image or a numbered line starts a block<br/>URL, DOI or lowercase lines, and page breaks, can join a block to the one before<br/>Two APA references in one paragraph are split<br/>The number of entries is the expected count"]
  C["<b>3. Map the entries (gpt-5.6-luna)</b><br/>30 per call<br/>Returns author, title and year for each entry"]
  D{"One answer per entry?"}
  F["<b>Fallback (code, regex)</b><br/>After 1 retry, author, title and year<br/>are parsed from the entry text"]
  G["<b>4. Add other sources (code, regex)</b><br/>Source: lines, and parentheses in table, figure and map captions<br/>Skipped when the listed references already cover them"]
  H["<b>5. Reference items for A1.2a</b><br/>Each with page and quote, and used_for empty<br/>Added to every job, with the job's own items they do not cover<br/>(same year, and similar title or author)"]
  A --> Q
  Q -- "no" --> N
  Q -- "yes" --> B --> C --> D
  D -- "yes" --> G
  D -- "no, twice" --> F --> G
  G --> H
```

**Limits visible in the code**

- A list under any other heading, or under none, is not found, and the pass is skipped.
- The count comes from the same heuristics that split the list. Nothing checks it against the PDF.
- The quote check compares reference items with the same OCR text they were read from.
- Reference items are the same in all 3 jobs, so the vote does not filter them.

**Effect** (share correct)

| Stage                                        | BA    | Seattle | Note                                                |
| -------------------------------------------- | ----- | ------- | --------------------------------------------------- |
| Wave 1.5, agent only                         | 67.8% | 61.1%   |                                                     |
| Wave 2.5, reference pass only for A1.2a      | 71.7% | 54.5%   | Seattle lost the sources outside its reference list |
| Wave 2.6, reference pass + job items (union) | 72.6% | 62.5%   | kept                                                |

**Should it stay?** Yes, in a different place.

- **Keep:** one schema and prompt for one kind of data, and a count known before the model answers. Mirco described this direction on 2 Dec 2026. It fixes omissions, so it is not a separate provenance run.
- **Change:** today it is CRVA-only code with no repair loop, and depends on heading patterns (Madrid's was missed until CC-1289). Make it a module of the shared service, so a short list triggers a repair.

## 4. Open issues at assessment time

| Issue            | Assessed snapshot                                                              | Proposal                                                                                          |
| ---------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **Completeness** | Nobody checks that a list is complete (GHGI: totals only).         | Code counts the expected items; a short list triggers a repair.                                   |
| **Provenance**   | No document ID. GHGI drops page and quote.                         | Add a document ID; keep evidence in GHGI ([CC-1128](https://linear.app/openearth/issue/CC-1128)). |
| **Quote check**  | CRVA only, after the run; failures are dropped.                    | Check in the service, so it can trigger a repair.                                                 |
| **Cost**         | CRVA: 3 jobs, 34–44M input tokens (96% cached), 20–28 min per PDF. | Test whether 1 job plus a dedicated pass per data type (like the reference pass) scores as well as 3 jobs with voting.                                               |
| **Model mix**    | `gpt-6.1-sol` vs `gpt-5.6-luna` (reference pass, v0).              | State the model per module.                                                                       |
| **Version**      | Runs inspected for this assessment use `dc595f6b9` (18 Nov).                                 | Confirm nothing newer exists outside git.                                                         |

## Questions for the review

1. Should the reference pass become a module of the shared service (own schema and prompt, code-side count in validation), or stay CRVA harness code until the product schemas are agreed?
2. Where should completeness and quote checks run: in the service as repair triggers, or in `app` after the result?
3. Each value has a page and a quote but no document ID. Should CC-1364 define that field now (CC-1128 implements it), or is it left entirely to CC-1128?
4. Should the extractor keep the taxonomy PDF input? Both flows and the benchmark runner send a JSON Schema. In taxonomy mode the agent defines the field list itself, so it can differ between runs, code only checks results against that list, and there is no caller schema to validate. If it is still useful, it could become a separate step that drafts a schema for a person to review.
5. Does running 3 jobs and voting really make sense? The measured gain is modest for about 3 times the input tokens, and it was not re-measured against a single job with the current prompt.

## Code read

| Piece            | Where                                                                                                                                          | Branch / PR                            | Commit      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------- |
| Shared extractor | `pdf-extraction/`                                                                                                                              | `mr/pdf-taxonomy-extraction`, PR #3463 | `dc595f6b9` |
| GHGI flow        | `app/scripts/ghgi-agentic-extraction/`, `app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts`, approve route, `ECRFImportService.ts` | CC-1370, PR #3484                      | `453582110` |
| CRVA flow        | `app/scripts/crva-agentic-extraction/`                                                                                                         | `develop` (merged in PR #3443)         | `6b050b970` |
