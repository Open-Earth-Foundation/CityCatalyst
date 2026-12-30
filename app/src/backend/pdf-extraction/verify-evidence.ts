/**
 * Checks what the model returns against the page it cites. It says that the text
 * is where the model says, not that the number is right or that the model tied a
 * claim to the right value: which number the digits stand for, what the words
 * and symbols around them make of it and what belongs together are the model's
 * reading (`interpretation`), checked in interpretation.ts only for a fit with
 * what is printed.
 *
 * - First of all the value's quote has to be where the model says. A text quote is
 *   on the page when the normalized page text includes it. A table quote is the
 *   cell whose row prints the row label the model gives and whose column prints,
 *   in that row or above, the column header it gives (`locateCells`). Else the
 *   value failed, whatever the page prints elsewhere. Several such cells leave it
 *   inconclusive.
 * - A value verifies when that quote or cell prints it. Code has no rule about how
 *   a number is written, so a part of a longer number verifies too (`printsValue`).
 * - A claim about a value (its unit and each attribute) verifies when the citation
 *   the model gave for it is on its page and prints it as a whole token
 *   (`verifyClaim`). The citation may be another one than the value's, on another
 *   page. In a table it is a header, a row label or a cell, and a cell also stands
 *   for the row label and the column header its locator names (`citedTexts`).
 * - A scale has no citation of its own: the value's quote or, for a table cell, the
 *   header of its column has to print it (`scalePrinted`).
 *
 * Before any of this, a citation has to come from one text or image the method
 * gave the model (`assignSourceArtifacts`): when its page is one of the
 * document's and has none or several, every claim that cites it is inconclusive
 * (`source_artifact_unavailable`). A page before the first or past the last
 * does not exist, so a value that cites it failed (`quote_not_on_page`). The
 * unit of a notation or of a text value describes no amount, so its check does
 * not apply (`not_applicable`). The quotes are checked against the page text,
 * which is today the text of the page's one OCR artifact.
 *
 * A claim that is not confirmed is inconclusive; only a value ends failed. Code
 * does mechanical checks on digits, punctuation and whitespace, as listed in
 * tests/pdf-extraction/fixtures/README.md. It knows no domain and reads no word
 * of any language.
 */
import type {
  CandidateOutput,
  ExtractionAdapter,
  FieldOutcome,
  FieldStatus,
  IssueDraft,
  SourceArtifact,
} from "./contracts";
import { fieldById, READING_UNCLEAR } from "./contracts";
import { checkInterpretation } from "./interpretation";
import type { PageText } from "./page-text";
import { assignSourceArtifacts } from "./provenance";
import { occurs, quoteStarts, type TextMatch } from "./text-match";

export const VERIFY_RULE_VERSION = "13";

export interface ObservationVerification {
  observationId: string;
  /** The worst outcome of its claims, `not_applicable` left out. */
  status: FieldStatus;
  /**
   * By claim: `value`, `unit` and each printed attribute, checked against the
   * artifact their evidence was read from. `buildCheckedResult` adds the check
   * against the original document.
   */
  fields: Partial<Record<string, FieldOutcome>>;
  issues: IssueDraft[];
}

type Evidence = CandidateOutput["evidence"][number];

