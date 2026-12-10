/**
 * Decides whether each printed value is on the cited page and whether its
 * context (unit, scope, year, row label, reference) is tied to it. A wrong
 * "verified" sends a false number to users as checked, so every unclear case
 * resolves to needs_review or failed, never to verified.
 */
import type {
  CandidateOutput,
  ClaimField,
  FieldOutcome,
  FieldStatus,
  Issue,
} from "./contracts";
import { CLAIM_FIELDS } from "./contracts";
import type { PageText, ParsedTable } from "./page-text";

export const VERIFY_RULE_VERSION = "1";

export interface ObservationVerification {
  observationId: string;
  status: FieldStatus;
  fields: Partial<Record<ClaimField, FieldOutcome>>;
  issues: Issue[];
}

export interface TextMatch {
  normalize(text: string): string;
  minQuoteChars: number;
}

type Evidence = CandidateOutput["evidence"][number];
type ContextField = Exclude<ClaimField, "value">;
interface Cell {
  table: ParsedTable;
  row: number;
  col: number;
}

const SEVERITY: Record<FieldStatus, number> = {
  verified: 0,
  needs_review: 1,
  failed: 2,
};

// A sign, digits, then groups joined by `.` or `,`, or by a space before
// exactly three digits (so "Scope1 1200" stays two numbers).
const NUMBER_RUN = /[-\u2212]?\d+(?:[.,]\d+|[ \u00a0\u2009\u202f]\d{3}(?!\d))*/g;

/** Whether the printed value, sign included, is one whole number in the quote. */
export function containsWholeNumber(
  quote: string,
  printedValue: string,
): boolean {
  const value = printedValue.trim();
  return value !== "" && (quote.match(NUMBER_RUN)?.includes(value) ?? false);
}

/** Occurrence not flanked by a letter or digit, so "Scope 1" is not in "Scope 12". */
function occurs(haystack: string, needle: string, tm: TextMatch): boolean {
  const text = tm.normalize(haystack);
  const target = tm.normalize(needle);
  if (target === "") return false;
  for (
    let i = text.indexOf(target);
    i !== -1;
    i = text.indexOf(target, i + 1)
  ) {
    const before = text.slice(0, i);
    const after = text.slice(i + target.length);
    if (!/[\p{L}\p{N}]$/u.test(before) && !/^[\p{L}\p{N}]/u.test(after))
      return true;
  }
  return false;
}

const fail = (issue: FieldOutcome["issue"]): FieldOutcome => ({
  status: "failed",
  issue,
});
const review = (issue: FieldOutcome["issue"]): FieldOutcome => ({
  status: "needs_review",
  issue,
});

function tableCells(page: PageText, quote: string, tm: TextMatch): Cell[] {
  const target = tm.normalize(quote);
  if (target === "") return [];
  const cells: Cell[] = [];
  for (const table of page.tables) {
    table.rows.forEach((rowCells, row) =>
      rowCells.forEach((cell, col) => {
        if (tm.normalize(cell) === target) cells.push({ table, row, col });
      }),
    );
  }
  return cells;
}

function verifyValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  value: string,
  tm: TextMatch,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  let method: FieldOutcome["method"];
  if (ev.kind === "table") {
    if (tableCells(page, ev.quote, tm).length === 0)
      return fail("quote_not_on_page");
    method = "exact_cell";
  } else {
    if (tm.normalize(ev.quote).length < tm.minQuoteChars)
      return fail("quote_too_short");
    if (page.text.includes(ev.quote)) method = "exact_text";
    else if (tm.normalize(page.text).includes(tm.normalize(ev.quote)))
      method = "normalized_text";
    else return fail("quote_not_on_page");
  }
  const inQuote =
    containsWholeNumber(ev.quote, value) ||
    containsWholeNumber(tm.normalize(ev.quote), tm.normalize(value));
  return inQuote ? { status: "verified", method } : fail("number_not_in_quote");
}

function verifyTableContext(
  field: ContextField,
  claim: string,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
): FieldOutcome {
  const same = (a: string, b: string) => tm.normalize(a) === tm.normalize(b);
  const cells = tableCells(page, ev.quote, tm).filter(
    ({ table, row, col }) =>
      (ev.locator?.rowLabel === undefined ||
        same(table.rows[row][0], ev.locator.rowLabel)) &&
      (ev.locator?.columnHeader === undefined ||
        same(table.headers[col], ev.locator.columnHeader)),
  );
  if (cells.length !== 1) return review("visual_review_required");
  const { table, row, col } = cells[0];

  if (field === "rowLabel" || field === "reference") {
    return occurs(table.rows[row][0], claim, tm)
      ? { status: "verified", method: "row_label" }
      : review("visual_review_required");
  }
  const inHeader = (h: string) => occurs(h, claim, tm);
  if (
    inHeader(table.headers[col]) ||
    (field === "unit" && table.headers.some(inHeader))
  ) {
    return { status: "verified", method: "column_header" };
  }
  // The claim names another column of this table: the value belongs to it.
  if (table.headers.some((h, i) => i !== col && inHeader(h)))
    return fail("context_mismatch");
  return review("visual_review_required");
}

function verifyContext(
  field: ContextField,
  claim: string,
  claimEvidenceId: string | undefined,
  valueEvidenceId: string,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
): FieldOutcome {
  if (ev.kind === "table")
    return verifyTableContext(field, claim, ev, page, tm);
  return claimEvidenceId === valueEvidenceId && occurs(ev.quote, claim, tm)
    ? { status: "verified", method: "in_quote" }
    : review("visual_review_required");
}

export function verifyObservations(
  output: CandidateOutput,
  pages: Map<number, PageText>,
  textMatch: TextMatch,
): ObservationVerification[] {
  const evidence = new Map(output.evidence.map((ev) => [ev.id, ev]));
  let issueCount = 0;

  return output.observations.map((obs, index) => {
    const observationId = `obs_${index + 1}`;
    const valueEvidenceId = obs.claimEvidence.value;
    const ev =
      valueEvidenceId === undefined ? undefined : evidence.get(valueEvidenceId);
    const page = ev ? pages.get(ev.page) : undefined;
    const fields: Partial<Record<ClaimField, FieldOutcome>> = {
      value: verifyValue(ev, page, obs.printed.value, textMatch),
    };
    const valueVerified = fields.value?.status === "verified";

    for (const field of CLAIM_FIELDS) {
      if (field === "value") continue;
      const claim = obs.printed[field];
      if (claim === null) {
        if (field === "scope") fields.scope = review("scope_unresolved");
        continue;
      }
      // Context is only tied to a value that is on the page; without one,
      // nothing on the page can confirm it.
      fields[field] =
        valueVerified && ev && page && valueEvidenceId
          ? verifyContext(
              field,
              claim,
              obs.claimEvidence[field],
              valueEvidenceId,
              ev,
              page,
              textMatch,
            )
          : review("visual_review_required");
    }

    const issues: Issue[] = [];
    let status: FieldStatus = "verified";
    for (const field of CLAIM_FIELDS) {
      const outcome = fields[field];
      if (!outcome) continue;
      if (SEVERITY[outcome.status] > SEVERITY[status]) status = outcome.status;
      if (outcome.issue) {
        issueCount += 1;
        issues.push({
          id: `i${issueCount}`,
          code: outcome.issue,
          observationId,
          field,
        });
      }
    }
    return { observationId, status, fields, issues };
  });
}
