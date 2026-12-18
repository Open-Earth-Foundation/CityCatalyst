# PDF extraction fixtures

All fixtures describe `app/tests/fixtures/path-c-sample-inventory.pdf`
(sha256 `1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366`,
one page, four prose rows for 2022: Residential buildings 1200.5, Commercial
buildings 850.2, On-road 3400.0, Solid waste disposal 410.8, all Scope1, tCO2e).

**Every file here is synthetic.** They were written by hand on 2026-12-09 from
the PDF's printed text, not captured from a model or from Mistral OCR. No
provider credentials were used and no model was called.

| File                                              | What it is                                                                                                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sample-ocr.json`                                 | Hand-written `MistralOcrResult` (`model: "synthetic"`), one page with a `<!-- page: 1 -->` marker.                                                                |
| `sample-response.unresolved-scope.synthetic.json` | The saved response below with Commercial's `printed.scope` set to `null` and its `claimEvidence.scope` set to `null`, so verification reports `scope_unresolved`. |

The saved response itself lives next to the replay method, at
`src/backend/pdf-extraction/methods/replay/responses/<contentHash>.ghgi.report_rows@1.0.0.json`.
It has `synthetic: true`, `model: null` and zero token usage.

Notes:

- `sample-ocr.json` uses the PDF's printed text verbatim, including
  `Scope1 850.2` (no space or punctuation between the label and the number).
- `printed.year` is `null` on every row: the year is only in the "Inventory
  Year 2022" heading, not in any row's quote, and the verifier ties year to the
  value's quote. This keeps the unresolved-scope variant at exactly one
  `scope_unresolved` issue (Commercial). All four observations are
  `inconclusive` with either response: a row label in running text is never
  proven by code (`visual_review_required` on `rowLabel`, kind `processing`).
- Every observation's `interpretation` is `affirmed`, quantity `["absolute"]`,
  period `null` (no row prints a year), with a short reason and
  `reasonQuote: null`, so the interpretation check flags no row.

To replace these with a real capture, run the OCR and the extraction once with
provider credentials, save them under the same names with `synthetic: false`
and the reported model and token usage, then fill `PRICE_TABLE` in `pricing.ts`.

`two-field-adapter.ts` and `two-field-adapter/prompt.md` are not about the PDF:
they define `test.two_fields`, an adapter used only by
`two-field-adapter.jest.ts` and never registered, with a number field
(`population`, no conversion) and a text field (`hazard`).

`crva-like-adapter.ts` and `crva-like-adapter/prompt.md` define
`test.crva_like`, also test-only and never registered, used by
`crva-like-adapter.jest.ts`. It splits the structured CRVA value `A2.1b`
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
(rule `QUANTITY_SET`: approximate, range and per_unit at once). Each year-subject family (`EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT`) also has an `other_year` negative: the year is printed once, in the amount's clause, but belongs to another subject (a plan approved, targets set, a plan adopted), so a careful reader gives `period: "other"` and the observation is `not_verified`. The sentence is
the page and the cited quote. Each case has:

- `id`, `rule`, `lang`, `pageText` and a GHGI `candidate` without its
  `interpretation` (the reading is what a run supplies).
- `expectedInterpretation`: `statement`, `quantity` set and `period` a careful
  reader gives.
- `expectedObservation`: `verified` or `not_verified`, the outcome the
  observation should have given that reading. The test runs every case through
  the pipeline with `expectedInterpretation` and asserts it, so a model's score
  measures the model, not the code.
- `regexBaseline`: what the removed rules gave, recorded at `d9f186dee`: the
  `current` outcome of the field the rule decided and the observation's status
  and issue codes. `null` for the examples added with the interpretation, which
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
`not_verified`, the dangerous kind), `wronglyRejected` and the same two counts
for the `regexBaseline` on the cases that have one. A baseline row counts as
accepted when the field its rule decided was `verified`.

The evaluation runs GHGI without `checkScopeResolved` (the helper asserts it
removes exactly that one check): the check only knows "Scope 1-3", so every
Portuguese and Spanish row would be `inconclusive` whatever the reading says.
Product consequence: in the shipped pipeline no Portuguese or Spanish "Escopo
1" or "Alcance 1" row can verify, so the "0 wrongly rejected" scores in pt and
es measure the reading only. This is an open decision for Mirco. The baseline
is field-level (the rule's field was `verified`; those pt/es rows were
`inconclusive` through `scope_unresolved` anyway) and the model score is
observation-level, so comparing them is approximate.

`interpretation-eval.jest.ts` pins, for PR 1 (no live model runs; those are
PR 3): the careful readings give their expected observations and score 0 wrong
in every language; the removed rules score 0/1 (en), 7/6 (pt) and 7/6 (es)
wrongly accepted/rejected; and the recorded wrong readings per rule
(`eval/wrong-readings.ts`) are counted as the helper's `wronglyAccepted` or
`wronglyRejected` they should be, per language:

| Rule                                                             | Wrong reading                                | Counted as      | Cases per language |
| ---------------------------------------------------------------- | -------------------------------------------- | --------------- | ------------------ |
| `RATE`                                                           | per-capita read as `["absolute"]`            | wronglyAccepted | 3                  |
| `LIMIT_PREFIX`                                                   | "about", "less than" read as `["absolute"]`  | wronglyAccepted | 5                  |
| `PUBLICATION_YEAR`                                               | "published in 2023" read as `reporting`      | wronglyAccepted | 2 en; 1 pt, 1 es   |
| `EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT` | the `other_year` year read as `reporting`    | wronglyAccepted | 1 each             |
| the same three                                                   | the reporting year read as `unclear`/`other` | wronglyRejected | 2 each             |
| `NEGATION`                                                       | "were NOT 1200" read as `affirmed`           | wronglyAccepted | 1                  |

The slash rate and the dash range have another code check, so they are
`not_verified` under any reading. The "did not reach" bound has none: it stays
`not_verified` under the `NEGATION` wrong reading only because that patch keeps
the careful reading's quantity `["bound"]`; read as `affirmed` with
`["absolute"]`, "Scope 1 emissions did not reach 1200 tCO2e." verifies.
The Portuguese and Spanish "published after" sentences print a comma between
the amount and the year ("1.234.567 tCO2e, segundo o relatório publicado em
2023"); the same-clause check leaves a year after such a comma inconclusive under
any reading, so only "published before" counts there. The English sentence has
no comma.

How the interpretation replaces the removed rules: a careful reading includes
`per_unit`, `range`, `approximate` or `bound` where the rule saw "per" or a
limit word, `negated` for a denial, and `period` `other` or `unclear` for a
year that is not the reporting period; each leaves the value or the year
inconclusive. The `LIMIT_PREFIX` symbols (`<`, `>`, `≤`, `≥`, `~`, `≈`, `&lt;`), the
`RATE` slash, exponent and multiplication-dot forms and the dash range joins
remain code checks with their own tests.

### English vocabulary kept on purpose

The code still reads these words or symbols:

- `verify-evidence.ts`: `GAS_FORMULA_PREFIX` (CO/CH/N/SF/NF); `isLabelToken`
  (scope label `scope`); `SECTION` (roman section numerals I to VII, used by
  `SECTION_PREFIX`, `REFERENCE_SHAPED` and `LABEL_NUMBER`);
  `SPACED_SCOPE_LABEL`;
  `DIRECT_EMISSIONS_UNIT` (CO2e/CO2eq/equivalents); `CO2E`; `BORROWING_HEADER`,
  which includes the word "total"; `MULTIPLIER` (thousand(s), million(s),
  billion(s), k, Gg, Mg); `SCALED` ("in" before a multiplier); `PERCENT` and
  `PERCENT_AFTER` ("per cent", "percent(age)"); `AMOUNT_UNIT` (CO2e after
  digits); `COMBINED_SCOPE` (`scope` with `and`/`to` between scope digits).
- `adapters/ghgi-inventory/units.ts`: the kg/t/kt/Mt symbols, the
  tonne/kilogram/kilotonne/megatonne/"million tonnes" words and the CO2e
  suffix pattern.
- `adapters/ghgi-inventory/checks.ts`: `SCOPE` (`scope` followed by 1-3).

`interpretations.ts` holds the interpretations test candidates use when the
test is not about the interpretation: an affirmed absolute amount with no
printed year, the same with `period: "reporting"` for an amount that prints
its year, and the same with quantity `null` for text values and notations.
