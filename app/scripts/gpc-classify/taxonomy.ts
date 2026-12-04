/**
 * The pinned GPC reference table the classifier may choose from, and the
 * existence check applied to every reference the model returns (CC-1378).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TAXONOMY_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../src/util/GHGI/data/gpc-reference-table.json",
);

export function loadTaxonomy(): {
  refs: Set<string>;
  sha256: string;
  text: string;
} {
  const text = fs.readFileSync(TAXONOMY_PATH, "utf8");
  const entries = JSON.parse(text) as { gpcRefNo: string }[];
  return {
    refs: new Set(entries.map((entry) => entry.gpcRefNo)),
    sha256: createHash("sha256").update(text).digest("hex"),
    text,
  };
}

const ENVELOPE_SCHEMA_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../benchmarks/pdf/schemas/ghgi-envelope.schema.json",
);

/** The gpc_ref values a precomputed envelope may carry (full refs and subsector prefixes such as I.1). */
export function loadEnvelopeRefs(): Set<string> {
  const schema = JSON.parse(fs.readFileSync(ENVELOPE_SCHEMA_PATH, "utf8"));
  return new Set(
    (schema.properties.rows.items.properties.gpc_ref.enum as unknown[]).filter(
      (ref): ref is string => typeof ref === "string",
    ),
  );
}

/**
 * The envelope form of an accepted reference: a subsector partial `I.1.x` is
 * written `I.1`. Approve stores it as the child with the row's scope when one
 * is stated (`I.1.1`), else unsplit (CC-1311, which scorer 3 matches to a key
 * `I.1.x`). A form the envelope does not allow, such as a sector-only `II.x`,
 * has none: null.
 */
export function envelopeRef(ref: string, allowed: Set<string>): string | null {
  const form = ref.endsWith(".x") ? ref.slice(0, -2) : ref;
  return allowed.has(form) ? form : null;
}

/**
 * True when `ref` is in the table, or is a `.x` partial reference (`I.1.x`,
 * `I.x`) whose prefix starts at least one reference in the table.
 */
export function refInTaxonomy(ref: string, refs: Set<string>): boolean {
  if (refs.has(ref)) return true;
  if (!ref.endsWith(".x")) return false;
  const prefix = ref.slice(0, -1);
  if (prefix === "") return false;
  for (const known of refs) if (known.startsWith(prefix)) return true;
  return false;
}
