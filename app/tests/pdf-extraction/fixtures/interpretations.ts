import type { Interpretation } from "@/backend/pdf-extraction/contracts";

/** The model's reading of a plainly stated amount: nothing for code to flag. */
export const AFFIRMED_AMOUNT: Interpretation = {
  statement: "affirmed",
  quantity: "absolute",
  reason: "The text states the amount.",
  reasonQuote: null,
};

/** The same for a text value or a notation, which carry no quantity. */
export const AFFIRMED_TEXT: Interpretation = {
  ...AFFIRMED_AMOUNT,
  quantity: null,
};
