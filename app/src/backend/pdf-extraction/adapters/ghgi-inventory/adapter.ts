import path from "node:path";
import { candidateOutputSchema, type ExtractionAdapter } from "../../contracts";
import { checkComparableTotals, createGpcReferenceCheck } from "./checks";
import { ghgiContextSchema, type GhgiContext } from "./schemas";

/**
 * The folder is resolved from the working directory, like llm_config.yaml and
 * templates/: `next start` and Jest both run from the app root, and the
 * Dockerfile copies this folder into the release image.
 */
export const GHGI_ADAPTER_DIR = path.join(
  process.cwd(),
  "src/backend/pdf-extraction/adapters/ghgi-inventory",
);

export function createGhgiAdapter(deps: {
  isKnownGpcReference: (reference: string) => boolean;
}): ExtractionAdapter<GhgiContext> {
  return {
    id: "ghgi.report_rows",
    version: "1.0.0",
    resourceDir: GHGI_ADAPTER_DIR,
    matches: [{ module: "ghgi", category: "inventory_emissions" }],
    contextSchema: ghgiContextSchema,
    outputSchema: candidateOutputSchema,
    prompt: "prompt.md",
    additionalPrompts: [],
    fieldId: "ghgi.emissions_cell",
    targetUnit: "t_CO2e",
    checks: [
      checkComparableTotals,
      createGpcReferenceCheck(deps.isKnownGpcReference),
    ],
  };
}
