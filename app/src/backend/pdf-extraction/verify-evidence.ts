/**
 * Checks what the model returns against the page it cites. It says that the text
 * is where the model says, not that the number is right: which number the digits
 * stand for, and what the words and symbols around them make of it, are the
 * model's reading (`interpretation`), checked in interpretation.ts only for a
 * fit with what is printed.
 *
 * - A quote is on the page when the normalized page text includes the normalized
 *   quote; for a table it is the cited cell.
 * - A value verifies when that quote or cell prints it (`printsValue`). Code has
 *   no rule about how a number is written, so a part of a longer number verifies
 *   too.
 * - A unit or a scale is confirmed by a whole token of the citation
 *   (`printsToken`): the value's quote or cell, or the header of its column. Which
 *   of two printed units applies is the model's reading. A unit in running text
 *   that cites another quote needs it on the page too.
 * - In running text an attribute is always inconclusive: code cannot tell which
 *   value it belongs to. In a table it is tied by the label cell of the value's
 *   row, when it is that whole cell, or by the header of the value's own column,
 *   when that prints it.
 *
 * A claim with no such tie is inconclusive; only a value ends failed. Code does
 * mechanical checks on digits, punctuation and whitespace, as listed in
 * tests/pdf-extraction/fixtures/README.md. It knows no domain and reads no word
 * of any language.
 */
import type {
  CandidateOutput,
  ExtractionAdapter,
  FieldOutcome,
  FieldStatus,
  IssueDraft,
} from "./contracts";
import { fieldById, READING_UNCLEAR } from "./contracts";
import { checkInterpretation } from "./interpretation";
import { proseFromPage, type PageText, type ParsedTable } from "./page-text";
import {
  occurrences,
  occurs,
  quoteStarts,
  standalone,
  type TextMatch,
} from "./text-match";

export const VERIFY_RULE_VERSION = "9";

export interface ObservationVerification {
  observationId: string;
  status: FieldStatus;
  /** By claim: `value`, `unit` and each printed attribute. */
  fields: Partial<Record<string, FieldOutcome>>;
  issues: IssueDraft[];
}

type Evidence = CandidateOutput["evidence"][number];
interface Claim {
  /** `unit` or an attribute. */
  field: string;
  claim: string;
  evidence: Evidence | undefined;
}
interface Cell {
  table: ParsedTable;
  row: number;
  col: number;
}

const SEVERITY: Record<FieldStatus, number> = {
  verified: 0,
  inconclusive: 1,
  failed: 2,
};

/** Every dash as "-": the model may copy a printed minus with another character. */
const foldDashes = (text: string) =>
  text.replace(/[\u2010-\u2015\u2212]/gu, "-");

/** Whether the text prints the value, both normalized and their dashes folded; false for an empty value. */
function printsValue(text: string, value: string, tm: TextMatch): boolean {
  const target = foldDashes(tm.normalize(value));
  return target !== "" && foldDashes(tm.normalize(text)).includes(target);
}

// Two characters of which the second starts, or the first ends, a token that is
// not whole. A digit before a letter is no glue at the start: "1,200tCO2e".
const GLUED_START = /\p{L}[\p{L}\p{N}]|\p{N}{2}/u;
const GLUED_END = /[\p{L}\p{N}]{2}/u;

/**
 * Whether the text prints the unit or scale as a whole token at one place at
 * least, both normalized; false for an empty one. No letter or digit may touch
 * its first or last character when that one is a letter or a digit itself,
 * except a digit before a letter ("1,200tCO2e").
 */
function printsToken(text: string, token: string, tm: TextMatch): boolean {
  const source = tm.normalize(text);
  const target = tm.normalize(token);
  return quoteStarts(source, target).some((start) => {
    const end = start + target.length;
    return (
      !GLUED_START.test(source.slice(Math.max(0, start - 1), start + 1)) &&
      !GLUED_END.test(source.slice(end - 1, end + 1))
    );
  });
}

