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
import { canonicalUnit, type CanonicalUnit } from "./normalize";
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
interface Run {
  text: string;
  start: number;
  end: number;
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
// after a `.` or `,` ends the run, so "196,407 196,407" is two numbers. Line
// breaks never join groups.
const NUMBER_RUN =
  /[-\u2212]?\d+(?:[ \u00a0\u2009\u202f]\d{3}(?!\d))*(?:[.,]\d+)*/g;

/**
 * A run glued to a preceding letter, directly or through `.`/`,` ("CO2",
 * "CH4", "I.1", "Total1 200"), is part of a name, not a number, and is dropped
 * whole. A following letter is allowed: OCR prints "1,200tCO2e".
 *
 * Exception: when the glued token is a known label digit (see
 * `isLabelToken`), only that token is skipped and matching resumes after it,
 * so "Scope1 850.2" yields "850.2". Any other glued label could hide a
 * space-grouped number ("Total1 200" is 1 200), so its run is not restarted.
 *
 * The scope digit is a label also when a space separates it from the word
 * ("Scope 1 850.2" yields "850.2", never "1 850.2" or "1"). A run right after
 * `.` or `,` is the tail of something else (".5"), not a number.
 */
const LEADING_TOKEN = /^[-\u2212]?\d+(?:[.,]\d+)*/;
const GAS_FORMULA_PREFIX: Record<string, string> = {
  CO: "2",
  CH: "4",
  N: "2",
  SF: "6",
  NF: "3",
};

function isLabelToken(before: string, token: string, after: string): boolean {
  if (/(?<!\p{L})scope$/iu.test(before)) return /^[123]$/.test(token);
  if (/(?<![\p{L}\p{N}])(?:VII|VI|V|IV|III|II|I)\.$/u.test(before))
    return /^\d+(?:\.\d+)*$/.test(token);
  const gas = /(?<!\p{L})(CO|CH|N|SF|NF)$/u.exec(before)?.[1];
  if (gas === undefined || GAS_FORMULA_PREFIX[gas] !== token) return false;
  return gas !== "N" || after.startsWith("O");
}

const SPACED_SCOPE_LABEL = /(?<!\p{L})scope\s+$/iu;

function rawRuns(text: string): Run[] {
  const runs: Run[] = [];
  const re = new RegExp(NUMBER_RUN.source, "g");
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const before = text.slice(0, m.index);
    if (SPACED_SCOPE_LABEL.test(before) && /^[123](?!\d)/.test(m[0])) {
      re.lastIndex = m.index + 1;
      continue;
    }
    if (/[.,]$/.test(before) && !/\p{L}[.,]$/u.test(before.slice(-2))) {
      continue;
    }
    if (!/\p{L}[.,]?$/u.test(before.slice(-2))) {
      runs.push({ text: m[0], start: m.index, end: m.index + m[0].length });
      continue;
    }
    const token = LEADING_TOKEN.exec(m[0])?.[0] ?? m[0];
    const after = text.slice(m.index + token.length);
    if (isLabelToken(before, token, after)) {
      re.lastIndex = m.index + token.length;
    }
  }
  return runs;
}

/**
 * Whole-number runs of a text. OCR `*` markers and soft hyphens split a number
 * in the raw text ("-**1,200**", "1\u00ad200") but vanish when the text is
 * normalized, so a run counts only if it is also a whole run, at the same
 * place, once they are removed. Whitespace is kept: a line break still splits.
 */
function numberRuns(text: string): Run[] {
  let stripped = "";
  const rawIndex: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "*" || text[i] === "\u00ad") continue;
    stripped += text[i];
    rawIndex.push(i);
  }
  const whole = new Set(
    rawRuns(stripped).map((r) => `${rawIndex[r.start]}:${r.text}`),
  );
  return rawRuns(text).filter((r) => whole.has(`${r.start}:${r.text}`));
}

/** Whether the printed value, sign included, is one whole number in the quote. */
export function containsWholeNumber(
  quote: string,
  printedValue: string,
): boolean {
  const value = printedValue.trim();
  return value !== "" && numberRuns(quote).some((r) => r.text === value);
}

/** Runs equal to the value, space kinds aside. */
function valueRuns(text: string, value: string, tm: TextMatch): Run[] {
  const target = tm.normalize(value);
  return numberRuns(text).filter((r) => tm.normalize(r.text) === target);
}

