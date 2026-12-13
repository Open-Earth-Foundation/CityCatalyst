# crva-agentic-extraction

Runs an external checkout of the standalone agentic PDF extraction pipeline (`pdf-extraction/`, branch `mr/pdf-taxonomy-extraction`) on the CRVA reports and scores it with the CC-1285 eval harness, against adapter v0 and the Agents SDK prototype. The pipeline code is used unchanged. The headers of `run-agentic.ts`, `run-agentic-refs.ts`, `convert.ts` and `combine.ts` describe the options, outputs and vote rules.

The comparison mixes model and pipeline: the pipeline uses agentic `gpt-6.1-sol`, while v0 and the prototype use `gpt-5.6-luna`, so it does not isolate the effect of the agent.

## Setup

The pipeline source is not in this checkout. Both runners launch `.venv/Scripts/python.exe` (Windows layout), so a Linux `.venv/bin/python` is not selected automatically.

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

From `app/`, one job:

```bash
npx tsx scripts/crva-agentic-extraction/run-agentic.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --pipeline-dir <path to pdf-extraction> --ocr-mode off
```

Reference pass plus the default three-job vote (pipeline OCR always off; the reference mapping also needs `OPENAI_API_KEY` in `app/.env`):

```bash
npx tsx scripts/crva-agentic-extraction/run-agentic-refs.ts --city buenos-aires --pdf <report.pdf> \
  --ocr reports/crva-eval/buenos-aires/ocr --pipeline-dir <path to pdf-extraction>
```

Before submitting a paid job, the runner checks the service's `/v1/config` (`ready`, `gpt-6.1-sol`, `medium`, and `mistral_ocr_ready` when OCR is on) and stops if the check fails. Score and compare as described in the eval README, with `JUDGE_MODEL` set and the project-approved judge endpoint, because the judge request carries answer-key content.

## Recovery

Never resubmit a job whose submission is uncertain: it may already be running and paid. With OCR on, the server keeps working after the client's 600 s upload timeout, so a missing job ID does not prove nothing was submitted. If the client stops, the runner prints the job ID from `client.log` when there is one.

- `run-agentic.ts`: poll `GET /v1/extractions/<id>` until it is `completed`, save `GET /v1/extractions/<id>/result` to a file, and convert it without a new submission by passing `--result <saved result.json> [--job-id <id>]` instead of `--pipeline-dir`.
- `run-agentic-refs.ts`: rerun with the original `--city`, `--pdf` and `--ocr` plus `--results-dir <existing run folder>` (no `--pipeline-dir`). It verifies the recorded PDF and OCR fingerprints, then converts the saved `result-<job>.json` files without launching jobs. If the saved plan requires the reference pass and `references.json` is missing, add `--rerun-references`; that is a paid call to the reference model, but no extraction job is started. If recovery changes the bundle or job count, rerun `score-run.ts` before comparing.

Delete each job with `DELETE /v1/extractions/<id>` once its result is saved.
