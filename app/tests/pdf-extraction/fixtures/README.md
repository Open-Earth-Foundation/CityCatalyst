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
  needs-review observation (Commercial).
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

`eval/interpretation-cases.json` records how the English text rules in
`verify-evidence.ts` (`RATE`, `LIMIT_PREFIX`, `EMISSIONS_SUBJECT`,
`SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT`, `PUBLICATION_YEAR`) handle the
same statements in English, Portuguese and Spanish. Each example behind a rule
is written in the three languages as a one-sentence page that is also the
cited quote, with a GHGI `candidate` whose interpretation is affirmed, quantity
`["absolute"]`, so only the rules act. Its `period` is what a careful reader
gives the printed year: `other` for the publication-year cases, `reporting`
for the other cases with a year, `null` without one. Amounts carry two group separators
(`1,234,567`, `1.234.567`) so `ambiguous_number_format` never hides a rule.
Each case records:

- `expected`: the outcome a careful reader gives for the field the rule
  decides (unit, value or year).
- `expectedObservation`: `verified` or `not_verified`, what a careful reader
  expects for the whole observation. It is `not_verified` wherever `expected`
  holds a field that is not verified.
- `current`: what the verifier returned for that field when the case was
  recorded; `gap` marks where it differs from `expected`.
- `observation`: the observation's status and issue codes when recorded. It is
  not part of `expected`: it shows when a wrong field outcome is masked by an
  unrelated issue, such as `scope_unresolved` for every "Escopo 1" or
  "Alcance 1".
- `decidedBy`: the guard that decides `current`, read from the code path:
  the rule itself, `YEAR_PREPOSITION`, or `none` when no guard fires.
  `incidental` is true when that is not the case's `rule`. No guard fires for
  a PT/ES year case: `YEAR_PREPOSITION` knows only in, for and during, and
  the sentence-start branch needs the English-only subject patterns, so its
  year goes to review by default.
  Were `YEAR_PREPOSITION` to learn "em" or "en", only the `publication_year`
  cases would flip: "publicado em 2023" would verify as the inventory year,
  while the English-only subject rules would still send the other PT/ES years
  to review.

Which rules the model's interpretation can replace:

- `RATE` and `LIMIT_PREFIX` can be replaced by the current interpretation
  contract: a careful reading includes `per_unit`, `range`, `approximate` or
  `bound`, which sends `value`, and so the observation, to review. `RATE`'s
  `expected` is on `unit`, but a `per_unit` reading downgrades `value`, not
  `unit`; so score a model run with `expectedObservation`, not with
  `expected`.
- The year rules (`EMISSIONS_SUBJECT`, `SCOPE_AMOUNT_SUBJECT`,
  `REPORTING_SUBJECT`, `PUBLICATION_YEAR`) cannot be replaced yet: the
  interpretation carries `period`, but the year claim does not depend on it.

The "masked" counts apply to GHGI only, whose scope check is English-only
(`scope_unresolved`). On a number field without a conversion and without a
scope claim, such PT/ES sentences (an approximate amount, a per-resident
amount printed without a unit) verify at observation level today, and only
the model's interpretation guards them.

`interpretation-eval.jest.ts` asserts `current` and `observation`, so a rule
change shows up as a test diff, and prints per language the gaps against
`expected` and `expectedObservation`, the incidental cases and the wrongly
verified fields with how many of them only an unrelated issue masks.
Re-record `current`, `observation` and `gap` on purpose when a rule changes;
never edit `expected` or `expectedObservation` to match.

Alternatives deliberately not covered: the `LIMIT_PREFIX` symbols and entities
(`<`, `>`, `≤`, `≥`, `~`, `≈`, `&lt;`) and its words between, below, above,
over, under, exceeded, surpassed, greater than, at least and at most; the
`RATE` exponent forms (`⁻¹`, `^-1`, `-1`) and multiplication-dot forms; the
`SCOPE_AMOUNT_SUBJECT` verbs was and amounted to; the `PUBLICATION_YEAR` words
released, issued, printed, copyright and edition; `PUBLICATION_SUBJECT`; and
the `SENTENCE_START` branch, where a sentence opens with the year.

`interpretations.ts` holds the interpretations test candidates use when the
test is not about the interpretation: an affirmed absolute amount with no
printed year, and the same with quantity `null` for text values and notations.