/** Verified only by a bare run: "(196,407)" may be a negative in accounting notation. */
function numberOutcome(
  runs: Run[],
  text: string,
  method: FieldOutcome["method"],
): FieldOutcome {
  // OCR emphasis and soft hyphens may sit between the number and a bracket.
  const enclosed = (r: Run) => {
    const before = text.slice(0, r.start).replace(/[\s*\u00ad]+$/u, "");
    const after = text.slice(r.end).replace(/^[\s*\u00ad]+/u, "");
    return before.endsWith("(") && after.startsWith(")");
  };
  if (runs.some((r) => !enclosed(r))) return { status: "verified", method };
  return runs.length > 0
    ? review("visual_review_required")
    : fail("number_not_in_quote");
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

function verifyValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  value: string,
  tm: TextMatch,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  if (ev.kind === "table") {
    // The number is on the page but in no parsed cell (the table may have
    // been dropped): a person has to look.
    if (tableCells(page, ev.quote, tm).length === 0)
      return valueRuns(page.text, value, tm).length > 0
        ? review("visual_review_required")
        : fail("quote_not_on_page");
    const cell = tm.normalize(ev.quote);
    return numberOutcome(valueRuns(cell, value, tm), cell, "exact_cell");
  }
  if (tm.normalize(ev.quote).length < tm.minQuoteChars)
    return fail("quote_too_short");
  const raw = page.text.includes(ev.quote);
  const text = raw ? page.text : tm.normalize(page.text);
  const quote = raw ? ev.quote : tm.normalize(ev.quote);
  if (!text.includes(quote)) return fail("quote_not_on_page");
  const starts: number[] = [];
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1))
    starts.push(i);
  // Runs are read from the raw page, where line breaks and soft hyphens still
  // split numbers, and must lie inside a quote occurrence, so a quote that cuts
  // into a number ("1,200" out of "-1,200" or "1,200.75") does not count. On
  // the normalized path each run is mapped to its normalized offset; the "x"
  // keeps normalize from trimming at the cut.
  const at = (i: number) =>
    raw ? i : tm.normalize(`${page.text.slice(0, i)}x`).length - 1;
  const runs = valueRuns(page.text, value, tm)
    .map((r) => ({ ...r, start: at(r.start), end: at(r.end) }))
    .filter(
      (r) =>
        text.slice(r.start, r.end) === (raw ? r.text : tm.normalize(r.text)) &&
        starts.some((i) => r.start >= i && r.end <= i + quote.length),
    );
  return numberOutcome(runs, text, raw ? "exact_text" : "normalized_text");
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
  const own = table.headers[col];
  const claimed = canonicalUnit(claim);
  // A header that prints a CO2e unit vouches for the claim only when its unit
  // reads as the claimed one: "tonnes CO2e" also occurs in "thousand tonnes CO2e".
  const unitReadable = (h: string) =>
    !CO2E.test(h) || (claimed !== null && headerUnits(h).includes(claimed));
  if (field === "unit" && !unitReadable(own)) {
    return claimed && headerUnits(own).length > 0
      ? fail("context_mismatch")
      : review("visual_review_required");
  }
  // A multiplier scales the unit even where no CO2e is printed ("Scope 1 ('000)").
  if (
    field === "unit" &&
    [own, table.headers[0]].some((h) => MULTIPLIER.test(h))
  )
    return review("visual_review_required");
  // A unit may also head the row-label column, but only for a column and a
  // cell that print no unit of their own ("Share (%)" or a "12.5%" cell is not
  // in tCO2e). Any letter in the cell counts as a unit. Other data columns say
  // nothing about this cell.
  const cell = table.rows[row][col];
  const ownUnit =
    OWN_UNIT.test(own) ||
    RATIO.test(own) ||
    OWN_UNIT.test(cell) ||
    /\p{L}/u.test(cell);
  const tied = (
    field === "unit"
      ? [...new Set([own, ...(ownUnit ? [] : [table.headers[0]])])].filter(
          unitReadable,
        )
      : [own]
  ).filter(inHeader);
  // "tCO2e per capita" is a rate, not an amount in tCO2e.
  if (field === "unit" && tied.some((h) => isRate(h, claim, tm)))
    return review("visual_review_required");
  if (tied.length > 0) {
    return tied.some((h) => !hasOtherNumber(h, contextTexts, null, tm))
      ? { status: "verified", method: "column_header" }
      : review("visual_review_required");
  }
  // The claim names another column of this table: the value belongs to it.
  if (
    field !== "unit" &&
    table.headers.some((h, i) => i !== col && inHeader(h))
  )
    return fail("context_mismatch");
  return review("visual_review_required");
}

