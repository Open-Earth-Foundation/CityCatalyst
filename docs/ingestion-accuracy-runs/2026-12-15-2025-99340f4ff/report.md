# PDF benchmark run 2026-12-15 20:25 UTC

- Commit: `99340f4ff` on `david/worst-cases-benchmark`
- Extraction model: openai/gpt-6.1-terra; reasoning effort: none; OCR model: mistral-ocr-latest
- Prompt hash: 0c051f6ec2a8
- Input representation: ocr-markdown+selected-images
- Test-set version: 7ad9629efddc; scorer version: 3
- Attempts per case: 3
- Selection: C-005, C-017, C-018, C-019, C-020
- MLflow: https://mlflow-dev.openearth.dev/#/experiments/12/runs/f3607a290bd8479b89548ee435de6521

## Block: validated

- 5 of 22 cases in this run
- Headline recall (failed attempts count as 0): n/a (0 cases counted; only eligible cases with row recall count); cases with totals within tolerance: 1
- Recall over scored attempts only: n/a (0 cases counted)
- Provisional recall, cases whose `textTables` is unknown (failed attempts count as 0): 83% (5 cases counted)
- Attempts passing: 47%
- Attempts 10x or more off the expected total: 0
- Wrong totals that carried a warning: 0%
- Precision 87%, value accuracy 100%, classification accuracy 85% (means over 5 cases scored row by row, scored attempts only)
- Notation keys recovered: 26 of 31; cases that stored a distractor value: 3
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

## Change from the baseline

No case in this run has a baseline to compare with.

## Failure modes

No failed attempts.

## Per case

Recall counts failed attempts as 0. Precision, accuracies and distractors stored are means over the scored attempts; notation keys are those of the first scored attempt. Runtime is summed over the attempts.

| Case | Block | Verdict | Attempts passed | Recall | Precision | Value acc. | Class. acc. | Notation keys | Distractors stored | Unscoped rows | Total within tolerance | 10x | Failure modes | Cost | Tokens in / out | Runtime by stage | Tolerance source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-005 | validated | ok | 2/3 | 99% | 100% | 100% | 100% | 0/2 | 0 | 0 | no | 0 | none | $0.733 | 257k / 28k | ocr 40 s, extraction 335 s, import 5 s | legacy |
| C-017 | validated | ok | 0/3 | 97% | 99% | 99% | 100% | 26/26 | 7 | 0 | no | 0 | none | $0.865 | 357k / 46k | ocr 28 s, extraction 559 s, import 5 s | legacy |
| C-018 | validated | ok | 3/3 | 100% | 100% | 100% | 100% | 0/3 | 4 | 0 | yes | 0 | none | $0.579 | 232k / 38k | ocr 24 s, extraction 322 s, import 5 s | legacy |
| C-019 | validated | ok | 1/3 | 36% | 45% | 100% | 36% | 0/0 | 5 | 0 | no | 0 | none | $1.30 | 608k / 19k | ocr 42 s, extraction 214 s, import 5 s | legacy |
| C-020 | validated | ok | 1/3 | 81% | 90% | 100% | 90% | 0/0 | 0 | 0 | no | 0 | none | $0.462 | 188k / 21k | ocr 22 s, extraction 247 s, import 5 s | legacy |

Estimated cost of this run: $3.94

## Notes

- C-028 and C-031 are not fully held out.
- Cases using the legacy tolerance: C-005, C-017, C-018, C-019, C-020
- Cases where `textTables` is unknown: C-005, C-017, C-018, C-019, C-020
- Cases whose application total is off but would be within tolerance after removing the GPC-excluded references the app does not flag yet (CC-1201): none
- Held rows included automatically at approve, whatever their issue (scores measure extraction, not a reviewed import): C-017 (12)
