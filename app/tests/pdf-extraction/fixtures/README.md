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
  `Scope1 850.2` (no punctuation between the label and the number). All four
  values verify with their units.
- `printed.year` is `null` on every row: the year is only in the "Inventory
  Year 2022" heading, not in any row. All four observations are `verified` with
  the saved response and raise no issue: each row prints its scope and its row
  label. The unresolved-scope variant has exactly one `ghgi.scope_unresolved`
  issue (Commercial), next to the verifier's `interpretation_flagged` on the same
  scope, and only that observation is `inconclusive`.
- Every observation's `interpretation` is `affirmed`, quantity `["absolute"]`,
  sign `"positive"`, its printed value as `number`, `readings` with year `null`
  (no row prints a year) and scope `"1"` (Commercial's is `"unclear"` in the
  unresolved variant), unit `"t_CO2e"`, with a short reason and
  `reasonQuote: null`, so the interpretation check flags no row but the
  unresolved one.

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
attribute `category`, with four options, which only this adapter knows. The
adapter splits the structured CRVA value `A2.1b` (`{ name, description }`) into
the text fields `A2.1b.name` and `A2.1b.description` of the group `A2.1b`. Its
file also exports `assembleGroups`, which rebuilds the items by each
observation's `group` index as a CRVA adapter would.
Which parts belong to one item is the model's reading: the core verifies each
part by its own citation and does not check the pairing.
Its page sentences are the Riverton ones of the CRVA mock.

`memory-artifact-store.ts` is an `ArtifactStore` in memory, used instead of
S3. It encodes, hashes and checks objects as the S3 store does, so a missing,
changed or non-JSON object is `result_unavailable`; `replaceBytes` changes a
stored object to test that, and `keys` and `bytesOf` show what it holds.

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
CO2e)"), with `cell` naming the cited cell of a one-row table. Each year-subject
family (`EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT`) also
has an `other_year` negative: the year is printed once, in the amount's
sentence, but belongs to another subject (a plan approved, targets set, a plan
adopted), so a careful reader reads the year as `other` and the observation is
`not_verified`. The sentence is the page and the cited quote. Each case has:

- `id`, `rule`, `lang`, `pageText` and a `candidate` without its
  `interpretation` (the reading is what a run supplies).
- `expectedInterpretation`: `statement`, `quantity` set, `sign`, `number` (`"1.2"`
  for the "1,2" of a Portuguese or Spanish sentence), `readings`,
  `unit` and `multiplier` a careful reader gives (`readings.scope` is `"1"` for
  "Scope 1", "Escopo 1" and "Alcance 1"; `unit` is `"t_CO2e"` for "tCO2e" and
  "tonnes CO2e"; the `population` cases read only the year and have no `unit`).
- `expectedObservation`: `verified` or `not_verified`, the outcome the
  observation should have given that reading. `expectedValue`, on the `SCALE`
  cases, is the amount it yields (`normalized.value`, else `parsed.value`): a
  verified observation with another amount scores as `wrong_value`, counted
  as wrongly accepted. The test runs every case through
  the pipeline with `expectedInterpretation` and asserts it, so a model's score
  measures the model, not the code.
- `regexBaseline`: what the removed rules gave, recorded at `d9f186dee`: the
  `current` outcome of the field the rule decided and the observation's status
  and issue codes, with the names they had then. `null` for the examples added
  with the interpretation, which those rules cannot be re-run on.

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
| `QUANTITY_SET`                                                   | "10-15 tCO2e" read as `["absolute"]`         | wronglyAccepted | 1                  |
| `NEGATION`                                                       | "were NOT 1200" read as `affirmed`           | wronglyAccepted | 1                  |
| `SCALE`                                                          | "million" read as `multiplier: 1000`         | wronglyAccepted | 2                  |

