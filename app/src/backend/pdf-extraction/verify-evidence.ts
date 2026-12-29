/**
 * Checks what the model returns against the page it cites. It says that the text
 * is where the model says, not that the number is right or that the model tied a
 * claim to the right value: which number the digits stand for, what the words
 * and symbols around them make of it and what belongs together are the model's
 * reading (`interpretation`), checked in interpretation.ts only for a fit with
 * what is printed.
 *
 * - A quote is on the page when the normalized page text includes the normalized
 *   quote; for a table it is the cited cell.
 * - A value verifies when that quote or cell prints it. Code has no rule about how
 *   a number is written, so a part of a longer number verifies too (`printsValue`).
 * - A claim about a value (its unit and each attribute) verifies when the citation
 *   the model gave for it is on its page and prints it as a whole token
 *   (`verifyClaim`). The citation may be another one than the value's, on another
 *   page. In a table it is a header, a row label or a cell, and a cell also stands
 *   for the label of its row and the header of its column (`citedTexts`).
 * - A scale has no citation of its own: the value's quote or, for a table cell, the
 *   header of its column has to print it (`scalePrinted`).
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
} from "./contracts";
import { fieldById, READING_UNCLEAR } from "./contracts";
import { checkInterpretation } from "./interpretation";
import type { PageText } from "./page-text";
import { occurs, quoteStarts, type TextMatch } from "./text-match";

export const VERIFY_RULE_VERSION = "10";

export interface ObservationVerification {
  observationId: string;
  status: FieldStatus;
  /** By claim: `value`, `unit` and each printed attribute. */
  fields: Partial<Record<string, FieldOutcome>>;
  issues: IssueDraft[];
}

type Evidence = CandidateOutput["evidence"][number];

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

/**
 * What a citation points to on its page, each text with the method that names
 * it; empty when the quote is empty or not there. A text item points to its
 * quote. The quote of a table item is compared with every header, row label and
 * other cell of the page's tables; such a cell also points to its row label and
 * its column header. The locator parts the item gives have to agree.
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
  return page.tables.flatMap(({ headers, rows }) => [
    ...headers
      .filter((header) => cited(header) && agrees(columnHeader, header, tm))
      .map((text) => ({ method: "column_header" as const, text })),
    ...rows
      .filter(([label]) => agrees(rowLabel, label, tm))
      .flatMap((row) =>
        row.flatMap((cell, col) => {
          if (!cited(cell)) return [];
          const label = { method: "row_label" as const, text: row[0] };
          if (col === 0) return [label];
          if (!agrees(columnHeader, headers[col], tm)) return [];
          return [
            { method: "exact_cell" as const, text: cell },
            label,
            { method: "column_header" as const, text: headers[col] },
          ];
        }),
      ),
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
  const quoted = (cell: string) => quote !== "" && tm.normalize(cell) === quote;
  // The value is on the page but its quote is no parsed cell (the table may have
  // been dropped): code cannot tell which cell it belongs to.
  if (!page.tables.some(({ rows }) => rows.flat().some(quoted)))
    return prints(page.text) ? inconclusive() : fail("quote_not_on_page");
  // The value is read from the cell the cited row and column locate, not from
  // any cell equal to the quote: a quote taken from another row would otherwise
  // verify the amount for the wrong row. Without a full locator, the quote has
  // to equal exactly one cell. Column 0 holds the row labels, not values.
  const { rowLabel, columnHeader } = ev.locator ?? {};
  const located = rowLabel != null && columnHeader != null;
  const cells = page.tables.flatMap(({ headers, rows }) =>
    rows.flatMap((row) =>
      row.filter(
        (cell, col) =>
          col !== 0 &&
          agrees(rowLabel, row[0], tm) &&
          agrees(columnHeader, headers[col], tm) &&
          (located || quoted(cell)),
      ),
    ),
  );
  if (cells.length !== 1) return inconclusive();
  if (!prints(cells[0])) return absent;
  return quoted(cells[0])
    ? { status: "verified", method: "exact_cell" }
    : inconclusive();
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
): ObservationVerification[] {
  // The claims about a value's context, in the order they are checked.
  const context = ["unit", ...adapter.attributes.map(({ id }) => id)];
  const evidence = new Map<string, Evidence | undefined>();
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
    const { value } = obs.printed;
    const amount = !notation && valueKind === "number";
    // Only a number has its dashes folded; only a notation has to be a whole
    // word, since a short key is inside almost any quote.
    const prints = (text: string) => {
      if (amount) return printsValue(text, value, textMatch);
      if (notation) return occurs(text, value, textMatch);
      const target = textMatch.normalize(value);
      return target !== "" && textMatch.normalize(text).includes(target);
    };
    // A notation replaces an amount, so it never prints one: an empty notation or
    // one with a digit ("850.2" sent as a notation) is inconclusive.
    const noNotation =
      notation && (textMatch.normalize(value) === "" || /\p{N}/u.test(value));
    const outcomes: ObservationVerification["fields"] = {
      value: noNotation
        ? inconclusive()
        : verifyValue(
            ev,
            ev && pages.get(ev.page),
            prints,
            amount || notation ? fail("number_not_in_quote") : inconclusive(),
            amount,
            textMatch,
          ),
    };
    const valueVerified = outcomes.value?.status === "verified";

    for (const field of context) {
      const claim = obs.printed[field] ?? null;
      if (claim === null) continue;
      // A notation has no unit, and a unit the model cannot tell stays
      // inconclusive. A missing reading is flagged by `checkInterpretation`.
      // Without a verified value there is nothing for a claim to describe.
      const open =
        !valueVerified ||
        (field === "unit" && (notation || unitReading === READING_UNCLEAR));
      outcomes[field] = open
        ? inconclusive()
        : verifyClaim(
            claim,
            evidence.get(obs.claimEvidence[field] ?? ""),
            pages,
            textMatch,
          );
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
