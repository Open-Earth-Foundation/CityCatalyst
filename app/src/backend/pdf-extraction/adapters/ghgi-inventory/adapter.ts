import path from "node:path";
import {
  buildCandidateSchema,
  CLAIM_FIELDS,
  type ExtractionAdapter,
} from "../../contracts";
import {
  checkComparableTotals,
  checkScopeResolved,
  createGpcReferenceCheck,
} from "./checks";
import { ghgiContextSchema, type GhgiContext } from "./schemas";
import { co2eConversion } from "./units";

/**
 * The folder is resolved from the working directory, like llm_config.yaml and
 * templates/: `next start` and Jest both run from the app root, and the
 * Dockerfile copies this folder into the release image.
 */
export const GHGI_ADAPTER_DIR = path.join(
  process.cwd(),
  "src/backend/pdf-extraction/adapters/ghgi-inventory",
);

const FIELD_ID = "ghgi.emissions_cell";

export function createGhgiAdapter(deps: {
  isKnownGpcReference: (reference: string) => boolean;
}): ExtractionAdapter<GhgiContext> {
  return {
    id: "ghgi.report_rows",
    version: "1.0.0",
    resourceDir: GHGI_ADAPTER_DIR,
    matches: [{ module: "ghgi", category: "inventory_emissions" }],
    contextSchema: ghgiContextSchema,
    outputSchema: buildCandidateSchema({
      fieldIds: [FIELD_ID],
      claims: CLAIM_FIELDS,
    }),
    prompt: "prompt.md",
    additionalPrompts: [],
    fields: [{ id: FIELD_ID, valueKind: "number", conversion: co2eConversion }],
    claims: CLAIM_FIELDS,
    checks: [
      checkComparableTotals,
      checkScopeResolved,
      createGpcReferenceCheck(deps.isKnownGpcReference),
    ],
  };
}