The dash range ("10-15 tCO2e"), the slash rate and the "did not reach" bound
have no code check. The bound stays `not_verified` under the `NEGATION` wrong
reading only because that patch keeps the careful reading's quantity
`["bound"]`. Read as `affirmed` with `["absolute"]`, "Scope 1 emissions did not
reach 1200 tCO2e." verifies and 1200 t is stored.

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
limit, a range, a share, a rate, a scale, a negative in brackets) and which
number the digits stand for. The shared core knows no domain. On its own it reads
only digits, punctuation, whitespace and markup, by these rules:

- A prose quote is on the page when the normalized page text includes the
  normalized quote (`normalizeForQuoteMatch`: whitespace, OCR `*` marks, soft
  hyphens, ligatures and composed accents; a `*` between two digits is kept). A
  quote with another apostrophe, quote mark, dash or bullet character, or
  without a space the page prints, is `failed` (`quote_not_on_page`).
- A table quote is the cell whose row prints the row label the model gives, in
  any of its cells, and whose column prints the column header it gives, in that
  row or above (`locateCells`). Code compares texts and does not decide which
  rows are headers: a header in the second row, a title row and a label in the
  second column work. A part left `null` stands for the first cell of the row or
  the top cell of the column, and an empty part has to equal that cell. A header
  or a row label cited as an item of its own takes a `null` locator. No such cell: the value is `failed` (`quote_not_on_page`), like a text quote that is
  not on the page. More than one: `inconclusive`.
- A value verifies when its quote, or the cited cell of a table, prints it, both
  normalized and with every dash character read as a hyphen-minus. Code has no
  rule about how a number is written, so a part of a number verifies too ("100"
  in "100 000", "1,200" in "-1,200"); the block "accepted results" in
  `pipeline.jest.ts` has one test for each kind, and `two-field-adapter.jest.ts`
  has the one of a scale that belongs to another amount.
- The number the model reads (`interpretation.number`) has to have the digits of
  the printed value, in the same order (`readNumber`). Which mark is the decimal
  mark is the model's reading.
- A claim about a value, its unit or an attribute, verifies when the citation the
  model gave for it is on its page and prints it as a whole token (`printsToken`,
  `verifyClaim`): no letter or digit glued to it, except a digit before a letter
  ("1,200tCO2e"). The citation may be another one than the value's, also on
  another page. Code does not judge whether the claim belongs to the value: the
  block "accepted results of the claim rule" in `verify-evidence.jest.ts` has one
  test for each kind of wrong result, and `crva-like-adapter.jest.ts` has the
  wrongly paired parts.
- What a table citation points to is found by comparing texts (`citedTexts`). The
  quote is compared with every header, row label and other cell of the page's
  tables, and the locator parts it gives have to agree. A header or a row label
  points to itself; another cell points to itself and to the row label and the
  column header its locator names, so one item for the value can also support its unit, scope, year and
  label. "I.1.1" verifies on the row "I.1.1 Residential buildings" (F4), a unit in
  the table's caption when the model cites the caption (D5), and a year over the
  row labels when the model cites that header (C9). A claim that cites the
  value's cell is inconclusive when only another column prints it (H23, H53, D6,
  D11). Which of two printed units applies is the model's reading ("tCO2e /
  ktCO2e", H34; "1,200 kg" under "Scope 1 (tCO2e)" read as tCO2e, D12).
- A scale has no citation of its own: the value's quote or, for a table cell, the
  header of its column has to print it as a whole token. For a scale in a caption
  the prompt asks the value to cite, as text, the passage from the caption to the
  value.
- A text value or a notation is looked for where a number is: in its quote or in
  the cited cell. A text value may be part of a longer word; a notation has to be
  a whole word, and one with a digit in it is inconclusive when its quote is found.
- An attribute with `options` also needs a reading in its `accepted` list.

Everything domain-specific comes from the adapter. `boundary.jest.ts` fails when
a GHGI name appears in the core's code or in the shared prompt.

