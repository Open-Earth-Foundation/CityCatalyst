// The labels with digits that GHG inventories print around their amounts,
// gas formulas and the sector numerals of GPC references, and the scope
// readings. Each label is read as notation (letters, digits and dots), never
// as a word; what a printed scope names is the model's reading.
import type { LabelNotation } from "../../contracts";

/**
 * What the model may read a printed scope as: one GHG scope, `combined` when
 * it names more than one ("Scope 1 and 2"), `unclear` when it cannot tell.
 */
export const SCOPE_READINGS = ["1", "2", "3", "combined", "unclear"] as const;
/** The scope readings an inventory can place an amount under. */
export const SINGLE_SCOPES: readonly string[] = ["1", "2", "3"];

// The digit of a gas formula: "CO2", "CH4", "N2O", "SF6", "NF3".
const GAS_FORMULA_DIGITS: Record<string, string> = {
  CO: "2",
  CH: "4",
  N: "2",
  SF: "6",
  NF: "3",
};

// The sector numerals of a GPC reference such as "I.1" or "III.4.2".
const SECTION = "(?:VII|VI|V|IV|III|II|I)";
const SECTION_PREFIX = new RegExp(`(?<![\\p{L}\\p{N}])${SECTION}\\.$`, "u");

export const ghgiLabelNotation: LabelNotation = {
  /**
   * A gas formula's digit or a section numeral's digits close a name, so the
   * amount after them is read: "CO2 850.2" yields "850.2", "I.1 200" yields
   * "200". The "2" of "N2" belongs to a formula only in "N2O".
   */
  nameDigits(before, token, after) {
    if (SECTION_PREFIX.test(before)) return /^\d+(?:\.\d+)*$/.test(token);
    const gas = /(?<!\p{L})(CO|CH|N|SF|NF)$/u.exec(before)?.[1];
    if (gas === undefined || GAS_FORMULA_DIGITS[gas] !== token) return false;
    return gas !== "N" || after.startsWith("O");
  },
  // "I.1", "II.", "III.4.2" before a row label.
  rowLabelNumber: new RegExp(`${SECTION}(?:\\.\\d+)*[.)]?`, "u"),
  // A reference wherever it is printed: a sector numeral and its digit groups.
  reference: new RegExp(`(?<![\\p{L}\\p{N}])${SECTION}(?:\\.\\d+)+`, "u"),
};
