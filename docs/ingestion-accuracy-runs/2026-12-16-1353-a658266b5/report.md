# PDF benchmark run 2026-12-16 13:53 UTC

- Commit: `a658266b5` on `david/worst-cases-benchmark`
- Extraction model: openai/gpt-6.1-terra; reasoning effort: none; OCR model: mistral-ocr-latest
- Prompt hash: 0c051f6ec2a8
- Input representation: ocr-markdown+selected-images
- Test-set version: 5e59fd6a6d54; scorer version: 3
- Attempts per case: 3
- Selection: C-004, C-009, C-013, C-016, C-021
- MLflow: https://mlflow-dev.openearth.dev/#/experiments/12/runs/2eaeeef4f1cf4700ac9841990ab6ab6a

## Block: validated

- 5 of 22 cases in this run
- Headline recall (failed attempts count as 0): n/a (0 cases counted; only eligible cases with row recall count); cases with totals within tolerance: 2
- Recall over scored attempts only: n/a (0 cases counted)
- Provisional recall, cases whose `textTables` is unknown (failed attempts count as 0): 89% (5 cases counted)
- Attempts passing: 53%
- Attempts 10x or more off the expected total: 0
- Wrong totals that carried a warning: 0%
- Precision 92%, value accuracy 98%, classification accuracy 97% (means over 5 cases scored row by row, scored attempts only)
- Notation keys recovered: 31 of 38; cases that stored a distractor value: 1
- Rows stored without scope (subsector ref, scope null): 0 (data quality, not scored)

## Guardrails

- 10x guardrail: 0 attempts with a stored total 10x or more off the expected total
- Warnings: none

## Regressions against the baseline

| Case | Verdict | Reasons |
| --- | --- | --- |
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
| C-004 | validated | ok | 0/3 | 57% | 66% | 88% | 88% | 0/0 | 0 | 0 | no | 0 | none | $0.428 | 163k / 17k | ocr 21 s, extraction 162 s, import 5 s | legacy |
| C-009 | validated | ok | 2/3 | 92% | 100% | 100% | 100% | 0/5 | 0 | 0 | no | 0 | none | $0.339 | 147k / 17k | ocr 23 s, extraction 152 s, import 5 s | legacy |
| C-013 | validated | ok | 0/3 | 95% | 94% | 100% | 95% | 22/24 | 0 | 0 | no | 0 | none | $0.602 | 233k / 19k | ocr 25 s, extraction 191 s, import 5 s | legacy |
| C-016 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 9/9 | 4 | 0 | yes | 0 | none | $0.609 | 249k / 20k | ocr 29 s, extraction 207 s, import 5 s | legacy |
| C-021 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 0/0 | 0 | 0 | yes | 0 | none | $0.799 | 283k / 22k | ocr 34 s, extraction 187 s, import 5 s | legacy |

Estimated cost of this run: $2.78

## Notes

- C-028 and C-031 are not fully held out.
- Cases using the legacy tolerance: C-004, C-009, C-013, C-016, C-021
- Cases where `textTables` is unknown: C-004, C-009, C-013, C-016, C-021
- Cases whose application total is off but would be within tolerance after removing the GPC-excluded references the app does not flag yet (CC-1201): none
- Held rows included automatically at approve, whatever their issue (scores measure extraction, not a reviewed import): C-013 (12), C-016 (12)
