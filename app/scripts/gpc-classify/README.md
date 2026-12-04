# gpc-classify

Measures what recall the agent's GHGI rows would reach if rows that came with no GPC reference kept the reference their own evidence supports (CC-1378). Benchmark only: nothing here changes approve or the production import. The first study is [`docs/ingestion-accuracy-runs/gpc-classify-rescore-2026-12.md`](../../../docs/ingestion-accuracy-runs/gpc-classify-rescore-2026-12.md).

## Files

- `rows.ts`: the rows of an envelope with `gpc_ref: null`, with the quotes and pages saved as evidence for that row's fields.
- `taxonomy.ts`: the pinned GPC reference table (`src/util/GHGI/data/gpc-reference-table.json`) and its sha256, the references the envelope schema allows, and the mapping of an accepted reference to its envelope form (`I.1.x` is written `I.1`; `II.x` and references missing from the schema enum are not written).
- `prompts/classify.md` and `prompt.ts`: the fixed prompt, the strict JSON schema of the answer and the prompt hash.
- `check.ts`: the checks applied in code to every answer. The reference must be in the table (or be a `.x` partial of one), the quote must equal one of the row's saved quotes, and the page must be that quote's page. A failed check leaves the row without a reference.
- `run.ts`: classifies every null-reference row of the selected cases and writes a new rows folder plus `audit.json`.
- `upper-bound.ts`: value-only upper bound, with no model call: how many key rows the standard score missed could be matched by a null-reference row's value and scope alone.

## Held-out rule

Build and inspect on tuning cases only. Commit the prompt and checks and tag the commit before the held-out run. Classify held-out once at that tag and read only the printed counts and the scores. `run.ts` and `upper-bound.ts` print only case ids, counts, codes and percentages, never labels, quotes, values or references.

## Prerequisites

- `OPENAI_API_KEY` in `app/.env`. `run.ts` calls the OpenAI API directly (`gpt-6.1-sol`, reasoning effort medium) and ignores `LLM_BASE_URL`.
- For scoring: the local Postgres the PDF benchmark uses, and `benchmarks/pdf/config.local.json` with `pdfDir` and `answerKeys` (see [`docs/PdfBenchmark.md`](../../../docs/PdfBenchmark.md)).
- A rows folder in the precomputed layout (`manifest.json` plus result envelopes with evidence), for example the output of [`../ghgi-agentic-extraction/`](../ghgi-agentic-extraction/README.md).

## Run

From `app/`:

```bash
# 1. Classify (paid: one model call per null-reference row, about US$ 0.01 per row).
npx tsx scripts/gpc-classify/run.ts --rows-dir <envelopes> --out reports/gpc-classify/<set> --cases C-015,C-016

# 2. Score the original folder and the classified folder with the unchanged benchmark.
npx tsx scripts/pdf-benchmark.ts --cases C-015,C-016 --pipeline precomputed --rows-dir <envelopes> --no-mlflow
npx tsx scripts/pdf-benchmark.ts --cases C-015,C-016 --pipeline precomputed --rows-dir reports/gpc-classify/<set> --no-mlflow

# 3. Upper bound on the official run (and per-case recall of any run).
npx tsx scripts/gpc-classify/upper-bound.ts --results <run folder>/results.json --rows-dir <envelopes> --cases C-015,C-016
```

`run.ts` checks each envelope against its `manifest.json` sha256 and writes:

- `<out>/results/*.json` and `<out>/manifest.json` (same entries, new sha256): the classified rows folder;
- `<out>/audit.json`: model, effort, prompt and taxonomy sha256, source folder, cases, token usage, and per row the check code (`ok`, `model_none`, `ref_not_in_taxonomy`, `quote_not_saved`, `page_mismatch`, `level_mismatch` or `call_failed`), the accepted and written reference, a duplicate flag and the raw answer.

It prints per attempt the rows, accepted, written and duplicate counts and the codes. More than 5% `call_failed` means the run is not usable: check `error` in `audit.json`.

`upper-bound.ts` reads the answer keys named in `--config` (default `benchmarks/pdf/config.local.json`). It pairs run N of the results with attempt N of the manifest; an attempt with no stored values counts 0. Read the bound as a ceiling: a coincidental value can match.

## Tests

```bash
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test npx jest tests/gpc-classify --coverage=false
```
