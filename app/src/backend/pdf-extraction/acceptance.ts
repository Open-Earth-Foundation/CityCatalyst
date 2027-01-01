/**
 * Decides whether the field accepts an observation, from what the adapter
 * declares: the statements and kinds of amount a field accepts
 * (`AdapterField.accepts`) and the options each attribute accepts
 * (`AdapterAttribute.accepted`). Whether a sentence denies an amount or gives
 * it per resident, and which option a printed attribute is, the model reads;
 * code only compares those readings with the lists. Only the field's lists
 * reject; an attribute's options decide whether it verifies, and a reading
 * code has reason to doubt rejects nothing.
 */
import {
  type Acceptance,
  type AdapterAttribute,
  type AdapterField,
  type CandidateOutput,
  type FieldStatus,
  type Interpretation,
  type InterpretationQuantity,
  type InterpretationStatement,
  type IssueDraft,
  type ObservationValueKind,
  READING_UNCLEAR,
} from "./contracts";

const DEFAULT_STATEMENTS: readonly InterpretationStatement[] = ["affirmed"];
const DEFAULT_QUANTITIES: readonly InterpretationQuantity[] = ["absolute"];

/** The statements the field accepts; without a list, only "affirmed". */
export function acceptedStatements(
  field: AdapterField,
): readonly InterpretationStatement[] {
  return field.accepts?.statements ?? DEFAULT_STATEMENTS;
}

/** The kinds of amount a number field accepts; without a list, only "absolute". */
export function acceptedQuantities(
  field: AdapterField,
): readonly InterpretationQuantity[] {
  return field.accepts?.quantities ?? DEFAULT_QUANTITIES;
}

/**
 * Decides in this order:
 * 1. `undetermined` when the observation failed, when code found the reading
 *    unsupported (`interpretation_unsupported`) or when code could not tell
 *    which text the evidence was read from (`source_artifact_unavailable`:
 *    nothing about the quote was checked). A scale the citation does not print
 *    (check `scale_not_in_quote`) casts no doubt on the statement or the kind
 *    of amount, so it does not count here.
 * 2. Else `rejected` when the statement or a kind of amount is definite and
 *    outside what the field accepts (`AdapterField.accepts`). A clear
 *    disqualifying reading wins over an unclear or missing other one: a
 *    negation of an amount of no kind is rejected.
 * 3. Else `undetermined` when a reading the rule needs is unclear, empty or
 *    missing, or a printed attribute is read as an option it does not accept.
 * 4. Else `accepted`.
 *
 * The rule needs the statement; for an amount (a number field's value, not a
 * notation) its kinds of amount; and the reading of each printed attribute
 * that has options. An attribute that is not printed has no reading to need.
 * Only the field's own rules reject: an attribute's `accepted` options decide
 * whether the attribute verifies, so a reading outside them leaves the
 * observation for a second reading. A failed observation is never rejected:
 * code could not show that the page says what the model read, so a rejection
 * of that reading proves nothing. Acceptance does not depend on the rest of
 * verification: an accepted value may still be inconclusive.
 */
export function acceptanceOf(input: {
  /** The observation's final status. */
  status: FieldStatus;
  interpretation: Interpretation;
  field: AdapterField;
  valueKind: ObservationValueKind;
  attributes: readonly AdapterAttribute[];
  printed: CandidateOutput["observations"][number]["printed"];
  /** The issues of this observation. */
  issues: readonly IssueDraft[];
}): Acceptance {
  const { interpretation, field } = input;
  const doubted = input.issues.some(
    (issue) =>
      (issue.code === "interpretation_unsupported" &&
        issue.detail?.check !== "scale_not_in_quote") ||
      issue.code === "source_artifact_unavailable",
  );
  if (input.status === "failed" || doubted) return "undetermined";

  const { statement } = interpretation;
  const amount = field.valueKind === "number" && input.valueKind === "value";
  const quantity = interpretation.quantity ?? null;
  const quantities = acceptedQuantities(field);
  // An unclear statement is not a definite reading, so it never rejects;
  // registration keeps "unclear" out of `accepts.statements`.
  if (
    (statement !== "unclear" &&
      !acceptedStatements(field).includes(statement)) ||
    (amount && (quantity ?? []).some((kind) => !quantities.includes(kind)))
  )
    return "rejected";

  // A printed attribute whose reading is missing, unclear or not accepted.
  const attributeOpen = input.attributes.some(({ id, options, accepted }) => {
    if (!options || (input.printed[id] ?? null) === null) return false;
    const reading = interpretation.readings?.[id] ?? null;
    return (
      reading === null ||
      reading === READING_UNCLEAR ||
      !(accepted ?? []).includes(reading)
    );
  });
  if (
    statement === "unclear" ||
    (amount && (quantity === null || quantity.length === 0)) ||
    attributeOpen
  )
    return "undetermined";
  return "accepted";
}