const fail = (issue: FieldOutcome["issue"]): FieldOutcome => ({
  status: "failed",
  issue,
});
const inconclusive = (issue: FieldOutcome["issue"]): FieldOutcome => ({
  status: "inconclusive",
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

function matchesLocator(
  ev: Evidence,
  { table, row, col }: Cell,
  tm: TextMatch,
) {
  // A locator part that is null or absent does not constrain the cell.
  const matches = (expected: string | null | undefined, actual: string) =>
    expected == null || tm.normalize(expected) === tm.normalize(actual);
  return (
    matches(ev.locator?.rowLabel, table.rows[row][0]) &&
    matches(ev.locator?.columnHeader, table.headers[col])
  );
}

/** Cells at the cited row label and column header, whatever they contain. */
function cellsAtLocator(
  page: PageText,
  rowLabel: string,
  columnHeader: string,
  tm: TextMatch,
): Cell[] {
  const cells: Cell[] = [];
  for (const table of page.tables) {
    table.headers.forEach((header, col) => {
      // Column 0 holds the row labels, not values.
      if (col === 0 || tm.normalize(header) !== tm.normalize(columnHeader))
        return;
      table.rows.forEach((rowCells, row) => {
        if (tm.normalize(rowCells[0]) === tm.normalize(rowLabel))
          cells.push({ table, row, col });
      });
    });
  }
  return cells;
}

function locatedCells(page: PageText, ev: Evidence, tm: TextMatch): Cell[] {
  return tableCells(page, ev.quote, tm).filter((cell) =>
    matchesLocator(ev, cell, tm),
  );
}

function verifyValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prose: string | undefined,
  value: string,
  tm: TextMatch,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  if (ev.kind === "table") {
    // The number is on the page but in no parsed cell (the table may have
    // been dropped): code cannot tell which cell it belongs to.
    if (tableCells(page, ev.quote, tm).length === 0)
      return printsValue(page.text, value, tm)
        ? inconclusive("visual_review_required")
        : fail("quote_not_on_page");
    // The value is read from the cell the cited row and column locate, not
    // from any cell equal to the quote: a quote taken from another row would
    // otherwise verify the amount for the wrong row. Without a full locator,
    // the quote has to equal exactly one cell.
    const { rowLabel, columnHeader } = ev.locator ?? {};
    const cells =
      rowLabel != null && columnHeader != null
        ? cellsAtLocator(page, rowLabel, columnHeader, tm)
        : locatedCells(page, ev, tm).filter((cell) => cell.col !== 0);
    if (cells.length !== 1) return inconclusive("visual_review_required");
    const { table, row, col } = cells[0];
    const cell = table.rows[row][col];
    if (!printsValue(cell, value, tm)) return fail("number_not_in_quote");
    return tm.normalize(cell) === tm.normalize(ev.quote)
      ? { status: "verified", method: "exact_cell" }
      : inconclusive("visual_review_required");
  }
  const source = prose ?? page.text;
  const raw = source.includes(ev.quote);
  const quote = tm.normalize(ev.quote);
  if (!raw && !tm.normalize(source).includes(quote))
    return source !== page.text && tm.normalize(page.text).includes(quote)
      ? inconclusive("visual_review_required")
      : fail("quote_not_on_page");
  if (!printsValue(ev.quote, value, tm)) return fail("number_not_in_quote");
  return { status: "verified", method: raw ? "exact_text" : "normalized_text" };
}

const LINE_BREAK_HYPHEN_AFTER = /^[-‐‑]\s/u;
const LINE_BREAK_HYPHEN_BEFORE = /[-‐‑]\s$/u;

/**
 * A text value is a name, not an amount: no number is parsed from it. In
 * prose it is checked by presence: it has to occur in the quote, and may be
 * part of a longer word ("Flood" in "Flooding") or occur more than once. In
 * a table it has to be the whole cell that a full locator points to. A
 * notation printed instead of a number ("NE", "not estimated") sets
 * `wholeWords`: in prose it has to occur exactly once in the quote as whole
 * words, since a short key is inside almost any quote. `absent` is the
 * outcome when the quote is on the page but the value is nowhere in it (as
 * whole words, for a notation).
 */
function verifyTextValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prose: string | undefined,
  value: string,
  tm: TextMatch,
  absent: FieldOutcome,
  wholeWords: boolean,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  const claim = tm.normalize(value);
  const quote = tm.normalize(ev.quote);
  if (ev.kind === "table") {
    if (tableCells(page, ev.quote, tm).length === 0)
      return occurrences(tm.normalize(page.text), claim).length > 0
        ? inconclusive("visual_review_required")
        : fail("quote_not_on_page");
    const { rowLabel, columnHeader } = ev.locator ?? {};
    if (rowLabel == null || columnHeader == null)
      return inconclusive("visual_review_required");
    const cells = cellsAtLocator(page, rowLabel, columnHeader, tm);
    if (cells.length !== 1) return inconclusive("visual_review_required");
    const { table, row, col } = cells[0];
    const cell = tm.normalize(table.rows[row][col]);
    // The quote must be that cell too: a quote from another row is no proof.
    return claim !== "" && cell === claim && cell === quote
      ? { status: "verified", method: "exact_cell" }
      : inconclusive("visual_review_required");
  }
  const source = prose ?? page.text;
  const text = tm.normalize(source);
  const starts = quoteStarts(text, quote);
  if (starts.length === 0)
    return source !== page.text && tm.normalize(page.text).includes(quote)
      ? inconclusive("visual_review_required")
      : fail("quote_not_on_page");
  const found = (wholeWords ? occurrences : quoteStarts)(quote, claim);
  if (found.length === 0) return absent;
  if (!wholeWords) return { status: "verified", method: "in_quote" };
  // Whole words also on the page, at every place the quote is printed, so a
  // quote cut inside a word ("NE" out of "NEW") does not count. A
  // hyphen with whitespace on its far side may break a word over two lines
  // ("NE-\nW"), so it is no word boundary here; "NE-based" still is.
  const wholeWord = (from: number, to: number) =>
    standalone(text, from, to) &&
    !LINE_BREAK_HYPHEN_AFTER.test(text.slice(to)) &&
    !LINE_BREAK_HYPHEN_BEFORE.test(text.slice(0, from));
  return found.length === 1 &&
    starts.every((q) => wholeWord(q + found[0], q + found[0] + claim.length))
    ? { status: "verified", method: "in_quote" }
    : inconclusive("visual_review_required");
}

