# CRVA accuracy eval (CC-1285)

Engineering scripts. They run the CRVA ingest adapter on a city PDF, then score the result against the gold `.xlsx` (the Gold tab of the Sheet, downloaded locally). Do not commit PDFs, gold files or `reports/`. Nothing here calls Google or writes to the Sheet.

## Prerequisites

- Work from `app/`.
- `OPENAI_API_KEY` and `MISTRAL_API_KEY` in `.env` (extraction and OCR).
- `LLM_BASE_URL`, if set, must match the provider of `OPENAI_API_KEY`.
- `JUDGE_MODEL` in `.env`: the model that grades the extraction. `score-run.ts` exits with `JUDGE_MODEL is not set` without it.
- The extraction model is not an env var. It is the `crva_extraction` role in `llm_config.yaml`. The judge reuses that role with `JUDGE_MODEL` swapped in.

## Commands

From `app/` (forward slashes work in Command Prompt and PowerShell too):

```
npx tsx scripts/crva-eval/run-adapter.ts --pdf <path-to-pdf> --city buenos-aires --runs 1
```

`--runs` must be a positive integer. Check `runs.md` in the new folder: status ok, part pages and drop reasons listed. Then:

```
npx tsx scripts/crva-eval/score-run.ts --gold <path-to-gold.xlsx> --run reports/crva-eval/buenos-aires/<timestamp>/run-1.json --city buenos-aires
```

Options: `--max-part-mib <n>` on `run-adapter.ts` sets the largest PDF part (default 15). On `score-run.ts`, verdicts from `judge.jsonl` are reused when the SHA-256 of the rebuilt request matches, including ordered values, evidence and answer-key rows. Complete legacy requests are compared locally. Fields with missing or changed inputs are judged again. Use an approved judge for online scoring because the request includes answer-key content. `--rejudge` renames the existing log to `judge.<timestamp>.jsonl` and judges every field again. `--seed 1285` changes the review sample. `--pdf <path> [--max-part-mib 15]` is for run files recorded before part pages existed: it splits the PDF again (deterministic) and, if the page count matches the gold and the part count matches the run, `report.md` shows the part pages labelled "recomputed from the PDF"; otherwise it warns and keeps "part pages not recorded". It is ignored when the run file already has part pages, and the run file is never rewritten.

`score-run.ts` requires a successful run with a bundle and a gold file whose `PDF pages` matches the run's page count. It warns when the Header's PDF file name differs from the run's file (case and an `_escaneado` suffix are ignored). Only v0 fields with values need judge calls. If a field still has unjudged values after two attempts, the command writes diagnostic artifacts, lists the field in `report.md` and exits with status 1. Running the command again reuses complete judgments for unchanged fields and retries incomplete fields.

## OCR once, compare extractors

`ocr-pdf.ts` runs Mistral OCR on a PDF once (paid) and saves it, so the agentic extractor ([`../crva-agent/README.md`](../crva-agent/README.md)) and the quote check for the agentic extraction pipeline ([`../crva-agentic-extraction/README.md`](../crva-agentic-extraction/README.md)) can reuse it:

```
npx tsx scripts/crva-eval/ocr-pdf.ts --pdf <path-to-pdf> --city buenos-aires [--max-part-mib 15] [--out <dir>]
```

It writes `reports/crva-eval/<city>/ocr/` (or `--out`): the page texts and figures. Agent runs are saved in the run-file shape, so `score-run.ts` scores them like adapter runs.

`compare.ts` puts run directories side by side (v0, agent A, agent B) in one markdown table:

```
npx tsx scripts/crva-eval/compare.ts --label v0 --dir <run dir> --label A --dir <run dir> --label B --dir <run dir> [--out <file>]
```