const CO2E = /CO[2\u2082][\s-]?e/i;
// A header declares its own unit with %, a parenthesis or bracket, a rate, any
// CO2 unit (with or without "e"), or a known mass, energy or volume unit word
// such as kt, Mt, Gg, kWh, GJ or Nm3.
const OWN_UNIT =
  /[%(/[]|CO[2\u2082]|(?<![\p{L}\p{N}])(?:per|percent|[kMGT]Wh|[kMGTP]J|km|N?m3|N?m\u00b3|litres?|liters?|tonnes?|tons?|[kMGT]?t|[kMG]?g)(?![\p{L}\p{N}])/iu;
// A header naming a ratio ("Scope 1 share", "intensity") is not in the
// row-label header's unit even when it prints no unit.
const RATIO =
  /(?<![\p{L}\p{N}])(?:shares?|percent|per\s?cent|proportions?|ratios?|rates?|intensity|intensities|index|indices)(?![\p{L}\p{N}])/iu;
// "thousand(s)", "in thousands", "'000(s)" with either apostrophe, "000s",
// "1000s", "x1000", "x 1,000", and the prefixes k, Gg, Mg standing alone.
const MULTIPLIER =
  /(?<![\p{L}\p{N}])(?:thousands?|millions?|billions?|k|Gg|Mg|['\u2019]0{3}s?|\d*000s|x\s?1,?000)(?![\p{L}\p{N}])/iu;

/**
 * Emissions units a header prints, e.g. "kt CO2e" in "Scope 1 (kt CO2e)". None
 * when the header also prints a multiplier ("thousand tonnes CO2e", "'000"):
 * the unit would read 1000 times too small.
 */
function headerUnits(header: string): CanonicalUnit[] {
  if (MULTIPLIER.test(header)) return [];
  const units: CanonicalUnit[] = [];
  for (const m of header.matchAll(
    /CO[2\u2082][\s-]?e(?:q(?:uivalents?)?)?/gi,
  )) {
    const words = header
      .slice(0, m.index)
      .split(/[\s([/,;:]+/)
      .filter(Boolean);
    const unit =
      canonicalUnit(`${words.slice(-2).join(" ")} ${m[0]}`) ??
      canonicalUnit(`${words.slice(-1).join(" ")} ${m[0]}`);
    if (unit) units.push(unit);
  }
  return units;
}

const RATE = /^\s*(?:\/|per(?![\p{L}\p{N}]))/iu;
// A multiplier printed right after the unit, bare or in brackets:
// "tCO2e (thousands)", "tCO2e ('000)", "tCO2e [in thousands]".
const SCALED = new RegExp(
  `^\\s*[([]?\\s*(?:in\\s+)?${MULTIPLIER.source}`,
  MULTIPLIER.flags,
);

/** Whether the unit is printed as a rate: "tCO2e per capita", "tCO2e/yr". */
function isRate(text: string, unit: string, tm: TextMatch): boolean {
  const t = tm.normalize(text);
  const u = tm.normalize(unit);
  return occurrences(t, u).some((i) => RATE.test(t.slice(i + u.length)));
}

/**
 * Whether the unit is printed in the quote right after the value, with only
 * whitespace between, and not as a rate. Anything between them may scale the
 * value: "1.2 million tonnes CO2e" is not 1.2 tonnes CO2e, and neither is
 * "1.2 tonnes CO2e (millions)". What follows the unit is read from the page,
 * past the end of the quote, at every place the quote is printed: a quote that
 * stops at "1.2 tCO2e" may hide "per capita" or "(thousands)".
 */
function unitFollowsValue(
  quote: string,
  pageText: string,
  value: string,
  unit: string,
  tm: TextMatch,
): boolean {
  const q = tm.normalize(quote);
  const u = tm.normalize(unit);
  const text = tm.normalize(pageText);
  if (u === "" || q === "") return false;
  // Offsets in the quote where the unit ends, one per value run.
  const unitEnds = valueRuns(q, value, tm).map((r) => {
    const start = r.end + (/^\s*/.exec(q.slice(r.end))?.[0].length ?? 0);
    return q.startsWith(u, start) ? start + u.length : -1;
  });
  const starts: number[] = [];
  for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + 1))
    starts.push(i);
  return (
    unitEnds.length > 0 &&
    starts.length > 0 &&
    unitEnds.every(
      (end) =>
        end !== -1 &&
        starts.every((s) => {
          const after = text.slice(s + end);
          return (
            !/^[\p{L}\p{N}]/u.test(after) &&
            !RATE.test(after) &&
            !SCALED.test(after)
          );
        }),
    )
  );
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
  const inQuote =
    c.field === "unit"
      ? unitFollowsValue(ev.quote, page.text, c.value, c.claim, tm)
      : occurs(ev.quote, c.claim, tm);
  return c.evidenceId === valueEvidenceId &&
    inQuote &&
    !(checksNumbers && hasOtherNumber(ev.quote, c.contextTexts, c.value, tm))
    ? { status: "verified", method: "in_quote" }
    : review("visual_review_required");
}

const SCOPE = /^scope\s?[1-3]$/i;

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
      // Only Scope 1, 2 or 3 is a scope; "Scope 1+2" or "Other" is unresolved.
      if (field === "scope" && (claim === null || !SCOPE.test(claim.trim()))) {
        fields.scope = review("scope_unresolved");
        continue;
      }
      if (claim === null) continue;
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
