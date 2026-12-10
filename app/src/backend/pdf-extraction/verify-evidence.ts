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
interface Claim {
  field: ContextField;
  claim: string;
  evidenceId: string | undefined;
  /** Every non-null printed context text of the observation. */
  contextTexts: string[];
  value: string;
}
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

// A sign, digits, groups joined by a space before exactly three digits (so
// "Scope1 1200" stays two numbers), then groups joined by `.` or `,`. A space
// after a `.` or `,` ends the run, so "196,407 196,407" is two numbers.
const NUMBER_RUN =
  /[-\u2212]?\d+(?:[ \u00a0\u2009\u202f]\d{3}(?!\d))*(?:[.,]\d+)*/g;

/** Whether the printed value, sign included, is one whole number in the quote. */
export function containsWholeNumber(
  quote: string,
  printedValue: string,
): boolean {
  const value = printedValue.trim();
  return value !== "" && (quote.match(NUMBER_RUN)?.includes(value) ?? false);
}

const standalone = (text: string, start: number, end: number) =>
  !/[\p{L}\p{N}]/u.test(text.charAt(start - 1)) &&
  !/[\p{L}\p{N}]/u.test(text.charAt(end));

/** Start of each occurrence not flanked by a letter or digit, so "Scope 1" is not in "Scope 12". */
function occurrences(text: string, target: string): number[] {
  const found: number[] = [];
  if (target === "") return found;
  for (
    let i = text.indexOf(target);
    i !== -1;
    i = text.indexOf(target, i + 1)
  ) {
    if (standalone(text, i, i + target.length)) found.push(i);
  }
  return found;
}

const occurs = (haystack: string, needle: string, tm: TextMatch) =>
  occurrences(tm.normalize(haystack), tm.normalize(needle)).length > 0;

/**
 * Whether a standalone number other than `allowedValue` is left once the
 * observation's printed context texts are blanked out. Such a number may be
 * the one the context belongs to, as in "Scope 1: 1,200; Scope 2: 800" or a
 * "Scope 1 + 2" header.
 */
function hasOtherNumber(
  haystack: string,
  contextTexts: string[],
  allowedValue: string | null,
  tm: TextMatch,
): boolean {
  let text = tm.normalize(haystack);
  const targets = contextTexts.map((t) => tm.normalize(t));
  for (const target of targets.sort((a, b) => b.length - a.length)) {
    let kept = "";
    let end = 0;
    for (const i of occurrences(text, target)) {
      if (i < end) continue; // overlaps the previous occurrence
      kept += `${text.slice(end, i)} `;
      end = i + target.length;
    }
    text = kept + text.slice(end);
  }
  const allowed = allowedValue === null ? null : tm.normalize(allowedValue);
  return [...text.matchAll(NUMBER_RUN)].some(
    (m) => m[0] !== allowed && standalone(text, m.index, m.index + m[0].length),
  );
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

const hasNumber = (text: string, value: string, tm: TextMatch) =>
  containsWholeNumber(text, value) ||
  containsWholeNumber(tm.normalize(text), tm.normalize(value));

function verifyValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  value: string,
  tm: TextMatch,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  let method: FieldOutcome["method"];
  if (ev.kind === "table") {
    // The number is on the page but in no parsed cell (the table may have
    // been dropped): a person has to look.
    if (tableCells(page, ev.quote, tm).length === 0)
      return hasNumber(page.text, value, tm)
        ? review("visual_review_required")
        : fail("quote_not_on_page");
    method = "exact_cell";
  } else {
    if (tm.normalize(ev.quote).length < tm.minQuoteChars)
      return fail("quote_too_short");
    if (page.text.includes(ev.quote)) method = "exact_text";
    else if (tm.normalize(page.text).includes(tm.normalize(ev.quote)))
      method = "normalized_text";
    else return fail("quote_not_on_page");
  }
  return hasNumber(ev.quote, value, tm)
    ? { status: "verified", method }
    : fail("number_not_in_quote");
}

function verifyTableContext(
  { field, claim, contextTexts }: Claim,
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
  const tied = (field === "unit" ? table.headers : [table.headers[col]]).filter(
    inHeader,
  );
  if (tied.length > 0) {
    return tied.some((h) => !hasOtherNumber(h, contextTexts, null, tm))
      ? { status: "verified", method: "column_header" }
      : review("visual_review_required");
  }
  // The claim names another column of this table: the value belongs to it.
  if (table.headers.some((h, i) => i !== col && inHeader(h)))
    return fail("context_mismatch");
  return review("visual_review_required");
}

function verifyContext(
  c: Claim,
  valueEvidenceId: string,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
): FieldOutcome {
  if (ev.kind === "table") return verifyTableContext(c, ev, page, tm);
  const checksNumbers = c.field !== "rowLabel" && c.field !== "reference";
  return c.evidenceId === valueEvidenceId &&
    occurs(ev.quote, c.claim, tm) &&
    !(checksNumbers && hasOtherNumber(ev.quote, c.contextTexts, c.value, tm))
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
    const contextTexts = CLAIM_FIELDS.filter((f) => f !== "value")
      .map((f) => obs.printed[f])
      .filter((t): t is string => t !== null);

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
              {
                field,
                claim,
                evidenceId: obs.claimEvidence[field],
                contextTexts,
                value: obs.printed.value,
              },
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
