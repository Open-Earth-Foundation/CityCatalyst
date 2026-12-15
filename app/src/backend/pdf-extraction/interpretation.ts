/**
 * Checks the model's interpretation of a value. Whether a sentence denies an
 * amount ("were NOT 1200 t") or gives it per resident is natural language,
 * which the model reads; code only checks that the words it cites come from
 * the value's quote, and sends anything other than an affirmed amount of
 * accepted kinds to review. It never verifies anything.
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

const DEFAULT_QUANTITIES: readonly InterpretationQuantity[] = ["absolute"];

/** The issues the interpretation raises, the unsupported citation first. */
export function checkInterpretation(input: {
  interpretation: Interpretation;
  field: AdapterField;
  valueKind: ObservationValueKind;
  /** The quote `claimEvidence.value` cites; undefined when it cites none. */
  valueQuote: string | undefined;
  textMatch: TextMatch;
}): InterpretationIssueCode[] {
  const { interpretation, field, textMatch } = input;
  const codes: InterpretationIssueCode[] = [];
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
    codes.push("interpretation_unsupported");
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
    codes.push("interpretation_flagged");
  }
  return codes;
}
