import path from "node:path";
import {
  type AdapterField,
  buildCandidateSchema,
  CLAIM_FIELDS,
  type ExtractionAdapter,
} from "../../contracts";
import {
  checkComparableTotals,
  checkScopeResolved,
  createGpcReferenceCheck,
} from "./checks";
import { ghgiLabelNotation, SCOPE_READINGS, SINGLE_SCOPES } from "./notation";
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

// Inventories print a notation key instead of an amount that is not estimated
// (NE), not occurring (NO), included elsewhere (IE), not applicable (NA) or
// confidential (C).
const FIELDS: readonly AdapterField[] = [
  {
    id: "ghgi.emissions_cell",
    valueKind: "number",
    conversion: co2eConversion,
    notations: ["NE", "NO", "IE", "NA", "C"],
    acceptedQuantities: ["absolute"],
    acceptedScopes: SINGLE_SCOPES,
    labelNotation: ghgiLabelNotation,
  },
];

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
      fields: FIELDS,
      claims: CLAIM_FIELDS,
      scopeReadings: SCOPE_READINGS,
    }),
    prompt: "prompt.md",
    additionalPrompts: [],
    fields: FIELDS,
    claims: CLAIM_FIELDS,
    checks: [
      checkComparableTotals,
      checkScopeResolved,
      createGpcReferenceCheck(deps.isKnownGpcReference),
    ],
  };
}
