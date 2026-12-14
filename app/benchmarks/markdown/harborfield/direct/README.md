# Direct Mistral OCR · Harborfield 2025

[Results](../../DIRECT.md) · [Original PDF](../digital.pdf) · [144 dpi scan](../scan.pdf) · [96 dpi scan](../stress.pdf) · [Canonical text](../reference.md) · [Page metrics](pages.csv) · [Cell differences](cell-errors.json) · [Usage](usage.csv)

All views use the same synthetic PDFs as the [parser experiment](../README.md). Each input has one cached direct Mistral OCR response. The page arrays are sufficient for offline scoring. Header and footer stripping occurs in the adapter after both branches produce identical merged Markdown.

| Input | Merged OCR | David’s adapter | 10 corrected | 30 corrected |
| --- | --- | --- | --- | --- |
| Digital | [Merged](digital/shared.md) | [Page text](digital/david.md) | [GHGI](digital/ghgi.md) | [Full](digital/full.md) |
| Standard scan | [Merged](scan/shared.md) | [Page text](scan/david.md) | [GHGI](scan/ghgi.md) | [Full](scan/full.md) |
| Exploratory scan | [Merged](stress/shared.md) | [Page text](stress/david.md) | [GHGI](stress/ghgi.md) | [Full](stress/full.md) |

Use the physical page markers to compare the retention note on page 13 of the standard scan and the Mill Creek row on page 17 of the exploratory scan. The ledger contains 90 OCR pages and USD for the selected, successful Terra calls. A blank dollar field means that Mistral reported no price. Interrupted or rejected attempts are outside the ledger.
