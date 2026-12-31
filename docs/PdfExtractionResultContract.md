# PDF extraction result contract

**Status:** Implemented in PR 2, except what [Rollout](#rollout) leaves to PR 3: `page_image` artifacts, `locator.boundingBox`, the independent reading that fills `originalDocument`, and `assessment`.
**Ticket:** CC-1413 (Build the CC PDF Extractor Service with the first GHGI adapter)
**Applies to:** `app/src/backend/pdf-extraction/`, introduced in [PR #3527](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3527): `contracts.ts` (the types), `pipeline.ts` (the stored result), `coverage.ts`, `provenance.ts`, `acceptance.ts`, `result-view.ts` (what is derived on read), and `host/` (storage and the API service)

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
3. **One source of truth.** Store only what cannot be derived. Anything derived is computed on read, so two fields can never contradict each other. [Stored and derived](#stored-and-derived) names the fields stored on purpose although they could be derived.
4. **Ownership.** The model interprets what the source means. Code checks the cited passage or cell, that the reading of a number has the printed digits, the schema, and does the arithmetic; regex is used only for mechanical checks on digits, symbols, punctuation, whitespace and markup, never to read a word of any language. The adapter decides what each field and each attribute accepts. The table below says who owns what.
5. **No artificial outcomes.** An empty result has no verification outcome; coverage and issues explain it.

| Owner           | Owns                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Adapter         | The prompt and the data model: fields, attributes, accepted readings, units, notations, domain checks                                          |
| Model (the LLM) | Every reading, of words and of numbers                                                                                                         |
| Core            | The output schema built from the declaration, the checks described here, the arithmetic, grouping, statuses, acceptance by the adapter's lists |

## Dimensions

| Dimension      | Question                                              | Level       | Values                                                                                                                        | Stored or derived | Owner                                |
| -------------- | ----------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------ |
| Execution      | Did the run complete?                                 | run         | `queued`, `running`, `completed`, `failed`                                                                                    | stored            | service                              |
| Provenance     | Which text or image did evidence come from?           | evidence    | a `sourceArtifacts` id (see [Provenance](#provenance))                                                                        | stored            | method + code                        |
| Coverage       | What did we search?                                   | field       | `not_searched`, `partial`, `complete`, `unknown`                                                                              | stored            | method + code                        |
| Extraction     | Did we find anything?                                 | field       | `found`, `not_found_in_scope`, `undetermined`                                                                                 | derived           | —                                    |
| Verification   | Does the source support each claim?                   | claim       | `verified`, `failed`, `inconclusive`, `not_checked`, `not_applicable`, at two levels: `sourceArtifact` and `originalDocument` | stored            | code                                 |
| Interpretation | What does the value mean?                             | observation | see below                                                                                                                     | stored            | model                                |
| Acceptance     | Is the observation fit for the field?                 | observation | `accepted`, `rejected`, `undetermined`                                                                                        | stored            | core, from the adapter's declaration |
| Review         | Does a person need to decide? Is more processing due? | run         | `reviewRequired: boolean`, `processingRequired: boolean`                                                                      | derived           | —                                    |

A _claim_ is one checkable part of an observation: `value`, `unit` and each _attribute_, the context of a value that the adapter names and declares. The GHGI adapter declares four:

```ts
attributes: [
  {
    id: "scope",
    options: ["1", "2", "3", "combined"],
    accepted: ["1", "2", "3"],
  },
  { id: "year", options: ["reporting", "other"], accepted: ["reporting"] },
  { id: "rowLabel" },
  { id: "reference" },
];
```

With `options`, the model also says which option the printed text is (`interpretation.readings`, see [Interpretation](#interpretation)); `accepted` lists the options under which the attribute verifies. What each option means is in the adapter's prompt. The core knows none of these names.

The output schema is built from the declaration. `printed` has `value`, then `unit` and `scale` when a field is a number, then one key per attribute; `claimEvidence` has the same keys without `scale`. An adapter whose fields are all text has no key about amounts: no `printed.unit` or `printed.scale`, and no `quantity`, `sign`, `number`, `unit` or `multiplier` in `interpretation`.

### Execution

Unchanged from PR 1 (`JobStatus`), stored on the run's `PdfExtractionJob` row (see [Storage](#storage)). A `failed` run carries a `FailureCode`.

### Coverage

Per adapter field, for the requested scope (`full_document`, the only one), stored as `{ fieldId, coverage, pagesReported }` in `coverage.fields`. The method reports the pages it searched for each field (the model's `pagesReviewed`; several entries for one field add up), and code checks that those pages exist (`fieldCoverage` in `coverage.ts`):

- `unknown`: we cannot establish what was searched. The method has no entry for the field, every page it reports is outside the document, or the document's page count is unknown and pages are reported.
- `not_searched`: the field's entries list no page, whatever the page count.
- `complete`: the valid pages cover every page of the document.
- `partial`: the valid pages cover only part of it.

`pagesReported` holds the valid pages, sorted, each once. A page before the first is dropped, and so is a page past the last when the document's page count is known. Without a page count no page can be checked against the end of the document, so a later page stays and the coverage is `unknown`.

Keep apart what the method **reports** it searched (`pagesReported`) and what the system can **establish**. The view adds both on read, for the whole run: `coverage.modelReportedReviewed`, the distinct pages across every field's `pagesReported`, and `coverage.pagesWithVerifiedEvidence`, the distinct pages cited by a value whose `sourceArtifact` check verified. Complete coverage does not mean every relevant value was extracted.

### Extraction (derived)

Per field, from its observations and coverage (`extractionState` in `coverage.ts`), in the view's `coverage.fields[].extraction`:

- `found`: one or more observations.
- `not_found_in_scope`: no observation, and coverage is `partial` or `complete`.
- `undetermined`: no observation, and coverage is `not_searched` or `unknown`.

### Verification

Per claim, at two levels (see [Provenance](#provenance)): each claim outcome is `{ sourceArtifact, originalDocument }`, and each level has a `status`, the `method` that settled it and the `issue` that left it open.

- `verified`: the applicable evidence checks passed.
- `failed`: the evidence definitively fails to support the claim.
- `inconclusive`: we tried and could not establish whether the claim is supported (for example a number the model cannot read, or a table quote that matches several cells). A value whose reading the field does not accept is `inconclusive` too (`interpretation_flagged`, kind `excluded`), even when its page supports it (see [Interpretation](#interpretation)).
- `not_checked`: the check did not run. Today that is the `originalDocument` check of a claim read from OCR, and of a claim whose evidence has no single source artifact. A `sourceArtifact` check is never `not_checked`.
- `not_applicable`: the check does not apply, at both levels: the unit of a notation such as "NO", and a unit printed with a text value. Neither describes an amount, so a notation's printed unit also raises no unit-reading issue.

`verified` means the text is in the PDF where the model says, and the reading uses its digits. It does not say that the number is right, or that the unit, the scope or another attribute belongs to that value: the model ties them together, and code does not judge it.

Before any text check, a citation has to come from one text the method gave the model (see [Provenance](#provenance)). When the cited page is one of the document's and has no such artifact, or several, code cannot tell which text the quote was read from: every claim that cites it is `inconclusive` (`source_artifact_unavailable`, kind `processing`). A cited page before the first or past the last does not exist, so a value that cites it stays `failed` (`quote_not_on_page`).

A prose quote is on the page when the page text includes it, once both are normalized: accents composed, ligatures folded, OCR `*` marks (except a `*` between two digits, which is kept) and soft hyphens removed, and any run of whitespace, a line break included, read as one space. Any other difference, such as a curly apostrophe for a straight one, another dash character or a dropped space, leaves the value `failed` (`quote_not_on_page`).

How code checks the `value` claim:

- A number goes through four checks:
  1. The quote is on the page. For a table, it is the cited cell.
  2. The copied number (`printed.value`) is in that quote or cell, any dash character read as a minus. Else it is `failed` (`number_not_in_quote`).
  3. The number the model reads (`interpretation.number`) has the same digits as the copy, in the same order. A difference, a `null` or a malformed number leaves the value `inconclusive` (`interpretation_flagged`, check `number`).
  4. Code does the math: sign, scale, unit conversion.

  Code has no rule about how a number is written, so these wrong numbers verify, and are stored when their unit verifies too: a cut number ("100" out of "100 000", "1,200" out of "-1,200"), a misread decimal mark ("1.200" read as `1.200`) and a scale left out. This is accepted until an evaluation on real reports shows such an error is frequent, or a second reading exists (PR 3).

- A text value is confirmed by presence: it occurs in its quote. It may be part of a longer word, or occur more than once. In a table it is looked for in the cited cell in the same way. A value that is not there is `inconclusive`.
- A notation ("NE") has to be printed as a whole word at least once, in its quote or in the cited cell. Else it is `failed` (`number_not_in_quote`), like a number. An empty notation, or one with a digit in it, is `inconclusive` when its quote is where the model says.
- One condition comes first, the same for text and for a table: the quote is where the model says. A text quote is on the page. A table quote is a cell of the page's tables whose row prints `locator.rowLabel` in one of its cells and whose column prints `locator.columnHeader` in that row or above it. Code compares texts: it does not decide which rows are headers or which column holds the labels, so a header in the second row under a merged cell, a title row and a row label in the second column all work. A part the locator leaves `null` stands for the first cell of the row or the top cell of the column. The top row and the first column never hold the cell a locator addresses. A part that is an empty text has to equal that first or top cell. A part that repeats the quote agrees, since the cell is in its own row and column. When no cell matches, the value is `failed` (`quote_not_on_page`), whatever the page prints elsewhere and also when the parser dropped the table. When several match, it is `inconclusive` (`visual_review_required`): two rows with one label are told apart by the quote, unless both print it.

How code checks every other claim, the `unit` and each attribute:

- **One rule.** A claim is `verified` when the citation the model gave for it is on its page and prints the claim as a whole token: no letter or digit glued to it, except a digit before a letter ("1,200tCO2e"). "Scope 1" is not in "Scope 12". Else it is `inconclusive` (`visual_review_required`).
- The citation may be the value's own or another one, and it may be on another page: a year printed once, on the title page, verifies when the model cites that page.
- For a text citation, the claim is looked for in the quote (method `in_quote`). "Emissions (tCO2e) were 1,200", "$1,200,000" and the table's caption, cited as text, confirm a unit.
- For a table citation, code compares the quote with every header, every row label and every other cell of the page's tables. This is mechanical: it compares texts and does not read the table.

  | The quote equals | The locator must agree on                            | The claim is looked for in                                                                          |
  | ---------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
  | a header         | the column header, when given                        | that header (`column_header`)                                                                       |
  | a row label      | the row label, when given                            | that label (`row_label`)                                                                            |
  | another cell     | the row label and the column header, each when given | the cell (`exact_cell`), then its row label (`row_label`), then its column header (`column_header`) |

  For another cell, "its row label" and "its column header" are the cells the locator names: any cell of its row, and any cell of its column in that row or above. When the locator names none, they are the first cell of the row and the top cell of the column.

  So one evidence item for the value's cell can also support its unit, its scope, its year and its row label. A header or a row label cited as an item of its own takes a `null` locator: with the locator of the value it is not found, because a header is not in the value's row. "Residential buildings" verifies on the row "I.1.1 Residential buildings".

- An attribute with `options` also needs a reading the adapter accepts, and a unit the model reads as `unclear` stays `inconclusive`. When the check on the page does not verify the value, its other claims stay `inconclusive` unchecked: without a value on the page there is nothing for them to describe. A value that the page supports and an interpretation check then leaves `inconclusive` (`interpretation_flagged`, such as a reading the field does not accept) keeps its other claims as their own checks left them, so its unit and scope can be `verified`, as in the two rejected rows of [Worked examples](#worked-examples).
- A scale is not a claim with a citation of its own: see `multiplier` under [Interpretation](#interpretation).

Code does not judge whether the model tied a claim to the right value. These wrong results are `verified`, and stored when they are amounts. Each has a test:

- swapped attributes: in "Scope 1 emissions were 1,200 tCO2e and Scope 2 emissions were 800 tCO2e." each amount gets the other's scope;
- an attribute or a unit of another column or row, cited from there;
- a locator that names a data cell as the row label or the column header: code checks that the row or the column prints that text, not that it is a label or a header;
- a label or a header that another row or column prints as data: with the rows "Transport | Road | 100" and "Waste | Transport | 100", the citation `100` / "Transport" locates two cells and is `inconclusive`, where the first-column rule found one. Code does not decide which of the two cells is the label, so the value goes to the second reading;
- the unit of the header for a cell that prints another one: "1,200 kg" under "Scope 1 (tCO2e)", read as "tCO2e", stores 1200 t;
- a unit or a notation cut short at the end of the quote: "tCO2" quoted from "tCO2e", "NE" quoted from "NEW";
- wrongly paired parts of a group: the name of one river with the description of another. Code checks only that each part has a usable group index and that no item has a part twice.

**A `verified` claim raises no issue.** So a wrong tie is invisible in the result: with the two scopes above swapped, both observations are `verified` and, once every field was searched in full, `processingRequired` is false. The second reading of PR 3 cannot choose what to read again by the `processing` issues alone. It has to read again a sample, or everything.

Each claim outcome keeps its `method` and issue codes. The core raises `quote_not_on_page`, `number_not_in_quote`, `unsupported_unit`, `visual_review_required`, `interpretation_flagged`, `interpretation_unsupported`, `source_artifact_unavailable` and `invalid_component`. The last one names an observation whose `componentOf` is no position of another observation: `detail.check` is `out_of_range` (negative, or at or past the end) or `own_position`, with the index in `detail.componentOf`. It names no claim, so the value and its context stay as verified on the page and the observation is `inconclusive`; an adapter check that sums components skips that total. A check of an adapter prefixes its codes: `ghgi.scope_unresolved` (no single scope), `ghgi.unknown_reference` (a reference that is not in the GPC table) and `ghgi.total_mismatch` (a total that differs from the sum of its components by more than rounding explains).

**The status of an observation** is derived on read and never stored (`observationStatus` in `result-view.ts`). It is the worst `sourceArtifact` status of its claims, `failed` before `inconclusive` before `verified`, with `not_applicable` ignored and `not_checked` counted as `inconclusive`. It is at least `inconclusive` when any issue names the observation, so an issue that names no claim, such as `invalid_component` or `ghgi.total_mismatch`, leaves the claims as verified on the page and the observation open.

**Rounding in the total check.** Reports publish rounded figures: Merton's 2021 table prints a total of 692 ktCO2e and ten components that add up to 692.3. The GHGI check takes the step of each figure, one unit of its last printed digit after scale and unit conversion ("692" kt has a step of 1 kt, "0.3" kt of 0.1 kt), and raises `ghgi.total_mismatch` only when the gap is larger than half the step of the total plus half the step of each component. The issue carries the exact `difference` and the `allowance`. Code counts the digits the model's reading keeps after the point; it does not guess that "13,840,000" is rounded to thousands. Accepted: the allowance is the worst case of rounding, it grows with the number of components (4.15 kt for the Merton table), and a real error inside it raises no issue.

Each claim gets two checks: against the text the model read (`sourceArtifact`, what PR 1 did) and against the original document (`originalDocument`). The observation's status comes from the first. See [Provenance](#provenance).

### Interpretation

The model's reading of the value. Model-sourced. Code checks that `reasonQuote` is in the cited quote, that `statement` is one the field accepts (`accepts.statements`; without a list, only `affirmed`), that `quantity` is not empty or repeated and holds only kinds the field accepts (`accepts.quantities`; without a list, only `absolute`), that an amount's `sign` is read and does not contradict a printed minus sign, that its `number` has the printed digits, that each printed attribute and its reading in `readings` agree and that the adapter accepts that reading, that the printed unit and `unit` agree, that the citation prints the scale and that the scale and `multiplier` agree. An interpretation issue carries in `detail` the `check` that raised it, when it has a name, and the whole `interpretation` as returned. A statement or kind of amount the field does not accept, an `unclear` statement and an empty or missing `quantity` leave the value `inconclusive` (`interpretation_flagged`, with no `check`). Whether the field rejects the observation for it is decided by [Acceptance](#acceptance).

```json
"interpretation": {
  "statement": "affirmed" | "negated" | "conditional" | "unclear",
  "quantity": ["absolute" | "per_unit" | "share" | "range" | "approximate" | "bound"] | null,
  "sign": "positive" | "negative" | "unclear" | null,
  "number": "1200.50" | null, // the printed "1.200,50"
  "readings": { // one key per attribute with options; these are GHGI's
    "scope": "1" | "2" | "3" | "combined" | "unclear" | null,
    "year": "reporting" | "other" | "unclear" | null
  },
  "unit": "t_CO2e" | "kg_CO2e" | "kt_CO2e" | "Mt_CO2e" | "other" | "unclear" | null, // GHGI only: the units its field converts
  "multiplier": 1000000 | null,
  "reason": "short justification",
  "reasonQuote": "for each resident" | null
}
```

- `quantity` is a set, so "approximately 10–15 tCO₂e per resident" is `["approximate", "range", "per_unit"]`. An empty set means the model could not tell; `null` is for text values and notations. Code does not read what a limit, range, percent, multiplier, rate or bracket symbol around a number means ("< 50", "1,200 – 1,500", "12%", "'000", "t/capita", "(196,407)"): the model says it in `quantity`, `sign` and `multiplier`. Accepted until the second reading (PR 3): a range, limit, share or rate that the model reads as one absolute amount has a verified value.
- `sign` is `negative` when the document prints the amount as negative, with a minus sign or, in accounting notation, in brackets, and `positive` otherwise; `null` is for text values and notations. `printed.value` stays the number as printed, without the brackets. Code only applies the reading: `negative` negates `number` once, printed with a minus sign or not, in `parsed.value` and `normalized.value`. `unclear`, a missing sign on an amount, and `positive` on a number printed with a minus sign leave the value inconclusive (`interpretation_flagged`, check `sign`). A bracketed amount in a table cell takes its unit from the header like any other.
- `number` is the number `printed.value` stands for, written with a point as the decimal mark, keeping every printed digit and nothing else: `1200.50` for "1.200,50", `100000` for "100 000". Sign, scale and unit are separate readings. It is `null` when the model cannot tell, and for text values and notations. Which mark is the decimal mark is the model's reading, from the rest of the document.
- `unclear` lets the model say it is unsure instead of guessing.
- `readings` says, for each attribute with `options`, which option the printed attribute is, in any language; the core adds `unclear`, for when the model cannot tell. It is `null` when the attribute is not printed. For the GHGI adapter, `scope` says which GHG scope the printed scope names ("Scope 1", "Escopo 1" and "Alcance 1" are `1`), `combined` when it names more than one, and `year` says whether the printed year is the period the value covers (`reporting`) or another date such as a publication, baseline or target year (`other`). Three checks, the same for every attribute, raise `interpretation_flagged`:

  | `check`                     | When                                                  | Left `inconclusive` |
  | --------------------------- | ----------------------------------------------------- | ------------------- |
  | `attribute_without_reading` | the attribute is printed and has no reading           | the attribute       |
  | `reading_without_attribute` | there is a reading and the attribute is not printed   | the value           |
  | `reading_not_accepted`      | the reading is not in the attribute's `accepted` list | the attribute       |

  Under the header "Scope 1 + 2" the printed scope is there, so its outcome rests on the reading: `combined` is not accepted. The GHGI adapter also reports a scope that is missing, `combined` or `unclear` as `ghgi.scope_unresolved`.

- `unit` exists only for an adapter that has a field with a conversion. It says which of the field's units (the keys of `UnitConversion.rules`) the printed unit is, in any language or abbreviation ("toneladas de CO2e" and "MT CO2e" are `t_CO2e`, "Gg CO2e" is `kt_CO2e`): `other` when the list does not have it, `unclear` when the model cannot tell, `null` when no unit is printed or the field has no conversion. Code checks that the citation prints the unit (see [Verification](#verification)) and converts by the reading's rule. A reading the field does not list (`other`, or another field's unit) raises `unsupported_unit` once the value and unit claims are both verified. `unclear` leaves the unit inconclusive. A printed unit without a reading leaves the unit inconclusive, and a reading without a printed unit, or on a field without a conversion, leaves the value inconclusive (`interpretation_flagged`, checks `unit_without_reading` and `reading_without_unit`).
- `multiplier` says what the scale printed with a number multiplies it by, in any language ("million", "millones" and "milhões" are `1000000`): a power of ten from 10 to 10^12, which the output schema enforces. The scale itself is a printed text, `printed.scale` (`{ "value": "5", "scale": "millones" }`). Code checks that the citation prints the scale as a whole token, in the value's quote or, for a table cell, in the cited column header, and multiplies the number exactly (`parsed.value` and `normalized.value` are 5000000). A scale in a caption is confirmed when the value cites, as text, the passage from the caption to the value; code then checks that the passage prints the number, not which row it is in. A scale that the citation does not print (`interpretation_unsupported`, check `scale_not_in_quote`), a scale without a multiplier or a multiplier without a scale (`interpretation_flagged`) leaves the value inconclusive, for a second reading. A misplaced scale casts no doubt on the statement or the kind of amount, so it does not keep the field from rejecting an observation whose statement or kind of amount it does not accept: its acceptance is `rejected` and its issues `excluded`. Accepted until the second reading (PR 3): when the model reports no scale, the value is taken as printed, so "Población: 5 millones." verifies 5 and 1.25 under the header "Scope 1 tCO2e (thousands)" verifies 1.25 t; the second, independent reading is what catches a scale the model left out. Accepted too: like a unit, a scale may belong to another amount of the same quote, so "5 distritos y 3 millones" with the value 5 and the scale "millones" verifies 5000000. And a scale can be counted twice: 1,200 under "Emissions (thousand tonnes CO2e)", with the scale "thousand" and the unit read as `kt_CO2e`, is stored 1000 times too large.
- Whether a second reading agreed is recorded per claim in `assessment`, not here (see [Assessment](#4-assessment)).

#### The requested year

A GHGI request names one inventory year in `context.reportingYear`. No code selects that year in PR 1 or PR 2:

- The core returns every reported value with the year the page prints for it. A table with the columns 2020 and 2022 gives the values of both years.
- The reading `reporting` means that the printed year is the period the value itself covers. It does not mean the year the request asks for: a 2020 value in a request for 2022 is read `reporting` and its year is `verified`.
- The adapter declares a schema for `context.reportingYear`, and a submission without it is refused (`invalid_context`, see [API](#api)), but the year reaches neither the prompt nor a check.
- The GHGI adapter will select the requested year as a model reading, once the live method sends the context to the prompt (PR 3). The regression case with a table of several years moves there with it. Code will not compare the printed year with the requested one: "FY22" and "2021/22" need reading.
- Until then nobody may treat a result as filtered by year. The total check does not mix years: it skips a total whose components print another year.

### Acceptance

Stored per observation (`acceptance`) and decided once, by the core (`acceptanceOf` in `acceptance.ts`), from what the adapter declares: the statements and kinds of amount each field accepts (`AdapterField.accepts: { statements, quantities }`; without a list, only `affirmed` and only `absolute`) and the options under which each attribute verifies (`AdapterAttribute.accepted`). The model reads; code compares its readings with the lists, in this order:

1. `undetermined` when code has reason to doubt the reading: the observation failed, has `interpretation_unsupported` (the words the model cites are not in the quote) or has `source_artifact_unavailable` (nothing in the quote was checked). A scale the citation does not print (`interpretation_unsupported`, check `scale_not_in_quote`) casts no doubt on the statement or the kind of amount, so it does not count here.
2. Else `rejected` when the statement or a kind of amount is definite and outside the field's `accepts`. A clear disqualifying reading wins over an unclear other one: a negated amount whose kind the model could not tell is rejected.
3. Else `undetermined` when a reading the rule needs is unclear, empty or missing (the statement; for an amount, its kinds; for each printed attribute with `options`, its reading), or a printed attribute is read as an option outside its `accepted` list.
4. Else `accepted`.

A rejected observation keeps its value, interpretation and evidence, is left out of the field's values, and needs nobody. Only the field's own rules reject. An attribute read outside its options is not a rejection: that claim stays `inconclusive` (`reading_not_accepted`) and the observation's issues `processing`, so a second reading looks. Acceptance does not depend on the rest of verification: an accepted value may still be `inconclusive`, like the table cell under [Worked examples](#worked-examples).

### Review (derived)

Every issue has a `kind`, decided when the result is built (`issueKind` in `pipeline.ts`) from the acceptance of the observation it names:

- `human_judgment`: a person must decide, because no further reading can settle it (for example two independent models that still disagree on an important value, once PR 3 adds the second reading). Today only `unsupported_unit` for a printed unit has this kind, whatever the observation's acceptance: the model reads the unit as one the field does not list, so the field has no rule that converts the amount. Whether a second reading looks first is decided in PR 3.
- `excluded`: the result is settled without anyone looking again. The model read the value clearly, the field does not accept that reading, and code has no reason to doubt the reading, so the observation's acceptance is `rejected` (for example "12 tCO₂e for each resident" in an absolute emissions field). Every other issue of such an observation is `excluded`, and no issue of any other observation is. An observation that failed is never rejected: when its quote is not on the page, the words behind the rejected reading may not be there either. Nor is one whose citation has no single source artifact: a rejected reading on such evidence leaves all the observation's issues `processing`.
- `processing`: everything else. A second reading should look (for example a table cell that needs a visual check, a `componentOf` that points at no other observation, a claim that its citation does not print, a missing unit, a citation with no single source artifact, or any issue of an observation that failed: the first reading may have been wrong about a value the document holds). Most issues should be of this kind: the system resolves them before anyone is asked.

`reviewRequired` is true when, and only when, an issue has kind `human_judgment`. `processingRequired` is true when an issue has kind `processing`, or when a field's coverage is not `complete`, since another search may find more: a field that was not searched raises no issue. An empty result whose fields were all searched in full needs no processing; its coverage explains it.

### Summary (derived)

`summary` replaces PR 1's `qualityStatus` and `RunStatus.counts`. It counts the observations by status and by acceptance:

```json
"summary": {
  "observations": 12,
  "verified": 9, "inconclusive": 2, "failed": 1,
  "accepted": 8, "rejected": 1, "undetermined": 3
}
```

`verified + inconclusive + failed` and `accepted + rejected + undetermined` each add up to `observations`. The two counts are not independent: every rejected observation also counts as `inconclusive`, since the field does not accept its reading and that leaves its value `inconclusive` (`interpretation_flagged`, kind `excluded`) even when its page supports it.

An empty result is all zeros. Coverage, extraction and issues explain why it is empty and whether anything is left to do.

### Stored and derived

**Fixed when the result is written.** The stored result (`StoredResult`) holds what the rules decided when the run ran, under the rule versions its job is pinned to, and what the model returned: the claim outcomes at both levels, each observation's `acceptance`, the issues with their `kind`, the coverage of each field, the evidence with its `sourceArtifact`, the run's `sourceArtifacts`, the model's interpretation, the parsed and normalized values, and the lineage. A later deployment does not change them.

**Derived again on every read**, with the code deployed at the time of the read. The view (`ResultView`, built by `toResultView` in `result-view.ts`) adds each observation's status (`verification.status`), each field's `extraction`, `coverage.pagesWithVerifiedEvidence`, `coverage.modelReportedReviewed`, `summary`, `reviewRequired` and `processingRequired`. So no two fields can contradict each other. A change to a derivation in `result-view.ts` changes how every stored result reads, so it is a contract change. The observation status is also a verification rule: each stored `acceptance` was computed with it, so a change to `observationStatus` also needs a `VERIFY_RULE_VERSION` bump.

Three stored fields could be derived, and are stored on purpose:

- `issues[].kind`: a policy outcome (`issueKind`, see [Review](#review-derived)), fixed with the rule versions like `acceptance`.
- `evidence[].documentId` and `evidence[].version`: the run's `source`, repeated so that each evidence item stays self-contained.
- `sourceArtifacts[].storageRef`: the key of the artifact's stored content, which its `source` row also records.

A run's status (`RunStatus`) reports `summary`, `reviewRequired`, `processingRequired` and the view's `coverage` from its stored result; they are null until the run has one, and for a completed run whose content was purged (nothing purges in PR 2).

## Provenance

**Status:** Implemented in PR 2, except `page_image` artifacts, `locator.boundingBox`, the independent reading that fills `originalDocument`, and `assessment`, which PR 3 adds (see [Rollout](#rollout)).

**In short:** every extracted value says which text or image it was read from, and whether we checked it only against that text or also against the real document.

### Why

In PR 1 a value could be read from the PDF's own text, from OCR, from an OCR that a model corrected ([PR #3539](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3539)) or from a page image, and the result did not say which one. That hides mistakes like this one:

| Stage           | Value |
| --------------- | ----- |
| Original PDF    | 1,200 |
| OCR             | 1,800 |
| Corrected OCR   | 1,700 |
| Extracted value | 1,700 |

The value matches the corrected OCR, so PR 1 called it `verified`. But the document says 1,200.

### What we add

| Addition         | Where      | What it says                                            | Who fills it                          |
| ---------------- | ---------- | ------------------------------------------------------- | ------------------------------------- |
| Source artifacts | run        | the texts and images the run gave to a model            | the method                            |
| `sourceArtifact` | evidence   | which of those the evidence was read from               | code, by page, from the method's list |
| Two checks       | each claim | checked against that artifact, and against the document | code                                  |
| `assessment`     | each claim | whether a second reading agreed                         | code (PR 3)                           |

The model never fills provenance: it does not know which file a text came from.

```mermaid
flowchart LR
  PDF[Original PDF] --> T[PDF text]
  PDF --> IMG[Page image]
  PDF --> OCR[OCR]
  OCR --> FIX[Corrected OCR]
  T & OCR & FIX & IMG --> EV[Evidence of a value]
```

### 1. Source artifacts

A run lists each text or image it gave to a model, once. For example, with an OCR text that a model corrected (no method produces one yet):

```json
"sourceArtifacts": [
  { "id": "p14-ocr", "type": "ocr", "page": 14 },
  { "id": "p14-ocr-fixed", "type": "ocr_corrected", "page": 14, "derivedFrom": "p14-ocr" }
]
```

- `type`: `native_text` (the PDF's own text), `ocr`, `ocr_corrected` or `page_image`.
- `derivedFrom`: the artifact a corrected text came from. So we keep both the original and the corrected OCR.
- Each artifact also records its `producer` (tool and version), a `contentHash` (the SHA-256 of its content) and a `storageRef`, the S3 key of its stored content (see [Storage](#storage)).

Today each page's OCR text is one `ocr` artifact, `p<page>-ocr`, whose `contentHash` is the SHA-256 of the page's Markdown (`ocrArtifacts` in `page-text.ts`), and whose `storageRef` is the key of the stored page text, `pdf-extraction/runs/<runId>/attempt-<n>/source/p<page>-ocr.json`. That object is JSON, `{ page, text }`, so the SHA-256 its row records is not `contentHash`. The method says which of the run's artifacts it gave the model; replay, whose saved response does not say what the model read, lists all of them. The result keeps that list, each artifact once.

### 2. Evidence points to its artifact

```json
{
  "id": "ev_3",
  "page": 14,
  "kind": "table",
  "quote": "1,700",
  "sourceArtifact": "p14-ocr-fixed"
}
```

This item assumes the method gave the model only `p14-ocr-fixed` for page 14. With both artifacts of the list above given, its `sourceArtifact` would be `null` (see the known limits below).

- Code, not the model, gives each evidence item the ID of the one artifact of its page among those the method gave the model (`assignSourceArtifacts` in `provenance.ts`). A page with none or several gets `null`.
- Code checks the quote against the run's page text.
- Optional, from PR 3: `locator.boundingBox`, where the value is on the page (`[x0, y0, x1, y1]`, from 0 to 1). Only a method that looks at the page image can give it. It helps a person find the value.

Known limits today:

- The run's page text is the content of each page's one OCR artifact. Code does not load the content of the artifact an evidence item names.
- Two artifacts for one page, like `p14-ocr` and `p14-ocr-fixed` above, make that page's evidence unavailable: code cannot tell which one the model read.
- `native_text` and `page_image` would copy the check to `originalDocument` as `same_artifact`, but no method produces them yet. Every `originalDocument` check is `not_checked` or `not_applicable` today.

### 3. Two checks per claim

```mermaid
flowchart LR
  V[Claim] --> A[Check 1<br/>the text the model read<br/>sourceArtifact]
  A --> D[Check 2<br/>the original document<br/>originalDocument]
```

- **Check 1, `sourceArtifact`:** what PR 1 did.
- **Check 2, `originalDocument`:** does the real document say the same? `originalDocumentOutcome` in `provenance.ts` decides it from check 1 and the artifact's type.

| Text the model read  | Check 2 today                            | Check 2 after PR 3                  |
| -------------------- | ---------------------------------------- | ----------------------------------- |
| PDF text             | same result as check 1 (`same_artifact`) | same result as check 1              |
| Page image           | same result as check 1 (`same_artifact`) | same result as check 1              |
| OCR or corrected OCR | `not_checked`                            | a second model reads the page image |

`not_checked` is not a failure. It says honestly what was not checked yet. A claim whose evidence has no single artifact is `not_checked` against the document too, and a claim whose check does not apply is `not_applicable` at both levels.

When a cited page is one of the document's but has no artifact among the ones the method gave the model, or several, every claim that cites it is `inconclusive` with the issue `source_artifact_unavailable` (kind `processing`), and the observation's acceptance is `undetermined`. That is a technical problem, not a problem with the document. A cited page outside the document is a problem with the citation: the value stays `failed` (`quote_not_on_page`).

### 4. Assessment

**Status:** PR 3. A result has no `assessment` yet.

```json
"assessment": { "method": "independent_model", "outcome": "disagreed" }
```

- `method`: `single_model` (one model read it), `independent_model` or `human`.
- `outcome`: `agreed`, `disagreed`, `inconclusive` or `not_assessed`.
- It is kept per claim, because two models can agree on the amount and disagree on the scope.
- The second model gets the page image and the headers and labels it needs, but not the first model's answer.

### Examples

| Case                                          | Check 1                                        | Check 2       | Assessment                        |
| --------------------------------------------- | ---------------------------------------------- | ------------- | --------------------------------- |
| Value read from the PDF's own text            | `verified`                                     | `verified`    | `single_model`, not assessed      |
| 1,700 from the corrected OCR, before PR 3     | `verified`                                     | `not_checked` | `single_model`, not assessed      |
| Same value after PR 3 (image says 1,200)      | `verified`                                     | `failed`      | `independent_model`, `disagreed`  |
| Two models: same amount, different scope      | `verified`                                     | `verified`    | value `agreed`, scope `disagreed` |
| Corrected OCR and OCR both given for its page | `inconclusive` (`source_artifact_unavailable`) | `not_checked` | not assessed                      |

The second row is today's result when the corrected OCR is the only text the method gave the model for page 14 (a test asserts it). No method produces the PDF's own text or a corrected OCR yet, and the Assessment column is PR 3's.

The 1,200 / 1,700 case after PR 3, in full:

```json
"value": {
  "sourceArtifact": { "status": "verified", "method": "exact_cell" },
  "originalDocument": { "status": "failed", "method": "independent_visual" },
  "assessment": { "method": "independent_model", "outcome": "disagreed" }
}
```

The value matched the text the model read, but not the document. A consumer sees both.

## Worked examples

| Case                                                        | Coverage       | Extraction           | Verification                                                                                | Interpretation                              | Acceptance     | reviewRequired | processingRequired |
| ----------------------------------------------------------- | -------------- | -------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------- | -------------- | ------------------ |
| 20 of 100 pages searched, 10 values, all check out          | `partial`      | `found`              | 10 `verified`                                                                               | affirmed, absolute                          | 10 `accepted`  | false          | true               |
| "12 tCO₂e for each resident" in an absolute emissions field | `complete`     | `found`              | value `inconclusive` (`interpretation_flagged`, kind `excluded`), unit and scope `verified` | affirmed, `per_unit`                        | `rejected`     | false          | false              |
| "Emissions were NOT 1200 tCO₂e"                             | `complete`     | `found`              | value `inconclusive` (`interpretation_flagged`, kind `excluded`), unit and scope `verified` | `negated`                                   | `rejected`     | false          | false              |
| Optional field, whole document searched, nothing found      | `complete`     | `not_found_in_scope` | none                                                                                        | none                                        | none           | false          | false              |
| No observations, field never searched                       | `not_searched` | `undetermined`       | none                                                                                        | none                                        | none           | false          | true               |
| Two models disagree on whether a value is per capita (PR 3) | `complete`     | `found`              | `verified`                                                                                  | assessment `independent_model`, `disagreed` | `undetermined` | true           | —                  |
| Value in a table cell that needs visual review              | `complete`     | `found`              | `inconclusive` (`visual_review_required`)                                                   | affirmed, absolute                          | `accepted`     | false          | true               |

In the two rejected rows the value is `inconclusive` because the field does not accept the reading (see [Interpretation](#interpretation)), and its issue is `excluded` because the observation is rejected, so nothing is left to do. `tests/pdf-extraction/result-view.jest.ts` asserts every row except the one that needs PR 3.

## Storage

A run's content is JSON in S3, and Postgres records where each object is. The database decides what exists (`host/run-output.ts`, `host/s3-artifact-store.ts`, `host/store.ts`).

- **Bucket.** The app's shared file-upload bucket (`AWS_FILE_UPLOAD_S3_BUCKET_ID`, `AWS_FILE_UPLOAD_REGION`), through `InventoryFileStorageService`, so its client, region and encryption apply. There is no new environment variable. Submitting needs no bucket; reading a stored result does. The bucket also holds users' inventory uploads, so the store refuses a key outside `pdf-extraction/runs/` before any S3 call.
- **Keys** hold IDs only, never a document name or any text of the document, and every key names the attempt that wrote it (`artifact-keys.ts`):
  - `pdf-extraction/runs/<runId>/attempt-<n>/<stage>.json`: what one stage of one attempt produced (`request`, `extraction`, `parsing`, `verification`, `conversion`);
  - `pdf-extraction/runs/<runId>/attempt-<n>/source/<sourceArtifactId>.json`: the content of one source artifact of one attempt, today one page's OCR text;
  - `pdf-extraction/runs/<runId>/attempt-<n>/result.json`: the stored result of the attempt that completed the run.

  Two attempts never write one object. Within an attempt a key is the same for the same inputs.

- **Tables** (migration `20261230120000-create-pdf-extraction-tables.cjs`). `PdfExtractionSubmission` holds a request and its idempotency key. `PdfExtractionJob` is one run of one adapter on one document version, pinned to its adapter, method, rule versions, prompt hashes and app version, with its status, attempts, timings, usage, error and the result's key and SHA-256. `PdfExtractionArtifact` records one stage output: its stage and attempt, the key, SHA-256 and size of its stored object when the stage saved content (a failed stage may have none), the rows whose content it read, and its outcome. The lease, heartbeat and checkpoint columns wait for PR 3's worker. The tables hold no document content.
- **Upload first, then the database.** Every object is uploaded before its row is written. An object without a row does not exist for readers. A later attempt writes keys of its own and leaves such an object behind.
- **The result reference is set once.** `completeRun` refuses a run that already has a result before it uploads anything. It then uploads the result under the key of its attempt and, in one transaction with the `result` row, sets the job's result key and SHA-256, its usage and `completed`, only on a job that has no result key yet. Two completions of different attempts can both pass the first check; the transaction then refuses the second, which records nothing, and its upload went to its own attempt's key, so the object the first one recorded keeps the bytes of its hash. What is left to PR 3's lease is one runner per attempt: two completions of one attempt share a key, and the loser's upload could replace the winner's object. A failed run stores no result.
- **A read checks the hash and what the bytes are.** The result is read with the key and SHA-256 its job row records, never with a key built from the caller's run ID. A missing object, a failed download, bytes with another SHA-256, bytes that are not JSON, and a result whose `contractVersion` is not "1" or whose `runId` is not the run's answer `503 result_unavailable`.
- **Lineage.** The result's `lineage.rawOutputRef`, `verificationRef` and `conversionRef` are the IDs of the `PdfExtractionArtifact` rows of the extraction, verification and conversion stages.
- **Logs** name IDs and keys, never an object's content, the S3 client's message or any text of the document.

## API

Three routes under `/api/v1/pdf-extraction`, behind the feature flag `PDF_EXTRACTOR_SERVICE`: with it off, every route answers 404 as if it did not exist. They call `host/service.ts`, which a CityCatalyst module can also call directly. A success wraps its body in `data`; an error is `{ error: { message, code, data } }`.

| Route                      | Returns                                                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /runs`               | `202` with the source and one job per adapter the requested categories resolve to: `runId`, `categories`, `adapter`, `status`                                              |
| `GET /runs/{runId}`        | the run's status (`RunStatus`): status, timings, usage, failure and, once the run completed, `resultRef`, `summary`, `reviewRequired`, `processingRequired` and `coverage` |
| `GET /runs/{runId}/result` | the result of a completed run as read (`ResultView`)                                                                                                                       |

[Reading a result](#reading-a-result) shows both read shapes with an example and suggests which values a module uses.

Submit checks in this order and stops at the first check that fails:

1. the flag (404);
2. a session (401), before the body is checked, so an anonymous caller cannot tell an existing document from a missing one;
3. the request schema (400 `invalid_request`, also for a body that is not JSON);
4. the document: 404 when it does not exist; without access to it, 403, or 404 when its city, project or organization no longer resolves to an organization (`PermissionService.checkUserAccess`);
5. its availability (409 `document_unavailable`: withdrawn, superseded, purged, not a PDF, or a concept-note attachment, `visibility: "run"`, which the ingest pool does not reuse either until it is marked as a city document);
6. its version (400 `unknown_document_version`; only version 1 exists);
7. the destination, when `ingestItemId` is given (400 `unknown_destination`; without access, 403 or 404 as for the document);
8. the adapters (400 `no_adapter_for_category`, for a category with no adapter or with several);
9. each adapter's context schema (400 `invalid_context`).

Retries are safe. The idempotency key is unique per access scope (the document's city, else its project, else its organization) and requesting module. The same key with the same inputs returns the first call's runs with their current statuses; the same key with other inputs answers 409 `idempotency_key_reused` and queues nothing. A submission and its jobs are saved in one transaction.

Status and result check access again on every call, so access lost after the submission denies the read: the flag (404), a session (401), the run (404 `run_not_found`), access to its document (403, or 404 when its scope no longer resolves, as on submit), then a withdrawn document (403 `document_unavailable`; a superseded one stays readable). The result also answers 409 `run_not_completed` before the run completed (a failed run never does) and 410 `result_purged` once its content was purged; the status of such a run still answers, with `summary`, `reviewRequired`, `processingRequired` and `coverage` null. Nothing purges in PR 2. Both answer 503 `result_unavailable` when the stored result cannot be read as recorded (see [Storage](#storage)).

A job stays `queued` until PR 3's worker runs it. For a demonstration, `scripts/pdf-extraction/run-replay.ts <runId> <savedOcrJson>` runs one queued job with the replay method and a saved OCR file, and stores its artifacts and result in S3. It refuses `NODE_ENV=production`.

On the dev cluster, run it as a one-off Job from the full image, `ghcr.io/open-earth-foundation/citycatalyst:latest` (Dockerfile target `full-build`), modelled on `k8s/cc-create-admin.yml` with `npx tsx scripts/pdf-extraction/run-replay.ts <runId> <savedOcrJson>` as its command (the image's working directory, `/app`, holds the repository's `app/`). That Job already sets `NODE_ENV=development` and reads the database settings from `cc-db-configmap`. Set `restartPolicy: Never` in place of its `OnFailure`, and `backoffLimit: 0`: the script exits 1 on every refusal, so a restart or a retry only repeats it. Add the S3 variables `AWS_FILE_UPLOAD_S3_BUCKET_ID`, `AWS_FILE_UPLOAD_REGION`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, with the values the web deployment gets from `kubectl set env` in `.github/workflows/web-develop.yml`; no manifest in `k8s/` provides them. Keep the keys out of any committed file. The full image holds `tests/`, so the OCR file can be `tests/pdf-extraction/fixtures/sample-ocr.json`. The web pod (`k8s/cc-web-deploy.yml`) cannot run the script: its image, `citycatalyst-web` (target `release`), has no `scripts/`, no `tsx` and no `tests/`.

## Reading a result

A module submits a run (`POST /runs`, or `submitExtraction` in `host/service.ts`), reads its status (`GET /runs/{runId}`, or `getRun`) until `status` is `completed` or `failed`, then reads the result of a completed run (`GET /runs/{runId}/result`, or `getRunResult`). Over HTTP each body is wrapped in `data`. The examples below are what the routes returned for the sample PDF's replay run (the path of `tests/pdf-extraction/e2e.jest.ts`), trimmed where it says so.

### The run's status

`RunStatus`, without its `coverage`, which is the result's `coverage` shown further down:

```json
{
  "runId": "07149dcd-aabd-446f-8382-90c985231fe9",
  "source": {
    "documentId": "8947dd57-6a94-429c-8204-dbad0ed5da32",
    "version": 1
  },
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "status": "completed",
  "resultRef": "extraction-result:07149dcd-aabd-446f-8382-90c985231fe9",
  "reviewRequired": false,
  "processingRequired": false,
  "summary": {
    "observations": 4,
    "verified": 4,
    "inconclusive": 0,
    "failed": 0,
    "accepted": 4,
    "rejected": 0,
    "undetermined": 0
  },
  "failure": null,
  "timings": {
    "queuedAt": "2026-12-31T00:48:50.636Z",
    "startedAt": "2026-12-31T00:48:50.650Z",
    "completedAt": "2026-12-31T00:48:50.687Z",
    "queueWaitMs": 14,
    "activeMs": 37
  },
  "usage": {
    "model": null,
    "promptTokens": 0,
    "completionTokens": 0,
    "estimatedCostUsd": null,
    "priceTableVersion": "2026-12-09"
  }
}
```

- `status`: `queued`, `running`, `completed` or `failed` (see [Execution](#execution)). `completed` says the run ended with a result, not that its values are fit for use.
- `timings`: `queuedAt`, `startedAt` (the start of the first attempt) and `completedAt` (when the run completed or failed), as ISO 8601 times or `null` until they happen; `queueWaitMs` from queued to started and `activeMs` from started to the end, `null` until both times are known.
- `usage`: the model, its prompt and completion tokens, the estimated cost in US dollars as a decimal string (`null` when the price table has no price for the model) and the price table's version. It is `null` until the run completed. The replay method calls no model, so its usage is all zeros.
- `failure`: `{ code, message }` for a failed run, with a `FailureCode` and a fixed message; `null` otherwise.
- `summary`, `reviewRequired`, `processingRequired` and `coverage`: what the stored result implies (see [Summary](#summary-derived) and [Review](#review-derived)), `null` until the run has a result, and for a completed run whose content was purged (nothing purges in PR 2).
- `resultRef`: `extraction-result:<runId>` once the run completed, else `null`. It names the run's result and is the reference the completion notification carries, which the job records as pending and this ticket does not deliver. It is no URL and no storage key: the result is read with `GET /runs/{runId}/result`.

### The result

`ResultView`, trimmed to the first of its four observations and its evidence item, so `summary` still counts four:

```json
{
  "contractVersion": "1",
  "runId": "07149dcd-aabd-446f-8382-90c985231fe9",
  "source": {
    "documentId": "8947dd57-6a94-429c-8204-dbad0ed5da32",
    "version": 1
  },
  "adapter": { "id": "ghgi.report_rows", "version": "1.0.0" },
  "sourceArtifacts": [
    {
      "id": "p1-ocr",
      "type": "ocr",
      "page": 1,
      "producer": "mistral_ocr@synthetic",
      "contentHash": "2d7cbec1f028c86429e53f195ec1e65532ba54968282bb09978c8e1e2f980005",
      "storageRef": "pdf-extraction/runs/07149dcd-aabd-446f-8382-90c985231fe9/attempt-1/source/p1-ocr.json"
    }
  ],
  "observations": [
    {
      "observationId": "obs_1",
      "fieldId": "ghgi.emissions_cell",
      "printed": {
        "value": "1200.5",
        "unit": "tCO2e",
        "scale": null,
        "scope": "Scope1",
        "year": null,
        "rowLabel": "Residential buildings",
        "reference": null
      },
      "claimEvidence": {
        "value": "e1",
        "unit": "e1",
        "scope": "e1",
        "year": null,
        "rowLabel": "e1",
        "reference": null
      },
      "componentOf": null,
      "group": null,
      "notation": null,
      "parsed": { "value": "1200.5", "unit": "t_CO2e" },
      "normalized": {
        "value": "1200.5",
        "unit": "t_CO2e",
        "rule": "identity@1"
      },
      "interpretation": {
        "statement": "affirmed",
        "quantity": ["absolute"],
        "sign": "positive",
        "number": "1200.5",
        "readings": { "scope": "1", "year": null },
        "unit": "t_CO2e",
        "multiplier": null,
        "reason": "The row reports the emissions amount for this sector.",
        "reasonQuote": null
      },
      "verification": {
        "fields": {
          "value": {
            "sourceArtifact": { "status": "verified", "method": "exact_text" },
            "originalDocument": { "status": "not_checked" }
          },
          "unit": {
            "sourceArtifact": { "status": "verified", "method": "in_quote" },
            "originalDocument": { "status": "not_checked" }
          },
          "scope": {
            "sourceArtifact": { "status": "verified", "method": "in_quote" },
            "originalDocument": { "status": "not_checked" }
          },
          "rowLabel": {
            "sourceArtifact": { "status": "verified", "method": "in_quote" },
            "originalDocument": { "status": "not_checked" }
          }
        },
        "ruleVersion": "13+4",
        "status": "verified"
      },
      "acceptance": "accepted"
    }
  ],
  "evidence": [
    {
      "id": "e1",
      "page": 1,
      "printedPageLabel": null,
      "kind": "text",
      "quote": "Stationary Energy Residential buildings Scope1 1200.5 tCO2e",
      "locator": null,
      "sourceArtifact": "p1-ocr",
      "documentId": "8947dd57-6a94-429c-8204-dbad0ed5da32",
      "version": 1
    }
  ],
  "coverage": {
    "requestedScope": "full_document",
    "documentPages": 1,
    "fields": [
      {
        "fieldId": "ghgi.emissions_cell",
        "coverage": "complete",
        "pagesReported": [1],
        "extraction": "found"
      }
    ],
    "modelReportedReviewed": 1,
    "pagesWithVerifiedEvidence": 1
  },
  "issues": [],
  "lineage": {
    "rawOutputRef": "bcf948fe-bdc2-42ef-b5de-9bd342cc7aaa",
    "verificationRef": "406bdda0-3181-47f8-835d-3d17760fc041",
    "conversionRef": "679457a1-e3f2-4e71-999b-e5f62e7dc4c2"
  },
  "summary": {
    "observations": 4,
    "verified": 4,
    "inconclusive": 0,
    "failed": 0,
    "accepted": 4,
    "rejected": 0,
    "undetermined": 0
  },
  "reviewRequired": false,
  "processingRequired": false
}
```

Each observation:

- `observationId`: `obs_<n>`, numbered from 1 in the order of the model's output. With the `runId` it names one value.
- `fieldId`: the adapter field the value is for.
- `printed`: what the page prints, as the model copied it: `value`, then `unit` and `scale` for a number, then one key per attribute; `null` where nothing is printed.
- `claimEvidence`: for each claim, the `id` of the item in `evidence` that supports it; `null` for a claim with nothing printed.
- `parsed`: `{ value, unit }`, the amount as an exact decimal string with its sign and scale applied, and the model's unit reading (the printed unit for a field without a conversion). It is `null` unless the value verified and, for a field with a conversion, its unit verified and is one the field lists; always `null` for a text value or a notation.
- `normalized`: `{ value, unit, rule }`, the amount converted to the field's unit (`t_CO2e` for GHGI) by the named rule. It is `null` when nothing was parsed, when the field has no conversion, or when the field does not list the model's unit reading (`unsupported_unit`).
- `notation`: the notation the document prints instead of a value ("NE", "NO"), as printed; `null` for a value.
- `componentOf`: the position, from 0 in `observations`, of the total this value is a part of; `null` otherwise.
- `group`: for a field that is a part of a structured value (`AdapterField.group`), the index of the item the part belongs to; `null` for other fields.
- `interpretation`: the model's reading of the value (see [Interpretation](#interpretation)).
- `acceptance`: whether the field accepts the observation, `accepted`, `rejected` or `undetermined` (see [Acceptance](#acceptance)).
- `verification`: `fields` holds each claim's outcome against the text the model read (`sourceArtifact`) and against the document (`originalDocument`), see [Verification](#verification); `ruleVersion` is `<VERIFY_RULE_VERSION>+<NORMALIZE_RULE_VERSION>` of the run; `status` is the observation's status, derived on read.

The evidence item says where the quote is: its `page` (physical, from 1), `printedPageLabel` (the page number the page prints, as the model reports it), `kind` (`text` or `table`, with a `locator` of row label and column header for a table cell), the `quote`, the `sourceArtifact` it was read from (an `id` in `sourceArtifacts`, or `null`), and the document's `documentId` and `version`. The source artifact says which text that is: its `type`, `page`, `producer`, the SHA-256 of its content and the key of the stored content (see [Provenance](#provenance)).

### Which values to use

What to import is the consuming module's decision. A rule we suggest, by acceptance and by the `sourceArtifact` status of the `value` claim:

| Acceptance     | `value` claim  | Suggested use                                                                                        |
| -------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `accepted`     | `verified`     | a candidate to import                                                                                |
| `accepted`     | `inconclusive` | wait for more processing                                                                             |
| `rejected`     | any            | leave out                                                                                            |
| `undetermined` | any            | needs more processing or a person, as the `kind` of its issues says (`processing`, `human_judgment`) |

An accepted observation's value is never `failed` (see [Acceptance](#acceptance)), so the rows cover every observation. A candidate's other claims may still be open: its `verification.status` is `verified` only when every claim whose check applies verified and no issue names the observation, and, for a field with a conversion, its `normalized` is `null` when its unit did not verify or the field does not list the unit reading (`unsupported_unit`, kind `human_judgment`).

How a second reading (PR 3) records its outcome against a result that is set once is decided in PR 3.

## Mapping from the PR 1 contract

| PR 1 (contract version "1")                                                              | PR 2 (still contract version "1")                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FieldStatus` per claim: `verified`, `inconclusive`, `failed`                            | the same three, plus `not_checked` and `not_applicable`                                                                                                                                                                                                                                                             |
| `FieldOutcome` per claim                                                                 | `ClaimOutcome`, `{ sourceArtifact, originalDocument }`, each a `FieldOutcome`; PR 3 adds `assessment` beside them                                                                                                                                                                                                   |
| `verification.status` per observation                                                    | derived on read from its claims and its issues, not stored                                                                                                                                                                                                                                                          |
| `CheckedResult`, `CheckedObservation`                                                    | `StoredResult` and `StoredObservation` as stored; `ResultView` and `ObservationView` as read                                                                                                                                                                                                                        |
| `qualityStatus`                                                                          | removed; `summary` counts instead                                                                                                                                                                                                                                                                                   |
| `RunStatus.counts` `{candidates, verified, inconclusive, failed}`                        | `summary`                                                                                                                                                                                                                                                                                                           |
| `RunStatus.reviewRequired`                                                               | derived on read: true only when an issue has kind `human_judgment`                                                                                                                                                                                                                                                  |
| `RunStatus.processingRequired`                                                           | derived on read: true for a `processing` issue or a field whose coverage is not `complete`; no longer for a result with no observation                                                                                                                                                                              |
| `FieldCoverage.state` `found`, `not_found_in_scope`, `not_searched`, and `pagesSearched` | split into `coverage` (stored, with `pagesReported`) and `extraction` (derived)                                                                                                                                                                                                                                     |
| `coverage.modelReportedReviewed`, `coverage.pagesWithVerifiedEvidence`                   | derived on read; `modelReportedReviewed` no longer counts a page before the first, nor one past the last when the page count is known                                                                                                                                                                               |
| `interpretation.statement` (3 values), `quantity` (single value or null)                 | in code: `unclear` added, `quantity` a set or null, `sign`, `number`, `readings`, `unit` and `multiplier` (with `printed.scale`) added in PR 1                                                                                                                                                                      |
| `interpretation_flagged` issue, `acceptedQuantities`                                     | `accepts: { statements, quantities }` on the field. A reading outside it still raises `interpretation_flagged` on the value; the stored `acceptance` decides whether the observation is rejected, and an issue is `excluded` exactly when its observation is rejected, except `unsupported_unit` for a printed unit |
| evidence `kind` `text` or `table`                                                        | unchanged, plus `sourceArtifact` (an id in the run's `sourceArtifacts`, or null); PR 3 adds `locator.boundingBox`                                                                                                                                                                                                   |
| `interpretation.assessment` `single_model` or `independent`                              | moves to `assessment` per claim, with `method` and `outcome`, in PR 3                                                                                                                                                                                                                                               |
| `Issue`                                                                                  | `kind` decided by `issueKind` in `pipeline.ts` from the observation's acceptance (see [Review](#review-derived))                                                                                                                                                                                                    |
| `JobStatus`                                                                              | unchanged                                                                                                                                                                                                                                                                                                           |

## Rollout

- PR 1 kept contract version "1" and had three pieces of this contract: the status name `inconclusive`, the `kind` of every issue, and the derived `reviewRequired` and `processingRequired`. The interpretation changes (`unclear`, the `quantity` set, `sign`, `number`, `readings`, `unit` and `multiplier`) landed there too. Its empty-result stopgap (`qualityStatus` is `inconclusive` with no observations) is gone.
- PR 2 implements the rest, still as contract version "1" and with no shim for PR 1's shapes: the coverage and extraction split, `not_checked` and `not_applicable`, acceptance from the field's `accepts`, `summary`, the split between what is stored and what is derived, provenance with the two verification levels, [Storage](#storage) and the [API](#api). Today a run has one `ocr` artifact per page and the replay method gives the model all of them, so every `originalDocument` check is `not_checked` (or `not_applicable`). Nothing was stored before PR 2: its migration creates the tables, and no data migration is needed.
- Code decides an issue's kind by three rules (`issueKind`, see [Review](#review-derived)). (1) `unsupported_unit` for a printed unit is `human_judgment`. The model's unit reading raises it, not a word list in code: the value and the unit are verified as printed, and the model reads the unit as one the field does not list (`other`, or another field's unit). A person is asked because the field has no rule that converts the amount. The model may also have misread a unit the field does list; whether a second reading looks first is decided in PR 3. (2) Every other issue of an observation whose acceptance is `rejected` is `excluded`. Acceptance is never `rejected` when code found the reading unsupported (`interpretation_unsupported`; a misplaced scale, check `scale_not_in_quote`, does not count here), when a citation has no single source artifact (`source_artifact_unavailable`), or when the observation ended `failed`: a quote that adds "for each resident" to the page's "1200 tCO2e" fails (`quote_not_on_page`) and stays `processing`. (3) Everything else is `processing`, including a missing unit, an uncertain reading, an attribute read outside its options and every issue of an observation that ended `failed` (`number_not_in_quote`, `quote_not_on_page`): the first reading may have been wrong about a value the document holds.
- PR 3 adds the worker that runs queued jobs (claim, lease, retry, the download and OCR) and the live method, which sends the context to the prompt and lets the GHGI adapter select the requested year. It also adds `page_image`, `locator.boundingBox`, the independent reading that fills `originalDocument`, and `assessment`. That reading resolves `processing` issues; until then a `processing` issue stays open and nobody is asked to review it. A `verified` claim raises no issue, even when the model tied it to the wrong value, so that reading also has to cover a sample of the `verified` observations, or all of them (see [Verification](#verification)).