It reads `run-<n>.json` and `score-run-<n>/scored.json` of each directory. Planned or combined extractions need a score that matches the current bundle and completion counts. The `Runs` column counts usable scores, failed runs, runs without a current score and runs with unjudged values (`2 (1 failed, 1 unscored, 1 incomplete)`). Only usable scores contribute to the metrics. When completion counts are available, each label gets a row per count, such as `2/3 jobs` and `3/3 jobs`. The metrics use the same v0 field filter as `report.md` and include share correct, coverage, precision, values kept, dropped share, minutes, tokens and model turns.

For a vote or union, the validation drop rate uses the candidates from the completed jobs before combining. Older combined runs without those counts have no measured drop rate.

## Output

`app/reports/crva-eval/<city>/<timestamp>/` (under `app/` whatever the working directory):

| File                               | Content                                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `run-<n>.json`, `runs.md`          | Adapter output and run statistics, including the part page ranges and dropped values per reason                                         |
| `score-run-<n>/scored.csv`         | Columns to paste into the Sheet                                                                                                         |
| `score-run-<n>/scored.json`        | The same rows with the judge's reasons, partial reason, error cause and the gold side                                                   |
| `score-run-<n>/score-input.sha256` | Identifies the run bundle and extraction job counts used to produce the score                                                           |
| `score-run-<n>/judge.jsonl`        | One line per judge attempt with input SHA-256, model, field, and judgments or error. Older logs may contain raw requests and responses. |
| `score-run-<n>/review.csv`         | Uncertain rows plus a seeded sample of confident verdicts, gold and model side by side, for a person to check                           |
| `score-run-<n>/report.md`          | Share correct, coverage, precision, verdict counts, status matrix, examples, traps, thresholds, run details                             |

Verdict, partial reason and error cause definitions are provisional (from the xlsx, the ticket and the first Buenos Aires run) until the answer key doc is available; they live in `judge.ts`. Besides its own field, the judge sees the other fields' gold rows (at most 40 per field, values cut to 120 characters), so it can name the row a misattributed value belongs in. A `judge.jsonl` written before partial reasons and causes existed scores with both empty, so rerun with `--rejudge` to fill them. The 80% threshold is evaluated on the v0 fields; `report.md` shows the overall share beside it.

A Partial carries one partial reason: `trimmed_wording` (same item and meaning in shorter wording, every number, percentage, year and unit of the gold present), `missing_figure` (one of those is missing or vaguer, for example "most of the city" for "62%"), `incomplete_list` or `merged_items`. `report.md` shows share correct, coverage and precision in two views, the accepted rule first: the **accepted rule** (Magdalena, 2026-11-17) also counts Partial with `trimmed_wording` as right, and **full detail** does not (share and coverage count Correct and Correct (NOT_FOUND); precision counts Correct and Normalisation). Precision covers every model value, duplicates included: a duplicate (a second value on a gold row that already has one) has no verdict in the Sheet, but precision grades it by the judge's own verdict and partial reason, and `report.md` states how many values are duplicates. Share correct in full detail is the ticket formula. The accepted rule is the official one: the 80% v0 threshold passes or fails on it, with the full-detail result beside it, and the per-field v0 table shows both forms. A `judge.jsonl` written with the old `less_detail` reason is not supported (its Partial rows count under neither view nor any reason row); rerun with `--rejudge`. The section "Examples where model and gold differ" lists up to 5 rows per partial reason and for Wrong content (sorted by field, then item key; text cut at 300 characters), gold and model side by side, to share with the gold owner.

## Paste into the Sheet

1. Open the Gold tab. If there is no `model status` column after `model evidence`, insert one. If there is no `eval notes` column at the end of the tab, add one.
2. Open `scored.csv`. Check that `gold_row` lines up with the Sheet row numbers.
3. Paste the columns `model value` to `verdict` at row 2 of the `model value` column.
4. Paste the `eval notes` column of the CSV at row 2 of the `eval notes` column, for every row. Never paste eval notes into the gold `notes` column of gold rows: that column is the annotator's.
5. For extra and duplicate rows (empty `gold_row`), also paste `field_id` and `item_key` into the `field_id` and `item_key` columns of the new rows at the end of the Sheet.

