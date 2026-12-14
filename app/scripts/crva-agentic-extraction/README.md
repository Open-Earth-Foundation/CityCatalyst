# crva-agentic-extraction

Runs an external checkout of the standalone agentic PDF extraction pipeline (`pdf-extraction/`, originally on branch `mr/pdf-taxonomy-extraction`) on the CRVA reports and scores it with the CC-1285 eval harness, against adapter v0 and our own agent (`../crva-agent/`). The pipeline code is used unchanged.

The comparison mixes model and pipeline: the pipeline uses agentic `gpt-6.1-sol`, while v0 and our own agent use `gpt-5.6-luna`. It does not isolate the effect of the agent.

The published runs are exploratory. Earlier prompts included items from the Buenos Aires answer key, and the CC-1307 ticket records an A1.2a adjustment after inspecting Seattle results. The reported Buenos Aires v0 ranges use gold v1, while the final agentic metrics use gold v2, which changed the scoring denominator. The current prompts omit the answer-key examples. One run per city with these prompts (3 jobs, vote 2 of 3, 2026-11-30) scored 65.9% share correct in Buenos Aires and 56.7% in Seattle, against 72.1% and 66.0% with the earlier prompt. These are historical results, not a benchmark of the current code; they were not rescored after later vote changes.

## Files

- `inputs.ts`: builds the CRVA JSON Schema (Draft 2020-12, the 12 v0 fields, one array of items per field) and the user prompt from the field IDs and labels in `src/backend/ingest/plugins/ccra/draft-schema.ts` and the value rules and shapes in `src/backend/ingest/plugins/ccra/extract-crva-fields.ts`.
  - The item shapes are the v0 shapes, except A1.2a: `{author, title, year, used_for}`, because the gold keeps the title and v0's `{name, year}` lost it.
  - The user prompt adds the v0 value rules, detail rules and granularity rules to the pipeline's default user prompt. The field guide defines the scope of each field. The default C1 rules request one item per group or sector when a passage names several. On `run-agentic-refs.ts`, use `--no-c1-split` to keep those groups or sectors together, as in wave 2.6. `run-agentic.ts` always uses the default split rules.
