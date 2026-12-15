# Harborfield 2025 · Direct Mistral OCR

**On the 144 dpi scan, David’s page adapter kept all 60 tables but dropped eight numbered notes.** The direct Mistral response placed those notes inside the footer field. Visual correction was unnecessary to preserve them. The initial merged Markdown already contained all 30.

[Report and scans](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield) · [Page text, scores and usage](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield/direct) · [Section scores](direct-summary.csv) · [Offline replay](README.md) · [OpenRouter parser comparison](RESULTS.md)

## A note that changed the meaning of blank cells

On page 13 of the standard scan, the concept note section ends the page with this instruction.

> Note 13 / Market trust retains the original forms for 5 years. Empty cells indicate pending data.

Mistral included both the instruction and the printed page number in its footer. Both branches first merged the same OCR into identical Markdown. [David’s adapter](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/49129f7351658079f28685c721226d688a2f0101/app/src/backend/pdf-extraction/host/citycatalyst.ts) uses the [page splitter](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/49129f7351658079f28685c721226d688a2f0101/app/src/backend/ingest/plugins/ccra/extract-crva-fields.ts) to strip tagged headers and footers before verification. Its page text ends above this instruction. Terra selected pages 1–10 on all three documents, so the GHGI workflow kept the complete original Markdown on page 13.

On the standard scan the affected pages were 13, 15, 19, 24, 25, 28, 29 and 30. Three are in the concept note section. The 96 dpi scan lost 18 notes, seven in that section. The digital original lost none. In the [OpenRouter run](RESULTS.md), the parser supplied inline headers and footers and all views preserved all notes. These are paired observations on one synthetic report. They do not measure downstream CNB decisions or explain any historical city import results.

## Whole-document measurements

Each row covers 30 physical pages from one input. We sent the same PDFs as the earlier experiment through the production request builder with direct Mistral OCR, with separate headers and footers enabled. The adapter text matches the shared OCR after removing those two fields on every page. Character edits include the intentional removal of running text. The exploratory note count checks whether each complete numbered note remains in rendered text after normalizing Unicode and whitespace.

| Input   | Markdown view   | Notes / 30 | Edits |     CER | Cell F1 | Exact tables / 60 | Headings / 165 | Strict numbers / 2,040 | USD after OCR |
| ------- | --------------- | ---------: | ----: | ------: | ------: | ----------------: | -------------: | ---------------------: | ------------: |
| Digital | Shared OCR      |         30 |    30 | 0.0646% |  99.26% |                30 |            165 |                  2,010 |        0.0000 |
| Digital | David’s adapter |         30 | 2,280 | 4.9114% |  99.26% |                30 |            165 |                  2,010 |        0.0000 |
| Digital | GHGI selection  |         30 |    20 | 0.0431% |  99.51% |                40 |            165 |                  2,020 |        0.1240 |
| Digital | All pages       |         30 |     0 | 0.0000% | 100.00% |                60 |            165 |                  2,040 |        0.2013 |
| 144 dpi | Shared OCR      |         30 |    32 | 0.0689% |  99.26% |                30 |            117 |                  2,010 |        0.0000 |
| 144 dpi | David’s adapter |         22 | 3,080 | 6.6346% |  99.26% |                30 |            117 |                  2,010 |        0.0000 |
| 144 dpi | GHGI selection  |         30 |    32 | 0.0689% |  99.26% |                30 |            121 |                  2,010 |        0.1176 |
| 144 dpi | All pages       |         30 |    13 | 0.0280% |  99.68% |                47 |            133 |                  2,027 |        0.2140 |
| 96 dpi  | Shared OCR      |         30 |    34 | 0.0732% |  99.24% |                29 |            105 |                  2,010 |        0.0000 |
| 96 dpi  | David’s adapter |         12 | 4,081 | 8.7909% |  99.24% |                29 |            105 |                  2,010 |        0.0000 |
| 96 dpi  | GHGI selection  |         30 |    34 | 0.0732% |  99.24% |                29 |            105 |                  2,010 |        0.1249 |
| 96 dpi  | All pages       |         30 |    31 | 0.0668% |  99.29% |                31 |            111 |                  2,011 |        0.2697 |

The digital original and the 144 dpi scan form the primary pair. The 96 dpi scan adds skew, blur and compression as an exploratory test. All views preserved 75 of 75 paragraphs and column order on all pages. On both primary inputs, all 2,040 numbers matched when treating a mathematical minus and an ASCII hyphen as equivalent. The strict metric keeps those glyphs distinct. A complete table requires all cells in the correct positions.

## Where visual correction introduced a sign error

On the 96 dpi scan, full correction recovered the column label “Listed” on page 23, which OCR had read as “Usted”. It also changed **337 to −337** on page 17 in the Mill Creek row, Works column, in the concept note on affordable housing. The source, shared OCR, David’s page text and GHGI selection all read 337. This costs one numeric match even after normalizing minus glyphs, leaving **2,039/2,040** for full correction and **2,040/2,040** for the other three views. Full correction reduced text edits on three pages and increased them on one. Its higher aggregate cell F1 obscures this regression.

## Cost and reproducibility

Three direct OCR responses covered 90 pages. The API reported page counts without a billed amount. The saved OpenRouter receipts for three selections and 90 completed page corrections total **$0.77420350 after OCR**. We resumed interrupted batches from cache and retried an incomplete response. The ledger covers the successful outputs only. A provider invoice can include other attempts. GHGI uses selection plus ten page corrections. The all-page estimate uses all 30 corrections without selection. The two workflows reuse ten corrections per input, so their row costs overlap.

No reference text went into the model prompts. Neither workflow performed field extraction, verification or import. The scores are offline diagnostics.
