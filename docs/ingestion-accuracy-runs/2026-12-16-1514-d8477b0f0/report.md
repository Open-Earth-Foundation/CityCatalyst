# PDF benchmark run 2026-12-16 15:14 UTC

- Commit: `d8477b0f0` on `david/worst-cases-benchmark`
- Extraction model: openai/gpt-6.1-sol; reasoning effort: provider default; OCR model: mistral-ocr-latest
- Prompt hash: 0c051f6ec2a8
- Input representation: ocr-markdown+selected-images
- Test-set version: d77ca61fee58; scorer version: 3
- Attempts per case: 3
- Selection: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- MLflow: https://mlflow-dev.openearth.dev/#/experiments/12/runs/b5ab30eb71f34b09b3c99b91a5a352d5

## Block: validated

- 10 of 22 cases in this run
- Headline recall (failed attempts count as 0): n/a (0 cases counted; only eligible cases with row recall count); cases with totals within tolerance: 5
- Recall over scored attempts only: n/a (0 cases counted)
- Provisional recall, cases whose `textTables` is unknown (failed attempts count as 0): 89% (10 cases counted)
- Attempts passing: 50%
- Attempts 10x or more off the expected total: 0
- Wrong totals that carried a warning: 0%
- Precision 91%, value accuracy 98%, classification accuracy 93% (means over 10 cases scored row by row, scored attempts only)
- Notation keys recovered: 57 of 69; cases that stored a distractor value: 5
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
| C-005 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 0/2 | 0 | 0 | yes | 0 | none | $1.11 | 237k / 30k | ocr 31 s, extraction 456 s, import 5 s | legacy |
| C-017 | validated | ok | 0/3 | 100% | 100% | 100% | 100% | 26/26 | 7 | 0 | no | 0 | none | $1.16 | 260k / 36k | ocr 25 s, extraction 449 s, import 5 s | legacy |
| C-018 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 0/3 | 4 | 0 | yes | 0 | none | $0.878 | 161k / 40k | ocr 21 s, extraction 490 s, import 5 s | legacy |
| C-019 | validated | ok | 3/3 | 64% | 64% | 100% | 64% | 0/0 | 5 | 0 | yes | 0 | none | $1.99 | 587k / 22k | ocr 40 s, extraction 312 s, import 5 s | legacy |
| C-020 | validated | ok | 3/3 | 92% | 92% | 100% | 92% | 0/0 | 0 | 0 | yes | 0 | none | $0.774 | 170k / 26k | ocr 22 s, extraction 280 s, import 5 s | legacy |
| C-004 | validated | ok | 0/3 | 67% | 63% | 83% | 83% | 0/0 | 1 | 0 | no | 0 | none | $0.835 | 185k / 28k | ocr 22 s, extraction 325 s, import 5 s | legacy |
| C-009 | validated | ok | 0/3 | 83% | 100% | 100% | 100% | 0/5 | 0 | 0 | no | 0 | none | $0.586 | 137k / 20k | ocr 23 s, extraction 247 s, import 5 s | legacy |
| C-013 | validated | ok | 0/3 | 95% | 94% | 100% | 95% | 22/24 | 0 | 0 | no | 0 | none | $0.882 | 201k / 20k | ocr 24 s, extraction 312 s, import 5 s | legacy |
| C-016 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 9/9 | 4 | 0 | yes | 0 | none | $0.909 | 235k / 18k | ocr 29 s, extraction 297 s, import 5 s | legacy |
| C-021 | validated | ok | 0/3 | 91% | 100% | 100% | 100% | 0/0 | 0 | 0 | no | 0 | none | $1.18 | 261k / 25k | ocr 46 s, extraction 280 s, import 5 s | legacy |

Estimated cost of this run: $10.30

## Notes

- C-028 and C-031 are not fully held out.
- Cases using the legacy tolerance: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- Cases where `textTables` is unknown: C-005, C-017, C-018, C-019, C-020, C-004, C-009, C-013, C-016, C-021
- Cases whose application total is off but would be within tolerance after removing the GPC-excluded references the app does not flag yet (CC-1201): none
- Held rows included automatically at approve, whatever their issue (scores measure extraction, not a reviewed import): C-017 (12), C-013 (12), C-016 (12)
