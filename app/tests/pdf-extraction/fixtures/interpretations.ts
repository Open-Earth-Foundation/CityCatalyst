import type { Interpretation } from "@/backend/pdf-extraction/contracts";
import { printsMinus } from "@/backend/pdf-extraction/normalize";

/**
 * The model's reading of a plainly stated Scope 1 amount with no printed
 * year: nothing for code to flag.
 */
export const AFFIRMED_AMOUNT: Interpretation = {
  statement: "affirmed",
  quantity: ["absolute"],
  sign: "positive",
  period: null,
  scope: "1",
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
  period: "reporting",
};

/** The same for a text value or a notation, which carry no quantity. */
export const AFFIRMED_TEXT: Interpretation = {
  ...AFFIRMED_AMOUNT,
  quantity: null,
  sign: null,
};

/**
 * The same reading for an adapter without the scope claim, whose schema has
 * no `interpretation.scope`.
 */
export function withoutScope(interpretation: Interpretation): Interpretation {
  const { scope: _scope, ...rest } = interpretation;
  return rest;
}

/**
 * The scope a careful reader gives a printed scope in tests: the one scope
 * digit it prints, `combined` for several, `unclear` for none, null when no
 * scope is printed. Tests only; the extractor never reads scope text.
 */
export function scopeReading(
  printedScope: string | null | undefined,
): Interpretation["scope"] {
  if (printedScope == null) return null;
  const digits = new Set(printedScope.match(/[123]/g) ?? []);
  if (digits.size === 0) return "unclear";
  return digits.size > 1 ? "combined" : ([...digits][0] as "1" | "2" | "3");
}

/**
 * The sign a careful reader gives a printed amount in tests that print no
 * accounting brackets: negative when it starts with a minus sign. Tests only.
 */
export function signReading(printedValue: string): Interpretation["sign"] {
  return printsMinus(printedValue) ? "negative" : "positive";
}
