/**
 * Checks the model's interpretation of a value. Whether a sentence denies an
 * amount ("were NOT 1200 t"), gives it per resident, prints a publication year,
 * names one scope ("Escopo 1", "Scope 1 and 2"), prints a unit the field lists
 * ("toneladas de CO2e"), scales it ("5 millones") or prints it as negative
 * ("(196,407)") is natural language, which the model reads; code only checks
 * that the words it cites come from the value's quote, that the scale it
 * reports is printed with the value and that the reading is consistent with
 * what was printed, and leaves anything other than an affirmed amount of
 * accepted kinds for its reporting period inconclusive. It never verifies
 * anything.
 */
import type {
  AdapterField,
  Interpretation,
  InterpretationQuantity,
  ObservationValueKind,
} from "./contracts";
import { printsMinus } from "./normalize";
import { occurs, type TextMatch } from "./text-match";

export const INTERPRETATION_ISSUE_CODES = [
  "interpretation_unsupported",
  "interpretation_flagged",
] as const;
export type InterpretationIssueCode =
  (typeof INTERPRETATION_ISSUE_CODES)[number];

/**
 * One interpretation issue and the claim it leaves inconclusive. `check` names a
 * consistency check for whoever resolves the issue; statement and quantity
 * flags carry none.
 */
export interface InterpretationFlag {
  code: InterpretationIssueCode;
  field: "value" | "year" | "scope" | "unit";
  check?:
    | "scale_not_in_quote"
    | "scale_without_multiplier"
    | "multiplier_without_scale"
    | "scale_in_unit"
    | "duplicate_quantity"
    | "sign"
    | "period"
    | "year_without_period"
    | "period_without_year"
    | "scope_without_reading"
    | "reading_without_scope"
    | "unit_without_reading"
    | "reading_without_unit";
}

const DEFAULT_QUANTITIES: readonly InterpretationQuantity[] = ["absolute"];

/**
 * Whether the reading is definite and the field does not accept it: the
 * document denies the value or makes it depend on something, or the amount is
 * of a kind the field does not report. Such a value is left out. An uncertain
 * reading ("unclear", no kind of amount) is not a rejection.
 */
export function rejectsReading(
  interpretation: Interpretation,
  field: AdapterField,
  valueKind: ObservationValueKind,
): boolean {
  const amount = field.valueKind === "number" && valueKind === "value";
  const accepted = field.acceptedQuantities ?? DEFAULT_QUANTITIES;
  return (
    interpretation.statement === "negated" ||
    interpretation.statement === "conditional" ||
    (amount &&
      (interpretation.quantity ?? []).some((kind) => !accepted.includes(kind)))
  );
}

/** The issues the interpretation raises, the unsupported citation first. */
export function checkInterpretation(input: {
  interpretation: Interpretation;
  field: AdapterField;
  valueKind: ObservationValueKind;
  /** The printed value claim (`printed.value`). */
  printedValue: string;
  /** The quote `claimEvidence.value` cites; undefined when it cites none. */
  valueQuote: string | undefined;
  /** The printed year claim; null when none is printed. */
  printedYear: string | null;
  /** The printed scope claim; null when none is printed. */
  printedScope: string | null;
  /** The printed unit claim; null when none is printed. */
  printedUnit: string | null;
  /** The printed scale (`printed.scale`); null when none is printed. */
  printedScale: string | null;
  /** Whether the printed scale is printed where it scales the value. */
  scalePrinted: boolean;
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
  // A scale is printed with the value (`scalePrinted`, checked by the
  // verifier). What it multiplies the value by is the model's reading, which
  // exists exactly when a scale is printed.
  const scale = input.printedScale;
  const { multiplier } = interpretation;
  if (scale !== null && !input.scalePrinted)
    flags.push({
      code: "interpretation_unsupported",
      field: "value",
      check: "scale_not_in_quote",
    });
  if (scale !== null && multiplier === null)
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "scale_without_multiplier",
    });
  else if (scale === null && multiplier !== null)
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "multiplier_without_scale",
    });
  // A scale the model also left inside the unit ("thousand" and "thousand tonnes
  // CO2e") may be counted twice: in the unit reading and in the multiplier.
  // Both texts are the model's own.
  if (
    scale !== null &&
    input.printedUnit !== null &&
    occurs(input.printedUnit, scale, textMatch)
  )
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "scale_in_unit",
    });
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
  // Only amounts have a sign. The model reads it; a reading of "positive"
  // contradicts a printed minus sign.
  const { sign } = interpretation;
  if (
    amount &&
    (sign === null ||
      sign === "unclear" ||
      (sign === "positive" && printsMinus(input.printedValue)))
  )
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "sign",
    });
  // The period is what the printed year is to the value, so it exists exactly
  // when a year is printed. Without a year, a period has nothing to describe
  // and the value is inconclusive.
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
  // The scope reading names the printed scope, so it exists exactly when a
  // scope is printed. Whether the field accepts the reading is checked where
  // the scope claim is verified (`AdapterField.acceptedScopes`). An adapter
  // without the scope claim has neither.
  const scope = interpretation.scope ?? null;
  if (input.printedScope === null) {
    if (scope !== null)
      flags.push({
        code: "interpretation_flagged",
        field: "value",
        check: "reading_without_scope",
      });
  } else if (scope === null) {
    flags.push({
      code: "interpretation_flagged",
      field: "scope",
      check: "scope_without_reading",
    });
  }
  // The unit reading names the printed unit among the units the field
  // converts, so it exists exactly when the field has a conversion and a unit
  // is printed. A reading of "unclear" is checked where the unit claim is
  // verified, a unit the field does not list where the amount is converted.
  const unit = interpretation.unit ?? null;
  if (field.conversion && input.printedUnit !== null) {
    if (unit === null)
      flags.push({
        code: "interpretation_flagged",
        field: "unit",
        check: "unit_without_reading",
      });
  } else if (unit !== null) {
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "reading_without_unit",
    });
  }
  return flags;
}
