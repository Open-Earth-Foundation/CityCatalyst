# Worst GHGI cases: visual extractor (#3539) vs current best, 2026-12-15

The `worst-cases` set (`--set worst-cases`) holds the five GHGI cases where our pipelines did worst: C-005 New York, C-017 Phoenix, C-018 Santiago, C-019 Peñalolén and C-020 Guadalajara. This note compares the integrated visual importer of draft PR #3539 with the best archived result for each case.

## Setup

- Visual importer: branch `david/worst-cases-benchmark` on #3539 (`d2b9acb51`), run [2026-12-15-2025-99340f4ff](./2026-12-15-2025-99340f4ff/report.md). Model `gpt-6.1-terra` on OpenAI directly, `reasoning_effort: none`, 3 attempts per case, up to 50 page images.
- Baselines: archived runs rescored offline on 2026-12-15 with the same answer keys and scorer v3:
  - C-005: built-in pipeline (`gpt-5.6-luna`), run of 2026-11-12 (`fe14d3a05`), rescore [2026-12-15-1957-cebed682a](./2026-12-15-1957-cebed682a/report.md).
  - C-017 to C-020: agentic pipeline (originals-v2), run of 2026-11-19 (`c5dec265a`), rescore [2026-12-15-2000-cebed682a-originals-v2](./2026-12-15-2000-cebed682a-originals-v2/report.md). This was the better baseline for all four. The built-in run of the same day is in [2026-12-15-2000-cebed682a](./2026-12-15-2000-cebed682a/report.md).
- All numbers are scored after import, by the same rules.

## How to read the results

The results give one pass result and four row metrics. Read them in this order.

1. **Passed (x/3)** decides whether a case passed. Each attempt compares only the stored total with the expected total, within the total tolerance. Row metrics do not change it.
2. **Recall and precision** tell whether rows are missing or extra.
3. **Classification and value accuracy** tell what kind of error a wrong row has.

The example below uses made-up numbers. The answer key has 5 rows. The extractor stored 5 groups (one group is one GPC reference and scope, with its values summed).

```text
ANSWER KEY (5 rows)              STORED BY THE EXTRACTOR
┌──────────────────────────┐     ┌───────────────────────────┐
│ A  I.1.1   sc.1  100 000 │ ──▶ │ I.1.1   sc.1  100 000  ✓  │
│ B  I.1.2   sc.1   60 000 │ ──▶ │ I.1.2   sc.2   60 000  ✗  │ ◀── wrong scope
│ C  I.2.1   sc.1   50 000 │ ──▶ │ I.2.1   sc.1    5 000  ✗  │ ◀── wrong value
│ D  II.1.1  sc.1   30 000 │ ──▶ │ II.1.1  sc.1   30 000  ✓  │
│ E  III.1.1 sc.1   20 000 │ ──▶ │ (nothing)              ✗  │ ◀── missing
└──────────────────────────┘     │ IV.1    sc.1   40 000  ✗  │ ◀── extra
  expected total 260 000         └───────────────────────────┘
                                   stored total 235 000
```

| Metric | Question | Formula | Example |
| --- | --- | --- | --- |
| Passed | Is the total right? | attempts whose stored total is within tolerance | 235 000 vs 260 000 is −9.6%; with ±2% the attempt fails |
| Recall | Did what the key asks for reach the database? | key rows matched (same GPC, scope and value) ÷ key rows | A, D: 2 / 5 = 40% |
| Precision | Does what was stored make sense? | stored groups the key explains ÷ stored groups | I.1.1, II.1.1: 2 / 5 = 40% |
| Classification | Was a correct number filed in the wrong place? | for each key row, look for its **value** in any stored group, then check the GPC and scope | A, B, D are found; B is in sc.2: 2 / 3 = 67% |
| Value accuracy | Was the number in the right place read wrong? | for each key row, look for its **GPC and scope** among stored groups, then check the value | A, C, D have their group; C holds 5 000: 2 / 3 = 67% |

- Recall never sees extra rows, and precision never sees missing rows. Read them together.
- An extra row lowers precision only, but it adds to the stored total. This is how a case can have high recall and still 0/3 passed, as Phoenix does (97% recall, 0/3).
- Classification and value accuracy search in opposite directions. Classification leaves out values found nowhere (C and E above); value accuracy leaves out rows whose group does not exist (B and E above). A low classification points to GPC or scope mapping; a low value accuracy points to reading errors, such as a lost zero, a unit or a digit.
- Key rows that the source does not split are compared as one sum. Key rows with no known GPC reference are matched by value only and are not part of classification.

## Results

Recall is the mean over 3 attempts, with each attempt in brackets. Classification is classification accuracy; 10x counts attempts whose total is 10 times or more off. An attempt passes when it is scored, its total is within tolerance, and it is not 10x off.

