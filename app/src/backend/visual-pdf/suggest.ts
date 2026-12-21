import { z } from "zod";
import type { GhgiExtraction } from "@/backend/visual-pdf/ghgi";
import { requestFunction } from "./extract";
import {
  createLLMClient,
  loadLLMFileConfig,
  type LLMClient,
} from "@/modules/shared/server";

function scopeClient() {
  const apiKey = process.env.MISTRAL_API_KEY?.trim();
  if (!apiKey)
    throw new Error("MISTRAL_API_KEY is required for scope suggestions");
  const config = loadLLMFileConfig();
  return createLLMClient({
    ...config,
    provider: "openai",
    apiKey,
    baseURL: "https://api.mistral.ai/v1",
    models: {
      ...config.models,
      visual_pdf: { name: "mistral-large-4-0", reasoningEffort: "low" },
    },
  });
}

const suggestions = z.object({
  proposals: z.array(
    z.object({
      row: z.number().int(),
      scope: z.enum(["1", "2", "3"]).or(z.null()),
      evidence: z.string(),
    }),
  ),
});
/** Optional proposals, never applied to the extraction. Row numbers are one-based. */
export async function suggestGhgiScopes(
  target: { city: string; year: number },
  result: {
    selectedPages: number[];
    pages: Array<{ page: number; markdown: string; uncertainties: string[] }>;
    data: GhgiExtraction;
  },
  client?: Pick<LLMClient, "complete">,
) {
  const pages = result.pages
    .filter((p) => result.selectedPages.includes(p.page))
    .map(({ page, markdown, uncertainties }) => ({
      page,
      markdown,
      uncertainties,
    }));
  const rows = result.data.rows.flatMap(
    ({ label, page, printedValue, unit, gpc, scope, valueT }, i) =>
      scope == null
        ? [{ row: i + 1, label, page, printedValue, unit, gpc, valueT }]
        : [],
  );
  if (!rows.length) return { proposals: [] };
  const prompt = `Suggest community inventory scopes for the supplied rows based on the source pages. Call propose_scopes once with each supplied row number and a short, specific supporting phrase from the source or a reason for uncertainty. Classification is a proposal for a human reviewer. Distinguish an activity's scope from whether it contributes to a chosen inventory total. Read explicit scope headers and footnotes first. Otherwise determine what produces the emissions, where it occurs and what the reporting entity consumes. Use scope 1 for emissions physically released within the city, 2 for consumption of grid-supplied energy, and 3 for other city-induced releases outside the boundary. Do not treat the last digit of a code as a scope. If activity and boundary do not support a defensible assignment use null. Do not fabricate evidence.`;
  const resultSuggestions = await requestFunction(
    client ?? scopeClient(),
    "propose_scopes",
    suggestions,
    prompt,
    { target, pages, rows },
    8500,
  );
  // A proposal can only address one of the gaps sent in this request.
  const available = new Set(rows.map((r) => r.row));
  for (const proposal of resultSuggestions.proposals) {
    if (!available.delete(proposal.row))
      throw new Error("Unexpected scope proposal row");
  }
  return resultSuggestions;
}