/**
 * A notation replaces an amount, so it never prints one: an empty notation or
 * one with a digit ("850.2" sent as a notation) is inconclusive. Otherwise it is
 * checked as whole words, and fails like a number when its quote lacks it.
 */
function verifyNotation(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prose: string | undefined,
  value: string,
  tm: TextMatch,
): FieldOutcome {
  if (tm.normalize(value) === "" || /\p{N}/u.test(value))
    return inconclusive("visual_review_required");
  return verifyTextValue(
    ev,
    page,
    prose,
    value,
    tm,
    fail("number_not_in_quote"),
    true,
  );
}

function verifyTableContext(
  { field, claim, evidence }: Claim,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
): FieldOutcome {
  if (evidence?.kind !== "table" || evidence.page !== ev.page)
    return inconclusive("visual_review_required");
  const cells = locatedCells(page, ev, tm);
  if (cells.length !== 1) return inconclusive("visual_review_required");
  const { table, row, col } = cells[0];

  const quote = tm.normalize(evidence.quote);
  const citedCells =
    evidence === ev
      ? cells
      : quote === tm.normalize(ev.quote)
        ? locatedCells(page, evidence, tm)
        : [];
  const sharesValueCell =
    citedCells.length === 1 &&
    citedCells[0].table === table &&
    citedCells[0].row === row &&
    citedCells[0].col === col;
  const cites = (fragment: string, column: number) =>
    sharesValueCell ||
    (quote !== "" &&
      quote === tm.normalize(fragment) &&
      matchesLocator(evidence, { table, row, col: column }, tm));

  const own = table.headers[col];
  if (field === "unit") {
    const cell = table.rows[row][col];
    if (sharesValueCell && printsToken(cell, claim, tm))
      return { status: "verified", method: "exact_cell" };
    // Which unit applies when the cell and the header print two ("1,200 kg"
    // under "Scope 1 (tCO2e)") is the model's reading of the table.
    return cites(own, col) && printsToken(own, claim, tm)
      ? { status: "verified", method: "column_header" }
      : inconclusive("visual_review_required");
  }
  // Only the whole label cell of the value's row: "Transportation" is another
  // row than "On-Road Transportation". What a part of the cell stands for ("1.
  // Residential") is a reading.
  const label = table.rows[row][0];
  const target = tm.normalize(claim);
  if (target !== "" && cites(label, 0) && tm.normalize(label) === target)
    return { status: "verified", method: "row_label" };
  if (cites(own, col) && occurs(own, claim, tm))
    return { status: "verified", method: "column_header" };
  // An attribute printed elsewhere may still be right: a header over the row
  // labels can cover the whole table.
  return inconclusive("visual_review_required");
}

/**
 * Whether the citation prints the model's scale: the value's quote or, for a
 * table cell, the header of its column. Whether that text scales the value is
 * the model's reading.
 */
function scalePrinted(
  ev: Evidence | undefined,
  scale: string,
  tm: TextMatch,
): boolean {
  if (!ev) return false;
  const header = ev.kind === "table" ? ev.locator?.columnHeader : null;
  return (
    printsToken(ev.quote, scale, tm) ||
    (header != null && printsToken(header, scale, tm))
  );
}