| Case | Baseline | Recall: baseline → Terra (attempts) | Precision: baseline → Terra | Classification: baseline → Terra | 10x: baseline → Terra | Passed: baseline → Terra | Terra USD | Terra time per attempt |
| --- | --- | --- | --- | --- | --- | --- | ---: | --- |
| C-005 New York | built-in | 0% → 99% (97, 100, 100) | 0% → 100% | n/a → 100% | 1 → 0 | 0/3 → 2/3 | 0.73 | ~2 min |
| C-017 Phoenix | agentic | 81% → 97% (100, 100, 92) | 98% → 99% | 96% → 100% | 0 → 0 | 0/3 → 0/3 | 0.87 | ~3 min |
| C-018 Santiago | agentic | 100% → 100% (100, 100, 100) | 100% → 100% | 100% → 100% | 0 → 0 | 3/3 → 3/3 | 0.58 | ~2 min |
| C-019 Peñalolén | agentic | 42% → 36% (36, 36, 36) | 100% → 45% | 93% → 36% | 1 → 0 | 0/3 → 1/3 | 1.30 | ~1.5 min |
| C-020 Guadalajara | agentic | 33% → 81% (83, 67, 92) | 87% → 90% | 87% → 90% | 3 → 0 | 0/3 → 1/3 | 0.46 | ~1.5 min |

- Terra matched or beat the baseline on four cases. New York went from 0% to 99%. Guadalajara went from 33% to 81% on the standard score; under the parent-refs scoring variant the agentic baseline reaches 92% there ([rescore report](./2026-12-15-2000-cebed682a-originals-v2/report.md)), so Guadalajara's gain depends on the scoring rule.
- Peñalolén got clearly worse. Terra found the numbers but put most of them under the wrong GPC reference: precision fell from 100% to 45% and classification accuracy from 93% to 36%.
- Phoenix recovered all 26 notation keys, but no attempt passed: the stored total stayed out of tolerance.
- The five cases with Terra cost USD 3.94 in total, OCR included. The baseline cost is n/a for the agentic runs.

## Evidence check with the CC-1413 verifier (#3527)

A local script (branch `david/worst-cases-verifier`, not for merge) ran the #3527 verifier on the 543 rows Terra proposed. Each row's printed value was quoted on its cited page. Values per case, summed over the 3 attempts:

| Case | Rows | Verified | Review | Failed | Main failure |
| --- | ---: | ---: | ---: | ---: | --- |
| C-005 | 108 | 0 | 85 | 23 | `quote_not_on_page` |
| C-017 | 159 | 0 | 159 | 0 | |
| C-018 | 165 | 0 | 165 | 0 | |
| C-019 | 75 | 3 | 30 | 42 | `number_not_in_quote` |
| C-020 | 36 | 0 | 0 | 36 | `quote_not_on_page` |

- The 3 confirmations are the same C-019 row in each attempt.
- Most values go to review because a number inside a table needs a cited table cell, and the visual rows carry only page and value.
- C-019's failures are rows printed in kt with values such as `0` or `4`; the quote is the bare number, so this is likely an artifact of the mapping, not of the extraction.
- In Guadalajara, a sampled value (`9.475.604`, page 14) is not anywhere in the OCR text, so Terra read it from the page image. The other `quote_not_on_page` failures were not checked one by one; a wrong cited page would give the same result.
- A text-based verifier cannot confirm values that only the image shows. It needs a visual check or a cell citation to be useful on this extractor's output.

## Problems found in #3539

- On Windows, `render.ts` built PDF.js asset paths with `\`, which PDF.js rejects, so every page render failed. Fixed on this branch (`decd2928e`). Linux is not affected.
- OpenAI's `/v1/chat/completions` rejects the page-selection function call for `gpt-6.1-terra` unless `reasoning_effort` is `none`. This branch adds `none` to `llm_config.yaml` (`99340f4ff`). Piotr's runs used OpenRouter, probably with the provider's default reasoning; these runs used none.
- `gpt-6.1-sol` cannot run this way: it does not accept `none` ("Supported values are: 'low', 'medium', 'high', and 'xhigh'"), and with any other level the function call fails. There is no Sol result. It needs OpenRouter or the `/v1/responses` API.

## Limits

- One model, one reasoning setting (`none`), 3 attempts per case. Two failed Terra runs before this one and one failed Sol run after it cost about USD 4.6 in OCR and left entries in MLflow dev.
- Prices: `gpt-6.1-sol` USD 2 / 10 per 1M input / output tokens (given by David, 2026-12-01); `gpt-6.1-terra` USD 1 / 5 (public OpenAI pricing as reported by price aggregators, 2026-12-15). Costs use these list prices without cached input, so they are an upper bound. Calls above 272K input tokens cost more and are not priced; C-019 has the largest input (608k tokens over 3 attempts).
- The baselines ran in November with other models and prompts. Only the scoring is shared: same scorer v3 and the same local answer keys. The test-set versions in the reports differ (`7ad9629efddc` for the Terra run, `d45fac3b6b96` and `4d903ced7cc5` for the rescores) because each hash covers that run's whole case selection.
