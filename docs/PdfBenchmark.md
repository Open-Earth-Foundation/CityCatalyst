# PDF extraction benchmark

**Ticket:** CC-1124. Related: CC-1123 (benchmark contract), CC-1132 (first measurements).

A command that runs PDF inventories through the real GHGI import flow (upload, OCR, extraction, approve), compares the stored values with a Product answer key, and writes a report you can review in a PR. Use it before and after any change to the PDF import, the extraction prompt or the models.

Runs are paid: OCR and LLM calls. The 27 cases with 3 attempts cost about US$7 and took about 3 hours (31 Oct 2026, `gpt-5.6-luna` and Mistral OCR). Always run `--dry-run` first; it prints the forecast cost from the baseline's usage.

- Command: `npx tsx scripts/pdf-benchmark.ts` from `app/`. The script header lists the exit codes.
- Code: `app/src/backend/ingestion-benchmark/` (scoring, metrics, baseline, gate, report, MLflow) and `app/scripts/pdf-benchmark/` (runner).
- Data: `app/benchmarks/pdf/` (`cases.json`, `baseline.json`, `prices.json`, `config.example.json`, `schemas/`).
- Output: one folder per run in `docs/ingestion-accuracy-runs/`, plus a line in its `INDEX.md`.

## Prerequisites

1. A local Postgres 16 that is migrated and seeded. The sequelize config has no port variable, so it must listen on 5432:

   ```bash
   docker run -d --name ia-pg -e POSTGRES_USER=citycatalyst -e POSTGRES_PASSWORD=local -e POSTGRES_DB=citycatalyst -p 127.0.0.1:5432:5432 postgres:16-alpine
   cd app
   export DATABASE_HOST=127.0.0.1 DATABASE_USER=citycatalyst DATABASE_PASSWORD=local DATABASE_NAME=citycatalyst DATABASE_USE_SSL=false
   npm run db:migrate && npm run db:seed
   ```

