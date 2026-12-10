import Decimal from "decimal.js";
import type { CheckedObservation, Issue } from "../../contracts";

/**
 * Compares each reported total with the sum of its components. Only components
 * that are normalized and print the same scope and year as the total take part,
 * so values that are not comparable never produce a mismatch.
 * Issue ids are `i<n>` in output order; the caller assigns final ids.
 */
export function checkComparableTotals(
  observations: CheckedObservation[],
): Issue[] {
  const byId = new Map(observations.map((o) => [o.observationId, o]));
  const componentsByTotal = new Map<number, CheckedObservation[]>();
  for (const o of observations) {
    if (o.componentOf == null) continue;
    const list = componentsByTotal.get(o.componentOf) ?? [];
    list.push(o);
    componentsByTotal.set(o.componentOf, list);
  }

  const issues: Issue[] = [];
  for (const [index, components] of componentsByTotal) {
    // observationId is "obs_<n>", n from 1, by position in candidates.
    const total = byId.get(`obs_${index + 1}`);
    if (!total?.normalized) continue;
    const comparable = components.filter(
      (c) =>
        c.normalized &&
        c.printed.scope === total.printed.scope &&
        c.printed.year === total.printed.year,
    );
    if (comparable.length === 0) continue;
    const reportedTotal = new Decimal(total.normalized.value);
    const componentSum = comparable.reduce(
      (sum, c) => sum.plus(c.normalized!.value),
      new Decimal(0),
    );
    if (reportedTotal.equals(componentSum)) continue;
    issues.push({
      id: `i${issues.length + 1}`,
      code: "total_mismatch",
      observationId: total.observationId,
      detail: {
        reportedTotal: reportedTotal.toString(),
        componentSum: componentSum.toString(),
        difference: reportedTotal.minus(componentSum).toString(),
      },
    });
  }
  return issues;
}

export function createGpcReferenceCheck(
  isKnownReference: (reference: string) => boolean,
): (observations: CheckedObservation[]) => Issue[] {
  return (observations) => {
    const issues: Issue[] = [];
    for (const o of observations) {
      const reference = o.printed.reference;
      if (reference === null || isKnownReference(reference)) continue;
      issues.push({
        id: `i${issues.length + 1}`,
        code: "unknown_reference",
        observationId: o.observationId,
        field: "reference",
        detail: { reference },
      });
    }
    return issues;
  };
}
