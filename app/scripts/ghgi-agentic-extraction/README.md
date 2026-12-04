# ghgi-agentic-extraction

Measures Mirco's agentic PDF extraction pipeline (`pdf-extraction/`, used unchanged) on the held-out GHGI benchmark cases (CC-1370). `run.ts` runs the pipeline's Python client on each case's PDF, 3 attempts per case by default, and writes a rows folder that the benchmark scores with `--pipeline precomputed` (layout: `docs/PdfBenchmark.md`, "External pipelines").

Every attempt is a paid OpenAI job. The runner never submits a job twice: see [Ledger and recovery](#ledger-and-recovery).

## Files

- `inputs.ts`: the per-case user prompt: the pipeline's `benchmarks/prompts/ghgi.md` plus a `case_context` line with city, year and a neutral guidance text (no answer-key information). For the cases in Mirco's catalogue the prompt is byte-identical to his (parity test in `tests/ghgi-agentic-extraction/inputs.jest.ts`, run with `MIRCO_DIR` set); C-033 to C-036 are not in his catalogue and use the same construction.
- `run.ts`: the runner: case selection, inputs, ledger, client runs and the rows folder.
- `summary.ts`: per-case and overall scores of a scored held-out run, with no key or row content (see below).

## Held-out rule

The cases are the held-out block of `benchmarks/pdf/cases.json` (`C-027` to `C-036`, without `C-032`). The runner refuses to start without `--final-test` and refuses any other case. Use the held-out results for scores only: do not open the envelopes, answer keys or extracted values to tune prompts or the pipeline.

## Setup

1. Check out the pipeline in its own worktree, without changing it, and create its virtual environment (`.venv`, as in [`../crva-agentic-extraction/README.md`](../crva-agentic-extraction/README.md)).
2. In that folder, copy `.env.example` to `.env` and set `OPENAI_API_KEY`, `EXTRACTION_MODEL=gpt-6.1-sol` and `EXTRACTION_REASONING_EFFORT=medium`. Mistral OCR is not used. The `.env` is git-ignored; never commit it.
3. Start the service in `cmd.exe`: `run-demo.cmd` (serves `http://127.0.0.1:8080`). If the service requires a key, set `EXTRACTION_API_KEY` in the shell that runs `run.ts`.
4. `benchmarks/pdf/config.local.json` must name the PDF folder (`pdfDir`), as for `pdf-benchmark.ts`.

## Run

From `app/`:

```bash
# No network call: cases, attempts, pages per PDF and a cost estimate.
npx tsx scripts/ghgi-agentic-extraction/run.ts --final-test --mirco-dir <pdf-extraction> \
  --out reports/ghgi-agentic-extraction/w0-final --dry-run

# Paid run.
npx tsx scripts/ghgi-agentic-extraction/run.ts --final-test --mirco-dir <pdf-extraction> \
  --out reports/ghgi-agentic-extraction/w0-final

# Score the rows folder.
npx tsx scripts/pdf-benchmark.ts --cases C-027,C-028,C-029,C-030,C-031,C-033,C-034,C-035,C-036 \
  --pipeline precomputed --rows-dir reports/ghgi-agentic-extraction/w0-final
```

Options: `--cases <ids>` (comma-separated held-out ids; default all 9), `--attempts <n>` (default 3), `--cap-usd <n>` (default 25), `--dry-run`.

Settings, fixed: model `gpt-6.1-sol`, reasoning `medium`, Mistral OCR off, `--auto-repair --max-repairs 3`, client timeout 7200 s (the client cancels the job at its deadline), base URL `http://127.0.0.1:8080`, up to 3 attempts in parallel.

Order of work:

1. Selects the cases (a repeated id is refused: `duplicate case id: <id>`), finds each PDF (one error lists every missing PDF), reads the pipeline's schema and prompt, builds the inputs, and hashes the inputs and PDFs. Nothing in `--out` is read or written yet (exit 2 on any error, no network call).
2. `--dry-run` stops here, without the lock: it prints the page count of each PDF and an estimate (per attempt 889,389 + 30,460 × pages input tokens, 94% cached, and 16,457 output tokens, at the `prices.json` price of `gpt-6.1-sol`). In a fresh folder it then writes `inputs/` and `run.json`. In a folder that has a `jobs.json` (a started run) it writes nothing and prints `existing run folder left untouched`. A PDF that pdf-lib cannot read (for example an encrypted one) has `pages: null` in `run.json` and is marked `pages unknown` in the dry run. Its estimate uses the mean page count of the other cases (40 when none is known). The PDF is still hashed and submitted as it is.
3. Takes `jobs.lock` (exit 2 if another run holds it). Everything below runs under the lock, which is released at the end or on any refusal.
4. Reads `jobs.json` (a new ledger, or the saved one for the same cases and attempts) and re-reads the client log of each uncertain entry (Recovery below). Refuses inputs or PDFs that changed after an attempt was submitted (exit 2; nothing written).
5. Writes `inputs/schema.json` (the pipeline's `ghgi.schema.json`) and `inputs/user-prompt-<id>.md`.
6. Checks `GET /v1/config`: key set, model `gpt-6.1-sol`, reasoning `medium` (exit 2 otherwise; `jobs.json` and `run.json` are left as they were).
7. Writes `run.json` (settings, Mirco and harness commits, pages, SHA-256 of each input and PDF). A start that resumes submitted attempts keeps the first start's `run.json` (hashes, pages, `harnessCommit`) and appends its own commit to `harnessCommits`.
8. Runs the attempts. Each client runs detached (on Windows as `pythonw.exe`, so no console window opens) and writes its log to `logs/<id>-attempt-<n>.log` and its envelope beside it (`.result.json`). The runner copies the envelope to `results/<id>-attempt-<n>.json`, then deletes the job on the service (`DELETE /v1/extractions/<id>`).
9. Writes `manifest.json` for every saved envelope, failed ones included (the scorer counts a failed attempt as 0). A rejected submit has no envelope and no manifest entry; it is also scored as a failed attempt (0).

The runner prints only case ids, attempt numbers, job IDs, states, token counts, cost and times. From an envelope it reads only `execution_status`, `usage`, `cost_usd` and `version`. The pipeline's envelopes carry no `cost_usd` or `version`; since `/v1/config` was checked, their tokens are priced at `gpt-6.1-sol`.

Exit codes: 0 every attempt saved or rejected by the service; 2 setup error (bad arguments, missing PDF or file, failed config check, another live run using `--out`), a submit refused by the service (credentials, rate limit), or any unexpected error, printed as one line; 3 stopped by the cap or by an uncertain submission, or attempts left to resume or submit; 130 interrupted.

`app/reports/` is git-ignored. Never commit PDFs, envelopes, answer keys, `.env` or `config.local.json`.

## Ledger and recovery

`jobs.json` in `--out` records one entry per case and attempt and is rewritten after every state change:

| State | Meaning | Next start |
| --- | --- | --- |
| `pending` | not submitted | submits it |
| `submission_uncertain` | the client was started and no job ID is known yet | with a job ID (also one its client logged after the last start ended): resumes it; without: stops every new submit (exit 3) |
| `running` | the client log showed the job ID | resumes it: polls `GET /v1/extractions/<id>`, saves `/result`; no new submit |
| `completed` | envelope saved, `execution_status` `completed` | skips it |
| `failed` | envelope saved, any other `execution_status`; or the service rejected the submit (`reason: "rejected_<status>"`, no job, no envelope, `costUsd` 0) | skips it; never rerun |

Never resubmit a job whose submission is uncertain: it may already be running and paid. To recover, start the same command again with the same `--out`: it skips saved attempts and resumes known jobs by ID. A folder only resumes the cases and attempts it was started with, and refuses inputs (prompt, schema, PDF) that changed after an attempt was submitted. `jobs.lock` keeps a second runner off the same folder: it holds the runner's PID and start time. A start refuses a lock whose PID is running, and takes over (and says so) a lock whose PID is not. A lock it cannot read is refused while it is younger than 10 s (it may be being written) and taken over when older. Run one runner per `--out`, started by one operator.

The client log of a submit without a job ID is read strictly (acceptance always wins; only one `POST .../v1/extractions` line counts):

| Answer to the submit POST | Outcome | Ledger | Run |
| --- | --- | --- | --- |
| `Accepted job <id>;` in the log | accepted | `running`, then saved | goes on |
| 400, 413, 415 or 422 (the payload is not acceptable; 422 is what the service answers for an encrypted or unreadable PDF) | rejected: no job, nothing paid | `failed`, `reason: "rejected_<status>"`, `costUsd` 0, no envelope | goes on; never retried |
| any other 4xx (401/403: check `EXTRACTION_API_KEY`; 429: rate limit, start again later; 404, 405, 408, 409, ...) | refused: no job, but every later attempt would fail the same way | back to `pending` | stops new submits, in-flight attempts finish, exit 2; the next start submits it again |
| 5xx, connection error, timeout, no or several POST lines, anything else | uncertain | `submission_uncertain` | stops new submits, exit 3 (Recovery below) |

A start applies the same reading to each `submission_uncertain` entry without a job ID. A rejected attempt is scored as a failed attempt (0) and has no manifest entry; the closing summary lists rejected attempts separately.

An attempt that settles as `submission_uncertain` without a job ID during a run (the client ended before the service accepted the upload, for example on an upload timeout or with the service down) stops every new submit at once. Attempts in flight finish and are saved, and the run exits 3 naming the uncertain attempt.

Operator interrupt (Ctrl+C): the runner exits (130) and removes its lock. The clients run detached, so they do not receive the interrupt and do not cancel their jobs: the jobs keep running on the service and the next start resumes them by job ID. When a job fails, is cancelled (for example by the client at its 7200 s deadline) or needs input, the client raises and writes no output file. The entry then stays `running` and the run exits 3. The next start fetches the result by job ID and records the attempt as `failed`.

When a start stops on a `submission_uncertain` entry without a job ID, look for the job in the service log and check it with `GET /v1/extractions/<id>`. A start reads the client logs first and resumes any attempt whose log has since shown `Accepted job <id>`. If the job exists, write its ID in `jobId` in `jobs.json`; the next start resumes it. Only if you are sure it was never accepted, set the entry back to `pending`.

## Cost cap

Before each new submit the runner adds up the cost of the saved attempts in the ledger. Above `--cap-usd` (default US$ 25) it submits nothing more, lets the attempts in flight finish, names the attempts not run and exits 3. Attempts in flight do not count until they finish, so the total can pass the cap by up to 3 attempts. An attempt with no usage in its envelope counts as 0.

## Summary

`summary.ts` is the only way to read numbers from a held-out run's `results.json`. It reads that file and the ledger (`jobs.json`) and prints per-case and overall scores (recall, precision, value accuracy, totals within tolerance, the variant recall, failed attempts, rows lost in approve by issue code, tokens, cost and wall time). Cost and wall time come from the ledger; token counts come from the pipeline usage in `results.json`.

Every field of the output is picked by name from an allow-list, never copied from a source object, so no row label, value, GPC reference or answer-key content can reach it. Issue codes are the only free-text keys, and only when they match `[a-z0-9-]+`. Do not open `results.json` or `report.md` of a held-out run to get the numbers.

```bash
npx tsx scripts/ghgi-agentic-extraction/summary.ts --results <run folder>/results.json --ledger <out folder>/jobs.json [--json]
```

Per-case totals within tolerance and 10x attempts come from the `verdicts` the benchmark stored in `results.json` (the redacted scores cannot reproduce them); a file without `verdicts` is refused (exit 2).

- `Mean recall, row cases (failed attempts as 0)` is the figure comparable with the 19 Nov tuning-set result: the mean over cases with value rows, no eligibility filter. `Parent-refs variant recall (upper bound)` is the same mean over the row cases that have a variant figure.
- `Benchmark headline recall (eligible cases only)` is the benchmark's own headline (cases it marks `eligible`), `n/a` when none is eligible.

A missing file or bad arguments print one line and exit 2.
