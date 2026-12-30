import Decimal from "decimal.js";
import type { CheckedObservation, IssueDraft } from "../../contracts";
import { applyMultiplier, convert } from "../../normalize";
import { SINGLE_SCOPES } from "./notation";
import { co2eConversion } from "./units";

/**
 * One unit of the last printed digit of a figure, in tonnes: "692" kt has a step
 * of 1000, "692.3" kt of 100, "1.2" with the scale million of 100000. It counts
 * the digits the model's reading keeps after the point and does not guess that
 * "13,840,000" is rounded to thousands. Zero when the observation has no reading
 * of its number or of its unit: such a figure gets no rounding allowance.
 */
function stepOf(o: CheckedObservation): Decimal {
  const { number, multiplier } = o.interpretation;
  const unit = o.parsed?.unit;
  if (number == null || unit == null || !co2eConversion.rules.has(unit))
    return new Decimal(0);
  const point = number.indexOf(".");
  const decimals = point === -1 ? 0 : number.length - point - 1;
  const lastDigit = new Decimal(`1e-${decimals}`);
  const scaled =
    multiplier == null ? lastDigit : applyMultiplier(lastDigit, multiplier);
  return new Decimal(convert(scaled, unit, co2eConversion).value);
}

/**
 * Compares each reported total with the sum of its components. A total is
 * skipped, with no issue, when it cannot be checked completely: the total is not
 * normalized, or any of its components is not normalized, prints a different
 * scope or year, has a different normalized unit, or points at itself. A partial
 * sum would raise a false mismatch. A notation (NE, IE) is never normalized,
 * so a total that is one, or has one as a component, is skipped: a notation is
 * neither a number nor zero. A `componentOf` that points at no other
 * observation is reported by the core (`invalid_component`), not here.
 *
 * Reports publish rounded figures, so a gap is a mismatch only when rounding
 * cannot explain it: when it is larger than half the step of the total plus
 * half the step of each component (`stepOf`). This is the worst case of
 * rounding, so the allowance grows with the number of components, and a real
 * error inside it raises nothing. Reading the same rounded figures again would
 * not close such a gap.
 * Issue ids are `i<n>` in output order; the caller assigns final ids.
 */
export function checkComparableTotals(
  observations: CheckedObservation[],
): IssueDraft[] {
  const componentsByTotal = new Map<
    number,
    Array<{ index: number; observation: CheckedObservation }>
  >();
  observations.forEach((observation, index) => {
    if (observation.componentOf == null) return;
    const list = componentsByTotal.get(observation.componentOf) ?? [];
    list.push({ index, observation });
    componentsByTotal.set(observation.componentOf, list);
  });

  const issues: IssueDraft[] = [];
  for (const [totalIndex, components] of componentsByTotal) {
    const total = observations[totalIndex];
    if (!total?.normalized) continue;
    const comparable = components.every(
      ({ index, observation: c }) =>
        index !== totalIndex &&
        c.normalized &&
        c.normalized.unit === total.normalized!.unit &&
        (c.printed.scope ?? null) === (total.printed.scope ?? null) &&
        (c.printed.year ?? null) === (total.printed.year ?? null),
    );
    if (!comparable) continue;
    const reportedTotal = new Decimal(total.normalized.value);
    const componentSum = components.reduce(
      (sum, c) => sum.plus(c.observation.normalized!.value),
      new Decimal(0),
    );
    const difference = reportedTotal.minus(componentSum);
    const allowance = [total, ...components.map((c) => c.observation)].reduce(
      (sum, o) => sum.plus(stepOf(o).div(2)),
      new Decimal(0),
    );
    if (difference.abs().lessThanOrEqualTo(allowance)) continue;
    issues.push({
      id: `i${issues.length + 1}`,
      code: "ghgi.total_mismatch",
      observationId: total.observationId,
      detail: {
        reportedTotal: reportedTotal.toString(),
        componentSum: componentSum.toString(),
        difference: difference.toString(),
        allowance: allowance.toFixed(),
        componentIds: components
          .map((c) => c.observation.observationId)
          .join(","),
      },
    });
  }
  return issues;
}

export function createGpcReferenceCheck(
  isKnownReference: (reference: string) => boolean,
): (observations: CheckedObservation[]) => IssueDraft[] {
  return (observations) => {
    const issues: IssueDraft[] = [];
    for (const o of observations) {
      const reference = o.printed.reference ?? null;
      if (reference === null || isKnownReference(reference)) continue;
      issues.push({
        id: `i${issues.length + 1}`,
        code: "ghgi.unknown_reference",
        observationId: o.observationId,
        field: "reference",
        detail: { reference },
      });
    }
    return issues;
  };
}

/**
 * Only scope 1, 2 or 3 can be placed in an inventory. A missing scope, or one
 * the model reads as combined ("Scope 1+2", "Escopo 1 e 2") or unclear
 * ("Other"), cannot, so the scope is not verified. Which scope a printed scope
 * names, in any language, is the model's reading
 * (`interpretation.readings.scope`).
 */
export function checkScopeResolved(
  observations: CheckedObservation[],
): IssueDraft[] {
  const issues: IssueDraft[] = [];
  for (const o of observations) {
    const reading = o.interpretation.readings?.scope ?? null;
    if (
      (o.printed.scope ?? null) !== null &&
      reading !== null &&
      SINGLE_SCOPES.includes(reading)
    )
      continue;
    issues.push({
      id: `i${issues.length + 1}`,
      code: "ghgi.scope_unresolved",
      observationId: o.observationId,
      field: "scope",
    });
  }
  return issues;
}
