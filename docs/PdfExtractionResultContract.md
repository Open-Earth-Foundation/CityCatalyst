# PDF extraction result contract

**Status:** Proposed, for discussion. Decide before PR 2 persists results. The status name `inconclusive`, issue `kind` and the two derived flags are already in PR 1 (see [Rollout](#rollout)).
**Ticket:** CC-1413 (Build the CC PDF Extractor Service with the first GHGI adapter)
**Applies to:** `app/src/backend/pdf-extraction/` (`contracts.ts`, `pipeline.ts`) as introduced in [PR #3527](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3527)

## Why

The first result contract of PR 1 folded several questions into a few statuses. Review on PR #3527 and the `#team-ai` discussion of 2026-12-14 found cases it described badly:

- An empty result was reported as `verified`.
- 20 of 100 pages searched, ten values extracted, all verified: the result says `verified`, but coverage is incomplete.
- A per-capita value read correctly and verified on the page, but unsuitable for an absolute emissions field, went to human review although nothing was left to judge. PR 1 now gives its issue the kind `excluded`.
- An optional field searched across the whole document and not found is a valid outcome, but there is nothing to verify.

A consumer of the extraction service should be able to tell, without guessing:

**what was searched, what was found, what was verified, what a model interpreted, what remains uncertain, and what action is required.**

## Principles

1. **Each dimension answers one question.** Its values are mutually exclusive and collectively exhaustive (MECE).
2. **Facts and actions are separate.** A verification outcome says what was established (`inconclusive`), never what to do next. Who resolves an inconclusive claim is said by the `kind` of its issue.
3. **One source of truth.** Store only what cannot be derived. Anything derived is computed on read, so two fields can never contradict each other.
4. **Ownership.** The model interprets what the source means. Code checks the cited passage or cell, the printed number, the schema, and does conversions; regex is used only for mechanical checks on digits, symbols, punctuation, whitespace and markup, never to read a word of any language. The adapter decides what each field accepts.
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

The model's reading of the value. Model-sourced. In PR 1 code checks that `reasonQuote` is in the cited quote, that `quantity` is not empty or repeated, that the year and `period` agree, that the printed scope and `scope` agree and that the printed scale and `multiplier` agree; a year verifies only when `period` is `reporting`, and a scope only under a `scope` the field lists in `acceptedScopes` (the GHGI field lists `1`, `2` and `3`).

```json
"interpretation": {
  "statement": "affirmed" | "negated" | "conditional" | "unclear",
  "quantity": ["absolute" | "per_unit" | "share" | "range" | "approximate" | "bound"] | null,
  "period": "reporting" | "other" | "unclear" | null,
  "scope": "1" | "2" | "3" | "combined" | "unclear" | null, // GHGI only: the adapter's scope readings
  "multiplier": 1000000 | null,
  "reason": "short justification",
  "reasonQuote": "for each resident" | null,
  "assessment": "single_model" | "independent"
}
```

- `quantity` is a set, so "approximately 10–15 tCO₂e per resident" is `["approximate", "range", "per_unit"]`. An empty set means the model could not tell; `null` is for text values and notations.
- `unclear` lets the model say it is unsure instead of guessing.
- `period` says what the printed year is to the value: the period it covers (`reporting`), another date such as a publication, baseline or target year (`other`), or `unclear`. It is `null` when no year is printed.
- `scope` exists only for an adapter that declares the scope claim, which also supplies the readings and the prompt text for them. For the GHGI adapter it says which GHG scope the printed scope names, in any language ("Scope 1", "Escopo 1" and "Alcance 1" are `1`): `combined` when it names more than one, `unclear` when the model cannot tell. It is `null` when no scope is printed. A reading the field does not accept (`acceptedScopes`; for the GHGI field, `combined` or `unclear`) stays inconclusive, and the GHGI adapter reports it as `scope_unresolved`. Code treats a printed scope as a numbered label: it blanks out its text before reading numbers and leaves the scope inconclusive when its clause or column header prints the same label with another digit ("Scope1 ... Scope2"), comparing only the model's own label text.
- `multiplier` says what the scale printed with a number multiplies it by, in any language ("million", "millones" and "milhões" are `1000000`): a power of ten from 10 to 10^12, which the output schema enforces. The scale itself is a printed text, `printed.scale` (`{ "value": "5", "scale": "millones" }`). Code checks that the scale is printed right after the amount in the quote (only whitespace between) or, for a table cell, in the cited column header where it can scale the column (right before or after the unit, or as a whole bracket group such as "(thousands)"; only for a field whose conversion has a unit mark), and multiplies the parsed value exactly (`parsed.value` and `normalized.value` are 5000000). A scale printed elsewhere (`interpretation_unsupported`, check `scale_not_in_quote`), a scale without a multiplier or a multiplier without a scale (`interpretation_flagged`) leaves the value inconclusive, for a second reading. A misplaced scale does not stop an observation whose statement or kind of amount the field rejects from being `excluded`. Accepted until the second reading (PR 3): when the model reports no scale, the value is taken as printed, so "Población: 5 millones." verifies 5 and 1.25 under the header "Scope 1 tCO2e (thousands)" verifies 1.25 t; the second, independent reading is what catches a scale the model left out.
- `assessment` records whether a second, independent model call agreed (PR 3). Until then every interpretation is `single_model`.

### Acceptance

Set by the adapter from the field's rules (for example, which `statement` and `quantity` values it accepts):

- `accepted`: the observation meets the field's requirements.
- `rejected`: it clearly violates one. The observation keeps its value, interpretation and evidence.
- `undetermined`: not enough information to decide (for example an `unclear` reading, or two models that disagree).

A rejected observation is excluded from the field's values. It does not need a person.

### Review (derived)

Every issue has a `kind`:

- `human_judgment`: a person must decide, because no further reading can settle it (for example two independent models that still disagree on an important value, or a printed unit the field cannot convert).
- `processing`: a second reading should look (for example a field not searched, a table cell that needs a visual check, a name and description whose pairing the evidence does not prove, a missing unit, or any issue of an observation that failed: the first reading may have been wrong about a value the document holds). Most issues should be of this kind: the system resolves them before anyone is asked.
- `excluded`: the result is settled without anyone looking again. The model read the value clearly, the field does not accept that reading, and code has no reason to doubt the reading, so the observation is left out (for example "12 tCO₂e for each resident" in an absolute emissions field). Every issue of such an observation is `excluded`. An observation that failed is never excluded: when its quote is not on the page, the words behind the rejected reading may not be there either, so it is `processing`.

`reviewRequired` is true when, and only when, an unresolved issue has kind `human_judgment`. A `processingRequired` flag is derived in the same way from `processing` issues. In PR 1 it is also true for a result with no observation and for a field that was never searched, because PR 1 raises no issue for them.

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
| Value in a table cell that needs visual review              | `complete`     | `found`              | rowLabel `inconclusive`   | affirmed, absolute          | `accepted`     | false (`processingRequired` true) |

## Mapping from the PR 1 contract

| PR 1 (contract version "1")                                              | Proposed                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FieldStatus` per claim: `verified`, `inconclusive`, `failed`            | the same three (the name `inconclusive` landed in PR 1), plus `not_checked` and `not_applicable`, still proposed                                                                                                                                           |
| `verification.status` per observation                                    | derived from its claims                                                                                                                                                                                                                                    |
| `qualityStatus`                                                          | removed; `summary` counts instead                                                                                                                                                                                                                          |
| `RunStatus.counts` `{candidates, verified, inconclusive, failed}`        | `summary`                                                                                                                                                                                                                                                  |
| `RunStatus.reviewRequired`                                               | in PR 1: true only when an issue has kind `human_judgment`                                                                                                                                                                                                 |
| `RunStatus.processingRequired`                                           | in PR 1: true for a `processing` issue, a result with no observation or a `not_searched` field                                                                                                                                                             |
| `FieldCoverage.state` `found`, `not_found_in_scope`, `not_searched`      | split into coverage (stored) and extraction (derived)                                                                                                                                                                                                      |
| `interpretation.statement` (3 values), `quantity` (single value or null) | PR 1 shape in code: `unclear` added, `quantity` a set or null, `period`, `scope` and `multiplier` (with `printed.scale`) added; PR 2/3: `assessment`                                                                                                       |
| `interpretation_flagged` issue, `acceptedQuantities`                     | PR 1: a definite reading the field does not accept makes every issue of the observation `excluded`, unless code found the reading unsupported or the observation failed; an uncertain one is `processing`; PR 2/3: the adapter acceptance rule replaces it |
| `Issue`                                                                  | `kind` is in PR 1, decided by `issueKind` in `pipeline.ts` (the rule is under Rollout)                                                                                                                                                                     |
| `JobStatus`                                                              | unchanged                                                                                                                                                                                                                                                  |

## Rollout

- PR 1 keeps contract version "1" and already has three pieces of this contract: the status name `inconclusive`, the `kind` of every issue, and the derived `reviewRequired` and `processingRequired`. Its empty-result rule (`qualityStatus` is `inconclusive` with no observations) is a stopgap until the rest lands.
- In PR 1 code decides the kind by three rules. (1) A reading that is definite and that the field does not accept (negated, conditional, or a kind of amount the field does not report) leaves the observation out: all its issues are `excluded`, except one that needs a person under rule 2. This does not apply when code found the reading unsupported (`interpretation_unsupported`: the words the model cites are not in the quote; a misplaced scale, check `scale_not_in_quote`, does not count here), or when the observation ended `failed` (for example `quote_not_on_page`: a quote that adds "for each resident" to the page's "1200 tCO2e" stays `processing`). (2) `unsupported_unit` for a printed unit outside the field's vocabulary is `human_judgment`. (3) Everything else is `processing`, including a missing unit, an uncertain reading and every issue of an observation that ended `failed` (`number_not_in_quote`, `context_mismatch`, `quote_not_on_page`): the first reading may have been wrong about a value the document holds.
- The second, independent reading that resolves `processing` issues lands in PR 3, with `assessment`. Until then a `processing` issue stays open and nobody is asked to review it.
- The interpretation changes (`unclear`, the `quantity` set, `period`, `scope` and `multiplier`) land in PR 1.
- The first step of PR 2, before anything is persisted, implements the rest of this contract: the coverage and extraction split, `not_checked` and `not_applicable`, acceptance and `summary`.
- Nothing is stored yet, so no data migration is needed.
