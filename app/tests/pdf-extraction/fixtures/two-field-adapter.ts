import path from "node:path";
import * as z from "zod/v4";
import {
  type AdapterAttribute,
  type AdapterField,
  buildCandidateSchema,
  type ExtractionAdapter,
} from "@/backend/pdf-extraction/contracts";

/**
 * A second adapter, for tests only and never registered: one number field and
 * one text field, no conversion and no scope. It shows the core is not shaped
 * around the GHGI adapter.
 */
const ATTRIBUTES: readonly AdapterAttribute[] = [
  { id: "year", options: ["reporting", "other"], accepted: ["reporting"] },
];
const FIELDS: readonly AdapterField[] = [
  {
    id: "population",
    valueKind: "number",
    accepts: { quantities: ["absolute"] },
  },
  { id: "hazard", valueKind: "text" },
];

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
    fields: FIELDS,
    attributes: ATTRIBUTES,
  }),
  prompt: "prompt.md",
  additionalPrompts: [],
  fields: FIELDS,
  attributes: ATTRIBUTES,
  checks: [],
};
