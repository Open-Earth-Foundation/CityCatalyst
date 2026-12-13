# CRVA accuracy eval (CC-1285)

Engineering scripts. They run the CRVA ingest adapter on a city PDF, then score the result against the gold `.xlsx` workbook (including the `Header`, `Gold` and `Traps` tabs, downloaded locally). Do not commit PDFs, gold files or `reports/`. Nothing here calls Google or writes to the Sheet.

This is the shared runbook for the paid CRVA runs; the agentic extraction pipeline ([`../crva-agentic-extraction/README.md`](../crva-agentic-extraction/README.md)) and the Agents SDK prototype (below) score and compare through it. Each script's header lists its options and outputs.

## Prerequisites

- Work from `app/`.
- `OPENAI_API_KEY` and `MISTRAL_API_KEY` in `.env` (extraction and OCR).
- `LLM_BASE_URL`, if set, must match the provider of `OPENAI_API_KEY`.
- `JUDGE_MODEL` in `.env`: the model that grades the extraction. `score-run.ts` exits without it.
- The extraction model is the `crva_extraction` role in `llm_config.yaml` (or `LLM_CONFIG_PATH`). The judge uses a model-only config with `JUDGE_MODEL`, so it does not inherit extraction temperature or reasoning effort.

## Commands

```
npx tsx scripts/crva-eval/run-adapter.ts --pdf <path-to-pdf> --city buenos-aires --runs 1
npx tsx scripts/crva-eval/score-run.ts --gold <path-to-gold.xlsx> --run reports/crva-eval/buenos-aires/<timestamp>/run-1.json --city buenos-aires
```

Check `runs.md` in the new run folder before scoring. Use an approved judge endpoint for online scoring, because the judge request includes answer-key content. Output lands in `app/reports/crva-eval/<city>/<timestamp>/score-run-<n>/`.

## OCR once, compare extractors

OCR each PDF once (paid, Mistral) so the agentic extractors and their quote checks reuse the cache in `reports/crva-eval/<city>/ocr/`:

```
npx tsx scripts/crva-eval/ocr-pdf.ts --pdf <path-to-pdf> --city buenos-aires
```

Score agent runs with `score-run.ts` like adapter runs, then put the run directories side by side with `compare.ts --label <name> --dir <run dir> …`.

## Docker agent (`../crva-agent/`)

A prototype extractor on the OpenAI Agents SDK, in its own package so `@openai/agents` stays out of `app/package.json`. Paid: OpenAI calls for each run.

1. Run `npm install` in `app/` and in `app/scripts/crva-agent`.
2. In `app/scripts/crva-agent`, run `docker build -t crva-agent-sandbox:1 .`, then check that `docker run --rm crva-agent-sandbox:1 tesseract --list-langs` lists `eng` and `spa`. Any Docker daemon works.
3. Run from `app/` as shown in the `run-agent.ts` header, after OCR.

The Agents SDK reads `OPENAI_BASE_URL`, not `LLM_BASE_URL`: clearing `LLM_BASE_URL` does not reset the SDK endpoint, so keep `OPENAI_BASE_URL` unset or pointed at the intended OpenAI endpoint. Only the model name from the `crva_extraction` role is forwarded to the SDK. After a killed host process, remove stray sandbox containers with `docker ps -a --filter label=<SDK ownership label>`.

## Paste into the Sheet

`scored.csv` is handed to the gold annotator through the Sheet:

1. Open the Gold tab. If there is no `model status` column after `model evidence`, insert one. If there is no `eval notes` column at the end of the tab, add one.
2. Open `scored.csv`. Check that `gold_row` lines up with the Sheet row numbers.
3. Paste the columns `model value` to `verdict` at row 2 of the `model value` column.
4. Paste the `eval notes` column of the CSV at row 2 of the `eval notes` column, for every row. Never paste eval notes into the gold `notes` column of gold rows: that column is the annotator's.
5. For extra and duplicate rows (empty `gold_row`), also paste `field_id` and `item_key` into the `field_id` and `item_key` columns of the new rows at the end of the Sheet.

## Judge calibration

`calibration.ts sample --scored <score-run-n/scored.json> --blind` writes the key (`calibration-sample.csv`) and a blind copy (`calibration-reviewer.csv`). Give the reviewer only the blind copy, so the judge's answer does not anchor it, then join the filled copy with `calibration.ts score --sample <key> --reviewer <filled copy>`. The target is 85% overall agreement; below that, adjust the judge prompt.
