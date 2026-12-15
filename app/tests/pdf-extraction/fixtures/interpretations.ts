import type { Interpretation } from "@/backend/pdf-extraction/contracts";

/**
 * The model's reading of a plainly stated amount with no printed year: nothing
 * for code to flag.
 */
export const AFFIRMED_AMOUNT: Interpretation = {
  statement: "affirmed",
  quantity: ["absolute"],
  period: null,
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
};
