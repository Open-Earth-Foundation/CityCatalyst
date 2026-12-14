# Whole-document Markdown benchmark

## Protocol

Measure transcription before any field extraction, verification or import. One fictional Harborfield report contains 30 physical pages. Pages 1–10 cover the 2025 community inventory, 11–20 cover concept notes and 21–30 cover adaptation and monitoring. Every page includes multiple text columns and tables. One source defines the visible strings in reading order, the canonical Markdown and the PDF. Rasterize that PDF to produce the paired scan. Never derive the reference from OCR or send it to the models.

For each input, save one OCR response and use it for all four views.

1. Shared Mistral Markdown, including running text.
2. David’s page text from the CityCatalyst host in PR #3527. This intentionally strips some page furniture before verification. Also check the shared OCR against his merger.
3. The GHGI selector in PR #3539, with its normal target and cap of 50. Unselected pages keep their OCR.
4. Full visual correction in PR #3539. Reuse corrections from the same PDF for the selected subset so stochastic variation cannot explain differences between these two views.

### Measures fixed before the run

- Character error rate (CER) is the sum of per-page Levenshtein edit distances divided by reference characters. Lower is better. Compare rendered text in reading order, collapse whitespace and normalize Unicode NFC. Include headers and footers. Retain case, punctuation, signs and decimal separators.
- Cell precision and recall require exact visible text at the same physical page, table ordinal, row and column. Report their harmonic mean (F1), exact tables, and separate numeric cell recall. Include header cells and explicit blanks. An extra row hurts precision. A shifted column can lose multiple cells.
- Report the share of pages with all column headings recovered in order and the share of exact column paragraphs. These probes test prose independently of the tables.
- Break out both inputs and all three sections. Count regressions as well as improvements against shared OCR. Check the scorer on the reference, a shifted value, a dropped table, extra content and reordered columns.

One paired case tests fidelity on these layouts. It cannot establish quality on unseen reports or the correctness of GHGI or CNB decisions. Scoring is offline and never changes production outputs.
