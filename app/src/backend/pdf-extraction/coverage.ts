// What was searched for each field (stored) and, derived from it, what was
// found (never stored). Pure functions: no I/O, and nothing here logs PDF
// content.
import type {
  CoverageState,
  ExtractionState,
  FieldCoverage,
} from "./contracts";

/**
 * The coverage of one field. `report` holds every page the method reports it
 * searched for the field, all its entries together, or is null when the
 * method has no entry for the field. A page counts only when it is a whole
 * number from 1 to `documentPages`: the method says which pages it read, code
 * checks that they exist. Without a page count no page can be checked against
 * the end of the document, so the coverage is unknown and only pages that
 * cannot exist (below 1, or not a whole number) are left out.
 */
export function fieldCoverage(input: {
  fieldId: string;
  report: number[] | null;
  documentPages: number | null;
}): FieldCoverage {
  const { fieldId, report, documentPages } = input;
  const pagesReported = [
    ...new Set(
      (report ?? []).filter(
        (page) =>
          Number.isInteger(page) &&
          page >= 1 &&
          (documentPages === null || page <= documentPages),
      ),
    ),
  ].sort((a, b) => a - b);
  return {
    fieldId,
    coverage: coverageState(report, pagesReported, documentPages),
    pagesReported,
  };
}

function coverageState(
  report: number[] | null,
  pagesReported: number[],
  documentPages: number | null,
): CoverageState {
  if (report === null) return "unknown";
  // The method says it searched no page: that much is established.
  if (report.length === 0) return "not_searched";
  // Pages that do not exist say nothing about what was searched.
  if (documentPages === null || pagesReported.length === 0) return "unknown";
  // pagesReported holds distinct pages from 1 to documentPages.
  return pagesReported.length === documentPages ? "complete" : "partial";
}

/**
 * Whether anything was found for a field, from its coverage and the number of
 * observations that name it, whatever their verification. No observation
 * means nothing was found only where pages were searched.
 */
export function extractionState(
  coverage: FieldCoverage,
  observationCount: number,
): ExtractionState {
  if (observationCount > 0) return "found";
  return coverage.coverage === "partial" || coverage.coverage === "complete"
    ? "not_found_in_scope"
    : "undetermined";
}