function verifyContext(
  c: Claim,
  ev: Evidence,
  page: PageText,
  prose: string | undefined,
  tm: TextMatch,
): FieldOutcome {
  if (ev.kind === "table") return verifyTableContext(c, ev, page, tm);
  // In running text, code cannot tell which value an attribute belongs to
  // ("2021: 1,200 t, 2022: 800 t", "Bus and Train: 17 t"). Tables tie it by row
  // or column instead.
  const cited = c.evidence;
  if (c.field !== "unit" || cited?.kind !== "text" || cited.page !== ev.page)
    return inconclusive("visual_review_required");
  // The value's quote has to print the unit, and so does the quote the unit
  // cites, which may be another one of the page.
  const text = tm.normalize(prose ?? page.text);
  return printsToken(ev.quote, c.claim, tm) &&
    printsToken(cited.quote, c.claim, tm) &&
    text.includes(tm.normalize(cited.quote))
    ? { status: "verified", method: "in_quote" }
    : inconclusive("visual_review_required");
}

export function verifyObservations(
  output: CandidateOutput,
  pages: Map<number, PageText>,
  textMatch: TextMatch,
  adapter: Pick<ExtractionAdapter, "fields" | "attributes">,
): ObservationVerification[] {
  // The claims about a value's context, in the order they are checked.
  const context = ["unit", ...adapter.attributes.map(({ id }) => id)];
  const evidence = new Map<string, Evidence | undefined>();
  const prosePages = new Map<number, string>();
  for (const ev of output.evidence) {
    // A duplicated ID does not identify a single record in the checked result.
    evidence.set(ev.id, evidence.has(ev.id) ? undefined : ev);
  }
  let issueCount = 0;

  return output.observations.map((obs, index) => {
    const observationId = `obs_${index + 1}`;
    const adapterField = fieldById(adapter.fields, obs.fieldId);
    const { valueKind } = adapterField;
    const notation = obs.valueKind === "notation";
    const unitReading = obs.interpretation.unit ?? null;
    // A null evidence id cites nothing, like an absent one.
    const ev = evidence.get(obs.claimEvidence.value ?? "");
    const page = ev ? pages.get(ev.page) : undefined;
    if (ev?.kind === "text" && page && !prosePages.has(ev.page))
      prosePages.set(ev.page, proseFromPage(page));
    const prose = ev ? prosePages.get(ev.page) : undefined;
    const value = obs.printed.value;
    const outcomes: ObservationVerification["fields"] = {
      value: notation
        ? verifyNotation(ev, page, prose, value, textMatch)
        : valueKind === "text"
          ? verifyTextValue(
              ev,
              page,
              prose,
              value,
              textMatch,
              inconclusive("visual_review_required"),
              false,
            )
          : verifyValue(ev, page, prose, value, textMatch),
    };
    const valueVerified = outcomes.value?.status === "verified";

    for (const field of context) {
      const claim = obs.printed[field] ?? null;
      if (claim === null) continue;
      // A notation has no unit, and a unit the model cannot tell stays
      // inconclusive. A missing reading is flagged by `checkInterpretation`.
      if (field === "unit" && (notation || unitReading === READING_UNCLEAR)) {
        outcomes.unit = inconclusive("visual_review_required");
        continue;
      }
      // Context is only tied to a value that is on the page; without one,
      // nothing on the page can confirm it.
      outcomes[field] =
        valueVerified && ev && page
          ? verifyContext(
              {
                field,
                claim,
                evidence: evidence.get(obs.claimEvidence[field] ?? ""),
              },
              ev,
              page,
              prose,
              textMatch,
            )
          : inconclusive("visual_review_required");
    }

    const issues: IssueDraft[] = [];
    let status: FieldStatus = "verified";
    for (const field of ["value", ...context]) {
      const outcome = outcomes[field];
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

    // The model's interpretation can only leave a verified claim inconclusive: a
    // failed claim stays failed, and every flag is reported as an issue.
    const flags = checkInterpretation({
      interpretation: obs.interpretation,
      field: adapterField,
      valueKind: obs.valueKind,
      attributes: adapter.attributes,
      printed: obs.printed,
      valueQuote: ev?.quote,
      scalePrinted:
        obs.printed.scale != null &&
        scalePrinted(ev, obs.printed.scale, textMatch),
      textMatch,
    });
    if (flags.length > 0) {
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
      for (const { code, field, check } of flags) {
        if (outcomes[field]?.status === "verified")
          outcomes[field] = inconclusive(code);
        issueCount += 1;
        issues.push({
          id: `i${issueCount}`,
          code,
          observationId,
          field,
          detail: { ...(check ? { check } : {}), ...obs.interpretation },
        });
      }
    }
    return { observationId, status, fields: outcomes, issues };
  });
}
