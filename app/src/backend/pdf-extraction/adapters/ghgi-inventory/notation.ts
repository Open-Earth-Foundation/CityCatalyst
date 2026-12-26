// The sector numerals of GPC references that GHG inventories print in their
// row labels, and the scope readings. The numerals are read as notation
// (letters, digits and dots), never as words; what a printed scope names is the
// model's reading.
import type { LabelNotation } from "../../contracts";

/**
 * What the model may read a printed scope as: one GHG scope, `combined` when
 * it names more than one ("Scope 1 and 2"), `unclear` when it cannot tell.
 */
export const SCOPE_READINGS = ["1", "2", "3", "combined", "unclear"] as const;
/** The scope readings an inventory can place an amount under. */
export const SINGLE_SCOPES: readonly string[] = ["1", "2", "3"];

// The sector numerals of a GPC reference such as "I.1" or "III.4.2".
const SECTION = "(?:VII|VI|V|IV|III|II|I)";

export const ghgiLabelNotation: LabelNotation = {
  // "I.1", "II.", "III.4.2" before a row label.
  rowLabelNumber: new RegExp(`${SECTION}(?:\\.\\d+)*[.)]?`, "u"),
  // A reference wherever it is printed: a sector numeral and its digit groups.
  reference: new RegExp(`(?<![\\p{L}\\p{N}])${SECTION}(?:\\.\\d+)+`, "u"),
};
