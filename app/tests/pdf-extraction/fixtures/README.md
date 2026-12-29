# PDF extraction fixtures

All fixtures describe `app/tests/fixtures/path-c-sample-inventory.pdf`
(sha256 `1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366`,
one page, four prose rows for 2022: Residential buildings 1200.5, Commercial
buildings 850.2, On-road 3400.0, Solid waste disposal 410.8, all Scope1, tCO2e).

**Every file here is synthetic.** They were written by hand on 2026-12-09 from
the PDF's printed text, not captured from a model or from Mistral OCR. No
provider credentials were used and no model was called.

| File                                              | What it is                                                                                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `sample-ocr.json`                                 | Hand-written `MistralOcrResult` (`model: "synthetic"`), one page with a `<!-- page: 1 -->` marker.                            |
| `sample-response.unresolved-scope.synthetic.json` | The saved response below with Commercial's scope reading set to `unclear`, so the GHGI check reports `ghgi.scope_unresolved`. |

The saved response itself lives next to the replay method, at
`src/backend/pdf-extraction/methods/replay/responses/<contentHash>.ghgi.report_rows@1.0.0.json`.
It has `synthetic: true`, `model: null` and zero token usage.

Notes:

- `sample-ocr.json` uses the PDF's printed text verbatim, including
  `Scope1 850.2` (no space or punctuation between the label and the number).
  Characters alone cannot tell 850.2 after "Scope1" from the space-grouped
  "1 850.2", so the value is `inconclusive` (`visual_review_required`) and not
  normalized, and the same holds for `Scope1 410.8`. 1200.5 and 3400.0 still
  verify: four digits after a space never join the digit before it.
- `printed.year` is `null` on every row: the year is only in the "Inventory
  Year 2022" heading, not in any row's quote, and the verifier ties year to the
  value's quote. This keeps the unresolved-scope variant at exactly one
  `ghgi.scope_unresolved` issue (Commercial), next to the verifier's
  `visual_review_required` and `interpretation_flagged` on the same scope. All
  four observations are `inconclusive` with either response: a scope or a row
  label in running text is never proven by code (`visual_review_required` on
  both, kind `processing`).
