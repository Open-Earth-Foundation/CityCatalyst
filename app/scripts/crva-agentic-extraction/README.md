# crva-agentic-extraction

Runs the standalone agentic PDF extraction pipeline (`pdf-extraction/` on branch `mr/pdf-taxonomy-extraction`) on the CRVA reports and scores it with the CC-1285 eval harness, against adapter v0 and our own agent (`../crva-agent/`). The pipeline code is used unchanged.

The comparison mixes model and pipeline: the pipeline uses agentic `gpt-6.1-sol`, while v0 and our own agent use `gpt-5.6-luna`. It does not isolate the effect of the agent.

## Files

- `inputs.ts`: builds the CRVA JSON Schema (Draft 2020-12, the 12 v0 fields, one array of items per field) and the user prompt from the constants in `src/backend/ingest/plugins/ccra/extract-crva-fields.ts`.
  - The item shapes are the v0 shapes, except A1.2a: `{author, title, year, used_for}`, because the gold keeps the title and v0's `{name, year}` lost it.
  - The user prompt is the pipeline's default user prompt plus the v0 value rules, detail rules (keep the numbers, dates, causes and figure references the quote supports; one table cell per quote), granularity rules (one item per hazard × group or sector, with scenarios and horizons in its text; keep the report's own grouping of hazards; one item per sector or group when a passage names several, and the C1 group or sector is a single value; no caption-only items). The C1 split is the default since BA gold v2 (2026-11-20); `--no-c1-split` gives the wave 2.6 prompt and a field guide with what belongs in each field, what does not, and one example item. The examples come from the Buenos Aires gold, so Seattle is the hold-out.
