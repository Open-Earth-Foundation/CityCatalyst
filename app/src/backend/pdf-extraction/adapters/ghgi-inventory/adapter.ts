import path from "node:path";
import {
  type AdapterAttribute,
  type AdapterField,
  buildCandidateSchema,
  type ExtractionAdapter,
} from "../../contracts";
import {
  checkComparableTotals,
  checkScopeResolved,
  createGpcReferenceCheck,
} from "./checks";
import { SCOPE_OPTIONS, SINGLE_SCOPES } from "./notation";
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
    accepts: { quantities: ["absolute"] },
  },
];

// The prompt says what each option means.
const ATTRIBUTES: readonly AdapterAttribute[] = [
  { id: "scope", options: SCOPE_OPTIONS, accepted: SINGLE_SCOPES },
  // `reporting`: the printed year is the period the value itself covers. It is
  // not the year the request asks for (`reportingYear`), which nothing selects
  // yet: a table of several years returns the values of every year (see "The
  // requested year" in docs/PdfExtractionResultContract.md).
  { id: "year", options: ["reporting", "other"], accepted: ["reporting"] },
  { id: "rowLabel" },
  { id: "reference" },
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
      attributes: ATTRIBUTES,
    }),
    prompt: "prompt.md",
    additionalPrompts: [],
    fields: FIELDS,
    attributes: ATTRIBUTES,
    checks: [
      checkComparableTotals,
      checkScopeResolved,
      createGpcReferenceCheck(deps.isKnownGpcReference),
    ],
  };
}
