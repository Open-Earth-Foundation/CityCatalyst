# Visual PDF extraction

CityCatalyst uses visual extraction for GHGI inventory PDF imports. The same page correction code can serve other document tasks. Spreadsheet imports and the CNB document flow keep their existing behavior.

## Inventory imports

The worker reads the inventory's city and year, the original PDF and the saved Mistral pages. It takes page boundaries from the structured OCR artifact, or from the stored page markers for older jobs. Retrying extraction reuses OCR. A missing PDF, invalid page alignment or incomplete model response fails the job before approval. The worker loads the renderer only for PDF extraction.

The worker saves the model's rows in source order, the reported total, physical page numbers, printed values and uncertainty notes. The original OCR stays intact. The corrected Markdown is used in memory for extraction. The worker does not persist another document copy or ask for scope suggestions.

Open **PDF sources and extraction notes** in the review step to compare printed values with tonnes of CO2e before applying edits. The displayed sum excludes omitted rows and never changes the selection or the data. Uncertainty notes are informational. The usual import rules still apply at preview and approval, including catalogue conflicts and skipped rows such as a zero with no notation key.

Use the `visual_pdf` model role for selection, correction and extraction. A deployment with only the older `pdf_extraction` role uses that model for all three calls and needs image input, tool calls and structured output support.

## Benchmark the Markdown

See the [whole-document comparison](../benchmarks/markdown/RESULTS.md) for a 30-page digital PDF, two simulated scans, page-level fidelity and measured costs. The [direct Mistral test](../benchmarks/markdown/DIRECT.md) also checks whether page notes survive when OCR groups them with footers. The [offline replay](../benchmarks/markdown/README.md) scores all pages before extraction. It requires no API key.

## Run a report

From `app/`, use Node 22.13+ and install dependencies with `npm ci`. Set `MISTRAL_API_KEY` and `OPENAI_API_KEY` in the process environment. The `visual_pdf` role in `llm_config.yaml` selects Terra for page selection, visual correction and extraction. For OpenRouter, set `LLM_BASE_URL=https://openrouter.ai/api/v1`, put the router key for the authorized workspace in `OPENAI_API_KEY` for this process and use a copy of the YAML with `visual_pdf.name` set to `openai/gpt-6.1-terra`. Point `LLM_CONFIG_PATH` at that copy.

```sh
npx tsx scripts/visual-pdf.ts report.pdf "São Paulo, Brazil" 2022 > result.json
```

The standalone CLI starts a new OCR request. Only send documents authorized for both providers. Run in a worker and keep the output private because it contains the document text.

**Every page becomes Markdown.** The 50-page limit applies only to images selected for visual correction. The GHGI extractor reads the Markdown of every page, including pages beyond page 50.

1. Mistral OCR converts the entire PDF to Markdown, preserving page boundaries.
2. Terra reads the OCR for every page and calls `inspect_pages` with up to 50 distinct physical page numbers from anywhere in the report. The selection can be empty.
3. For each selected page, Terra sees the OCR and a PNG and returns a complete Markdown transcription plus ambiguity notes. The worker renders up to three pages at a time.
4. Terra extracts the inventory from the entire report in physical order, including unchanged OCR from all unselected pages. Both full-text calls must fit the model context.

For a report with five selected pages, budget for eight requests including OCR, before retries. To request suggestions for missing scopes, append `--suggest-scopes`. This adds at most one call to Mistral Large 4 using `MISTRAL_API_KEY`. It receives the target, selected page text and notes, and rows with a null scope. The CLI adds `scopeSuggestions` to the JSON only when requested. A failed suggestion call produces a warning on stderr and `scopeSuggestions: null`, preserving the extraction.

## Use from a server

```ts
import { extractGhgiPdf, ghgiTask } from "@/backend/visual-pdf/ghgi";
import { extractFromPages } from "@/backend/visual-pdf/extract";
import { suggestGhgiScopes } from "@/backend/visual-pdf/suggest";

const target = { city, year };
const result = await extractGhgiPdf(bytes, target);
const { pages, selectedPages, data } = result;

// Optional. Handle a provider error separately from the extraction.
const { proposals } = await suggestGhgiScopes(target, result);

// Reuse the same pages with one more extraction call. This keeps the original
// page selection, which may omit visual corrections relevant to another year.
const otherYear = await extractFromPages(
  pages,
  ghgiTask({ city, year: year - 1 }),
);
```

For another domain, call `extractVisualPdf(bytes, { prompt, schema, target })` with a trusted task prompt and a Zod object schema compatible with strict structured outputs. Omitting `selectionPrompt` sends every page for visual correction, even for reports longer than 50 pages. To limit vision calls, provide a trusted `selectionPrompt` asking for up to `MAX_SELECTED_PAGES` (50) distinct page numbers via `inspect_pages`. Put variable request data in `target`. Use explicit null unions such as `z.string().or(z.null())` for missing fields.

- Each page carries its physical 1-based number, `rawMarkdown`, `markdown` and model-reported `uncertainties`. Check `selectedPages` for visual coverage. Unselected pages keep the original text and an empty notes array.
- The GHGI task returns `rows`, a separate nullable `reportedTotal` and document-wide `uncertainties`. Each observation carries a source page, printed label, value, unit, proposed tonnes and nullable `uncertainty`. Rows also include proposed GPC, scope, notation and exclusion from the reported total. The GPC catalogue is prompt context only.
- An empty uncertainty list does not guarantee correctness. Neither the raw OCR nor the model output is trusted HTML. A page number is a model suggestion. A viewer should handle unavailable pages.
- During extraction, a failed provider call, broken page alignment, invalid page address, malformed response or truncated generation fails the operation. Successful responses go back to the caller without scoring, filtering, correcting classifications or reconciling totals.

## Optional human review

`suggestGhgiScopes` returns a separate array of proposals keyed by the 1-based position in `data.rows`. A proposal carries a nullable `scope` and the model's `evidence` string. No gaps means no request and an empty list. A missing proposal or null scope leaves the choice open. Never join by a display index after sorting or filtering.

Render the component inside an existing client view. The consumer provides the proposed value or an editor as children, and may supply a callback to open the original PDF. Keep confirmation state scoped to a particular document revision and observation. Reset it if the proposal changes. GPC alone is not unique.

```tsx
import { PdfObservationReview } from "@/components/shared/pdf-observation-review";

const row = data.rows[originalIndex];
const hint = proposals?.find((p) => p.row === originalIndex + 1);

<PdfObservationReview
  lng={lng}
  observation={row}
  confirmed={confirmed}
  onConfirmedChange={setConfirmed}
  onOpenPage={showSourcePage}
>
  <span>{[row.gpc, row.scope, row.valueT ?? row.notation].join(" · ")}</span>
  {hint && (
    <p>
      {hint.scope ? `Suggested scope ${hint.scope}` : "Scope unresolved"}
      {" · "}
      {hint.evidence}
    </p>
  )}
</PdfObservationReview>;
```

Neither confirming nor undoing changes the extraction. Rendering this component is optional, including for rows with an uncertainty note.
