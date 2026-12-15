/**
 * Checks the model's interpretation of a value. Whether a sentence denies an
 * amount ("were NOT 1200 t"), gives it per resident or prints a publication
 * year is natural language, which the model reads; code only checks that the
 * words it cites come from the value's quote, that the reading is consistent
 * with what was printed, and sends anything other than an affirmed amount of
 * accepted kinds for its reporting period to review. It never verifies
 * anything.
 */
import type {
  AdapterField,
  Interpretation,
  InterpretationQuantity,
  ObservationValueKind,
} from "./contracts";
import type { TextMatch } from "./text-match";

export const INTERPRETATION_ISSUE_CODES = [
  "interpretation_unsupported",
  "interpretation_flagged",
] as const;
export type InterpretationIssueCode =
  (typeof INTERPRETATION_ISSUE_CODES)[number];

/**
 * One interpretation issue and the claim it sends to review. `check` names a
 * consistency check for the reviewer; statement and quantity flags carry none.
 */
export interface InterpretationFlag {
  code: InterpretationIssueCode;
  field: "value" | "year";
  check?:
    | "duplicate_quantity"
    | "period"
    | "year_without_period"
    | "period_without_year";
}

const DEFAULT_QUANTITIES: readonly InterpretationQuantity[] = ["absolute"];

/** The issues the interpretation raises, the unsupported citation first. */
export function checkInterpretation(input: {
  interpretation: Interpretation;
  field: AdapterField;
  valueKind: ObservationValueKind;
  /** The quote `claimEvidence.value` cites; undefined when it cites none. */
  valueQuote: string | undefined;
  /** The printed year claim; null when none is printed. */
  printedYear: string | null;
  textMatch: TextMatch;
}): InterpretationFlag[] {
  const { interpretation, field, textMatch } = input;
  const flags: InterpretationFlag[] = [];
  const { reasonQuote } = interpretation;
  if (
    reasonQuote !== null &&
    !(
      input.valueQuote !== undefined &&
      textMatch
        .normalize(input.valueQuote)
        .includes(textMatch.normalize(reasonQuote))
    )
  ) {
    flags.push({ code: "interpretation_unsupported", field: "value" });
  }
  // Only amounts have a quantity; text values and notations ignore it. An
  // empty set means the model could not tell what kind of amount it is.
  const amount = field.valueKind === "number" && input.valueKind === "value";
  const accepted = field.acceptedQuantities ?? DEFAULT_QUANTITIES;
  const { quantity } = interpretation;
  if (
    interpretation.statement !== "affirmed" ||
    (amount &&
      (quantity === null ||
        quantity.length === 0 ||
        quantity.some((kind) => !accepted.includes(kind))))
  ) {
    flags.push({ code: "interpretation_flagged", field: "value" });
  } else if (
    amount &&
    quantity !== null &&
    new Set(quantity).size < quantity.length
  )
    // Only worth its own issue when nothing else already flags the value.
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "duplicate_quantity",
    });
  // The period is what the printed year is to the value, so it exists exactly
  // when a year is printed. Without a year, a period has nothing to describe
  // and the value goes to review.
  const { period } = interpretation;
  if (input.printedYear === null) {
    if (period !== null)
      flags.push({
        code: "interpretation_flagged",
        field: "value",
        check: "period_without_year",
      });
  } else if (period === null) {
    flags.push({
      code: "interpretation_flagged",
      field: "year",
      check: "year_without_period",
    });
  } else if (period !== "reporting") {
    flags.push({
      code: "interpretation_flagged",
      field: "year",
      check: "period",
    });
  }
  return flags;
}
