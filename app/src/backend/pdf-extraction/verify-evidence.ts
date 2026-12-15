/**
 * Decides whether each printed value is on the cited page and whether its
 * context (unit, scope, year, row label, reference) is tied to it. A wrong
 * "verified" sends a false number to users as checked, so every unclear case
 * resolves to needs_review or failed, never to verified.
 */
import type {
  AdapterField,
  CandidateOutput,
  ClaimField,
  FieldOutcome,
  FieldStatus,
  Issue,
} from "./contracts";
import { CLAIM_FIELDS, fieldById } from "./contracts";
import { checkInterpretation } from "./interpretation";
import { plainUnit } from "./normalize";
import { proseFromPage, type PageText, type ParsedTable } from "./page-text";
import type { TextMatch } from "./text-match";

export const VERIFY_RULE_VERSION = "1";

export interface ObservationVerification {
  observationId: string;
  status: FieldStatus;
  fields: Partial<Record<ClaimField, FieldOutcome>>;
  issues: Issue[];
}

/**
 * The units of one field: printed unit text to its canonical unit, or null when
 * the field does not know it. Two printed units agree when they map to the
 * same canonical unit. Unit claims are checked only against a conversion's
 * vocabulary. Fields without one read unit text through `plainUnit`, but
 * their range, scale and percent guards do not depend on it.
 */
type UnitVocabulary = (printed: string | null) => string | null;

type Evidence = CandidateOutput["evidence"][number];
type ContextField = Exclude<ClaimField, "value">;
interface Claim {
  field: ContextField;
  claim: string;
  evidence: Evidence | undefined;
  /** Every non-null printed context text of the observation. */
  contextTexts: string[];
  value: string;
  year: string | null;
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
// breaks never join groups. Keep a scientific exponent attached even though
// normalization does not support scientific notation.
const NUMBER_RUN =
  /[-\u2212]?\d+(?:[ \u00a0\u2009\u202f]\d{3}(?!\d))*(?:[.,]\d+)*(?:[eE][-+\u2212]?\d+)?/g;
const EXPONENT = /[eE][-+\u2212]?\d+$/;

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
    rawRuns(maskCompoundScopes(stripped)).map(
      (r) => `${rawIndex[r.start]}:${r.text}`,
    ),
  );
  return rawRuns(maskCompoundScopes(text)).filter((r) =>
    whole.has(`${r.start}:${r.text}`),
  );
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

const LIMIT_PREFIX =
  /(?:[<>≤≥≲≳~≈]=?|&(?:lt|gt|le|ge);|(?<![\p{L}\p{N}])(?:between|below|above|over|under|exceeded|surpassed|less than|more than|greater than|up to|at least|at most|approximately|about))\s*$/iu;
const RANGE_JOIN = /^[\p{Zs}\t]*(?:[-–—−±]|to)[\p{Zs}\t]*$/iu;
const REPEATED_UNIT_JOIN =
  /^([\p{L}\p{Zs}₂2-]+?)(?:[\p{Zs}\t]+to|[\p{Zs}\t]*[-–—−])[\p{Zs}\t]*$/iu;
const DIRECT_EMISSIONS_UNIT =
  /^\s*([\p{L}]+(?:\s+[\p{L}]+){0,2}\s*CO[2\u2082][\s-]?e(?:q(?:uivalents?)?)?)(?![\p{L}\p{N}])/iu;
const BETWEEN_JOIN =
  /^(?:\s*[\p{L}\s]*CO[2\u2082][\s-]?e(?:q(?:uivalents?)?)?)?\s+and\s+$/iu;
const BETWEEN_PREFIX = /(?<![\p{L}\p{N}])between\s*$/iu;
// Without a conversion no unit is known, so "to" or a dash joins a range
// whatever unit text sits before it: "100 MWh to 200 MWh", "From 100
// residents to 200 residents".
const UNKNOWN_UNIT_RANGE_JOIN = /(?:(?<![\p{L}\p{N}])to|[-–—−])[\p{Zs}\t]*$/iu;

