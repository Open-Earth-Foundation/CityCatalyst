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
- Every observation's `interpretation` is `affirmed`, `absolute`, with a short
  reason and `reasonQuote: null`, so the interpretation check flags no row.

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
The core verifies an item's parts only when they cite the same evidence item,
so the name and the description of one water body cite the same sentence.
Its page sentences are the Riverton ones of the CRVA mock.

`eval/interpretation-cases.json` is the baseline to measure the model's
interpretation against before the English text rules in `verify-evidence.ts`
are removed (`RATE`, `LIMIT_PREFIX`, `EMISSIONS_SUBJECT`,
`SCOPE_AMOUNT_SUBJECT`, `REPORTING_SUBJECT`, `PUBLICATION_YEAR`). Each example
behind a rule is written in English, Portuguese and Spanish as a one-sentence
page that is also the cited quote, with a GHGI candidate whose interpretation
is affirmed and absolute, so only the rules act. `expected` is the outcome a
careful reader gives for the field the rule decides, `current` is what the
verifier returned when the case was recorded, and `gap` marks where they
differ. `interpretation-eval.jest.ts` asserts `current`, so a rule change shows
up as a test diff, and prints the gaps per language. Re-record `current` and
`gap` on purpose when a rule changes; never edit `expected` to match.

`interpretations.ts` holds the interpretations test candidates use when the
test is not about the interpretation: an affirmed absolute amount, and the same
with no quantity for text values and notations.
