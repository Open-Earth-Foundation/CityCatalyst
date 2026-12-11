import path from "node:path";
import * as z from "zod/v4";
import {
  buildCandidateSchema,
  type ClaimField,
  type ExtractionAdapter,
} from "@/backend/pdf-extraction/contracts";

/**
 * A second adapter, for tests only and never registered: one number field and
 * one text field, no conversion and no scope. It shows the core is not shaped
 * around the GHGI adapter.
 */
const CLAIMS: readonly ClaimField[] = ["value", "unit", "year"];

export const twoFieldAdapter: ExtractionAdapter = {
  id: "test.two_fields",
  version: "1.0.0",
  resourceDir: path.join(
    process.cwd(),
    "tests/pdf-extraction/fixtures/two-field-adapter",
  ),
  matches: [{ module: "test", category: "two_fields" }],
  contextSchema: z.unknown(),
  outputSchema: buildCandidateSchema({
    fieldIds: ["population", "hazard"],
    claims: CLAIMS,
  }),
  prompt: "prompt.md",
  additionalPrompts: [],
  fields: [
    { id: "population", valueKind: "number" },
    { id: "hazard", valueKind: "text" },
  ],
  claims: CLAIMS,
  checks: [],
};
