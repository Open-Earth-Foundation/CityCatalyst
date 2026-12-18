import path from "node:path";
import * as z from "zod/v4";
import {
  type AdapterField,
  buildCandidateSchema,
  type CheckedResult,
  type ClaimField,
  type ExtractionAdapter,
  type FieldStatus,
} from "@/backend/pdf-extraction/contracts";

/**
 * A test adapter shaped like the CRVA module, never registered. CRVA returns
 * structured values such as A2.1b, a list of `{ name, description }` items.
 * The core keeps one string per value, so each part is a text field of the
 * group "A2.1b"; an observation's `group` says which item it belongs to.
 */
const CLAIMS: readonly ClaimField[] = ["value"];
const WATER_BODIES = "A2.1b";
const FIELDS: readonly AdapterField[] = [
  { id: "A1.1", valueKind: "text" },
  { id: "A2.1b.name", valueKind: "text", group: WATER_BODIES },
  { id: "A2.1b.description", valueKind: "text", group: WATER_BODIES },
];

export const crvaLikeAdapter: ExtractionAdapter = {
  id: "test.crva_like",
  version: "1.0.0",
  resourceDir: path.join(
    process.cwd(),
    "tests/pdf-extraction/fixtures/crva-like-adapter",
  ),
  matches: [{ module: "test", category: "crva_like" }],
  contextSchema: z.unknown(),
  outputSchema: buildCandidateSchema({ fields: FIELDS, claims: CLAIMS }),
  prompt: "prompt.md",
  additionalPrompts: [],
  fields: FIELDS,
  claims: CLAIMS,
  checks: [],
};

/** How a reader names a grouped value: "A2.1b[0].name". */
export function displayKey(fieldId: string, group: number | null): string {
  const field = FIELDS.find((f) => f.id === fieldId);
  if (!field?.group || group === null) return fieldId;
  return `${field.group}[${group}]${fieldId.slice(field.group.length)}`;
}

type WaterBodyPart = "name" | "description";

export interface WaterBody {
  /** The group index the parts share, so `displayKey` and the item agree. */
  index: number;
  name: string | null;
  description: string | null;
  /** Each part keeps its own verification status; null when the part is missing. */
  statuses: Record<WaterBodyPart, FieldStatus | null>;
}

const PART_OF_FIELD: Record<string, WaterBodyPart> = {
  "A2.1b.name": "name",
  "A2.1b.description": "description",
};

/**
 * Rebuilds the A2.1b items by group index, as a CRVA adapter would. The
 * pairing rests on shared evidence: the core verifies an item's parts only
 * when they all cite the same evidence item. An observation without a group
 * index cannot be placed; the core already left it inconclusive. A part given
 * twice for one item keeps its first value and is never left verified.
 */
export function assembleGroups(result: CheckedResult): WaterBody[] {
  const items = new Map<number, WaterBody>();
  for (const o of result.observations) {
    const part = PART_OF_FIELD[o.fieldId];
    if (!part || o.group === null) continue;
    const item = items.get(o.group) ?? {
      index: o.group,
      name: null,
      description: null,
      statuses: { name: null, description: null },
    };
    if (item[part] !== null) {
      if (item.statuses[part] === "verified")
        item.statuses[part] = "inconclusive";
      continue;
    }
    item[part] = o.printed.value;
    item.statuses[part] = o.verification.status;
    items.set(o.group, item);
  }
  return [...items].sort(([a], [b]) => a - b).map(([, item]) => item);
}