function qualifiedNumber(
  text: string,
  neighbors: Run[],
  run: Run,
  units: UnitVocabulary,
  unconverted: boolean,
): boolean {
  const before = text.slice(0, run.start).replace(/[*\u00ad]/g, "");
  if (LIMIT_PREFIX.test(before)) return true;
  const range = (left: Run, right: Run) => {
    const gap = text.slice(left.end, right.start).replace(/[*\u00ad]/g, "");
    const unit = REPEATED_UNIT_JOIN.exec(gap)?.[1];
    const leftPrefix = text.slice(0, left.start).replace(/[*\u00ad]/g, "");
    const leftIsPeriod =
      /^\d{4}$/.test(left.text) &&
      (YEAR_LABEL.test(leftPrefix) || YEAR_PREPOSITION.test(leftPrefix)) &&
      !AMOUNT_UNIT.test(text.slice(left.end));
    return (
      !leftIsPeriod &&
      (RANGE_JOIN.test(gap) ||
        (unconverted && UNKNOWN_UNIT_RANGE_JOIN.test(gap)) ||
        (unit !== undefined &&
          units(unit) !== null &&
          units(
            DIRECT_EMISSIONS_UNIT.exec(text.slice(right.end))?.[1] ?? null,
          ) !== null) ||
        (gap === "" && /^[-\u2212]/u.test(right.text)) ||
        (BETWEEN_JOIN.test(gap) && BETWEEN_PREFIX.test(leftPrefix)))
    );
  };
  const i = neighbors.findIndex((candidate) => candidate.start === run.start);
  if (i < 0) return false;
  return (
    (i > 0 && range(neighbors[i - 1], run)) ||
    (i + 1 < neighbors.length && range(run, neighbors[i + 1]))
  );
}

/**
 * Verified only by a bare run: "(196,407)" may be a negative in accounting
 * notation. An unconverted amount is kept as printed, with no unit to carry a
 * scale, so a multiplier or percent sign after it ("1.2 million", "12.5%") or
 * a scale in its own label ("Population (thousands): 125") sends it to review.
 * The text after the run is read past the end of the quote.
 */
