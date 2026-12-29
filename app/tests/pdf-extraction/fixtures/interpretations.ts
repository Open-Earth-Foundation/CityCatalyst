import type { Interpretation } from "@/backend/pdf-extraction/contracts";
import { printsMinus } from "@/backend/pdf-extraction/normalize";

/**
 * The model's reading of a plainly stated Scope 1 amount in tonnes CO2e with
 * no printed year: nothing for code to flag. It leaves out `number`, which
 * depends on the printed value: see `numberReading`.
 */
export const AFFIRMED_AMOUNT: Interpretation = {
  statement: "affirmed",
  quantity: ["absolute"],
  sign: "positive",
  readings: { scope: "1", year: null },
  unit: "t_CO2e",
  multiplier: null,
  reason: "The text states the amount.",
  reasonQuote: null,
};

/**
 * The same amount with a printed year that is the period it covers, as a
 * careful reader gives it for "In 2022, emissions were 1,200 tCO2e".
 */
export const AFFIRMED_AMOUNT_IN_YEAR: Interpretation = {
  ...AFFIRMED_AMOUNT,
  readings: { scope: "1", year: "reporting" },
};

/** The same for a text value or a notation, which carry no quantity or unit. */
export const AFFIRMED_TEXT: Interpretation = {
  ...AFFIRMED_AMOUNT,
  quantity: null,
  sign: null,
  number: null,
  unit: null,
};

/**
 * The same reading for the two-field test adapter, whose only attribute is the
 * year and which has no conversion: no scope reading and no unit reading.
 */
export function forTwoFields({
  unit: _unit,
  ...interpretation
}: Interpretation): Interpretation {
  const year = interpretation.readings?.year ?? null;
  return { ...interpretation, readings: { year } };
}

/**
 * The reading of a plainly stated text for the CRVA-like test adapter, which
 * has no number field, with no printed category.
 */
export const TEXT_ONLY: Interpretation = {
  statement: "affirmed",
  readings: { category: null },
  reason: "The text states the value.",
  reasonQuote: null,
};

/**
 * The scope a careful reader gives a printed scope in tests: the one scope
 * digit it prints, `combined` for several, `unclear` for none, null when no
 * scope is printed. Tests only; the extractor never reads scope text.
 */
export function scopeReading(
  printedScope: string | null | undefined,
): string | null {
  if (printedScope == null) return null;
  const digits = new Set(printedScope.match(/[123]/g) ?? []);
  if (digits.size === 0) return "unclear";
  return digits.size > 1 ? "combined" : [...digits][0];
}

/**
 * The sign a careful reader gives a printed amount in tests that print no
 * accounting brackets: negative when it starts with a minus sign. Tests only.
 */
export function signReading(printedValue: string): Interpretation["sign"] {
  return printsMinus(printedValue) ? "negative" : "positive";
}

/**
 * The number a careful reader gives a printed amount in tests: its digits, with
 * its decimal mark written as a point; null without a digit. Tests only.
 */
export function numberReading(
  printed: string | null | undefined,
  decimalMark: "." | "," = ".",
): string | null {
  const kept = (printed ?? "").replace(/[^0-9.,]/g, "");
  if (!/[0-9]/.test(kept)) return null;
  return decimalMark === "."
    ? kept.replaceAll(",", "")
    : kept.replaceAll(".", "").replace(",", ".");
}

// The unit texts tests print for each unit the GHGI field lists, before the
// CO2e mark. Symbols keep their case ("Mt" is not "mt"), words do not.
const TEST_UNIT_SYMBOLS = new Map([
  ["t", "t_CO2e"],
  ["kg", "kg_CO2e"],
  ["kt", "kt_CO2e"],
  ["Mt", "Mt_CO2e"],
]);
const TEST_UNIT_WORDS = new Map([
  ["tonne", "t_CO2e"],
  ["tonnes", "t_CO2e"],
  ["metric tonne", "t_CO2e"],
  ["metric tonnes", "t_CO2e"],
  ["metric ton", "t_CO2e"],
  ["metric tons", "t_CO2e"],
  ["kilogram", "kg_CO2e"],
  ["kilograms", "kg_CO2e"],
  ["kilotonne", "kt_CO2e"],
  ["kilotonnes", "kt_CO2e"],
  ["megatonne", "Mt_CO2e"],
  ["megatonnes", "Mt_CO2e"],
]);

/**
 * The GHGI unit a careful reader gives a printed unit in tests: null when none
 * is printed, `other` for a text that is not in the tables above. A test that
 * prints a unit in another form passes its own reading. Tests only; the
 * extractor never reads unit text.
 */
export function unitReading(
  printedUnit: string | null | undefined,
): Interpretation["unit"] {
  if (printedUnit == null) return null;
  const prefix = /^(.*?)\s*CO[2₂][\s-]?eq?$/i
    .exec(printedUnit.trim())?.[1]
    .replace(/\s+/g, " ");
  if (prefix === undefined) return "other";
  return (
    TEST_UNIT_SYMBOLS.get(prefix) ??
    TEST_UNIT_WORDS.get(prefix.toLowerCase()) ??
    "other"
  );
}