- `convert.ts`: turns the pipeline's result into a CRVA draft bundle. The pipeline reports evidence per data leaf (`/C1.1a/0/hazard`); the converter groups leaves into one v0 value per item, keeps the longest quote that passes the v0 quote check against the harness OCR cache, then dedupes as v0 does. An A1.2a item becomes the v0 value `{name: "<author> — <title>", year}`; `used_for` is not kept. An item gets several quote tries and at most one drop, so its drop rate is not directly comparable with v0. Items whose outcomes are all `ambiguous` are not values; their count is saved as `agentic.ambiguousItems`. A `found` outcome on an empty field array (the pipeline's validator requires one) is skipped, not dropped.
- `run-agentic.ts`: runs the pdf-extraction Python client once and writes a harness run folder.
- `combine.ts` (wave 3 item 9, offline): combines the converted values of completed runs by majority vote (`--mode vote`) or union (`--mode union`). The offline command accepts `--min` to override the vote threshold. C1 requires a match on the hazard and independently on the group or sector. The hazard needs Jaccard word overlap of at least 0.6. The group or sector needs 0.6, or all the words of one side present in the other (`Salud` and `Salud pública`). For other fields, the key must reach 0.6, or 0.4 with whole-value overlap of at least 0.5. A1.2a also requires the same year. The vote checks the longest quotes first. Each accepted value needs direct support from enough distinct jobs, and each extracted value can support one result. Union keeps the longest quote in each group of matching values. Stats include available costs from all jobs.
- Reference pass and field groups (waves 2 and 2.5):
  - `groups.ts`: the five groups (A1; A2; B1+C1; D1; E1), each with its own JSON Schema and user prompt (shared value/detail rules, the original grouping rules, and only its fields' guide entries). Group prompts use `CRVA_GRANULARITY_RULES` directly, so `--no-c1-split` does not change them; the field guide still requests single C1 groups/sectors. The E1 schema adds `risk_table_rows` (one row per risk table cell, quoting the table caption).
  - `references.ts`: finds the reference list in the OCR cache (a "References", "Referencias" or "Bibliografía" heading up to the next heading), splits its entries, and maps them in batches of 30 to `{author, title, year}` with an LLM (default `gpt-5.6-luna`), checking that each answer has one item per entry; a failed batch is retried once, then parsed from the entry text. The first failed call is logged, and so is a pass where every entry was parsed from its text. An authentication or configuration error from the LLM client stops the reference pass, which fails the run. It also takes the sources named in table and figure captions and `Source:` lines. When a reference list is found, the A1 job keeps A1.2a for other data sources only.
  - `convert.ts` (`mergeGroupResults`, `riskRowItems`, `mergeEnvelopes`): joins the five results, groups risk table rows into one E1.1a item per hazard × receptor (or appends them to a text item with the same hazard × receptor), and sums usage and repairs.
  - `run-agentic-refs.ts`: runs three extraction jobs in parallel by default, writes each as `part-<k>.json` and combines their results into `run-1.json`. In vote mode, both job completion and each value must reach a strict majority of the planned jobs, such as two of three or three of five. `compare.ts` separates runs by the number of jobs completed. Use `--runs 1` for one job, `--combine union` to keep items seen in any completed job, or `--groups` for five field-group jobs that must all complete.
  - Each single job uses the full schema and prompt. With `--reference-mode union` (default), A1.2a keeps the reference pass plus job items that the pass did not cover. `--reference-mode replace` uses only the reference pass when available. Stats include the reference pass tokens.
  - The runner writes `run-plan.json` before extraction with the planned jobs, combination settings, reference-pass requirement and SHA-256 fingerprints of the PDF bytes and OCR content. `--results-dir <folder>` verifies both inputs before writing any artifacts, then converts the saved `result-<job>.json` files without launching jobs. A result file that is not valid JSON, such as one cut off while being written, counts as a job that did not complete: recovery names it in a warning and combines the other jobs under the saved rule. If the plan requires the reference pass and `references.json` is missing, recovery fails: restore the file, or add `--rerun-references` to run the reference pass again (a paid call to the reference model; no extraction job is started).
  - Recovery checks the job IDs in saved results against any available client logs and counts each job ID once. The offline combiner also checks that its input files are distinct and describe the same report. It rejects repeated job IDs when run files include them.
  - When a manifest is missing, the original `run-1.json` can supply the plan, and a summary with verified input fingerprints can supply those fingerprints. Use the original `--runs`, `--combine` (for multiple runs) and `--reference-mode`, or `--groups`, when the settings were never saved. Folders without both recorded input fingerprints cannot be converted safely. Keep their existing artifacts. If recovery changes the bundle or job count, rerun `score-run.ts` before using the recovered run in comparisons.

## Setup

The pipeline source is not present in this checkout. The following Windows setup records the external pipeline integration expected by these runners; verify the branch, dependencies and service contract in that checkout. Both runners currently launch `.venv/Scripts/python.exe`, so a Linux `.venv/bin/python` is not selected automatically.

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
npx tsx scripts/crva-agentic-extraction/run-agentic.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --pipeline-dir <path to pdf-extraction> --ocr-mode off
```

- `--ocr-mode on|off`: turns Mistral OCR preprocessing in the pipeline on or off. The quote check always uses the harness OCR cache.
- Every run uses `--auto-repair --max-repairs 3`, the default system prompt and a client timeout of 7200 s (the client cancels the job at its deadline).
- The runner rejects an `--ocr` cache when its recorded filename differs from the PDF basename; it does not verify that the cache came from the same PDF bytes. It then checks `/v1/config` (`ready`, `gpt-6.1-sol`, `medium`, and `mistral_ocr_ready` when OCR is on) and stops before submitting a paid job if that check fails.
- Each new run generates its schema and prompt in its own `inputs/` directory, using the current `inputs.ts` rules and the selected pipeline's prompt template.
- Output: `reports/crva-eval/<city>/agentic-extraction-ocr-<on|off>/<timestamp>/` with `inputs/`, `client.log` (job ID), `result.json` (raw result), `run-1.json` (stats, bundle, job ID, usage, repair summary) and `runs.md`.

For the reference pass and default three-job vote, use the separate runner (pipeline OCR is always off):

```bash
npx tsx scripts/crva-agentic-extraction/run-agentic-refs.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --pipeline-dir <path to pdf-extraction>
```

This runner loads `app/` environment configuration. A detected reference list requires credentials for the shared LLM client (`OPENAI_API_KEY`, and `LLM_BASE_URL` when applicable); `--reference-model` defaults to `gpt-5.6-luna`. Without a detected reference list, no reference mapping call runs and caption sources are not added separately. SHA-256 fingerprints bind recovery to the recorded PDF and OCR inputs, but do not establish that the OCR was originally generated from those PDF bytes.

Score with `JUDGE_MODEL` configured (required by `score-run.ts`) and the project-approved judge endpoint. Keep the gold workbook, scored outputs and legacy logs in local, access-restricted storage. Compare the scored runs as for adapter runs.

```bash
: "${AUTHORIZED_CRVA_JUDGE_URL:?Set the project-approved judge endpoint}"
LLM_BASE_URL="$AUTHORIZED_CRVA_JUDGE_URL" npx tsx scripts/crva-eval/score-run.ts --gold <gold.xlsx> --run <run dir>/run-1.json --city buenos-aires
npx tsx scripts/crva-eval/compare.ts --label v0 --dir <v0 run dir> --label agentic-off --dir <run dir> --label agentic-on --dir <run dir>
```

## Recovery

The `--result` command below is for `run-agentic.ts`. For reference/group runs, use `run-agentic-refs.ts --city <slug> --pdf <report.pdf> --ocr <cache> --results-dir <existing run folder>` and the saved-plan rules above; `--pipeline-dir` is not needed for recovery.

Never resubmit a job whose submission is uncertain: it may already be running and paid. With OCR on, the server keeps working after the client's 600 s upload timeout, so a missing job ID does not prove nothing was submitted. If the client stops, the runner prints the job ID from `client.log` when there is one. Poll `GET /v1/extractions/<id>` until it is `completed`, save `GET /v1/extractions/<id>/result` to a file, and convert it without a new submission:

```bash
npx tsx scripts/crva-agentic-extraction/run-agentic.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --ocr-mode off --result <saved result.json> [--job-id <id>] [--minutes <wall time>]
```

Delete the job with `DELETE /v1/extractions/<id>` once the result is saved.
