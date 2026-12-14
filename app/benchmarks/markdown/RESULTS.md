# Harborfield 2025 · Markdown fidelity via OpenRouter

[Direct Mistral comparison](DIRECT.md) · The same inputs through the production OCR request expose separate headers and footers. The 144 dpi scan shows how this can affect eight numbered notes without changing any table cells.

**On the digital PDF and the 144 dpi scan, all three approaches recovered all 2,040 numeric cells and 75 prose columns in order.** This treats a hyphen and a mathematical minus as equivalent signs. Full visual correction recovered more of the original typography. On a lower-resolution scan it also recovered district names outside the inventory section.

[Digital PDF](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/digital.pdf) · [Simulated scan](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/scan.pdf) · [Lower-resolution scan](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/stress.pdf) · [Canonical Markdown](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/reference.md) · [All outputs and page-level scores](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield)

## What we measured

The synthetic source contains 46,423 visible characters after normalization, 60 tables with 4,070 cells and 165 headings. Each page has two or three columns of prose, a seven- or nine-column register and a six-column review log. There are blank cells, explicit zeroes, signed quantities, accented labels, percentages and years. Both simulated scans contain only raster images. See the [protocol and reproduction steps](README.md) and [section breakdown](summary.csv).

The [PR #3527 host](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/49129f7351658079f28685c721226d688a2f0101/app/src/backend/pdf-extraction/host/citycatalyst.ts) and PR #3539 received the same cached Mistral OCR for each PDF. Both mergers produced identical Markdown. David’s adapter also returned the same page text on all 90 pages. The [OpenRouter file parser](https://openrouter.ai/docs/guides/overview/multimodal/pdfs) supplied page text with inline headers and footers. We discarded the carrier model’s reply. This route does not expose the separate header, footer or block metadata returned by the direct Mistral integration. The separate [direct run](DIRECT.md) tests what happens when the OCR service supplies that metadata.

Terra 6.1 selected pages 1–10 on all three inputs under the current 50-image cap. The full-document variant reused those ten corrections and corrected the other 20 pages per input. The runner used the existing prompts and provider-default reasoning. Neither branch saw the reference. No extraction, evidence verification or approval ran.

## Primary pair

Each row covers the complete 30 pages. Character edits and cell matches are strict about signs and accents. An exact table requires every header, value and blank in the correct position. Heading recovery counts expected labels rendered as Markdown or HTML headings, regardless of level.

| Input         | Markdown view      | Character edits |     CER | Cell F1 | Exact tables / 60 | Headings / 165 |   USD |
| ------------- | ------------------ | --------------: | ------: | ------: | ----------------: | -------------: | ----: |
| Digital       | David / shared OCR |              30 | 0.0646% |  99.26% |                30 |            133 | 0.063 |
| Digital       | GHGI selection     |              20 | 0.0431% |  99.51% |                40 |            133 | 0.187 |
| Digital       | All pages          |               0 | 0.0000% | 100.00% |                60 |            139 | 0.327 |
| Scan, 144 dpi | David / shared OCR |              30 | 0.0646% |  99.26% |                30 |            141 | 0.063 |
| Scan, 144 dpi | GHGI selection     |              30 | 0.0646% |  99.26% |                30 |            141 | 0.186 |
| Scan, 144 dpi | All pages          |              11 | 0.0237% |  99.73% |                49 |            141 | 0.329 |

Every primary text difference came from the same printed **−0.08** in the review log, transcribed as **-0.08**. The stricter comparison gives David 2,010/2,040 numeric cells on each input. Folding only the two minus glyphs gives 2,040/2,040 in every view. Treating the 30 repeated glyphs as 30 independent financial errors would overstate the benefit. The digital full correction still missed 26 heading roles despite perfect visible text and cells.

## Exploratory scan at 96 dpi

We added this condition after inspecting the primary OCR. It has more skew, blur and JPEG compression. It uses the same content and is not an independent report.

| Markdown view      | Character edits |     CER | Cell F1 | Exact tables / 60 | Headings / 165 | District names missing the accent |   USD |
| ------------------ | --------------: | ------: | ------: | ----------------: | -------------: | --------------------------------: | ----: |
| David / shared OCR |              40 | 0.0862% |  99.02% |                20 |            145 |                                10 | 0.063 |
| GHGI selection     |              35 | 0.0754% |  99.14% |                25 |            145 |                                 5 | 0.192 |
| All pages          |              29 | 0.0625% |  99.29% |                31 |            145 |                                 0 | 0.337 |

The shared OCR read **Île Verte** as **Ile Verte** on pages 2, 4, 5, 7, 10, 17, 19, 22, 25 and 29. The selector corrected the first five. Full correction recovered all ten, leaving 29 minus-glyph differences. No corrected page had more character edits than its OCR input. This metric can miss a loss of Markdown structure.

## Implication for reuse

On the concept-note pages (11–20), GHGI selection left the OCR untouched in all three cases. On the difficult scan, full correction recovered both missing accents on those pages. In the digital version, full correction improved heading recovery there from 45/55 to 49/55. All views preserved all 25 concept-note paragraphs. A GHGI selector is a poor proxy for document-wide quality. Preserve the shared Markdown and evaluate any domain-specific selection independently. This single templated English document cannot establish general accuracy on real scans, charts or merged tables, or the quality of generated concept notes.

## Cost accounting

The [usage ledger](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/usage.csv) records 3 parser calls, 3 selections and 90 visual corrections, totaling **$1.0820644** as reported by OpenRouter. The two primary files account for $0.7155998. The exploratory file adds $0.3664646. Each row above reconstructs the cost of running just that view. David uses the shared parser, GHGI adds selection and ten corrections, and full correction adds 30 corrections without selection. Do not sum the rows because they reuse calls. These amounts exclude downstream extraction and local computation.
