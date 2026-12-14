# Harborfield 2025 · Source and OpenRouter observations

[Direct Mistral outputs](direct/README.md) · [Direct Mistral comparison](../DIRECT.md)

[Results](../RESULTS.md) · [Scoring protocol](../README.md) · [Canonical Markdown](reference.md) · [Page metrics](pages.csv) · [Cell differences](cell-errors.json) · [Provider costs](usage.csv)

All documents describe a fictional city. Each PDF contains the same 30 pages. The [source](reference.json) stores visible content in reading order. Both scans are raster-only simulations.

| Input | PDF | Shared OCR | David | GHGI selection | All pages |
| --- | --- | --- | --- | --- | --- |
| Digital | [Original](digital.pdf) | [OCR](digital/shared.md) | [Host](digital/david.md) | [10 images](digital/ghgi.md) | [30 images](digital/full.md) |
| Standard scan | [144 dpi](scan.pdf) | [OCR](scan/shared.md) | [Host](scan/david.md) | [10 images](scan/ghgi.md) | [30 images](scan/full.md) |
| Exploratory scan | [96 dpi](stress.pdf) | [OCR](stress/shared.md) | [Host](stress/david.md) | [10 images](stress/ghgi.md) | [30 images](stress/full.md) |

Each Markdown file has a JSON array with the same page text for the offline scorer. The selectors returned physical pages 1–10. The full correction uses the same ten responses. The usage ledger includes the 96 requests for this parser run. No provider credentials or original HTTP envelopes are needed for replay.