- Every observation's `interpretation` is `affirmed`, quantity `["absolute"]`,
  sign `"positive"`, `readings` with year `null` (no row prints a year) and scope
  `"1"` (Commercial's is `"unclear"` in the unresolved variant), unit `"t_CO2e"`,
  with a short reason and `reasonQuote: null`, so the interpretation check flags
  no row but the unresolved one.

To replace these with a real capture, run the OCR and the extraction once with
provider credentials, save them under the same names with `synthetic: false`
and the reported model and token usage, then fill `PRICE_TABLE` in `pricing.ts`.

`two-field-adapter.ts` and `two-field-adapter/prompt.md` are not about the PDF:
they define `test.two_fields`, an adapter used only by
`two-field-adapter.jest.ts` and never registered, with a number field
(`population`, no conversion), a text field (`hazard`) and one attribute,
`year`, declared like GHGI's.

`crva-like-adapter.ts` and `crva-like-adapter/prompt.md` define
`test.crva_like`, also test-only and never registered, used by
`crva-like-adapter.jest.ts`. All its fields are text, so its output schema has
no key about amounts. `A1.1` is a plain text; `A1.2a.name` and `A1.2a.year`, a
data source and its year, are the group `A1.2a`; `D1.1a.factor` has the
attribute `category`, with four options, which only this adapter knows. It splits the structured CRVA value `A2.1b`
(`{ name, description }`) into the text fields `A2.1b.name` and
`A2.1b.description` of the group `A2.1b`, and exports `assembleGroups`, which
rebuilds the items by each observation's `group` index as a CRVA adapter would.
The core verifies an item's parts only when they cite the same evidence item
and no other item cites it, so the name and the description of one water body
cite the same sentence, which holds only that body.
Its page sentences are the Riverton ones of the CRVA mock.

## Evaluation cases for the model (`eval/`)

`eval/interpretation-cases.json` holds one-sentence examples, in English,
Portuguese and Spanish, of the statements the word-based rules used to read
(`RATE`, `LIMIT_PREFIX`, `EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`,
`REPORTING_SUBJECT`, `PUBLICATION_YEAR`; removed in Task 7P), plus three
families the rules never covered: Piotr's per-resident amount ("12 tCO2e for
each resident", rule `RATE`), his negations ("were NOT 1200 tCO2e", "did not
reach", rule `NEGATION`) and Mirco's "approximately 10-15 tCO2e per resident"
(rule `QUANTITY_SET`: approximate, range and per_unit at once), and Mirco's
printed scales (rule `SCALE`): "Population: 5 million." and its Portuguese and
Spanish forms, on the two-field test adapter's `population`, and a GHGI cell
under a column header that prints the scale ("Scope 1 (million tonnes
CO2e)"), with `cell` naming the cited cell of a one-row table. Each year-subject family (`EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT`) also has an `other_year` negative: the year is printed once, in the amount's sentence, but belongs to another subject (a plan approved, targets set, a plan adopted), so a careful reader reads the year as `other` and the observation is `not_verified`. The sentence is
the page and the cited quote. Each case has:

- `id`, `rule`, `lang`, `pageText` and a `candidate` without its
  `interpretation` (the reading is what a run supplies).
- `expectedInterpretation`: `statement`, `quantity` set, `sign`, `readings`,
  `unit` and `multiplier` a careful reader gives (`readings.scope` is `"1"` for
  "Scope 1", "Escopo 1" and "Alcance 1"; `unit` is `"t_CO2e"` for "tCO2e" and
  "tonnes CO2e"; the `population` cases read only the year and have no `unit`).
- `expectedObservation`: `verified` or `not_verified`, the outcome the
  observation should have given that reading, a scope or a year in running text
  aside: code leaves those `inconclusive` under any reading, so the scoring
  helper does not count that open claim. `expectedValue`, on the `SCALE`
  cases, is the amount it yields (`normalized.value`, else `parsed.value`): a
  verified observation with another amount scores as `wrong_value`, counted
  as wrongly accepted. The test runs every case through
  the pipeline with `expectedInterpretation` and asserts it, so a model's score
  measures the model, not the code.
- `regexBaseline`: what the removed rules gave, recorded at `d9f186dee`: the
  `current` outcome of the field the rule decided and the observation's status
  and issue codes, with the names they had then. `null` for the examples added with the interpretation, which
  those rules cannot be re-run on.

The earlier `expected`, `current`, `observation`, `gap`, `decidedBy` and
`incidental` fields are gone. `current`, `observation` and `gap` recorded the
verifier with a fixed `["absolute"]` reading, so they described the test
input, not the code; `decidedBy` and `incidental` named the guard behind them;
`expected` named a field outcome that `expectedObservation` already implies
(`current` survives only inside `regexBaseline`).

### Scoring a model run

`tests/pdf-extraction/interpretation-scoring.ts` is test support and never
calls a model. `scoreInterpretations(readings)` takes `{ [caseId]:
Interpretation }` from any run (parse the saved responses into that map; an
unknown id throws, a case without a reading is `unscored`) and returns, per
language, `cases`, `wronglyAccepted` (verified where `expectedObservation` is
`not_verified`, or verified with another amount than `expectedValue`: the
dangerous kind), `wronglyRejected` and the same two counts
for the `regexBaseline` on the cases that have one. A baseline row counts as
accepted when the field its rule decided was `verified`.

The evaluation runs the shipped GHGI adapter (the two-field test adapter for
`population`), `checkScopeResolved` included:
the check takes the scope from `interpretation.readings.scope`, so a Portuguese
"Escopo 1" or Spanish "Alcance 1" row read as `"1"` verifies like an English
one. The baseline is field-level (the rule's field was `verified`; the pt/es
rows were `inconclusive` through `scope_unresolved` anyway, since the old
check only knew "Scope 1-3") and the model score is observation-level, so
comparing them is approximate.

`interpretation-eval.jest.ts` pins, for PR 1 (no live model runs; those are
PR 3): the careful readings give their expected observations and score 0 wrong
in every language; the removed rules score 0/1 (en), 7/6 (pt) and 7/6 (es)
wrongly accepted/rejected; and the recorded wrong readings per rule
(`eval/wrong-readings.ts`) are counted as the helper's `wronglyAccepted` or
`wronglyRejected` they should be, per language:

| Rule                                                             | Wrong reading                                | Counted as      | Cases per language |
| ---------------------------------------------------------------- | -------------------------------------------- | --------------- | ------------------ |
| `RATE`                                                           | per-capita read as `["absolute"]`            | wronglyAccepted | 4                  |
| `LIMIT_PREFIX`                                                   | "about", "less than" read as `["absolute"]`  | wronglyAccepted | 5                  |
| `PUBLICATION_YEAR`                                               | "published in 2023" read as `reporting`      | wronglyAccepted | 2                  |
| `EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT` | the `other_year` year read as `reporting`    | wronglyAccepted | 1 each             |
| the same three                                                   | the reporting year read as `unclear`/`other` | wronglyRejected | 2 each             |
| `NEGATION`                                                       | "were NOT 1200" read as `affirmed`           | wronglyAccepted | 1                  |
| `SCALE`                                                          | "million" read as `multiplier: 1000`         | wronglyAccepted | 2                  |

The dash range ("10-15 tCO2e") is `not_verified` under any reading, because the
unit does not follow its first amount. The slash rate has no code check. Nor
has the "did not reach" bound: it stays
`not_verified` under the `NEGATION` wrong reading only because that patch keeps
the careful reading's quantity `["bound"]`. Read as `affirmed` with
`["absolute"]`, the value and the unit of "Scope 1 emissions did not reach 1200
tCO2e." verify; the observation is `inconclusive` only through its scope, which
the scoring helper does not count.

How the interpretation replaces the removed rules: a careful reading includes
`per_unit`, `range`, `approximate` or `bound` where the rule saw "per" or a
limit word, `negated` for a denial, and `readings.year` `other` or `unclear` for
a year that is not the reporting period; each leaves the value or the year
inconclusive. The same holds for the symbols: `<`, `≤` or `~` before the amount,
a slash or a negative exponent after the unit and a dash between two amounts
have no code check either.

### Notation the verifier reads

Regex in the verifier reads no word of any language: what words mean is the
model's interpretation, and so is what the symbols around a number mean (a
limit, a range, a share, a rate, a scale, a negative in brackets). The shared
core knows no domain. On its own it reads only digits, punctuation, whitespace
and markup, by these rules:

- A prose quote is on the page when the normalized page text includes the
  normalized quote (`normalizeForQuoteMatch`: whitespace, OCR `*` marks, soft
  hyphens, ligatures and composed accents; a `*` between two digits is kept). A
  quote with another apostrophe, quote mark, dash or bullet character, or
  without a space the page prints, is `failed` (`quote_not_on_page`).
- A value verifies only when the edges of its number are certain from
  characters alone. It is inconclusive next to whitespace on the same line that
  may group three digits ("1 850", "Scope 1 850.2", also two spaces or a tab),
  glued to a letter as part of a name ("S10 500"; "CO2 850" and "I.1 125,000"
  may be "2 850" and "1 125,000"), when OCR marks split the number
  ("1,**200**"), or when its sign is a dash after a letter or digit
  ("Scope 1-850" claimed as "-850"). Every dash character (the hyphen-minus,
  the minus sign U+2212 and U+2010 to U+2015) is a sign only when no letter or
  digit stands right before it; otherwise the number is read without it
  ("Scope 1-850" prints 850). One exception: after a letter "e" that follows a
  digit ("CO2e-1.25"), a hyphen-minus or U+2212 is read as part of an exponent,
  so the number after it is not read on its own (audit case B15). In a table, a
  value that fills the cited cell has certain edges.
- In a table, the header of the value's own column gives the unit only to a cell
  that prints nothing after the value, not even a scale: the claim then has to
  be a whole token of that header, whatever else it prints ("tCO2e / ktCO2e",
  audit case H34). A cell's own unit verifies when the cell prints exactly the
  claim right after the value and the model's printed scale and the unit claim
  cites the value's own cell, whatever its header prints (H44). Any other cell
  ("1,200 kg", "1,200 (tCO2e)", "1.2 thousand") leaves the unit inconclusive
  (D12), and so does a unit that only the row-label column's header prints (D11).
- In a table, an attribute, whichever it is, verifies in one of two cells, which
  its evidence has to cite: the label cell of the value's row, when it equals
  the whole cell, or the header of the value's own column, when that prints it as
  a whole token, whatever else it prints ("Scope 1 + 2", audit case H33) and
  whatever the shape of a year ("FY2022", C8). "Residential buildings" or "I.1.1"
  on the row "I.1.1 Residential buildings", and "Residential" on the row "1.
  Residential", are inconclusive (F4). So is an attribute that another column's
  header prints: the model may have taken it from the wrong column (H23, H53), or
  it may be right, as a year or a scope printed over the row labels (C9, C11). In
  running text an attribute is always inconclusive: code cannot tell which value
  it belongs to. An attribute with `options` also needs a reading in its
  `accepted` list.