- `convert.ts`: turns the pipeline's result into a CRVA draft bundle. The pipeline reports evidence per data leaf (`/C1.1a/0/hazard`); the converter groups leaves into one v0 value per item, keeps the longest quote that passes the v0 quote check against the harness OCR cache, then dedupes as v0 does. An A1.2a item becomes the v0 value `{name: "<author> — <title>", year}`; `used_for` is not kept. An item gets several quote tries and at most one drop, so its drop rate is not directly comparable with v0. Items whose outcomes are all `ambiguous` are not values; their count is saved as `agentic.ambiguousItems`. A `found` outcome on an empty field array (the pipeline's validator requires one) is skipped, not dropped.
- `run-agentic.ts`: runs the pdf-extraction Python client once and writes a harness run folder.
- `combine.ts` (wave 3 item 9, offline): combines the converted values of completed runs by majority vote (`--mode vote --min 2`) or union (`--mode union`). C1 requires a match on the hazard and independently on the group or sector, each with Jaccard word overlap of at least 0.6. For other fields, the key must reach 0.6, or 0.4 with whole-value overlap of at least 0.5. A1.2a also requires the same year. A cluster keeps the value with the longest quote. Stats include available costs from all jobs.
- Reference pass and field groups (waves 2 and 2.5):
  - `groups.ts`: the five groups (A1; A2; B1+C1; D1; E1), each with its own JSON Schema and user prompt (the same rules, only its fields' guide entries). The E1 schema adds `risk_table_rows` (one row per risk table cell, quoting the table caption).
  - `references.ts`: finds the reference list in the OCR cache (a "References", "Referencias" or "Bibliografía" heading up to the next heading), splits its entries, and maps them in batches of 30 to `{author, title, year}` with an LLM (default `gpt-5.6-luna`), checking that each answer has one item per entry; a failed batch is retried once, then parsed from the entry text. It also takes the sources named in table and figure captions and `Source:` lines. When a reference list is found, the A1 job keeps A1.2a for other data sources only.
  - `convert.ts` (`mergeGroupResults`, `riskRowItems`, `mergeEnvelopes`): joins the five results, groups risk table rows into one E1.1a item per hazard × receptor (or appends them to a text item with the same hazard × receptor), and sums usage and repairs.
  - `run-agentic-refs.ts`: runs three extraction jobs in parallel by default, writes each as `part-<k>.json` and combines their results into `run-1.json`. Each value needs votes from two completed jobs. A run with two completed jobs is still scored, and `compare.ts` shows it separately from runs with three. Use `--runs 1` for one job, `--combine union` to keep items seen in any completed job, or `--groups` for five field-group jobs that must all complete.
  - Each single job uses the full schema and prompt. With `--reference-mode union` (default), A1.2a keeps the reference pass plus job items that the pass did not cover. `--reference-mode replace` uses only the reference pass when available. Stats include the reference pass tokens.
  - The runner writes `run-plan.json` with the planned jobs and combination settings before starting extraction. The run folder also contains `result-<job>.json`, `client-<job>.log` and, when available, `references.json`. `--results-dir <folder>` uses the saved plan, reports missing results and converts the available files without launching jobs. For older folders, it uses the plan from an original run's `run-1.json` when available. Otherwise pass the original `--runs`, `--combine` (for multiple runs) and `--reference-mode`, or `--groups`. If recovery changes the bundle or the job count, rerun `score-run.ts` to include the recovered run in comparisons.

## Setup

1. Check out the pipeline branch in its own worktree, without changing it:

   ```bash
   git worktree add --detach .worktrees/pdf-extraction origin/mr/pdf-taxonomy-extraction
   cd .worktrees/pdf-extraction/pdf-extraction
   py -3.12 -m venv .venv
   .venv/Scripts/python.exe -m pip install -r requirements-dev.txt
   ```

2. In that folder, copy `.env.example` to `.env` and set `OPENAI_API_KEY` (Agents API and Files API permissions), `MISTRAL_API_KEY`, `EXTRACTION_MODEL=gpt-6.1-sol`, `EXTRACTION_REASONING_EFFORT=medium` and `MISTRAL_OCR_MODEL=mistral-ocr-4-1`. The `.env` is git-ignored; never commit it.
3. Start the service in `cmd.exe`: `run-demo.cmd` (serves `http://127.0.0.1:8080`).
4. OCR each report once for the quote check (see [`../crva-eval/README.md`](../crva-eval/README.md)), or reuse an existing `reports/crva-eval/<city>/ocr` cache.

## Running

From `app/`:

```bash
npx tsx scripts/crva-agentic-extraction/inputs.ts --pipeline-dir <path to pdf-extraction>
npx tsx scripts/crva-agentic-extraction/run-agentic.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --pipeline-dir <path to pdf-extraction> --ocr-mode off
```

- `--ocr-mode on|off`: turns Mistral OCR preprocessing in the pipeline on or off. The quote check always uses the harness OCR cache.
- Every run uses `--auto-repair --max-repairs 3`, the default system prompt and a client timeout of 7200 s (the client cancels the job at its deadline).
- The runner refuses an `--ocr` cache made from another PDF, then checks `/v1/config` (key set, `gpt-6.1-sol`, `medium`, Mistral key when OCR is on) and stops before any paid call if it fails.
- Output: `reports/crva-eval/<city>/agentic-extraction-ocr-<on|off>/<timestamp>/` with `client.log` (job ID), `result.json` (raw result), `run-1.json` (stats, bundle, job ID, usage, repair summary) and `runs.md`.

Score and compare as for adapter runs:

```bash
LLM_BASE_URL="" npx tsx scripts/crva-eval/score-run.ts --gold <gold.xlsx> --run <run dir>/run-1.json --city buenos-aires
npx tsx scripts/crva-eval/compare.ts --label v0 --dir <v0 run dir> --label agentic-off --dir <run dir> --label agentic-on --dir <run dir>
```

## Recovery

Never resubmit a job whose submission is uncertain: it may already be running and paid. With OCR on, the server keeps working after the client's 600 s upload timeout, so a missing job ID does not prove nothing was submitted. If the client stops, the runner prints the job ID from `client.log` when there is one. Poll `GET /v1/extractions/<id>` until it is `completed`, save `GET /v1/extractions/<id>/result` to a file, and convert it without a new submission:

```bash
npx tsx scripts/crva-agentic-extraction/run-agentic.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --ocr-mode off --result <saved result.json> [--job-id <id>] [--minutes <wall time>]
```

Delete the job with `DELETE /v1/extractions/<id>` once the result is saved.