function numberOutcome(
  runs: Run[],
  text: string,
  method: FieldOutcome["method"],
  units: UnitVocabulary,
  unconverted: boolean,
): FieldOutcome {
  if (runs.some((r) => EXPONENT.test(r.text)))
    return review("ambiguous_number_format");
  if (runs.length > 0) {
    const neighbors = numberRuns(text);
    if (
      runs.some((r) => qualifiedNumber(text, neighbors, r, units, unconverted))
    )
      return review("visual_review_required");
  }
  if (
    unconverted &&
    runs.some((r) => {
      const after = text.slice(r.end).replace(/^[\s*\u00ad]+/u, "");
      return (
        SCALED.test(after) ||
        PERCENT_AFTER.test(after) ||
        scaleSignal(ownLabel(text.slice(0, r.start)))
      );
    })
  )
    return review("visual_review_required");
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

function quoteStarts(text: string, target: string): number[] {
  const found: number[] = [];
  if (target === "") return found;
  for (
    let i = text.indexOf(target);
    i !== -1;
    i = text.indexOf(target, i + 1)
  ) {
    found.push(i);
  }
  return found;
}

/** Start of each occurrence not flanked by a letter or digit, so "Scope 1" is not in "Scope 12". */
function occurrences(text: string, target: string): number[] {
  return quoteStarts(text, target).filter((i) =>
    standalone(text, i, i + target.length),
  );
}

function contextStarts(text: string, target: string): number[] {
  if (!/^\d+$/.test(target)) return occurrences(text, target);
  // A year such as 2022 does not occur in the measured amount "2022.5".
  return numberRuns(text)
    .filter((r) => r.text === target && standalone(text, r.start, r.end))
    .map((r) => r.start);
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
  let text = maskCompoundScopes(tm.normalize(haystack));
  const targets = contextTexts.map((t) => tm.normalize(t));
  for (const target of targets.sort((a, b) => b.length - a.length)) {
    let kept = "";
    let end = 0;
    for (const i of contextStarts(text, target)) {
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
  units: UnitVocabulary,
  unconverted: boolean,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  if (ev.kind === "table") {
    // The number is on the page but in no parsed cell (the table may have
    // been dropped): a person has to look.
    if (tableCells(page, ev.quote, tm).length === 0)
      return valueRuns(page.text, value, tm).length > 0
        ? review("visual_review_required")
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
    if (cells.length !== 1) return review("visual_review_required");
    const { table, row, col } = cells[0];
    const cell = tm.normalize(table.rows[row][col]);
    const outcome = numberOutcome(
      valueRuns(cell, value, tm),
      cell,
      "exact_cell",
      units,
      unconverted,
    );
    // An unconverted amount verifies only as a bare cell whose own headers
    // and row label carry no scale: "125" under "Population ('000)" is not 125.
    const scaledCell =
      unconverted &&
      (!BARE_NUMBER.test(cell) ||
        [table.headers[col], table.rows[row][0], table.headers[0]].some((h) =>
          scaleSignal(tm.normalize(h)),
        ));
    return outcome.status === "verified" &&
      (cell !== tm.normalize(ev.quote) || scaledCell)
      ? review("visual_review_required")
      : outcome;
  }
  const source = prose ?? page.text;
  const raw = source.includes(ev.quote);
  const text = raw ? source : tm.normalize(source);
  const quote = raw ? ev.quote : tm.normalize(ev.quote);
  if (!text.includes(quote))
    return source !== page.text && tm.normalize(page.text).includes(quote)
      ? review("visual_review_required")
      : fail("quote_not_on_page");
  const starts = quoteStarts(text, quote);
  // Runs are read from the raw page, where line breaks and soft hyphens still
  // split numbers, and must lie inside a quote occurrence, so a quote that cuts
  // into a number ("1,200" out of "-1,200" or "1,200.75") does not count. On
  // the normalized path each run is mapped to its normalized offset; the "x"
  // keeps normalize from trimming at the cut.
  const at = (i: number) =>
    raw ? i : tm.normalize(`${source.slice(0, i)}x`).length - 1;
  const runs = valueRuns(source, value, tm)
    .map((r) => ({ ...r, start: at(r.start), end: at(r.end) }))
    .filter(
      (r) =>
        text.slice(r.start, r.end) === (raw ? r.text : tm.normalize(r.text)) &&
        starts.some((i) => r.start >= i && r.end <= i + quote.length),
    );
  return numberOutcome(
    runs,
    text,
    raw ? "exact_text" : "normalized_text",
    units,
    unconverted,
  );
}

const LINE_BREAK_HYPHEN_AFTER = /^[-‐‑]\s/u;
const LINE_BREAK_HYPHEN_BEFORE = /[-‐‑]\s$/u;

/**
 * A text value is a name, not an amount: number parsing and the number guards
 * do not apply. In prose it has to occur exactly once in the quote as whole
 * words ("Flood" is not in "Flooding"); in a table it has to be the whole cell
 * that a full locator points to. A notation printed instead of a number ("NE",
 * "not estimated") follows the same rule. `absent` is the outcome when the
 * quote is on the page but the value is nowhere in it as whole words.
 */
function verifyTextValue(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prose: string | undefined,
  value: string,
  tm: TextMatch,
  absent: FieldOutcome,
): FieldOutcome {
  if (!ev || !page || ev.page < 1) return fail("quote_not_on_page");
  const claim = tm.normalize(value);
  const quote = tm.normalize(ev.quote);
  if (ev.kind === "table") {
    if (tableCells(page, ev.quote, tm).length === 0)
      return occurrences(tm.normalize(page.text), claim).length > 0
        ? review("visual_review_required")
        : fail("quote_not_on_page");
    const { rowLabel, columnHeader } = ev.locator ?? {};
    if (rowLabel == null || columnHeader == null)
      return review("visual_review_required");
    const cells = cellsAtLocator(page, rowLabel, columnHeader, tm);
    if (cells.length !== 1) return review("visual_review_required");
    const { table, row, col } = cells[0];
    const cell = tm.normalize(table.rows[row][col]);
    // The quote must be that cell too: a quote from another row is no proof.
    return claim !== "" && cell === claim && cell === quote
      ? { status: "verified", method: "exact_cell" }
      : review("visual_review_required");
  }
  const source = prose ?? page.text;
  const text = tm.normalize(source);
  const starts = quoteStarts(text, quote);
  if (starts.length === 0)
    return source !== page.text && tm.normalize(page.text).includes(quote)
      ? review("visual_review_required")
      : fail("quote_not_on_page");
  // Whole words also on the page, at every place the quote is printed, so a
  // quote cut inside a word ("Flood" out of "Flooding") does not count. A
  // hyphen with whitespace on its far side may break a word over two lines
  // ("Flood-\ning"), so it is no word boundary here; "Flood-prone" still is.
  const inQuote = occurrences(quote, claim);
  if (inQuote.length === 0) return absent;
  const wholeWord = (from: number, to: number) =>
    standalone(text, from, to) &&
    !LINE_BREAK_HYPHEN_AFTER.test(text.slice(to)) &&
    !LINE_BREAK_HYPHEN_BEFORE.test(text.slice(0, from));
  return inQuote.length === 1 &&
    starts.every((q) =>
      wholeWord(q + inQuote[0], q + inQuote[0] + claim.length),
    )
    ? { status: "verified", method: "in_quote" }
    : review("visual_review_required");
}

/**
 * A notation replaces an amount, so it never prints one and is never printed
 * next to one: an empty notation, a notation with a digit ("850.2" sent as a
 * notation) or a prose quote that holds a number beyond the observation's own
 * context ("25 °C", "Sector C-1: 850.2 tCO2e") goes to review. Otherwise it
 * follows the text rule, and fails like a number when its quote lacks it.
 */
function verifyNotation(
  ev: Evidence | undefined,
  page: PageText | undefined,
  prose: string | undefined,
  value: string,
  contextTexts: string[],
  tm: TextMatch,
): FieldOutcome {
  if (tm.normalize(value) === "" || /\p{N}/u.test(value))
    return review("visual_review_required");
  const outcome = verifyTextValue(
    ev,
    page,
    prose,
    value,
    tm,
    fail("number_not_in_quote"),
  );
  return outcome.status === "verified" &&
    ev?.kind === "text" &&
    hasOtherNumber(ev.quote, contextTexts, null, tm)
    ? review("visual_review_required")
    : outcome;
}

function verifyTableContext(
  { field, claim, contextTexts, evidence, value }: Claim,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
  units: UnitVocabulary,
): FieldOutcome {
  if (evidence?.kind !== "table" || evidence.page !== ev.page)
    return review("visual_review_required");
  const cells = locatedCells(page, ev, tm);
  if (cells.length !== 1) return review("visual_review_required");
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

  if (field === "rowLabel" || field === "reference") {
    const label = table.rows[row][0];
    return cites(label, 0) && occurs(label, claim, tm)
      ? { status: "verified", method: "row_label" }
      : review("visual_review_required");
  }
  const inHeader = (h: string) => occurs(h, claim, tm);
  const own = table.headers[col];
  if (field === "scope" && tm.normalize(own).search(COMBINED_SCOPE) >= 0)
    return review("visual_review_required");
  if (field === "unit") {
    const claimed = units(claim);
    const cellText = tm.normalize(table.rows[row][col]);
    const bare = BARE_NUMBER.test(cellText);
    const inlineUnit = bare ? null : printedCellUnit(cellText, value, tm);
    if (!bare && (!claimed || units(inlineUnit) !== claimed))
      return review("visual_review_required");

    const ownHeader = inspectUnitHeader(tm.normalize(own), units);
    const labelHeader = inspectUnitHeader(
      tm.normalize(table.headers[0]),
      units,
    );
    const compatible = (found: string[]) =>
      claimed !== null && found.length > 0 && found.every((u) => u === claimed);
    if (ownHeader.qualified || labelHeader.scaled)
      return review("visual_review_required");
    if (CO2E.test(own) && !compatible(ownHeader.units))
      return ownHeader.units.length > 0
        ? fail("context_mismatch")
        : review("visual_review_required");

    // A row-label unit applies only to an otherwise unqualified data column.
    const plain = BORROWING_HEADER.test(
      tm
        .normalize(own)
        .replace(/[_[\]]/g, "")
        .trim(),
    );
    const compatibleLabel =
      !CO2E.test(table.headers[0]) ||
      (!labelHeader.qualified && compatible(labelHeader.units));
    const ownCitesUnit = cites(own, col) && inHeader(own);
    const labelCitesUnit =
      plain &&
      bare &&
      compatibleLabel &&
      cites(table.headers[0], 0) &&
      inHeader(table.headers[0]);
    if (
      (ownCitesUnit && !hasOtherNumber(own, contextTexts, null, tm)) ||
      (labelCitesUnit &&
        !hasOtherNumber(table.headers[0], contextTexts, null, tm))
    )
      return { status: "verified", method: "column_header" };

    const compatibleOwn =
      compatible(ownHeader.units) &&
      !hasOtherNumber(own, contextTexts, null, tm);
    if (
      inlineUnit === tm.normalize(claim) &&
      sharesValueCell &&
      (compatibleOwn || (plain && compatibleLabel))
    )
      return { status: "verified", method: "exact_cell" };
    return review("visual_review_required");
  }
  if (cites(own, col) && inHeader(own)) {
    return !hasOtherNumber(own, contextTexts, null, tm)
      ? { status: "verified", method: "column_header" }
      : review("visual_review_required");
  }
  // The claim names another column of this table: the value belongs to it.
  if (table.headers.some((h, i) => i !== col && inHeader(h)))
    return fail("context_mismatch");
  return review("visual_review_required");
}

const CO2E = /CO[2\u2082][\s-]?e/i;
const BORROWING_HEADER = /^(?:scope ?[1-3]|total|(?:19|20)\d{2}|)$/i;
// Digits with an optional sign, grouping and decimal mark: "-1,200.5", "1 200".
const BARE_NUMBER = /^[-+\u2212]?\d(?:[\d.,\s\u00a0\u2009\u202f]*\d)?$/u;

function printedCellUnit(
  cell: string,
  value: string,
  tm: TextMatch,
): string | null {
  const amount = valueRuns(cell, value, tm).find((run) => run.start === 0);
  if (!amount) return null;
  const suffix = cell.slice(amount.end).trim();
  const wrapped = /^(?:\((.*)\)|\[(.*)\])$/.exec(suffix);
  return (wrapped?.[1] ?? wrapped?.[2] ?? suffix).trim();
}

// "thousand(s)", "in thousands", "'000(s)" with either apostrophe, "000s",
// "1000s", "x1000", "x 10^3", "× 10³", and standalone k, Gg or Mg.
const MULTIPLIER =
  /(?<![\p{L}\p{N}])(?:thousands?|millions?|billions?|k|Gg|Mg|['\u2019]0{3}s?|\d*000s|(?:[x×]\s*)?10\s*(?:\^\s*[-+\u2212]?\s*\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)|[x×]\s*\d+(?:[ ,]\d{3})*)(?![\p{L}\p{N}])/iu;

/**
 * Recognize units before looking for a multiplier outside them. The word
 * "million" belongs to the supported unit "million tonnes CO2e".
 */
function inspectUnitHeader(header: string, vocabulary: UnitVocabulary) {
  const units: string[] = [];
  let scaleText = header;
  let qualifiedUnit = false;
  for (const m of header.matchAll(
    /CO[2\u2082][\s-]?e(?:q(?:uivalents?)?)?/gi,
  )) {
    const prefix = /[\p{L}]+(?:\s+[\p{L}]+)?\s*$/u.exec(
      header.slice(0, m.index),
    );
    if (!prefix) continue;
    const end = m.index + m[0].length;
    if (/^[\p{L}\p{N}]/u.test(header.slice(end))) continue;
    const full = vocabulary(prefix[0] + m[0]);
    const last = prefix[0].trim().split(/\s+/).at(-1)!;
    const unit = full ?? vocabulary(last + " " + m[0]);
    if (!unit) continue;
    units.push(unit);
    const start = prefix.index + (full ? 0 : prefix[0].lastIndexOf(last));
    scaleText =
      scaleText.slice(0, start) +
      " ".repeat(end - start) +
      scaleText.slice(end);
    qualifiedUnit ||= !absoluteUnitTail(header.slice(end));
  }
  const scaled = MULTIPLIER.test(scaleText);
  return { units, scaled, qualified: scaled || qualifiedUnit };
}

const RATE =
  /^(?:[/⁄∕]|per(?![\p{L}\p{N}])|(?:[·⋅∙×*]\s*)?[\p{L}]+(?:\s+[\p{L}]+){0,2}(?:\s*⁻\s*¹|\s*\^\s*[{(]?\s*[-−]\s*1|[-−]1)(?!\p{N}))/iu;
const UNIT_PUNCTUATION = /^\s*(?:[()[\],:\u2010-\u2015-]\s*)*/u;
// A multiplier printed right after the unit, bare or in brackets:
// "tCO2e (thousands)", "tCO2e ('000)", "tCO2e [in thousands]".
const SCALED = new RegExp(`^(?:in\\s+)?${MULTIPLIER.source}`, MULTIPLIER.flags);
const PERCENT = /%|(?<!\p{L})per\s?cent(?:age)?(?!\p{L})/iu;
const PERCENT_AFTER = new RegExp(`^(?:${PERCENT.source})`, PERCENT.flags);

/** Whether a label or header scales or qualifies the amounts it names. */
function scaleSignal(label: string): boolean {
  return (
    MULTIPLIER.test(label) ||
    PERCENT.test(label) ||
    inspectUnitHeader(label, plainUnit).qualified
  );
}

/** The text of the clause before an amount, which labels it in prose. */
function ownLabel(before: string): string {
  let start = 0;
  for (const m of before.matchAll(/[.!?;]\s+|\n\s*\n/gu))
    start = m.index + m[0].length;
  return before.slice(start);
}

function inlineUnitEnd(quote: string, amountEnd: number, unit: string) {
  const tail = quote.slice(amountEnd).trimStart();
  return tail.startsWith(unit)
    ? quote.length - tail.length + unit.length
    : undefined;
}

function absoluteUnitTail(after: string): boolean {
  const suffix = after.replace(UNIT_PUNCTUATION, "");
  return (
    !/^[\p{L}\p{N}]/u.test(after) && !RATE.test(suffix) && !SCALED.test(suffix)
  );
}

const YEAR_LABEL =
  /(?<![\p{L}\p{N}])(?:year|reporting period|FY|CY)\s*[:([]?\s*$/iu;
const YEAR_PREPOSITION = /(?<![\p{L}\p{N}])(?:in|for|during)\s*[(]?\s*$/iu;
const YEAR_END = /^\s*(?:$|[.,;:)\]])/u;
const EMISSIONS_SUBJECT =
  /^\s+(?:the\s+)?(?:total\s+)?(?:scope\s*[123]\s+)?(?:(?:GHG|greenhouse gas)\s+)?emissions\b/iu;
const SCOPE_AMOUNT_SUBJECT =
  /^\s+(?:the\s+)?(?:total\s+)?scope\s*[123]\s+(?:[\p{L}-]+\s+)?(?:was|totalled|totaled|amounted to)\s+[-\u2212]?\d/iu;
const REPORTING_SUBJECT =
  /^\s+(?:[\p{L}-]+\s+){1,6}(?:reported|recorded|estimated)\s+(?:total\s+)?(?:scope\s*[123]\s+)?(?:(?:GHG|greenhouse gas)\s+)?emissions\b/iu;
const SENTENCE_START = /(?:^|[.!?]\s+)\s*$/u;
const CLAUSE_BREAK = /[.!?;](?:["'”’)\]]*)\s+/u;
const LABELED_YEAR =
  /^(?:FY|CY|(?:\p{L}+\s+)?year|reporting period)\s*:?\s*\d{4}$/iu;
const PUBLICATION_YEAR =
  /(?<![\p{L}\p{N}])(?:(?:published|released|issued|printed)(?:\s+online)?\s+(?:in|on)(?:\s+(?:the\s+)?year)?|(?:publication|copyright|edition)(?:\s+year)?\s*:?)\s*$/iu;
const PUBLICATION_SUBJECT =
  /^\s*,?\s*(?:[\p{L}-]+\s+){0,6}(?:published|released|issued|printed|produced)\s+(?:[\p{L}-]+\s+){0,6}(?:inventory|report|publication|edition)\b/iu;
const AMOUNT_UNIT = /^\s*[([]?[\p{L}\s]*CO[2\u2082][\s-]?e/iu;

/** Classify date occurrences without treating report metadata as an inventory period. */
function proseDates(
  quote: string,
  pageText: string,
  year: string | null,
  tm: TextMatch,
): Array<Run & { publication: boolean }> {
  const target = year === null ? "" : tm.normalize(year);
  const labeled = LABELED_YEAR.test(target);
  if (!labeled && !/^\d{4}$/.test(target)) return [];
  const pageStarts = new Set(contextStarts(pageText, target));
  const quotes = quoteStarts(pageText, quote);
  if (quotes.length === 0) return [];
  return contextStarts(quote, target).flatMap((start) => {
    const end = start + target.length;
    const surrounding = quotes.map((q) => ({
      before: pageText.slice(0, q + start),
      after: pageText.slice(q + end),
    }));
    if (
      quotes.some((q) => !pageStarts.has(q + start)) ||
      surrounding.some(({ after }) => AMOUNT_UNIT.test(after))
    )
      return [];
    const publicationDate = ({
      before,
      after,
    }: {
      before: string;
      after: string;
    }) =>
      PUBLICATION_YEAR.test(before) ||
      ((YEAR_PREPOSITION.test(before) || SENTENCE_START.test(before)) &&
        PUBLICATION_SUBJECT.test(after));
    const publication = surrounding.every(publicationDate);
    const inventory = surrounding.every(({ before, after }) => {
      if (publicationDate({ before, after })) return false;
      const leadsEmissions =
        EMISSIONS_SUBJECT.test(after) ||
        SCOPE_AMOUNT_SUBJECT.test(after) ||
        REPORTING_SUBJECT.test(after);
      return (
        labeled ||
        YEAR_LABEL.test(before) ||
        (YEAR_PREPOSITION.test(before) &&
          (YEAR_END.test(after) || leadsEmissions)) ||
        (SENTENCE_START.test(before) && leadsEmissions)
      );
    });
    return publication || inventory
      ? [{ text: target, start, end, publication }]
      : [];
  });
}

function sameProseClause(text: string, start: number, date: Run, amount: Run) {
  return !CLAUSE_BREAK.test(
    date.end <= amount.start
      ? text.slice(start + date.end, start + amount.start)
      : text.slice(start + amount.end, start + date.start),
  );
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
  page: string,
  valueQuoteStarts: number[],
  amounts: Run[],
  unit: string,
  cites: (start: number, end: number) => boolean,
): boolean {
  return (
    unit !== "" &&
    valueQuoteStarts.every((start) =>
      amounts.every((run) => {
        const end = inlineUnitEnd(page, start + run.end, unit);
        return (
          end !== undefined &&
          cites(end - start - unit.length, end - start) &&
          absoluteUnitTail(page.slice(end))
        );
      }),
    )
  );
}

function verifyContext(
  c: Claim,
  ev: Evidence,
  page: PageText,
  prose: string | undefined,
  tm: TextMatch,
  units: UnitVocabulary,
): FieldOutcome {
  if (ev.kind === "table") return verifyTableContext(c, ev, page, tm, units);
  // In running text, code cannot tell which amount a row label or reference
  // belongs to ("Bus and Train: 17 t", a quote that starts at the label, a
  // label on the next line). Tables tie them by row and column instead.
  if (c.field === "rowLabel" || c.field === "reference")
    return review("visual_review_required");
  const cited = c.evidence;
  if (cited?.kind !== "text" || cited.page !== ev.page)
    return review("visual_review_required");
  const quote = tm.normalize(ev.quote);
  if (c.field === "scope" && quote.search(COMBINED_SCOPE) >= 0)
    return review("visual_review_required");
  const text = tm.normalize(prose ?? page.text);
  const starts = quoteStarts(text, quote);
  if (starts.length === 0) return review("visual_review_required");
  const fragment = tm.normalize(cited.quote);
  let offset = 0;
  if (cited !== ev) {
    // Independent citations must identify one overlapping occurrence on the page.
    const citedStarts = quoteStarts(text, fragment);
    if (starts.length !== 1 || citedStarts.length !== 1)
      return review("visual_review_required");
    offset = citedStarts[0] - starts[0];
    if (offset >= quote.length || offset + fragment.length <= 0)
      return review("visual_review_required");
  }
  const cites = (start: number, end: number) =>
    offset <= start && end <= offset + fragment.length;
  const dateOffset = Math.min(0, offset);
  const dateQuote =
    cited === ev
      ? quote
      : text.slice(
          starts[0] + dateOffset,
          starts[0] + Math.max(quote.length, offset + fragment.length),
        );
  const dates = proseDates(dateQuote, text, c.year, tm).map((date) => ({
    ...date,
    start: date.start + dateOffset,
    end: date.end + dateOffset,
  }));
  const amounts = valueRuns(quote, c.value, tm).filter((run) =>
    dates.every((date) => run.end <= date.start || run.start >= date.end),
  );
  const periods = dates.filter(
    (date) =>
      !date.publication &&
      amounts.some((amount) =>
        starts.every((start) => sameProseClause(text, start, date, amount)),
      ),
  );
  const period = periods.length === 1 ? periods[0] : undefined;
  const claim = tm.normalize(c.claim);
  const compoundScopes =
    c.field === "scope" ? [...text.matchAll(COMBINED_SCOPE)] : [];
  const inQuote =
    c.field === "unit"
      ? unitFollowsValue(text, starts, amounts, claim, cites)
      : c.field === "year"
        ? period !== undefined &&
          amounts.length === 1 &&
          cites(period.start, period.end)
        : occurrences(quote, claim).some(
            (start) =>
              cites(start, start + claim.length) &&
              starts.every((q) => {
                const from = q + start;
                const to = from + claim.length;
                return (
                  standalone(text, from, to) &&
                  !compoundScopes.some(
                    (scope) =>
                      from < scope.index + scope[0].length && to > scope.index,
                  )
                );
              }),
          );
  // Mask only known dates. Another measurement can match the year digits.
  let guardText = c.field === "unit" ? fragment : quote;
  const guardOffset = c.field === "unit" ? offset : 0;
  for (const date of [...periods, ...dates.filter((d) => d.publication)]) {
    const start = date.start - guardOffset;
    const end = date.end - guardOffset;
    if (0 <= start && end <= guardText.length)
      guardText =
        guardText.slice(0, start) +
        " ".repeat(end - start) +
        guardText.slice(end);
  }
  const contextTexts = c.contextTexts.filter((t) => t !== c.year);
  return inQuote &&
    amounts.length > 0 &&
    !hasOtherNumber(guardText, contextTexts, c.value, tm)
    ? { status: "verified", method: "in_quote" }
    : review("visual_review_required");
}

const COMBINED_SCOPE =
  /(?<![\p{L}\p{N}])scope\s*[123](?:\s*(?:[+&,/–—-]|(?:and|to)\b)\s*(?:scope\s*)?[123](?![\p{L}\p{N}]))+/giu;

function maskCompoundScopes(text: string): string {
  return text.replace(COMBINED_SCOPE, (scope) => " ".repeat(scope.length));
}

export function verifyObservations(
  output: CandidateOutput,
  pages: Map<number, PageText>,
  textMatch: TextMatch,
  fields: readonly AdapterField[],
): ObservationVerification[] {
  const evidence = new Map<string, Evidence | undefined>();
  const prosePages = new Map<number, string>();
  for (const ev of output.evidence) {
    // A duplicated ID does not identify a single record in the checked result.
    evidence.set(ev.id, evidence.has(ev.id) ? undefined : ev);
  }
  let issueCount = 0;

  return output.observations.map((obs, index) => {
    const observationId = `obs_${index + 1}`;
    const adapterField = fieldById(fields, obs.fieldId);
    const { valueKind, conversion } = adapterField;
    const notation = obs.valueKind === "notation";
    // Each field reads units in its own vocabulary, never in another field's.
    // A number field without a conversion knows no unit, so its range, scale
    // and percent guards do not depend on one.
    const units: UnitVocabulary = conversion
      ? (printed) => conversion.canonicalUnit(printed)
      : plainUnit;
    const unconverted = valueKind === "number" && !conversion;
    // A null evidence id cites nothing, like an absent one.
    const ev = evidence.get(obs.claimEvidence.value ?? "");
    const page = ev ? pages.get(ev.page) : undefined;
    if (ev?.kind === "text" && page && !prosePages.has(ev.page))
      prosePages.set(ev.page, proseFromPage(page));
    const prose = ev ? prosePages.get(ev.page) : undefined;
    const contextTexts = CLAIM_FIELDS.filter((f) => f !== "value")
      .map((f) => obs.printed[f] ?? null)
      .filter((t): t is string => t !== null);
    const value = obs.printed.value;
    const outcomes: Partial<Record<ClaimField, FieldOutcome>> = {
      value: notation
        ? verifyNotation(ev, page, prose, value, contextTexts, textMatch)
        : valueKind === "text"
          ? verifyTextValue(
              ev,
              page,
              prose,
              value,
              textMatch,
              review("visual_review_required"),
            )
          : verifyValue(ev, page, prose, value, textMatch, units, unconverted),
    };
    const valueVerified = outcomes.value?.status === "verified";

    for (const field of CLAIM_FIELDS) {
      if (field === "value") continue;
      const claim = obs.printed[field] ?? null;
      if (claim === null) continue;
      // Without a conversion the core cannot tell where a unit ends ("t" of
      // "t CO2e") or whether it is a rate ("MWh/yr"): a person checks it. A
      // notation has no unit at all.
      if (field === "unit" && (!conversion || notation)) {
        outcomes.unit = review("visual_review_required");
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
                contextTexts,
                value: obs.printed.value,
                year: obs.printed.year ?? null,
              },
              ev,
              page,
              prose,
              textMatch,
              units,
            )
          : review("visual_review_required");
    }

    const issues: Issue[] = [];
    let status: FieldStatus = "verified";
    for (const field of CLAIM_FIELDS) {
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

    // The model's interpretation can only send the value to review: a failed
    // value stays failed, and every flag is reported for the reviewer.
    const flags = checkInterpretation({
      interpretation: obs.interpretation,
      field: adapterField,
      valueKind: obs.valueKind,
      valueQuote: ev?.quote,
      textMatch,
    });
    if (flags.length > 0) {
      if (outcomes.value?.status === "verified")
        outcomes.value = review(flags[0]);
      if (SEVERITY[status] < SEVERITY.needs_review) status = "needs_review";
      const { statement, quantity, period, reason, reasonQuote } =
        obs.interpretation;
      for (const code of flags) {
        issueCount += 1;
        issues.push({
          id: `i${issueCount}`,
          code,
          observationId,
          field: "value",
          detail: { statement, quantity, period, reason, reasonQuote },
        });
      }
    }
    return { observationId, status, fields: outcomes, issues };
  });
}
