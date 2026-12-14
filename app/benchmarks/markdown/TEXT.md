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
