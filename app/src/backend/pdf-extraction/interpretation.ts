/**
 * Checks the model's interpretation of a value. Whether a sentence denies an
 * amount ("were NOT 1200 t"), gives it per resident, prints a unit the field
 * lists ("toneladas de CO2e"), scales it ("5 millones") or prints it as negative
 * ("(196,407)"), which number its digits stand for ("1.200"), and which of the
 * adapter's options a printed attribute is, the model reads; code only checks
 * that the words it cites come from the value's quote, that the citation prints
 * the scale it reports, that its number has the printed digits and that the
 * reading is consistent with what was printed, and leaves anything other than an
 * affirmed amount of accepted kinds, or an attribute read as an option the
 * adapter does not accept, inconclusive. It never verifies anything.
 */
import type {
  AdapterAttribute,
  AdapterField,
  CandidateOutput,
  Interpretation,
  InterpretationQuantity,
  ObservationValueKind,
} from "./contracts";
import { printsMinus, readNumber } from "./normalize";
import { occurs, type TextMatch } from "./text-match";

export type InterpretationIssueCode =
  "interpretation_unsupported" | "interpretation_flagged";

/**
 * One interpretation issue and the claim it leaves inconclusive. `check` names a
 * consistency check for whoever resolves the issue; statement and quantity
 * flags carry none.
 */
export interface InterpretationFlag {
  code: InterpretationIssueCode;
  /** `value`, `unit` or an attribute. */
  field: string;
  check?:
    | "scale_not_in_quote"
    | "scale_without_multiplier"
    | "multiplier_without_scale"
    | "scale_in_unit"
    | "duplicate_quantity"
    | "sign"
    | "number"
    | "attribute_without_reading"
    | "reading_without_attribute"
    | "reading_not_accepted"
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
  attributes: readonly AdapterAttribute[];
  printed: CandidateOutput["observations"][number]["printed"];
  /** The quote `claimEvidence.value` cites; undefined when it cites none. */
  valueQuote: string | undefined;
  /** Whether the citation prints the scale (see `scalePrinted` in the verifier). */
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
  // The citation prints the scale (`scalePrinted`, checked by the verifier).
  // What it multiplies the value by is the model's reading, which exists exactly
  // when a scale is printed.
  const scale = input.printed.scale ?? null;
  const printedUnit = input.printed.unit ?? null;
  const multiplier = interpretation.multiplier ?? null;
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
    printedUnit !== null &&
    occurs(printedUnit, scale, textMatch)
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
  const quantity = interpretation.quantity ?? null;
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
  const sign = interpretation.sign ?? null;
  if (
    amount &&
    (sign === null ||
      sign === "unclear" ||
      (sign === "positive" && printsMinus(input.printed.value)))
  )
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "sign",
    });
  // Only amounts have a number. A missing or malformed one, or one with other
  // digits than the printed value, is no reading of it.
  if (amount && readNumber(interpretation.number, input.printed.value) === null)
    flags.push({
      code: "interpretation_flagged",
      field: "value",
      check: "number",
    });
  // A reading says which option a printed attribute is, so it exists exactly
  // when the attribute is printed. A reading of an attribute that is not printed
  // has nothing to describe, so it leaves the value inconclusive.
  for (const { id, options, accepted } of input.attributes) {
    if (!options) continue;
    const reading = interpretation.readings?.[id] ?? null;
    if ((input.printed[id] ?? null) === null) {
      if (reading !== null)
        flags.push({
          code: "interpretation_flagged",
          field: "value",
          check: "reading_without_attribute",
        });
    } else if (reading === null) {
      flags.push({
        code: "interpretation_flagged",
        field: id,
        check: "attribute_without_reading",
      });
    } else if (!accepted?.includes(reading)) {
      flags.push({
        code: "interpretation_flagged",
        field: id,
        check: "reading_not_accepted",
      });
    }
  }
  // The unit reading names the printed unit among the units the field
  // converts, so it exists exactly when the field has a conversion and a unit
  // is printed. A reading of "unclear" is checked where the unit claim is
  // verified, a unit the field does not list where the amount is converted.
  const unit = interpretation.unit ?? null;
  if (field.conversion && printedUnit !== null) {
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
