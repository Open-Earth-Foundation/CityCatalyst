/**
 * Code-side provenance checks on a model's GPC classification (CC-1378). The
 * model decides the reference; this code only accepts or rejects it. A
 * rejected answer leaves the row with no reference.
 */
import type { NullRefRow } from "./rows";
import { refInTaxonomy } from "./taxonomy";

export type Classification = {
  ref: string | null;
  level: "full" | "partial" | "none";
  evidenceQuote: string | null;
  evidencePage: number | null;
  reason: string;
};

export type CheckCode =
  | "ok"
  | "model_none"
  | "ref_not_in_taxonomy"
  | "quote_not_saved"
  | "page_mismatch"
  | "level_mismatch";

const reject = (code: Exclude<CheckCode, "ok">) => ({
  acceptedRef: null,
  code,
});

/**
 * Checks, in order: the model gave a reference; it exists in the pinned table
 * (or is a `.x` partial of one); its level agrees with its form; the quote is
 * one of the row's own saved quotes; and the cited page is a page that quote
 * was saved on.
 */
export function checkClassification(
  row: NullRefRow,
  c: Classification,
  refs: Set<string>,
): { acceptedRef: string | null; code: CheckCode } {
  if (c.level === "none" || c.ref === null) return reject("model_none");
  if (!refInTaxonomy(c.ref, refs)) return reject("ref_not_in_taxonomy");
  const partial = c.ref.endsWith(".x");
  if ((c.level === "partial") !== partial) return reject("level_mismatch");
  const quote = c.evidenceQuote?.trim() ?? "";
  const saved = row.evidence.filter((item) => item.quote.trim() === quote);
  if (quote === "" || saved.length === 0) return reject("quote_not_saved");
  if (!saved.some((item) => item.pdfPage === c.evidencePage))
    return reject("page_mismatch");
  return { acceptedRef: c.ref, code: "ok" };
}
