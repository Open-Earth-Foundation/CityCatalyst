# Harborfield 2025 · Reading order and text fidelity

## Protocol

Extend the original report with twelve pages of prose. Keep the 60 tables on pages 1–30 and update the page count. Use the same source to draw a 42-page digital PDF and render simulated scans at 144 and 96 dpi. The last scan is a stress test. All three are views of one fictional report.

Use one direct Mistral OCR response per PDF. Compare shared Markdown, the page text from the pinned #3527 adapter, and full visual correction via #3539 with Terra 6.1 (medium) and Luna 6 (high). The two models see each page independently, using the same original page image and uncorrected Markdown. Use the document-wide correction function with the production prompt. No GHGI selector, field extraction, reference answers or verification. The reference stays offline.

### Measures fixed before inference

- The primary error count is the minimum number of word substitutions, deletions and insertions needed per page, summed across pages 31–42. Use NFC, retain case, accents, internal apostrophes and signs of numbers. Ignore standalone punctuation, Markdown syntax and image placeholders. Exclude only the running header and page number from both sides. Retain subtitles, captions, notes, quotations and list contents. Report counts and word error rate by input and layout.
- Also report character edits in the body including punctuation after collapsing whitespace, and character edits with running text included. Stripping repetitive furniture is intentional in David’s adapter.
- Count expected text blocks missing verbatim after whitespace normalization, plus expected formatting roles missing on their text. Check Markdown or HTML headings, strong emphasis, italics, list items and block quotes. Do not count PDF coordinates or a particular Markdown spelling. Count order inversions among identifiable blocks separately, with coverage. Do not add these overlapping diagnostics to the word score.
- On pages 1–30, score table cells by physical page, table, row and column using the original scorer. Keep the strict string errors and numeric errors after folding only equivalent minus glyphs separate. Report the two page ranges independently.
- Check the generator against the source, the scorer against the canonical Markdown and controlled mutations, and replay every saved response. The experiment is a single pass per model and input. Different models also use different effort levels, so the results cannot isolate the effect of effort alone.

## Results · December 2026

