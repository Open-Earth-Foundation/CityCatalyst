# Visual PDF extraction

This opt-in Node module returns model observations to a caller. The existing inventory import, approval and persistence flows are unchanged. The caller decides which observations to display, whether to ask for confirmation, and how to store decisions.

## Run a report

From `app/`, use Node 22.13+ and install dependencies with `npm ci`. Set `MISTRAL_API_KEY` and `OPENAI_API_KEY` in the process environment. The `visual_pdf` role in `llm_config.yaml` selects Terra for both steps. For OpenRouter, set `LLM_BASE_URL=https://openrouter.ai/api/v1`, put the router key in `OPENAI_API_KEY` for this process and use a copy of the YAML with `visual_pdf.name` set to `openai/gpt-6.1-terra`. Point `LLM_CONFIG_PATH` at that copy.

```sh
npx tsx scripts/visual-pdf.ts report.pdf "São Paulo, Brazil" 2022 > result.json
```

Only send documents authorized for both providers. Mistral receives the PDF. The configured model receives a PNG and OCR Markdown per page, then the full corrected text in one request. A 50-page document makes 52 paid requests before retries. Run in a worker and budget for all pages. The final input must fit the model context. Keep the output private because it contains the document text.

## Use from a server

```ts
import { extractGhgiPdf, ghgiTask } from "@/backend/visual-pdf/ghgi";
import { extractFromPages } from "@/backend/visual-pdf/extract";

const { pages, data } = await extractGhgiPdf(bytes, { city, year });
// Reuse the corrected pages with one more extraction call.
const otherYear = await extractFromPages(
  pages,
  ghgiTask({ city, year: year - 1 }),
);
```

For another domain, call `extractVisualPdf(bytes, { prompt, schema, target })` with a trusted task prompt and a Zod object schema compatible with strict structured outputs. Put variable request data in `target`. Use explicit null unions such as `z.string().or(z.null())` for missing fields.

- Each page carries its physical 1-based number, `rawMarkdown`, corrected `markdown` and model-reported `uncertainties`.
- The GHGI task returns `rows`, a separate nullable `reportedTotal` and document-wide `uncertainties`. Each observation carries a source page, printed label, value, unit, proposed tonnes and nullable `uncertainty`. Rows also include proposed GPC, scope, notation and exclusion from the reported total. The GPC catalogue is prompt context only.
- An empty uncertainty list does not guarantee correctness. Neither the raw OCR nor the model output is trusted HTML. A page number is a model suggestion. A viewer should handle unavailable pages.
- A failed provider call, broken page alignment, malformed response or truncated generation fails the operation. Successful responses go back to the caller without scoring, filtering, correcting classifications or reconciling totals.

## Optional human review

Render the component inside an existing client view. The consumer provides the proposed value or an editor as children, and may supply a callback to open the original PDF. Keep confirmation state scoped to a particular document revision and observation. Reset it if the proposal changes. GPC alone is not unique.

```tsx
import { PdfObservationReview } from "@/components/shared/pdf-observation-review";

<PdfObservationReview
  lng={lng}
  observation={row}
  confirmed={confirmed}
  onConfirmedChange={setConfirmed}
  onOpenPage={showSourcePage}
>
  <span>{[row.gpc, row.scope, row.valueT ?? row.notation].join(" · ")}</span>
</PdfObservationReview>;
```

Neither confirming nor undoing changes the extraction. Rendering this component is optional, including for rows with an uncertainty note.
