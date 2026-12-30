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
4. **Ownership.** The model interprets what the source means. Code checks the cited passage or cell, that the reading of a number has the printed digits, the schema, and does the arithmetic; regex is used only for mechanical checks on digits, symbols, punctuation, whitespace and markup, never to read a word of any language. The adapter decides what each field and each attribute accepts. The table below says who owns what.
5. **No artificial outcomes.** An empty result has no verification outcome; coverage and issues explain it.

| Owner           | Owns                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| Adapter         | The prompt and the data model: fields, attributes, accepted readings, units, notations, domain checks       |
| Model (the LLM) | Every reading, of words and of numbers                                                                      |
| Core            | The output schema built from the declaration, the checks described here, the arithmetic, grouping, statuses |

## Dimensions

| Dimension      | Question                                    | Level       | Values                                                                                                                        | Stored or derived | Owner         |
| -------------- | ------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------- |
| Execution      | Did the run complete?                       | run         | `queued`, `running`, `completed`, `failed`                                                                                    | stored            | service       |
| Provenance     | Which text or image did evidence come from? | evidence    | a `sourceArtifacts` id (see [Provenance](#provenance))                                                                        | stored            | method        |
| Coverage       | What did we search?                         | field       | `not_searched`, `partial`, `complete`, `unknown`                                                                              | stored            | method + code |
| Extraction     | Did we find anything?                       | field       | `found`, `not_found_in_scope`, `undetermined`                                                                                 | derived           | —             |
| Verification   | Does the source support each claim?         | claim       | `verified`, `failed`, `inconclusive`, `not_checked`, `not_applicable`, at two levels: `sourceArtifact` and `originalDocument` | stored            | code          |
| Interpretation | What does the value mean?                   | observation | see below                                                                                                                     | stored            | model         |
| Acceptance     | Is the observation fit for the field?       | observation | `accepted`, `rejected`, `undetermined`                                                                                        | stored            | adapter       |
| Review         | Does a person need to decide?               | run         | `reviewRequired: boolean`                                                                                                     | derived           | —             |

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
- `inconclusive`: we tried and could not establish whether the claim is supported (for example a number the model cannot read, or a table quote that matches several cells).
- `not_checked`: the check has not been performed.
- `not_applicable`: the check does not apply to this observation (for example `unit` on a notation such as "NO").

`verified` means the text is in the PDF where the model says, and the reading uses its digits. It does not say that the number is right, or that the unit, the scope or another attribute belongs to that value: the model ties them together, and code does not judge it.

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

- An attribute with `options` also needs a reading the adapter accepts, and a unit the model reads as `unclear` stays `inconclusive`. When the value itself is not `verified`, its other claims stay `inconclusive`.
- A scale is not a claim with a citation of its own: see `multiplier` under [Interpretation](#interpretation).

Code does not judge whether the model tied a claim to the right value. These wrong results are `verified`, and stored when they are amounts. Each has a test:

- swapped attributes: in "Scope 1 emissions were 1,200 tCO2e and Scope 2 emissions were 800 tCO2e." each amount gets the other's scope;
- an attribute or a unit of another column or row, cited from there;
- a locator that names a data cell as the row label or the column header: code checks that the row or the column prints that text, not that it is a label or a header;
- a label or a header that another row or column prints as data: with the rows "Transport | Road | 100" and "Waste | Transport | 100", the citation `100` / "Transport" locates two cells and is `inconclusive`, where the first-column rule found one. Code does not decide which of the two cells is the label, so the value goes to the second reading;
- the unit of the header for a cell that prints another one: "1,200 kg" under "Scope 1 (tCO2e)", read as "tCO2e", stores 1200 t;
- a unit or a notation cut short at the end of the quote: "tCO2" quoted from "tCO2e", "NE" quoted from "NEW";
- wrongly paired parts of a group: the name of one river with the description of another. Code checks only that each part has a usable group index and that no item has a part twice.

**A `verified` claim raises no issue.** So a wrong tie is invisible in the result: with the two scopes above swapped, both observations are `verified` and `processingRequired` is false. The second reading of PR 3 cannot choose what to read again by the `processing` issues alone. It has to read again a sample, or everything.

Each claim outcome keeps its `method` and issue codes. The core raises `quote_not_on_page`, `number_not_in_quote`, `unsupported_unit`, `visual_review_required`, `interpretation_flagged`, `interpretation_unsupported` and `invalid_component`. The last one names an observation whose `componentOf` is no position of another observation: `detail.check` is `out_of_range` (negative, or at or past the end) or `own_position`, with the index in `detail.componentOf`. It names no claim, so the value and its context stay as verified on the page and the observation is `inconclusive`; an adapter check that sums components skips that total. A check of an adapter prefixes its codes: `ghgi.scope_unresolved` (no single scope), `ghgi.unknown_reference` (a reference that is not in the GPC table) and `ghgi.total_mismatch` (a total that differs from the sum of its components by more than rounding explains). The observation-level outcome is derived: `failed` if any claim failed, else `inconclusive` if any applicable claim is inconclusive or not checked, else `verified`.

**Rounding in the total check.** Reports publish rounded figures: Merton's 2021 table prints a total of 692 ktCO2e and ten components that add up to 692.3. The GHGI check takes the step of each figure, one unit of its last printed digit after scale and unit conversion ("692" kt has a step of 1 kt, "0.3" kt of 0.1 kt), and raises `ghgi.total_mismatch` only when the gap is larger than half the step of the total plus half the step of each component. The issue carries the exact `difference` and the `allowance`. Code counts the digits the model's reading keeps after the point; it does not guess that "13,840,000" is rounded to thousands. Accepted: the allowance is the worst case of rounding, it grows with the number of components (4.15 kt for the Merton table), and a real error inside it raises no issue.

Each claim gets two checks: against the text the model read (`sourceArtifact`, what PR 1 does) and against the original document (`originalDocument`). The observation-level outcome above comes from the first. See [Provenance](#provenance).

### Interpretation

The model's reading of the value. Model-sourced. Code checks that `reasonQuote` is in the cited quote, that `statement` is `affirmed`, that `quantity` is not empty or repeated and holds only kinds the field accepts, that an amount's `sign` is read and does not contradict a printed minus sign, that its `number` has the printed digits, that each printed attribute and its reading in `readings` agree and that the adapter accepts that reading, that the printed unit and `unit` agree, that the citation prints the scale and that the scale and `multiplier` agree. An interpretation issue carries in `detail` the `check` that raised it, when it has a name, and the whole `interpretation` as returned.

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
- `multiplier` says what the scale printed with a number multiplies it by, in any language ("million", "millones" and "milhões" are `1000000`): a power of ten from 10 to 10^12, which the output schema enforces. The scale itself is a printed text, `printed.scale` (`{ "value": "5", "scale": "millones" }`). Code checks that the citation prints the scale as a whole token, in the value's quote or, for a table cell, in the cited column header, and multiplies the number exactly (`parsed.value` and `normalized.value` are 5000000). A scale in a caption is confirmed when the value cites, as text, the passage from the caption to the value; code then checks that the passage prints the number, not which row it is in. A scale that the citation does not print (`interpretation_unsupported`, check `scale_not_in_quote`), a scale without a multiplier or a multiplier without a scale (`interpretation_flagged`) leaves the value inconclusive, for a second reading. A misplaced scale does not stop an observation whose statement or kind of amount the field rejects from being `excluded`. Accepted until the second reading (PR 3): when the model reports no scale, the value is taken as printed, so "Población: 5 millones." verifies 5 and 1.25 under the header "Scope 1 tCO2e (thousands)" verifies 1.25 t; the second, independent reading is what catches a scale the model left out. Accepted too: like a unit, a scale may belong to another amount of the same quote, so "5 distritos y 3 millones" with the value 5 and the scale "millones" verifies 5000000. And a scale can be counted twice: 1,200 under "Emissions (thousand tonnes CO2e)", with the scale "thousand" and the unit read as `kt_CO2e`, is stored 1000 times too large.
- Whether a second reading agreed is recorded per claim in `assessment`, not here (see [Assessment](#4-assessment)).

#### The requested year

A GHGI request names one inventory year in `context.reportingYear`. No code selects that year in PR 1:

- The core returns every reported value with the year the page prints for it. A table with the columns 2020 and 2022 gives the values of both years.
- The reading `reporting` means that the printed year is the period the value itself covers. It does not mean the year the request asks for: a 2020 value in a request for 2022 is read `reporting` and its year is `verified`.
- The adapter declares a schema for `context.reportingYear`, but no code applies it yet, and the year reaches neither the prompt nor a check.
- The GHGI adapter will select the requested year as a model reading, once the live method sends the context to the prompt (PR 3). The regression case with a table of several years moves there with it. Code will not compare the printed year with the requested one: "FY22" and "2021/22" need reading.
- Until then nobody may treat a result as filtered by year. The total check does not mix years: it skips a total whose components print another year.

### Acceptance

Set by the adapter from the field's rules (for example, which `statement` and `quantity` values it accepts):

- `accepted`: the observation meets the field's requirements.
- `rejected`: it clearly violates one. The observation keeps its value, interpretation and evidence.
- `undetermined`: not enough information to decide (for example an `unclear` reading, or two models that disagree).

A rejected observation is excluded from the field's values. It does not need a person.

### Review (derived)

Every issue has a `kind`:

- `human_judgment`: a person must decide, because no further reading can settle it (for example two independent models that still disagree on an important value). `unsupported_unit` for a printed unit also asks a person today: the model reads the unit as one the field does not list, so the field has no rule that converts the amount. Whether a second reading looks first is decided in PR 3.
- `processing`: a second reading should look (for example a field not searched, a table cell that needs a visual check, a `componentOf` that points at no other observation, a claim that its citation does not print, a missing unit, or any issue of an observation that failed: the first reading may have been wrong about a value the document holds). Most issues should be of this kind: the system resolves them before anyone is asked.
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

## Provenance

**Status:** Proposed in the PR #3527 review. Decide before PR 2 stores results.

**In short:** every extracted value should say which text or image it was read from, and whether we checked it only against that text or also against the real document.

### Why

Today a value can be read from the PDF's own text, from OCR, from an OCR that a model corrected ([PR #3539](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3539)) or from a page image. The result does not say which one. That hides mistakes like this one:

| Stage           | Value |
| --------------- | ----- |
| Original PDF    | 1,200 |
| OCR             | 1,800 |
| Corrected OCR   | 1,700 |
| Extracted value | 1,700 |

The value matches the corrected OCR, so today it is `verified`. But the document says 1,200.

### What we add

| Addition         | Where      | What it says                                            | Who fills it |
| ---------------- | ---------- | ------------------------------------------------------- | ------------ |
| Source artifacts | run        | the texts and images the run gave to a model            | the method   |
| `sourceArtifact` | evidence   | which of those the evidence was read from               | the method   |
| Two checks       | each claim | checked against that artifact, and against the document | code         |
| `assessment`     | each claim | whether a second reading agreed                         | code (PR 3)  |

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

A run lists each text or image it gave to a model, once:

```json
"sourceArtifacts": [
  { "id": "p14-ocr", "type": "ocr", "page": 14 },
  { "id": "p14-ocr-fixed", "type": "ocr_corrected", "page": 14, "derivedFrom": "p14-ocr" }
]
```

- `type`: `native_text` (the PDF's own text), `ocr`, `ocr_corrected` or `page_image`.
- `derivedFrom`: the artifact a corrected text came from. So we keep both the original and the corrected OCR.
- Each artifact also records its `producer` (tool and version), a `contentHash` and, from PR 2, a `storageRef` to the stored file.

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

- Code checks the quote against that artifact only.
- Optional: `locator.boundingBox`, where the value is on the page (`[x0, y0, x1, y1]`, from 0 to 1). Only a method that looks at the page image can give it. It helps a person find the value.

### 3. Two checks per claim

```mermaid
flowchart LR
  V[Claim] --> A[Check 1<br/>the text the model read<br/>sourceArtifact]
  A --> D[Check 2<br/>the original document<br/>originalDocument]
```

- **Check 1, `sourceArtifact`:** what PR 1 already does.
- **Check 2, `originalDocument`:** does the real document say the same?

| Text the model read  | Check 2 today          | Check 2 after PR 3                  |
| -------------------- | ---------------------- | ----------------------------------- |
| PDF text             | same result as check 1 | same result as check 1              |
| Page image           | same result as check 1 | same result as check 1              |
| OCR or corrected OCR | `not_checked`          | a second model reads the page image |

`not_checked` is not a failure. It says honestly what was not checked yet.

If the cited artifact cannot be loaded, the claim is `inconclusive` with the issue `source_artifact_unavailable` (kind `processing`). That is a technical problem, not a problem with the document.

### 4. Assessment

```json
"assessment": { "method": "independent_model", "outcome": "disagreed" }
```

- `method`: `single_model` (today), `independent_model` (PR 3) or `human`.
- `outcome`: `agreed`, `disagreed`, `inconclusive` or `not_assessed`.
- It is kept per claim, because two models can agree on the amount and disagree on the scope.
- The second model gets the page image and the headers and labels it needs, but not the first model's answer.

### Examples

| Case                                      | Check 1                                        | Check 2       | Assessment                        |
| ----------------------------------------- | ---------------------------------------------- | ------------- | --------------------------------- |
| Value read from the PDF's own text        | `verified`                                     | `verified`    | `single_model`, not assessed      |
| 1,700 from the corrected OCR, before PR 3 | `verified`                                     | `not_checked` | `single_model`, not assessed      |
| Same value after PR 3 (image says 1,200)  | `verified`                                     | `failed`      | `independent_model`, `disagreed`  |
| Two models: same amount, different scope  | `verified`                                     | `verified`    | value `agreed`, scope `disagreed` |
| Corrected OCR file missing from storage   | `inconclusive` (`source_artifact_unavailable`) | `not_checked` | not assessed                      |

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

| Case                                                        | Coverage       | Extraction           | Verification              | Interpretation                              | Acceptance     | reviewRequired                    |
| ----------------------------------------------------------- | -------------- | -------------------- | ------------------------- | ------------------------------------------- | -------------- | --------------------------------- |
| 20 of 100 pages searched, 10 values, all check out          | `partial`      | `found`              | 10 `verified`             | affirmed, absolute                          | 10 `accepted`  | false (`processingRequired` true) |
| "12 tCO₂e for each resident" in an absolute emissions field | `complete`     | `found`              | value and unit `verified` | affirmed, `per_unit`                        | `rejected`     | false                             |
| "Emissions were NOT 1200 tCO₂e"                             | `complete`     | `found`              | value `verified`          | `negated`                                   | `rejected`     | false                             |
| Optional field, whole document searched, nothing found      | `complete`     | `not_found_in_scope` | none                      | none                                        | none           | false                             |
| No observations, field never searched                       | `not_searched` | `undetermined`       | none                      | none                                        | none           | false (`processingRequired` true) |
| Two models disagree on whether a value is per capita        | `complete`     | `found`              | `verified`                | assessment `independent_model`, `disagreed` | `undetermined` | true                              |
| Value in a table cell that needs visual review              | `complete`     | `found`              | `inconclusive`            | affirmed, absolute                          | `accepted`     | false (`processingRequired` true) |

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
| `interpretation.statement` (3 values), `quantity` (single value or null) | in code: `unclear` added, `quantity` a set or null, `sign`, `number`, `readings`, `unit` and `multiplier` (with `printed.scale`) added in PR 1; PR 2/3: `assessment`                                                                                       |
| `interpretation_flagged` issue, `acceptedQuantities`                     | PR 1: a definite reading the field does not accept makes every issue of the observation `excluded`, unless code found the reading unsupported or the observation failed; an uncertain one is `processing`; PR 2/3: the adapter acceptance rule replaces it |
| evidence `kind` `text` or `table`                                        | unchanged, plus `sourceArtifact` (an id in the run's `sourceArtifacts`) and an optional `locator.boundingBox`, still proposed                                                                                                                              |
| `FieldOutcome` per claim                                                 | becomes `sourceArtifact`; `originalDocument` and `assessment` added beside it, still proposed                                                                                                                                                              |
| `interpretation.assessment` `single_model` or `independent`              | moved to `assessment` per claim, with `method` and `outcome`, still proposed                                                                                                                                                                               |
| `Issue`                                                                  | `kind` is in PR 1, decided by `issueKind` in `pipeline.ts` (the rule is under Rollout)                                                                                                                                                                     |
| `JobStatus`                                                              | unchanged                                                                                                                                                                                                                                                  |

## Rollout

- PR 1 keeps contract version "1" and already has three pieces of this contract: the status name `inconclusive`, the `kind` of every issue, and the derived `reviewRequired` and `processingRequired`. Its empty-result rule (`qualityStatus` is `inconclusive` with no observations) is a stopgap until the rest lands.
- In PR 1 code decides the kind by three rules. (1) A reading that is definite and that the field does not accept (negated, conditional, or a kind of amount the field does not report) leaves the observation out: all its issues are `excluded`, except one that needs a person under rule 2. This does not apply when code found the reading unsupported (`interpretation_unsupported`: the words the model cites are not in the quote; a misplaced scale, check `scale_not_in_quote`, does not count here), or when the observation ended `failed` (for example `quote_not_on_page`: a quote that adds "for each resident" to the page's "1200 tCO2e" stays `processing`). (2) `unsupported_unit` for a printed unit is `human_judgment`. The model's unit reading raises it, not a word list in code: the value and the unit are verified as printed, and the model reads the unit as one the field does not list (`other`, or another field's unit). A person is asked because the field has no rule that converts the amount. The model may also have misread a unit the field does list; whether a second reading looks first is decided in PR 3. (3) Everything else is `processing`, including a missing unit, an uncertain reading and every issue of an observation that ended `failed` (`number_not_in_quote`, `quote_not_on_page`): the first reading may have been wrong about a value the document holds.
- The second, independent reading that resolves `processing` issues lands in PR 3, with `assessment`. Until then a `processing` issue stays open and nobody is asked to review it. A `verified` claim raises no issue, even when the model tied it to the wrong value, so that reading also has to cover a sample of the `verified` observations, or all of them (see [Verification](#verification)).
- The interpretation changes (`unclear`, the `quantity` set, `sign`, `number`, `readings`, `unit` and `multiplier`) land in PR 1.
- The first step of PR 2, before anything is persisted, implements the rest of this contract: the coverage and extraction split, `not_checked` and `not_applicable`, acceptance and `summary`.
- Provenance and the two verification levels also land in that first step of PR 2, before storage: the current methods list `native_text` and `ocr` artifacts and cite them, and `originalDocument` is `same_artifact` for native text and `not_checked` for OCR. PR 2 stores the artifacts and fills `storageRef`. PR 3 adds `page_image`, `boundingBox`, the independent reading that fills `originalDocument`, and `assessment`.
- Nothing is stored yet, so no data migration is needed.
