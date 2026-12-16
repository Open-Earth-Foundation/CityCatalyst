# PDF benchmark run 2026-12-16 14:18 UTC

- Commit: `061455e68` on `david/worst-cases-benchmark`
- Extraction model: openai/gpt-6.1-terra; reasoning effort: provider default; OCR model: mistral-ocr-latest
- Prompt hash: 0c051f6ec2a8
- Input representation: ocr-markdown+selected-images
- Test-set version: d77ca61fee58; scorer version: 3
- Attempts per case: 3
- Selection: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- MLflow: https://mlflow-dev.openearth.dev/#/experiments/12/runs/4339a9450de44af68542f57bbcb4e460

## Block: validated

- 10 of 22 cases in this run
- Headline recall (failed attempts count as 0): n/a (0 cases counted; only eligible cases with row recall count); cases with totals within tolerance: 4
- Recall over scored attempts only: n/a (0 cases counted)
- Provisional recall, cases whose `textTables` is unknown (failed attempts count as 0): 84% (10 cases counted)
- Attempts passing: 50%
- Attempts 10x or more off the expected total: 0
- Wrong totals that carried a warning: 0%
- Precision 86%, value accuracy 97%, classification accuracy 89% (means over 10 cases scored row by row, scored attempts only)
- Notation keys recovered: 57 of 69; cases that stored a distractor value: 4
- Rows stored without scope (subsector ref, scope null): 0 (data quality, not scored)

## Guardrails

- 10x guardrail: 0 attempts with a stored total 10x or more off the expected total
- Warnings: none

## Regressions against the baseline

| Case | Verdict | Reasons |
| --- | --- | --- |
| C-005 | ok | no baseline |
| C-017 | ok | no baseline |
| C-018 | ok | no baseline |
| C-019 | ok | no baseline |
| C-020 | ok | no baseline |
| C-004 | ok | no baseline |
| C-009 | ok | no baseline |
| C-013 | ok | no baseline |
| C-016 | ok | no baseline |
| C-021 | ok | no baseline |

## Change from the baseline

No case in this run has a baseline to compare with.

## Failure modes

No failed attempts.

## Per case

Recall counts failed attempts as 0. Precision, accuracies and distractors stored are means over the scored attempts; notation keys are those of the first scored attempt. Runtime is summed over the attempts.

| Case | Block | Verdict | Attempts passed | Recall | Precision | Value acc. | Class. acc. | Notation keys | Distractors stored | Unscoped rows | Total within tolerance | 10x | Failure modes | Cost | Tokens in / out | Runtime by stage | Tolerance source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-005 | validated | ok | 2/3 | 95% | 98% | 95% | 100% | 0/2 | 0 | 0 | no | 0 | none | $0.759 | 260k / 32k | ocr 35 s, extraction 326 s, import 5 s | legacy |
| C-017 | validated | ok | 0/3 | 100% | 100% | 100% | 100% | 26/26 | 7 | 0 | no | 0 | none | $0.873 | 337k / 52k | ocr 26 s, extraction 435 s, import 16 s | legacy |
| C-018 | validated | ok | 3/3 | 83% | 83% | 100% | 83% | 0/3 | 4 | 0 | yes | 0 | none | $0.606 | 220k / 46k | ocr 25 s, extraction 379 s, import 5 s | legacy |
| C-019 | validated | ok | 1/3 | 36% | 42% | 100% | 36% | 0/0 | 5 | 0 | no | 0 | none | $1.33 | 611k / 24k | ocr 38 s, extraction 240 s, import 5 s | legacy |
| C-020 | validated | ok | 3/3 | 92% | 92% | 100% | 92% | 0/0 | 0 | 0 | yes | 0 | none | $0.471 | 164k / 28k | ocr 22 s, extraction 220 s, import 5 s | legacy |
| C-004 | validated | ok | 0/3 | 61% | 66% | 83% | 86% | 0/0 | 0 | 0 | no | 0 | none | $0.533 | 193k / 32k | ocr 21 s, extraction 263 s, import 5 s | legacy |
| C-009 | validated | ok | 0/3 | 79% | 81% | 90% | 100% | 0/5 | 0 | 0 | no | 0 | none | $0.380 | 147k / 25k | ocr 23 s, extraction 232 s, import 5 s | legacy |
| C-013 | validated | ok | 0/3 | 93% | 96% | 100% | 96% | 22/24 | 0 | 0 | no | 0 | none | $0.602 | 223k / 20k | ocr 26 s, extraction 211 s, import 5 s | legacy |
| C-016 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 9/9 | 4 | 0 | yes | 0 | none | $0.633 | 253k / 25k | ocr 29 s, extraction 231 s, import 5 s | legacy |
| C-021 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 0/0 | 0 | 0 | yes | 0 | none | $0.815 | 272k / 27k | ocr 28 s, extraction 241 s, import 5 s | legacy |

Estimated cost of this run: $7.00

## Notes

- C-028 and C-031 are not fully held out.
- Cases using the legacy tolerance: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- Cases where `textTables` is unknown: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- Cases whose application total is off but would be within tolerance after removing the GPC-excluded references the app does not flag yet (CC-1201): none
- Held rows included automatically at approve, whatever their issue (scores measure extraction, not a reviewed import): C-017 (12), C-013 (12), C-016 (12)
