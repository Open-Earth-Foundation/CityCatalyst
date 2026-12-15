# Whole-document Markdown benchmark

See also the [42-page text benchmark](TEXT.md) with twelve additional narrative pages, illustrations and columns, and full correction with Terra 6.1 (medium) and Luna 6 (high). The following protocol describes the original 30-page experiment.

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

### Additional diagnostics

In the OpenRouter run on both primary inputs, the only rendered OCR edits were substitutions of ASCII hyphens for the mathematical minus. Keep the primary results and test one additional simulated scan at 96 dpi with 1.6× the skew, 0.9 px Gaussian blur and JPEG quality 32. Report this exploratory condition separately. Count numeric matches after folding only U+2212 to U+002D, and count expected headings that actually render as heading elements. A heading printed as ordinary prose counts as preserved text but loses its structural role.

After inspecting the direct Mistral response, we added an exploratory note check to both routes. Each page contains a numbered retention note just above its footer. The `notes` column counts pages with the full note in normalized rendered text. Check the note independently of the running page number, heading roles and table contents. Missing a note can change how a reader interprets empty cells.

## Reproduce the December 2026 runs

See the [OpenRouter parser results](RESULTS.md) and [scores](summary.csv), and the [direct Mistral results](DIRECT.md) and [scores](direct-summary.csv). The [benchmark branch](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/benchmark/markdown-fidelity/app/benchmarks/markdown/harborfield) holds only synthetic documents and corresponding outputs in its Harborfield directory. Keep real reports, raw provider payloads, local keys and other run directories out of Git.

Run from `app/` with Python 3.12. Replay the saved Markdown without provider access and compare all section scores.

```sh
B=benchmarks/markdown
python3 -m venv "$B/.venv"
P="$B/.venv/bin/python"
"$P" -m pip install -r "$B/requirements.txt"
"$P" -m unittest discover -s "$B"
git fetch origin benchmark/markdown-fidelity
mkdir -p "$B/out/replay"
git archive origin/benchmark/markdown-fidelity "$B/harborfield" | tar -xf - -C "$B/out/replay" --strip-components=3
"$P" "$B/score.py" "$B/out/replay"
diff -u "$B/summary.csv" "$B/out/replay/summary.csv"
"$P" "$B/score.py" "$B/out/replay/direct"
diff -u "$B/direct-summary.csv" "$B/out/replay/direct/summary.csv"
```

For a new experiment, the generator also needs the Lato Regular, Bold and Heavy TrueType fonts. Pass their folder as a second argument if they are outside `/usr/share/fonts/truetype/lato`. The generator checks the text of every PDF page against its source and verifies both scans have 30 pages with no text layer.

```sh
"$P" "$B/generate.py" "$B/out/new"
```

### Paid run

Install the app dependencies with `npm ci` on Node 22.13+ and fetch the pinned baseline if the local clone lacks it. Use only `app/.env` from this checkout. The OpenRouter route uses `OPENROUTER_API_KEY` for the Mistral file parser and Terra. Omit `--router-ocr` on both invocations for the direct Mistral route, which also requires `MISTRAL_API_KEY`. Use a separate output directory for each configuration. The runner saves successful responses so the same command can resume interrupted work. Follow the two primary inputs with the lower-resolution condition before scoring.

```sh
git fetch origin 49129f7351658079f28685c721226d688a2f0101
npx tsx "$B/run.ts" "$B/out/new" --router-ocr
npx tsx "$B/run.ts" "$B/out/new" --router-ocr --stress-only
"$P" "$B/score.py" "$B/out/new"
```

The scorer writes `summary.csv`, `pages.csv` and `cell-errors.json`. Its Markdown parser supports pipe tables and HTML tables. It evaluates rendered cells, so the parser may pad short rows or discard surplus pipe cells. Heading recall ignores heading depth. The paragraph measure looks for each complete normalized block. The order probe uses the first appearance of each column heading. A perfect visible page requires both text and tables to match and does not imply perfect heading markup.