## Judge stability

`gpt-5.6-sol` rejects `temperature: 0` and the shared LLM client sends no seed, so two judgings of one run can differ. To measure it, judge the same run again into another directory and compare. From `app/`:

1. `npx tsx scripts/crva-eval/score-run.ts --gold <xlsx> --run <run-1.json> --city <slug> --out score-run-1-b` (`--out` is a plain directory name next to the run file; default `score-run-<n>`; paths are rejected).
2. `npx tsx scripts/crva-eval/judge-stability.ts --a <run dir>/score-run-1 --b <run dir>/score-run-1-b` writes `judge-stability.md` into the run directory: both sides' headline numbers (share correct, coverage and precision, each under the accepted rule first and in full detail beside it), gold rows keyed by sheet row with the same verdict and model status, model values keyed by field, value and evidence with the same verdict (values present on one side only are listed), a per-field table for v0 fields, up to 50 changed rows, and the judge models read from each `judge.jsonl`.

## Leaving rows out of a scored run

A prompt that uses gold rows as worked examples cannot be scored on those rows. `exclude-rows.ts` removes named gold rows, their duplicate rows and the extra values the judge says belong in them (`belongs in <field>/<item key>`) from a `scored.json`, without judging again. Run the baseline and the new run through it with the same keys, then compare. From `app/`:

```
npx tsx scripts/crva-eval/exclude-rows.ts --scored <score-run-n/scored.json> --keys <keys.json> --out <directory>
```

`keys.json` is an array of `"<gold field id>/<item key>"` strings, with the item key exactly as in the gold (`-` for a single-value field). The adapter id `A2.4a` is the gold id `A2.4`. A key that is not a gold row in the file stops the run with `Unknown gold row`. The output directory gets `scored.json` (the rows kept), `excluded.json` and `report.md` (a summary of the v0 fields: share correct, coverage, precision and a per-field table; it is not the full report of `score-run.ts`).

## Judge calibration

A Claude reviewer (an LLM, so this measures agreement between models, not human truth) checks a stratified sample of the judge's verdicts. From `app/`:

1. `npx tsx scripts/crva-eval/calibration.ts sample --scored <score-run-n/scored.json> --blind [--seed 1] [--size 40]` writes `calibration-sample.csv` (the key, with the judge's columns) and, with `--blind`, `calibration-reviewer.csv` (same rows and order, with opaque ids `r1..rN` in a `blind id` column; no judge columns, `row id` or `gold_row`, which would reveal the row kind). The sample has every verdict present, at least 10 uncertain rows, GOLD GAP and duplicate rows, then random fill. N/A and not-judged rows are never included. Give the reviewer only the blind copy, so the judge's answer does not anchor it.
2. The reviewer fills `reviewer verdict`, `reviewer partial reason`, `reviewer cause` and `reviewer note`. For GOLD GAP rows the judge's "verdict" is that label, and the reviewer may answer with the label or a verdict. A duplicate row shows the verdict the judge gave its value (`judgeVerdict` in `scored.json`), although the Sheet and the report still give duplicates no verdict; only a `scored.json` written before `judgeVerdict` existed shows the label `duplicate`.
3. `npx tsx scripts/crva-eval/calibration.ts score --sample <calibration-sample.csv> --reviewer <filled calibration-reviewer.csv>` joins the reviewer columns onto the key by `blind id` (unknown, missing or duplicate ids are errors) and writes `calibration.md`: review mode (verdict-blind or not blind; the gold alignment stays visible by design), overall and per-verdict agreement, confusion table, partial-reason and cause agreement, unrecognised reviewer values (counted as disagreements; casing is normalised first), disagreements. Without `--reviewer` the reviewer columns are read from the sample file and the report says the review was not blind. Target is 85% overall; below that, adjust the judge prompt.
