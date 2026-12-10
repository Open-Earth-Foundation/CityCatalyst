# PDF extraction fixtures

All fixtures describe `app/tests/fixtures/path-c-sample-inventory.pdf`
(sha256 `1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366`,
one page, four prose rows for 2022: Residential buildings 1200.5, Commercial
buildings 850.2, On-road 3400.0, Solid waste disposal 410.8, all Scope1, tCO2e).

**Every file here is synthetic.** They were written by hand on 2026-12-09 from
the PDF's printed text, not captured from a model or from Mistral OCR. No
provider credentials were used and no model was called.

| File                                              | What it is                                                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sample-ocr.json`                                 | Hand-written `MistralOcrResult` (`model: "synthetic"`), one page with a `<!-- page: 1 -->` marker.                                                          |
| `sample-response.unresolved-scope.synthetic.json` | The saved response below with Commercial's `printed.scope` set to `null` and its `claimEvidence.scope` removed, so verification reports `scope_unresolved`. |

The saved response itself lives next to the replay method, at
`src/backend/pdf-extraction/methods/replay/responses/<contentHash>.ghgi.report_rows@1.0.0.json`.
It has `synthetic: true`, `model: null` and zero token usage.

Deviations from the PDF, kept on purpose:

- `sample-ocr.json` prints `Scope1: 850.2` where the PDF prints `Scope1 850.2`.
  The evidence verifier reads `1 850.2` as one number (a space before exactly
  three digits joins groups) and rejects the value, so the colon keeps `850.2`
  and `410.8` readable. Real OCR output may hit that verifier edge case.
- `printed.year` is `null`: the year is printed in a heading line, not in any
  row's quote, so the verifier could not tie it to a row.

To replace these with a real capture, run the OCR and the extraction once with
provider credentials, save them under the same names with `synthetic: false`
and the reported model and token usage, then fill `PRICE_TABLE` in `pricing.ts`.
