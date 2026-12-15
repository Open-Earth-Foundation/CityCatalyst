# Worst GHGI cases: visual extractor (#3539) vs current best, 2026-12-15

The `worst-cases` set (`--set worst-cases`) holds the five GHGI cases where our pipelines did worst: C-005 New York, C-017 Phoenix, C-018 Santiago, C-019 Peñalolén and C-020 Guadalajara. This note compares the integrated visual importer of draft PR #3539 with the best archived result for each case.

## Setup

- Visual importer: branch `david/worst-cases-benchmark` on #3539 (`d2b9acb51`), run [2026-12-15-2025-99340f4ff](./2026-12-15-2025-99340f4ff/report.md). Model `gpt-6.1-terra` on OpenAI directly, `reasoning_effort: none`, 3 attempts per case, up to 50 page images.
- Baselines: archived runs rescored offline on 2026-12-15 with the same answer keys and scorer v3:
  - C-005: built-in pipeline (`gpt-5.6-luna`), run of 2026-11-12 (`fe14d3a05`), rescore [2026-12-15-1957-cebed682a](./2026-12-15-1957-cebed682a/report.md).
  - C-017 to C-020: agentic pipeline (originals-v2), run of 2026-11-19 (`c5dec265a`), rescore [2026-12-15-2000-cebed682a-originals-v2](./2026-12-15-2000-cebed682a-originals-v2/report.md). This was the better baseline for all four. The built-in run of the same day is in [2026-12-15-2000-cebed682a](./2026-12-15-2000-cebed682a/report.md).
- All numbers are scored after import, by the same rules.

## Results

Recall is the mean over 3 attempts, with each attempt in brackets. An attempt passes when it is scored, its total is within tolerance, and it is not 10x off.

| Case | Baseline | Baseline recall | Terra recall | Terra precision | Attempts passed (baseline → Terra) | Terra USD | Terra time per attempt |
| --- | --- | ---: | ---: | ---: | --- | ---: | --- |
| C-005 New York | built-in | 0% | 99% (97, 100, 100) | 100% | 0/3 → 2/3 | 0.73 | ~2 min |
| C-017 Phoenix | agentic | 81% | 97% (100, 100, 92) | 99% | 0/3 → 0/3 | 0.87 | ~3 min |
| C-018 Santiago | agentic | 100% | 100% (100, 100, 100) | 100% | 3/3 → 3/3 | 0.58 | ~2 min |
| C-019 Peñalolén | agentic | 42% | 36% (36, 36, 36) | 45% | 0/3 → 1/3 | 1.30 | ~1.5 min |
| C-020 Guadalajara | agentic | 33% | 81% (83, 67, 92) | 90% | 0/3 → 1/3 | 0.46 | ~1.5 min |

- Terra matched or beat the baseline on four cases. New York went from 0% to 99%. Guadalajara went from 33% to 81%.
- Peñalolén got worse. Terra found the numbers but put most of them under the wrong GPC reference (classification accuracy 36%, precision 45%).
- Phoenix recovered all 26 notation keys, but no attempt passed: the stored total stayed out of tolerance.
- The five cases with Terra cost USD 3.94 in total, OCR included. The baseline cost is n/a for the agentic runs.

## Evidence check with the CC-1413 verifier (#3527)

A local script (branch `david/worst-cases-verifier`, not for merge) ran the #3527 verifier on the 543 rows Terra proposed. Each row's printed value was quoted on its cited page. The verifier confirmed 3 values. It sent most values to review, because a number inside a table needs a cited table cell and the visual rows carry only page and value. In Guadalajara all 12 values failed with `quote_not_on_page`: Terra read them from the page image, and they are not in the OCR text (for example `9.475.604`). That is where the visual extractor gains, and a text-based verifier cannot confirm those values.

## Problems found in #3539

- On Windows, `render.ts` built PDF.js asset paths with `\`, which PDF.js rejects, so every page render failed. Fixed on this branch (`decd2928e`). Linux is not affected.
- OpenAI's `/v1/chat/completions` rejects the page-selection function call for `gpt-6.1-terra` unless `reasoning_effort` is `none`. This branch adds `none` to `llm_config.yaml` (`99340f4ff`). Piotr's runs used OpenRouter, so they used reasoning; these runs did not.
- `gpt-6.1-sol` cannot run this way: it needs a reasoning level, and the function call then fails. There is no Sol result. It needs OpenRouter or the `/v1/responses` API.

## Limits

- One model, one reasoning setting (`none`), 3 attempts per case. Two failed runs before this one cost about USD 3 in OCR and left entries in MLflow dev.
- Costs use list prices without cached input, so they are an upper bound. Calls above 272K input tokens cost more and are not priced; C-019 has the largest input (608k tokens over 3 attempts).
- The baselines ran in November with other models and prompts. Only the scoring is shared.