- `UnitConversion.rules`: its keys are the units the model chooses from in
  `interpretation.unit`, with `other` and `unclear` (`unitReadings`,
  `buildCandidateSchema`). The key exists only when a field has a conversion.
  The prompt text that says what each unit is is the adapter's. A reading the
  field does not list raises `unsupported_unit` once the value and unit claims
  are both verified, in a table too (audit case H49).
- `ExtractionAdapter.attributes`: the context of a value, named by the adapter.
  With `options`, the model says in `interpretation.readings.<id>` which one the
  printed text is, or `unclear`; `accepted` lists the ones under which the
  attribute verifies. The prompt text that teaches them is the adapter's.
- A scale, share, rate, limit or range, in words or symbols, is the model's to
  report: a scale in `printed.scale` ("millones" of "5 millones") with what it
  is worth in `interpretation.multiplier` (a power of ten from 10 to 10^12,
  which the schema enforces), the others in `quantity`, whose kinds the field
  accepts or not (`accepts.quantities`). Code checks only that the citation
  prints the model's scale string: the value's quote or, for a table cell, the
  cited column header. Whether that text scales the value is the model's reading
  (H36, H46). Then it multiplies the number exactly. A scale without a
  multiplier, a multiplier without a scale or a scale printed elsewhere leaves
  the value inconclusive. Accepted until the second reading (PR 3): a scale
  counted twice, as a multiplier and in the unit reading, verifies (D10); a
  range, limit, share or rate the model reads as absolute verifies; and a scale
  it leaves out goes unnoticed, so "Población: 5 millones." with no scale
  verifies 5, and 1.25 under "Scope 1 tCO2e (thousands)" or "Scope 1 (thousand
  tCO2e)" with no scale verifies 1.25 t. The
  regression examples are in `two-field-adapter.jest.ts` (English, Spanish,
  Portuguese), `pipeline.jest.ts` (emissions) and the `SCALE` evaluation cases.

The GHGI adapter supplies:

- `adapters/ghgi-inventory/adapter.ts`: the attributes `scope`, `year`,
  `rowLabel` and `reference`; the first two have options.
- `adapters/ghgi-inventory/notation.ts`: `SCOPE_OPTIONS` (`1`, `2`, `3`,
  `combined`) and `SINGLE_SCOPES` (`1`, `2`, `3`), the accepted ones.
- `adapters/ghgi-inventory/prompt.md`: how to read the scope and the year
  (`interpretation.readings`) and `interpretation.unit` (which printed forms are
  each listed unit), and to quote the shortest passage that stands on its own, one
  per amount.
- `adapters/ghgi-inventory/units.ts`: the listed units (`t_CO2e`, `kg_CO2e`,
  `kt_CO2e`, `Mt_CO2e`) with their conversion rules. It holds no unit word.
- `adapters/ghgi-inventory/checks.ts`: its checks raise `ghgi.scope_unresolved`,
  `ghgi.unknown_reference` and `ghgi.total_mismatch`. `checkScopeResolved` reads
  `interpretation.readings.scope`, not the printed text.

`interpretations.ts` holds the interpretations test candidates use when the
test is not about the interpretation: an affirmed absolute Scope 1 amount with
no printed year, the same with the year read as `reporting` for an amount that
prints its year, and the same with quantity, sign, number and unit `null` for
text values and notations. The two amounts leave out `number`, which the test
helpers fill with `numberReading` of the printed value (its digits, with its
decimal mark as a point). They read the sign `positive`; `signReading` gives
test helpers `negative` for a value printed with a minus sign.
None of them reads a scale (`multiplier: null`).
`forTwoFields` gives the same reading for the two-field test adapter, which reads
only the year and no unit, and `TEXT_ONLY` is the reading of a plain text for the
CRVA-like one. `scopeReading` and `unitReading` give test
helpers the scope and the GHGI unit a careful reader gives the printed text;
`unitReading` is `other` for a form it does not list, so a test that prints one
("toneladas de CO2e") passes its own reading.