Everything domain-specific comes from the adapter. `boundary.jest.ts` fails when
a GHGI name appears in the core's code or in the shared prompt.

- `UnitConversion.rules`: its keys are the units the model chooses from in
  `interpretation.unit`, with `other` and `unclear` (`unitReadings`,
  `buildCandidateSchema`). The key exists only when a field has a
  conversion. The prompt text that says what each
  unit is is the adapter's. A reading the field does not list raises
  `unsupported_unit` once the value and unit claims are both verified, in a
  table too (audit case H49).
- `ExtractionAdapter.attributes`: the context of a value, named by the adapter.
  With `options`, the model says in `interpretation.readings.<id>` which one the
  printed text is, or `unclear`; `accepted` lists the ones under which the
  attribute verifies. The prompt text that teaches them is the adapter's.
- A scale, share, rate, limit or range, in words or symbols, is the model's to
  report: a scale in `printed.scale` ("millones" of "5 millones") with what it
  is worth in `interpretation.multiplier` (a power of ten from 10 to 10^12,
  which the schema enforces), the others in `quantity`, whose kinds the field
  accepts or not (`acceptedQuantities`). Code checks only that the model's
  scale string is printed right after the amount in the quote, with only
  whitespace between and no letter or digit glued after it, or, for a table
  cell, as a whole token anywhere in the cited column header. Whether a header
  text is a scale of the column is the model's reading (H36, H46). Then it
  multiplies the parsed value exactly. A scale without a multiplier, a
  multiplier without a scale, a scale printed elsewhere ("5 distritos y 3
  millones", "tCO2e (millions)") or a scale that is also a whole token inside
  the model's own unit text ("thousand" with "thousand tonnes CO2e") leaves the
  value inconclusive. A unit verifies after the model's own scale, in prose
  ("1,2 millones tCO2e"), in a cell and in a column header ("million tonnes
  CO2e"). Accepted until the second reading (PR 3): a range, limit, share or
  rate the model reads as absolute verifies, and a scale it leaves out goes
  unnoticed, so "Población: 5 millones." with no scale verifies 5, and 1.25
  under "Scope 1 tCO2e (thousands)" or "Scope 1 (thousand tCO2e)" with no scale
  verifies 1.25 t. The regression examples are in `two-field-adapter.jest.ts`
  (English, Spanish, Portuguese), `pipeline.jest.ts` (emissions) and the
  `SCALE` evaluation cases.

The GHGI adapter supplies:

- `adapters/ghgi-inventory/adapter.ts`: the attributes `scope`, `year`,
  `rowLabel` and `reference`; the first two have options.
- `adapters/ghgi-inventory/notation.ts`: `SCOPE_OPTIONS` (`1`, `2`, `3`,
  `combined`) and `SINGLE_SCOPES` (`1`, `2`, `3`), the accepted ones.
- `adapters/ghgi-inventory/prompt.md`: how to read the scope and the year
  (`interpretation.readings`) and `interpretation.unit` (which printed forms are
  each listed unit).
- `adapters/ghgi-inventory/units.ts`: the listed units (`t_CO2e`, `kg_CO2e`,
  `kt_CO2e`, `Mt_CO2e`) with their conversion rules. It holds no unit word.
- `adapters/ghgi-inventory/checks.ts`: its checks raise `ghgi.scope_unresolved`,
  `ghgi.unknown_reference` and `ghgi.total_mismatch`. `checkScopeResolved` reads
  `interpretation.readings.scope`, not the printed text.

`interpretations.ts` holds the interpretations test candidates use when the
test is not about the interpretation: an affirmed absolute Scope 1 amount with
no printed year, the same with the year read as `reporting` for an amount that
prints its year, and the same with quantity, sign and unit `null` for text values and
notations. They read the sign `positive`; `signReading` gives test helpers
`negative` for a value printed with a minus sign.
None of them reads a scale (`multiplier: null`).
`forTwoFields` gives the same reading for the two-field test adapter, which reads
only the year and no unit, and `TEXT_ONLY` is the reading of a plain text for the
CRVA-like one. `scopeReading` and `unitReading` give test
helpers the scope and the GHGI unit a careful reader gives the printed text;
`unitReading` is `other` for a form it does not list, so a test that prints one
("toneladas de CO2e") passes its own reading.
