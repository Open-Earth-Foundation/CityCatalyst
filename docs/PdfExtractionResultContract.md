# PDF extraction result contract

**Status:** Proposed, for discussion. Decide before PR 2 persists results.
**Ticket:** CC-1413 (Build the CC PDF Extractor Service with the first GHGI adapter)
**Applies to:** `app/src/backend/pdf-extraction/` (`contracts.ts`, `pipeline.ts`) as introduced in [PR #3527](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3527)

## Why

The result contract in PR 1 folds several questions into a few statuses. Review on PR #3527 and the `#team-ai` discussion of 2026-12-14 found cases it describes badly:

- An empty result was reported as `verified`.
- 20 of 100 pages searched, ten values extracted, all verified: the result says `verified`, but coverage is incomplete.
- A per-capita value read correctly and verified on the page, but unsuitable for an absolute emissions field, goes to human review although nothing is left to judge.
- An optional field searched across the whole document and not found is a valid outcome, but there is nothing to verify.

A consumer of the extraction service should be able to tell, without guessing:

**what was searched, what was found, what was verified, what a model interpreted, what remains uncertain, and what action is required.**

## Principles

1. **Each dimension answers one question.** Its values are mutually exclusive and collectively exhaustive (MECE).
2. **Facts and actions are separate.** A verification outcome says what was established (`inconclusive`), never what to do next (`needs_review`).
3. **One source of truth.** Store only what cannot be derived. Anything derived is computed on read, so two fields can never contradict each other.
4. **Ownership.** The model interprets what the source means. Code checks the cited passage or cell, the printed number, the schema, and does conversions; regex is used only for mechanical checks. The adapter decides what each field accepts.
5. **No artificial outcomes.** An empty result has no verification outcome; coverage and issues explain it.

## Dimensions

| Dimension      | Question                              | Level       | Values                                                                | Stored or derived | Owner         |
| -------------- | ------------------------------------- | ----------- | --------------------------------------------------------------------- | ----------------- | ------------- |
| Execution      | Did the run complete?                 | run         | `queued`, `running`, `completed`, `failed`                            | stored            | service       |
| Coverage       | What did we search?                   | field       | `not_searched`, `partial`, `complete`, `unknown`                      | stored            | method + code |
| Extraction     | Did we find anything?                 | field       | `found`, `not_found_in_scope`, `undetermined`                         | derived           | —             |
| Verification   | Does the source support each claim?   | claim       | `verified`, `failed`, `inconclusive`, `not_checked`, `not_applicable` | stored            | code          |
| Interpretation | What does the value mean?             | observation | see below                                                             | stored            | model         |
| Acceptance     | Is the observation fit for the field? | observation | `accepted`, `rejected`, `undetermined`                                | stored            | adapter       |
| Review         | Does a person need to decide?         | run         | `reviewRequired: boolean`                                             | derived           | —             |

A _claim_ is one checkable part of an observation: `value`, `unit`, `scope`, `year`, `rowLabel`, `reference`.

### Execution

Unchanged from PR 1 (`JobStatus`). A `failed` run carries a `FailureCode`.

### Coverage

Per adapter field, for the requested scope:

- `not_searched`: the requested scope was not searched for this field.
- `partial`: only part of the requested scope was searched.
- `complete`: the whole requested scope was reported as searched.
- `unknown`: we cannot establish what was searched.

Keep apart what the method **reports** it searched (`pagesReported`) and what the system can **establish** (for example, pages where evidence verified). Complete coverage does not mean every relevant value was extracted.

### Extraction (derived)

Per field, from its observations and coverage:

- `found`: one or more observations.
- `not_found_in_scope`: no observation, and coverage is `partial` or `complete`.
- `undetermined`: no observation, and coverage is `not_searched` or `unknown`.

### Verification

Per claim:

- `verified`: the applicable evidence checks passed.
- `failed`: the evidence definitively fails to support the claim.
- `inconclusive`: we tried and could not establish whether the claim is supported (for example an ambiguous number format, or a table cell that needs visual review).
- `not_checked`: the check has not been performed.
- `not_applicable`: the check does not apply to this observation (for example `unit` on a notation such as "NO").

Each claim outcome keeps its `method` and issue codes. The observation-level outcome is derived: `failed` if any claim failed, else `inconclusive` if any applicable claim is inconclusive or not checked, else `verified`.

### Interpretation

The model's reading of the value. Model-sourced; code only checks that `reasonQuote` is in the cited quote.

```json
"interpretation": {
  "statement": "affirmed" | "negated" | "conditional" | "unclear",
  "quantity": ["absolute" | "per_unit" | "share" | "range" | "approximate" | "bound"],
  "reason": "short justification",
  "reasonQuote": "for each resident" | null,
  "assessment": "single_model" | "independent"
}
```

- `quantity` is a set, so "approximately 10–15 tCO₂e per resident" is `["approximate", "range", "per_unit"]`. An empty set means the model could not tell.
- `unclear` lets the model say it is unsure instead of guessing.
- `assessment` records whether a second, independent model call agreed (PR 3). Until then every interpretation is `single_model`.

### Acceptance

Set by the adapter from the field's rules (for example, which `statement` and `quantity` values it accepts):

- `accepted`: the observation meets the field's requirements.
- `rejected`: it clearly violates one. The observation keeps its value, interpretation and evidence.
- `undetermined`: not enough information to decide (for example an `unclear` reading, or two models that disagree).

A rejected observation is excluded from the field's values. It does not need a person.

### Review (derived)

Every issue has a `kind`:

- `human_judgment`: a person must decide (for example a table cell that needs visual review, or two models disagreeing on an important value).
- `processing`: more processing can resolve it (for example a field not searched).
- `excluded`: the observation is simply left out (for example a rejected observation, or a failed claim).

`reviewRequired` is true when, and only when, an unresolved issue has kind `human_judgment`. A `processingRequired` flag is derived in the same way from `processing` issues.

### Summary (derived)

Counts replace the single `qualityStatus`:

```json
"summary": {
  "observations": 12,
  "verified": 9, "inconclusive": 2, "failed": 1,
  "accepted": 8, "rejected": 1, "undetermined": 3
}
```

An empty result is all zeros. Coverage, extraction and issues explain why it is empty and whether anything is left to do.

## Worked examples

| Case                                                        | Coverage       | Extraction           | Verification              | Interpretation              | Acceptance     | reviewRequired                    |
| ----------------------------------------------------------- | -------------- | -------------------- | ------------------------- | --------------------------- | -------------- | --------------------------------- |
| 20 of 100 pages searched, 10 values, all check out          | `partial`      | `found`              | 10 `verified`             | affirmed, absolute          | 10 `accepted`  | false (`processingRequired` true) |
| "12 tCO₂e for each resident" in an absolute emissions field | `complete`     | `found`              | value and unit `verified` | affirmed, `per_unit`        | `rejected`     | false                             |
| "Emissions were NOT 1200 tCO₂e"                             | `complete`     | `found`              | value `verified`          | `negated`                   | `rejected`     | false                             |
| Optional field, whole document searched, nothing found      | `complete`     | `not_found_in_scope` | none                      | none                        | none           | false                             |
| No observations, field never searched                       | `not_searched` | `undetermined`       | none                      | none                        | none           | false (`processingRequired` true) |
| Two models disagree on whether a value is per capita        | `complete`     | `found`              | `verified`                | `independent`, disagreement | `undetermined` | true                              |
| Value in a table cell that needs visual review              | `complete`     | `found`              | rowLabel `inconclusive`   | affirmed, absolute          | `accepted`     | true                              |

## Mapping from the PR 1 contract

| PR 1 (contract version "1")                                              | Proposed                                                              |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `FieldStatus` per claim: `verified`, `needs_review`, `failed`            | `verified`, `inconclusive`, `failed`, `not_checked`, `not_applicable` |
| `verification.status` per observation                                    | derived from its claims                                               |
| `qualityStatus`                                                          | removed; `summary` counts instead                                     |
| `RunStatus.counts` `{candidates, verified, needsReview, failed}`         | `summary`                                                             |
| `RunStatus.reviewRequired`                                               | derived from `human_judgment` issues                                  |
| `FieldCoverage.state` `found`, `not_found_in_scope`, `not_searched`      | split into coverage (stored) and extraction (derived)                 |
| `interpretation.statement` (3 values), `quantity` (single value or null) | `unclear` added; `quantity` becomes a set; `assessment` added         |
| `interpretation_flagged` issue, `acceptedQuantities`                     | adapter acceptance rule; `rejected` without an issue for a person     |
| `Issue`                                                                  | adds `kind`                                                           |
| `JobStatus`                                                              | unchanged                                                             |

## Rollout

- PR 1 keeps the agreed changes in contract version "1". Its empty-result rule (`qualityStatus` is `needs_review` with no observations) is a stopgap until this lands.
- The first step of PR 2, before anything is persisted, implements this contract.
- Nothing is stored yet, so no data migration is needed.

## Open questions

1. Should the reporting period be part of the interpretation (`period`), so code no longer infers the year with English-only rules?
2. How do we establish coverage independently of what the model reports?
3. Which current issue codes map to which `kind`?
4. Does the contract version change to "2", or stay "1" because nothing has been persisted?
5. Which `quantity` combinations should the GHGI emissions field accept (for example, is `approximate` + `absolute` acceptable)?