2. `app/.env` with the LLM provider keys, the Mistral OCR key, and a bucket for the uploaded PDFs, as for a normal local run. The run is labelled with the `pdf_extraction` entry of `app/llm_config.yaml` (or `LLM_CONFIG_PATH`), prefixed with `LLM_PROVIDER` (default `openai`); that is also the key looked up in `benchmarks/pdf/prices.json`, so a model without a price shows cost `n/a`.
3. The PDFs and the answer keys on your machine. Copy `app/benchmarks/pdf/config.example.json` to `app/benchmarks/pdf/config.local.json` (git-ignored) and set `pdfDir` (one folder or a list searched in order), `answerKeys` (the exported `answer-keys.json`, see [Add a PDF and its key](#add-a-pdf-and-its-key)) and `outRoot` (default `../docs/ingestion-accuracy-runs`).
4. Optional: MLflow credentials (see [MLflow](#mlflow)).

Never commit PDFs, OCR text, answer-key JSON, `app/.env` or `config.local.json`.

## Flags

All commands run from `app/`. There is no `--help`.

| Flag | Effect |
| --- | --- |
| `--cases C-004,C-010` | Explicit case ids. |
| `--set validated\|held-out\|dev` | All cases of one block. Exactly one of `--cases`, `--set` or `--all` is required. |
| `--eligible` | Keep cases with `textTables: true` that are not total-only. Combines with `--set`. |
| `--all` | Every case, in groups of at most 10 files with one report. Cases whose PDF or key is missing locally are left out and the run is marked `incomplete`. |
| `--runs N` | Attempts per case. Default 3; any other value marks the run `exploratory`, which cannot update the baseline. |
| `--list` | Print the manifest with block, eligibility, last baseline date and forecast cost. |
| `--dry-run` | Resolve the selection, print the forecast cost and time, exit. No OCR or LLM call. |
| `--update-baseline` | After a run with 3 attempts per case, write the baseline entries for its cases. |
| `--rescore <results.json>` | Rescore a stored run with the current scorer and keys. No DB, LLM or OCR call; never changes the baseline. |
| `--pipeline precomputed` | Score rows made by an [external pipeline](#external-pipelines). Needs `--rows-dir`. Always `exploratory`. |
| `--rows-dir <folder>` | The pipeline's `manifest.json` and result files. Only with `--pipeline precomputed`. |
| `--no-mlflow` | Skip MLflow even when it is configured. |
| `--config path` | Use another local config. |

Without `--all`, a run fails before any paid call when the selection is empty, a case id is unknown, a PDF or key is missing locally, or the selection has more than 10 files.

## Add a PDF and its key

1. Add or update the case in the Product workbook (`GHGI_PDF_answer_keys`).
2. Export the workbook to JSON:

   ```bash
   npx tsx scripts/pdf-benchmark/export-answer-keys.ts /path/to/GHGI_PDF_answer_keys.xlsx /path/to/answer-keys.json
   ```

3. Add the case to `app/benchmarks/pdf/cases.json`: `id` (same as the key id), `city`, `country`, `year`, `block` (`validated`, `held-out` or `dev`), `totalOnly`, `textTables` (`null` while unknown), `fileName`, optional `notes`. Held-out cases are kept out of rule writing; do not tune the import on them.
4. Put the PDF in a folder listed in `pdfDir`.
5. Run `--cases <id> --dry-run`, then one real run: `--cases <id>`.

Changing a key or a manifest entry changes the case's test-set version. The next comparison rescores the baseline's stored values with the new key; if that fails, the case is reported as `baseline stale: <cause>` and is not compared.

## Update the baseline

Update it when a change is meant to move the numbers (a merged fix, a new model) and you have reviewed the run. Do not update it to hide a regression.

1. Run the cases with the default 3 attempts and `--update-baseline` (or `--all --update-baseline` for every case). Only cases that finished 3 attempts without a runner failure are written. Exploratory and interrupted runs never write.
2. Commit the change to `app/benchmarks/pdf/baseline.json` together with the run folders it points to. The next comparison reads the stored values from those folders.
3. After a change to the scorer (`score.ts`, `profiles.ts`, `tolerance.ts` or the metrics), raise `SCORER_VERSION` in `score.ts`. Baseline entries from another scorer version are rescored from their run folders before comparison. Run `--rescore` on the baseline's run folders first to see the effect.

`baseline.json` starts empty: every case is reported as `no baseline` until a run records it.

## Read the results

Open `report.md` in the run folder; the verdict rules are in the header of `app/src/backend/ingestion-benchmark/gate.ts`. The scores measure what the model extracted, not what a reviewed import would store, because the runner includes the rows the import review holds back. The adjusted total in `results.json` and the Notes is a diagnostic for older runs, never a pass.

`results.json` and `report.md` hold no answer-key content (no expected total or difference to it). To clean a run folder written before that rule: `npx tsx scripts/pdf-benchmark/redact-results.ts <run>/results.json <run>/report.md`.

## External pipelines

Scores the output of another extraction pipeline (a vendor API, another team's pipeline) with the same key and scorer. The rows go through the real approve step, read-back and scoring; there is no OCR or LLM call.

```bash
npx tsx scripts/pdf-benchmark.ts --cases C-015,C-016 --pipeline precomputed --rows-dir <folder> --dry-run
npx tsx scripts/pdf-benchmark.ts --cases C-015,C-016 --pipeline precomputed --rows-dir <folder>
```

```text
<rows-dir>/
  manifest.json                         study, stage, entries[]
  results/<caseId>-attempt-<n>.json     one envelope per case and attempt
```

Each `manifest.json` entry has `case_id`, `attempt`, `file` (relative to the folder) and the file's `sha256`. `study` and `stage` label the run. Each envelope's `result.data` must match `app/benchmarks/pdf/schemas/ghgi-envelope.schema.json`.

Record `source_pdf_sha256` in each entry: the hex SHA-256 of the PDF the pipeline read. The runner hashes the local PDF for the case and fails the attempt as `setup_error` (`source_mismatch`) on a difference, so rows from another edition of the report are never scored under the same case ID. An entry without it is still scored but marked **SOURCE PDF NOT VERIFIED** in the report and `(source unverified)` in INDEX.

A pipeline run is always `exploratory`: it never updates the baseline and is not compared with it or budgeted against its forecast. Read it side by side with a built-in run.

The report adds a "parent refs (Mirco)" score variant beside the standard score. It adds back unsplit parent rows (`I.3`) that approve dropped because their children were stored too. When the pipeline also gave those children, the variant counts that amount twice (see the "Of which children were stored too" column), so read it as an upper bound, not as a result.

## MLflow

Optional and best effort. When `MLFLOW_TRACKING_URI`, `MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD` are set and `--no-mlflow` is absent, each run is logged to the experiment `ghgi-pdf-benchmark` with the non-admin service account: one parent run per benchmark run and one child run per case. PDFs, OCR text and answer keys are never uploaded; metrics and `results.json` pass through the same redaction as the run folder. If MLflow fails, the run continues and the report says `MLflow: not logged` with the reason. A rescore is not logged.

Highlight stays on in the benchmark process, as in the app. Set `HIGHLIGHT_DISABLED=true` to turn it off for a local run.
