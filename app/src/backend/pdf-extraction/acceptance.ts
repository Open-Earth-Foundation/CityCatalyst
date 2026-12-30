/**
 * Decides whether the field accepts an observation, from what the adapter
 * declares: the statements and kinds of amount a field accepts
 * (`AdapterField.accepts`) and the options each attribute accepts
 * (`AdapterAttribute.accepted`). Whether a sentence denies an amount or gives
 * it per resident, and which option a printed attribute is, the model reads;
 * code only compares those readings with the lists. A reading code has reason
 * to doubt rejects nothing.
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
 * `undetermined` when the observation failed, when code found the reading
 * unsupported (`interpretation_unsupported`, a misplaced scale included), when
 * code could not tell which text the evidence was read from
 * (`source_artifact_unavailable`: nothing about the quote was checked), or
 * when a reading the rule needs is unclear, empty or missing. Else `rejected`
 * when the statement, a kind of amount or a printed attribute's reading is
 * outside what the field and the attribute accept. Else `accepted`.
 *
 * The rule needs the statement; for an amount (a number field's value, not a
 * notation) its kinds of amount; and the reading of each printed attribute
 * that has options. An attribute that is not printed has no reading to need.
 * A failed observation is never rejected: code could not show that the page
 * says what the model read, so a rejection of that reading proves nothing.
 * Acceptance does not depend on the rest of verification: an accepted value
 * may still be inconclusive.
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
      issue.code === "interpretation_unsupported" ||
      issue.code === "source_artifact_unavailable",
  );
  if (input.status === "failed" || doubted) return "undetermined";

  const amount = field.valueKind === "number" && input.valueKind === "value";
  const quantity = interpretation.quantity ?? null;
  const readings = input.attributes.flatMap(({ id, options, accepted }) =>
    options && (input.printed[id] ?? null) !== null
      ? [{ reading: interpretation.readings?.[id] ?? null, accepted }]
      : [],
  );
  if (
    interpretation.statement === "unclear" ||
    (amount && (quantity === null || quantity.length === 0)) ||
    readings.some(
      ({ reading }) => reading === null || reading === READING_UNCLEAR,
    )
  )
    return "undetermined";

  const quantities = acceptedQuantities(field);
  if (
    !acceptedStatements(field).includes(interpretation.statement) ||
    (amount && (quantity ?? []).some((kind) => !quantities.includes(kind))) ||
    readings.some(
      ({ reading, accepted }) =>
        reading !== null && !(accepted ?? []).includes(reading),
    )
  )
    return "rejected";
  return "accepted";
}