[Compare the source pages with the Markdown](https://citycatalyst-phoenix-ocr.pites2.chatgpt.site/en#reading) · [PDFs, scans and outputs](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield-42) · [Text scores](text-summary.csv) · [By layout](layouts.csv) · [Table scores](table-summary.csv)

The [field notes](field-notes.md) contain 2,772 words, 136 blocks and 80 formatting roles. Three renderings give 8,316 word positions, 408 blocks and 240 roles. The baseline uses [David’s adapter](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/49129f7351658079f28685c721226d688a2f0101/app/src/backend/pdf-extraction/host/citycatalyst.ts) before verification. Both mergers produced the same initial Markdown on each file. We saved one direct Mistral response for each input and processed every page with both models.

### Word edits on pages 31–42

| View             | Digital | 144 dpi | 96 dpi | Total | Word error rate | Missed roles |
| ---------------- | ------: | ------: | -----: | ----: | --------------: | -----------: |
| Shared OCR       |       2 |       3 |      3 |     8 |          0.096% |           74 |
| David            |       2 |       3 |     15 |    20 |          0.241% |           74 |
| Terra 6.1 medium |       0 |       2 |      2 |     4 |          0.048% |            0 |
| Luna 6 high      |       0 |      14 |      6 |    20 |          0.241% |           33 |

| Layout across the three files                                  | Words | Shared OCR | David | Terra | Luna |
| -------------------------------------------------------------- | ----: | ---------: | ----: | ----: | ---: |
| Single column, pages 31–32                                     | 1,428 |          0 |    12 |     0 |    0 |
| Text around rectangular or circular illustrations, pages 33–38 | 3,957 |          3 |     3 |     0 |    0 |
| Two columns, pages 39–40                                       | 1,542 |          0 |     0 |     0 |    0 |
| Three columns, pages 41–42                                     | 1,389 |          5 |     5 |     4 |   20 |

- **David** lost one 12-word note on page 32 at 96 dpi. The OCR footer field includes “Note 32 / Afternoon observations ran from 15:10 to 16:40 on school days.” The merged text preserves it. The adapter drops it with the page number. The other eight edits were variations in minus signs and apostrophes.
- **Terra** changed curly apostrophes to straight ones in “l’Église” and “caretaker’s” on both scans. All expected roles survived.
- **Luna** returned a table for page 41 on both scans and page 42 at 144 dpi. Grouping the headings ahead of their paragraphs required 16 edits to recover the intended reading order, plus four apostrophe differences. For example, “Report”, “Visit” and “Return” each introduce a separate column. The table puts all three headings in its first row. No words were lost after folding glyphs and ignoring order.

The exploratory `folded_edits` count treats ’ and ' as equivalent and maps a mathematical minus to an ASCII hyphen. It retains signs and order. The totals are 0 for shared OCR, 12 for David, 0 for Terra and 16 for Luna. A moved word can cost two edits. Word counts ignoring order compare token multiplicities within each page. For the order probe, locate each block by its first five words or the entire block if shorter. Only unique matches count. David retained 407 identifiable blocks, with no inversions. All others had 408. Luna had 18 reversed block pairs. All other views had zero.

Each input tests 34 headings, 12 bold phrases, 18 italic spans including six captions, 12 list items and four quotes. A role is recovered when its expected text occurs inside the corresponding rendered element. This measures recall of expected styles. It does not penalize extra styles, compare heading depths or require text to flow around the image in Markdown. On illustrated pages alone David missed 47 of 126 roles, Terra missed zero and Luna missed 15. Body character edits totaled 8 for shared OCR, 81 for David, 4 for Terra and 110 for Luna. Including running headers and footers the counts were 14, 2,565, 4 and 114. The latter measure includes David’s deliberate removal of page furniture.

### Table cells on pages 1–30

Each file has 60 tables with 4,070 cells, including 2,040 numeric cells. The separate note check looks for the complete text of each note.

| View             | Cell mismatches / 12,210 | Numeric mismatches after minus folding / 6,120 | Changed values after inspection | Missing notes / 90 |
| ---------------- | -----------------------: | ---------------------------------------------: | ------------------------------: | -----------------: |
| Shared OCR       |                       90 |                                              0 |                               0 |                  0 |
| David            |                       90 |                                              0 |                               0 |                 29 |
| Terra 6.1 medium |                       44 |                                              1 |                               1 |                  0 |
| Luna 6 high      |                      102 |                                              3 |                               2 |                  0 |

All three value changes occurred on the 96 dpi scan. Terra changed 337 to −337 on page 17. Luna changed 85.88 to 85.89 on page 2 and 95.6% to 93.6% on page 27. The original scorer folds only U+2212 and ASCII minus. Its `wrong_numbers` count also flags Luna’s en dash in “–0.08” on digital page 13, table 2, row 3, column 5. We retain that flag in the CSV and treat it as a glyph difference in the manual count. All remaining cell differences were minus glyphs. The adapter lost 9 notes at 144 dpi and 20 at 96 dpi, in addition to the page 32 loss counted in the prose test.

### Cost and interpretation

The 126 completed visual corrections per model cost **$1.021603 for Terra** and **$0.137950 for Luna** according to the saved OpenRouter receipts. Of these amounts, the new pages accounted for $0.221066 and $0.032047. David’s adapter ran locally. The three shared OCR responses reported 126 pages without a billed amount. These costs exclude OCR. The experiment has one document, simulated scans and one run per setting. It tests linear Markdown fidelity before extraction. It cannot establish performance on other reports or isolate the effects of model and reasoning effort.

## Reproduce

From `app/`, use the Python environment in the [original setup](README.md#reproduce-the-december-2026-runs). Replay the saved Markdown offline. The archive contains only synthetic data and includes page-level scores, OCR footer excerpts, uncertainty lists, costs and exact differences.

```sh
B=benchmarks/markdown
P="$B/.venv/bin/python"
R="$B/out/replay-42"
mkdir -p "$R"
git fetch origin benchmark/markdown-fidelity
git archive origin/benchmark/markdown-fidelity "$B/harborfield-42" | tar -xf - -C "$R" --strip-components=3
(cd "$R" && sha256sum -c SHA256SUMS)
"$P" -m unittest discover -s "$B"
"$P" "$B/score_text.py" "$R"
(cd "$R" && sha256sum -c SHA256SUMS)
for f in text-summary.csv layouts.csv table-summary.csv; do diff -u "$B/$f" "$R/$f"; done
```

For a new paid run, add Lato Italic to the original font requirements. Use a fresh directory, the pinned adapter commit and both keys in the active checkout’s `app/.env` as described in the [paid setup](README.md#paid-run). Rerunning the same command resumes completed pages and reuses the saved OCR. The reference stays outside the inference path.

```sh
R="$B/out/new-42"
"$P" "$B/generate.py" "$R" --extended
npx tsx "$B/run.ts" "$R" --extended
"$P" "$B/score_text.py" "$R"
```
