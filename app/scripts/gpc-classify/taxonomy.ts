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