// A claim whose check does not apply never makes an observation worse. A
// claim's check against its artifact is never `not_checked`; it would rank
// with `inconclusive`.
const SEVERITY: Record<FieldStatus, number> = {
  not_applicable: -1,
  verified: 0,
  not_checked: 1,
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
 * Whether the text prints the claim or scale as a whole token at one place at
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
const inconclusive = (
  issue: FieldOutcome["issue"] = "visual_review_required",
): FieldOutcome => ({
  status: "inconclusive",
  issue,
});

/** Whether a locator part names the text; a part that is null or absent does not constrain it. */
const agrees = (
  part: string | null | undefined,
  text: string,
  tm: TextMatch,
): boolean => part == null || tm.normalize(part) === tm.normalize(text);

interface LocatedCell {
  /** Position of its table on the page. */
  table: number;
  /** Position among the data rows of the table. */
  row: number;
  column: number;
  /** The cell that equals the quote. */
  cell: string;
  /** The row cell the locator names; the first cell of the row when it names none. */
  rowLabel: string;
  /** The column cell the locator names; the top cell of the column when it names none. */
  columnHeader: string;
}

/**
 * The cells of the page's tables that equal the quote of a table item, where
 * its locator says. This compares texts and does not read the table: which row
 * is a header and which cell is a label is the model's reading.
 * - `locator.rowLabel`, when given, has to equal a cell of the same row.
 * - `locator.columnHeader`, when given, has to equal a cell of the same column,
 *   in the same row or above it; the nearest one counts.
 * A part that is null stands for the first cell of the row or the top cell of
 * the column; a part that is empty once normalized has to equal that cell.
 * The top row and the first column are left out: they hold a header or a row
 * label, never the cell a locator addresses.
 */
function locateCells(
  page: PageText,
  ev: Evidence,
  tm: TextMatch,
): LocatedCell[] {
  const quote = tm.normalize(ev.quote);
  if (quote === "") return [];
  const named = (
    part: string | null,
    first: string | undefined,
    candidates: Array<string | undefined>,
  ) => {
    if (part === null) return first ?? "";
    const target = tm.normalize(part);
    if (target === "") candidates = [first];
    return candidates.find(
      (text) => text !== undefined && tm.normalize(text) === target,
    );
  };
  const rowLabel = ev.locator?.rowLabel ?? null;
  const columnHeader = ev.locator?.columnHeader ?? null;
  return page.tables.flatMap(({ headers, rows }, table) =>
    rows.flatMap((cells, row) =>
      cells.flatMap((cell, column) => {
        if (column === 0 || tm.normalize(cell) !== quote) return [];
        const label = named(rowLabel, cells[0], cells);
        const header = named(columnHeader, headers[column], [
          ...rows
            .slice(0, row + 1)
            .reverse()
            .map((above) => above[column]),
          headers[column],
        ]);
        if (label === undefined || header === undefined) return [];
        return [
          { table, row, column, cell, rowLabel: label, columnHeader: header },
        ];
      }),
    ),
  );
}

/**
 * What a citation points to on its page, each text with the method that names
 * it; empty when the quote is empty or not there. A text item points to its
 * quote. The quote of a table item is compared with every cell of the page's
 * tables. A cell of the top row is a header and a cell of the first column a
 * row label; any other cell also points to the row label and the column header
 * that the locator names (`locateCells`).
 */
function citedTexts(
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
): Array<{ method: FieldOutcome["method"]; text: string }> {
  const quote = tm.normalize(ev.quote);
  if (quote === "") return [];
  if (ev.kind === "text")
    return tm.normalize(page.text).includes(quote)
      ? [{ method: "in_quote", text: ev.quote }]
      : [];
  const { rowLabel, columnHeader } = ev.locator ?? {};
  const cited = (text: string) => tm.normalize(text) === quote;
  const located = locateCells(page, ev, tm);
  return page.tables.flatMap(({ headers, rows }, table) => [
    ...headers
      .filter((header) => cited(header) && agrees(columnHeader, header, tm))
      .map((text) => ({ method: "column_header" as const, text })),
    ...rows.flatMap((row, index) => [
      ...(cited(row[0]) && agrees(rowLabel, row[0], tm)
        ? [{ method: "row_label" as const, text: row[0] }]
        : []),
      ...located
        .filter((cell) => cell.table === table && cell.row === index)
        .flatMap((cell) => [
          { method: "exact_cell" as const, text: cell.cell },
          { method: "row_label" as const, text: cell.rowLabel },
          { method: "column_header" as const, text: cell.columnHeader },
        ]),
    ]),
  ]);
}

/**
 * The unit or an attribute: verified by the first text its citation points to
 * that prints it. Whether it belongs to the value is the model's reading.
 */
function verifyClaim(
  claim: string,
  cited: Evidence | undefined,
  pages: Map<number, PageText>,
  tm: TextMatch,
): FieldOutcome {
  const page = cited && pages.get(cited.page);
  const found =
    page &&
    citedTexts(cited, page, tm).find(({ text }) =>
      printsToken(text, claim, tm),
    );
  return found ? { status: "verified", method: found.method } : inconclusive();
}

/**
 * The value: a number, a text or a notation. `prints` says whether a text prints
 * it, and `absent` is the outcome when its quote or cell does not. `amount` is
 * true for a number, whose method in running text says how its quote was found.
 */
function verifyValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prints: (text: string) => boolean,
  absent: FieldOutcome,
  amount: boolean,
  tm: TextMatch,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  const quote = tm.normalize(ev.quote);
  if (ev.kind === "text") {
    const exact = page.text.includes(ev.quote);
    if (quote === "" || !(exact || tm.normalize(page.text).includes(quote)))
      return fail("quote_not_on_page");
    if (!prints(ev.quote)) return absent;
    if (!amount) return { status: "verified", method: "in_quote" };
    return {
      status: "verified",
      method: exact ? "exact_text" : "normalized_text",
    };
  }
  // The quote has to be the one cell at the row and column the item gives.
  const cells = locateCells(page, ev, tm);
  if (cells.length === 0) return fail("quote_not_on_page");
  if (cells.length > 1) return inconclusive();
  return prints(cells[0].cell)
    ? { status: "verified", method: "exact_cell" }
    : absent;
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

export function verifyObservations(
  output: CandidateOutput,
  pages: Map<number, PageText>,
  textMatch: TextMatch,
  adapter: Pick<ExtractionAdapter, "fields" | "attributes">,
  /** The artifacts the method gave the model. */
  sourceArtifacts: SourceArtifact[],
  /** The document's page count; null when it is not known. */
  documentPages: number | null,
): ObservationVerification[] {
  // The claims about a value's context, in the order they are checked.
  const context = ["unit", ...adapter.attributes.map(({ id }) => id)];
  type Located = Evidence & { sourceArtifact: string | null };
  const evidence = new Map<string, Located | undefined>();
  for (const ev of assignSourceArtifacts(output.evidence, sourceArtifacts)) {
    // A duplicated ID does not identify a single record in the checked result.
    evidence.set(ev.id, evidence.has(ev.id) ? undefined : ev);
  }
  // A page of the document that has no single artifact: code cannot tell which
  // text such a citation was read from, so it checks nothing in it. A page
  // outside the document does not exist, so its quote is on no page.
  const unavailable = (ev: Located | undefined) =>
    ev?.sourceArtifact === null &&
    ev.page >= 1 &&
    (documentPages === null || ev.page <= documentPages);
  let issueCount = 0;

  return output.observations.map((obs, index) => {
    const observationId = `obs_${index + 1}`;
    const adapterField = fieldById(adapter.fields, obs.fieldId);
    const { valueKind } = adapterField;
    const notation = obs.valueKind === "notation";
    const unitReading = obs.interpretation.unit ?? null;
    // A null evidence id cites nothing, like an absent one.
    const ev = evidence.get(obs.claimEvidence.value ?? "");
    const { value } = obs.printed;
    const amount = !notation && valueKind === "number";
    // A notation replaces an amount, so it never prints one: an empty notation or
    // one with a digit ("850.2" sent as a notation) is printed nowhere.
    const noNotation =
      notation && (textMatch.normalize(value) === "" || /\p{N}/u.test(value));
    // Only a number has its dashes folded; only a notation has to be a whole
    // word, since a short key is inside almost any quote.
    const prints = (text: string) => {
      if (noNotation) return false;
      if (amount) return printsValue(text, value, textMatch);
      if (notation) return occurs(text, value, textMatch);
      const target = textMatch.normalize(value);
      return target !== "" && textMatch.normalize(text).includes(target);
    };
    const absent =
      amount || (notation && !noNotation)
        ? fail("number_not_in_quote")
        : inconclusive();
    const outcomes: ObservationVerification["fields"] = {
      value: unavailable(ev)
        ? inconclusive("source_artifact_unavailable")
        : verifyValue(
            ev,
            ev && pages.get(ev.page),
            prints,
            absent,
            amount,
            textMatch,
          ),
    };
    const valueVerified = outcomes.value?.status === "verified";

    for (const field of context) {
      const claim = obs.printed[field] ?? null;
      if (claim === null) continue;
      // Only an amount has a unit: a notation or a text value has none to check.
      if (field === "unit" && !amount) {
        outcomes[field] = { status: "not_applicable" };
        continue;
      }
      const cited = evidence.get(obs.claimEvidence[field] ?? "");
      if (unavailable(cited)) {
        outcomes[field] = inconclusive("source_artifact_unavailable");
        continue;
      }
      // A unit the model cannot tell stays inconclusive. A missing reading is
      // flagged by `checkInterpretation`. Without a verified value there is
      // nothing for a claim to describe.
      const open =
        !valueVerified || (field === "unit" && unitReading === READING_UNCLEAR);
      outcomes[field] = open
        ? inconclusive()
        : verifyClaim(claim, cited, pages, textMatch);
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
