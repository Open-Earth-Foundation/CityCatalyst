/**
 * Decides whether each printed value is on the cited page and whether its
 * context (unit, scope, year, row label, reference) is tied to it. A wrong
 * "verified" sends a false number to users as checked, so every unclear case
 * resolves to inconclusive or failed, never to verified. A value verifies only
 * when the edges of its printed number are certain from characters alone (see
 * `valueMatches`), and nothing the model returns changes the text its value is
 * read from. Code does mechanical checks on digits, punctuation and whitespace
 * and on the notation the field's adapter supplies (`labelNotation`, a
 * conversion's `unitMark`), as listed in tests/pdf-extraction/fixtures/README.md.
 * It knows no domain and reads no word of any language, nor the symbols around
 * a number: whether they make it a bound ("< 50"), a range ("1,200 – 1,500"),
 * an approximation, a share, a rate, a scaled amount ("'000") or a negative in
 * brackets, which date a year is, which scope a printed scope names and which
 * unit a printed unit is are the model's interpretation
 * (`interpretation.quantity`, `sign`, `multiplier` with `printed.scale`,
 * `period`, `scope`, `unit`), checked in interpretation.ts. Those checks find
 * only a reading that does not fit what is printed, such as a scale that is
 * not printed where it can scale the value or a `positive` sign on a printed
 * minus. Until a second reading exists, a wrong reading that fits the print
 * is not caught.
 */
import type {
  AdapterField,
  CandidateOutput,
  ClaimField,
  FieldOutcome,
  FieldStatus,
  IssueDraft,
  LabelNotation,
  UnitConversion,
} from "./contracts";
import { CLAIM_FIELDS, fieldById, UNIT_READING_UNCLEAR } from "./contracts";
import { checkInterpretation } from "./interpretation";
import { plainUnit } from "./normalize";
import { proseFromPage, type PageText, type ParsedTable } from "./page-text";
import { defaultTextMatch, locateQuote, type TextMatch } from "./text-match";

export const VERIFY_RULE_VERSION = "6";

export interface ObservationVerification {
  observationId: string;
  status: FieldStatus;
  fields: Partial<Record<ClaimField, FieldOutcome>>;
  issues: IssueDraft[];
}

/**
 * The units code knows for one observation: a unit text to the unit it is, or
 * null when code does not know it. For a field with a conversion the only unit
 * known is the model's own (see `modelUnit`). Fields without one read unit text
 * through `plainUnit`.
 */
type UnitVocabulary = (printed: string | null) => string | null;

/**
 * The unit vocabulary of a field with a conversion: a text that prints the
 * model's own unit (`printed.unit`), whitespace aside ("t CO2e" and "tCO2e"),
 * is the unit the model reads it as, when the field lists that unit. Any other
 * text is unknown: which unit it is would be a reading.
 */
function modelUnit(
  printedUnit: string | null,
  unitReading: string | null,
  conversion: UnitConversion,
  tm: TextMatch,
): UnitVocabulary {
  const bare = (text: string) => tm.normalize(text).replace(/\s+/g, "");
  const own = printedUnit === null ? "" : bare(printedUnit);
  if (own === "" || unitReading === null || !conversion.rules.has(unitReading))
    return () => null;
  return (text) => (text !== null && bare(text) === own ? unitReading : null);
}

/** A field's `LabelNotation`, its regexes compiled once with fixed flags. */
interface LabelPatterns {
  /** The reference numeral at the start of a row label, with its spaces. */
  rowLabelNumber: RegExp | null;
  reference: RegExp | null;
}
/** The regexes built from a conversion's `unitMark`, compiled once. */
interface UnitPatterns {
  /** Every mark in a header, for `matchAll`. */
  inHeader: RegExp;
  /** Whether a header prints the mark. */
  inText: RegExp;
  /** A unit right after digits, which makes them an amount, not a year. */
  afterDigits: RegExp;
  /** The unit right after an amount: up to three letter words, then the mark. */
  afterAmount: RegExp;
}
/** What one field's adapter supplies: its label notation and its unit mark. */
interface FieldReading {
  label: LabelPatterns;
  /** Null without a conversion or a mark. */
  unit: UnitPatterns | null;
}

function labelPatterns(notation: LabelNotation): LabelPatterns {
  const { rowLabelNumber, reference } = notation;
  return {
    rowLabelNumber: rowLabelNumber
      ? new RegExp(`^(?:${rowLabelNumber.source})\\s+`, "u")
      : null,
    reference: reference ? new RegExp(reference.source, "u") : null,
  };
}

function unitPatterns(mark: RegExp): UnitPatterns {
  const m = `(?:${mark.source})`;
  return {
    inHeader: new RegExp(m, "giu"),
    inText: new RegExp(m, "iu"),
    afterDigits: new RegExp(`^\\s*[([]?[\\p{L}\\s]*${m}`, "iu"),
    afterAmount: new RegExp(
      `^\\s*([\\p{L}]+(?:\\s+[\\p{L}]+){0,2}\\s*${m})(?![\\p{L}\\p{N}])`,
      "iu",
    ),
  };
}

// Each field's patterns are compiled once, on its first observation.
const FIELD_PATTERNS = new WeakMap<AdapterField, FieldReading>();
function fieldPatterns(field: AdapterField): FieldReading {
  let patterns = FIELD_PATTERNS.get(field);
  if (!patterns) {
    const mark = field.conversion?.unitMark;
    patterns = {
      label: labelPatterns(field.labelNotation ?? {}),
      unit: mark ? unitPatterns(mark) : null,
    };
    FIELD_PATTERNS.set(field, patterns);
  }
  return patterns;
}

type Evidence = CandidateOutput["evidence"][number];
type ContextField = Exclude<ClaimField, "value">;
interface Claim {
  field: ContextField;
  claim: string;
  evidence: Evidence | undefined;
  /** Every non-null printed context text of the observation. */
  contextTexts: string[];
  reading: FieldReading;
  value: string;
  year: string | null;
  /** The printed scale (`printed.scale`), or null. */
  scale: string | null;
}
interface Run {
  text: string;
  start: number;
  end: number;
}
/** A match of `NUMBER_RUN`. */
interface NumberMatch extends Run {
  /** A letter stands right before it, directly or through one `.` or `,`. */
  glued: boolean;
}
/** A whole number run of the text that no space groups. */
interface Token extends Run {
  /**
   * It is no whole number once every run of horizontal whitespace is one
   * space ("1  850"), so its edges are uncertain.
   */
  joined: boolean;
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

// A sign (a `SIGN` with no letter or digit right before it), digits, groups
// joined by a space before exactly three digits (so "2022 1200" stays two
// numbers) when the digits before the first space are one to three ("2022 850"
// is two numbers), then groups joined by `.` or `,`. A space after a `.` or `,`
// ends the run, so "196,407 196,407" is two numbers. Line breaks never join
// groups. Whether a joining space groups digits or separates two things
// ("Scope 1 850") cannot be told from characters, so a value next to one is
// uncertain. Other horizontal whitespace (two spaces, a tab) does not join
// groups here, but makes a value as uncertain (see `valueMatches`). Keep a
// scientific exponent attached even though normalization does not support
// scientific notation. A dash right after a letter or digit may join a range or
// a label ("850-900", "Scope 1-850"), so the number is read without it, and a
// value claimed with it as its sign is uncertain (see `readings`).
const NUMBER_RUN =
  /(?:(?<![\p{L}\p{N}])[-\u2010-\u2015\u2212])?(?:\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3}(?!\d))+|\d+)(?:[.,]\d+)*(?:[eE][-+\u2212]?\d+)?/gu;
const EXPONENT = /[eE][-+\u2212]?\d+$/;

const GROUP_SPACE = /[ \u00a0\u2009\u202f]/u;
const HORIZONTAL_SPACE = /[\p{Zs}\t]/u;
// Every dash character a sign may be printed with: the hyphen-minus, the minus
// sign and the typographic dashes. `NUMBER_RUN` takes the same ones.
const SIGN = /[-\u2010-\u2015\u2212]/u;

/**
 * Every number match of a text. A match right after `.` or `,` is the tail of
 * something else (".5"), not a number, unless a letter stands before the mark.
 */
function numberMatches(text: string): NumberMatch[] {
  const matches: NumberMatch[] = [];
  for (const m of text.matchAll(NUMBER_RUN)) {
    const before = text.slice(Math.max(0, m.index - 2), m.index);
    const glued = /\p{L}[.,]?$/u.test(before);
    if (!glued && /[.,]$/.test(before)) continue;
    const end = m.index + m[0].length;
    matches.push({ text: m[0], start: m.index, end, glued });
  }
  return matches;
}

/**
 * The matches that can be read as numbers. A run glued to a preceding letter
 * ("Total1 200", "A1") is dropped whole. A following letter is allowed: OCR
 * prints "1,200tCO2e".
 */
function rawRuns(text: string): Run[] {
  return numberMatches(text).filter((m) => !m.glued);
}

/**
 * The text without OCR `*` markers and soft hyphens, and for each character
 * left its index in the text.
 */
function withoutMarks(text: string): { stripped: string; rawIndex: number[] } {
  let stripped = "";
  const rawIndex: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "*" || text[i] === "\u00ad") continue;
    stripped += text[i];
    rawIndex.push(i);
  }
  return { stripped, rawIndex };
}

/**
 * The text without OCR marks and with every run of horizontal whitespace as
 * one space, and for each character left its index in the text. Line breaks
 * stay.
 */
function withPlainSpaces(text: string): { plain: string; rawIndex: number[] } {
  const { stripped, rawIndex: strippedIndex } = withoutMarks(text);
  let plain = "";
  const rawIndex: number[] = [];
  for (let i = 0; i < stripped.length; i++) {
    const space = HORIZONTAL_SPACE.test(stripped[i]);
    if (space && i > 0 && HORIZONTAL_SPACE.test(stripped[i - 1])) continue;
    plain += space ? " " : stripped[i];
    rawIndex.push(strippedIndex[i]);
  }
  return { plain, rawIndex };
}

/**
 * Whole-number runs of a text. OCR marks split a number in the raw text
 * ("-**1,200**", "1\u00ad200") but vanish when the text is normalized, so a run
 * counts only if it is also a whole run, at the same place, once they are
 * removed. Whitespace is kept: a line break still splits.
 */
function numberRuns(text: string): Run[] {
  const { stripped, rawIndex } = withoutMarks(text);
  const whole = new Set(
    rawRuns(stripped).map((r) => `${rawIndex[r.start]}:${r.text}`),
  );
  return rawRuns(text).filter((r) => whole.has(`${r.start}:${r.text}`));
}

/**
 * Whether the printed value, sign included, is one whole number with certain
 * edges in the quote. "1 200 300" in "1 200 300 t" is not: spaces group it.
 */
export function containsWholeNumber(
  quote: string,
  printedValue: string,
): boolean {
  return valueMatches(quote, printedValue, defaultTextMatch).tokens.some(
    (token) => !token.joined,
  );
}

// The document and the model may write the minus sign of the same negative
// with different characters ("–1,313" and "-1,313").
const foldSign = (number: string) =>
  number.replace(/^[\u2010-\u2015\u2212]/u, "-");

/** Runs equal to the value, space kinds and the sign character aside. */
function valueRuns(text: string, value: string, tm: TextMatch): Run[] {
  const target = foldSign(tm.normalize(value));
  return numberRuns(text).filter(
    (r) => foldSign(tm.normalize(r.text)) === target,
  );
}

/** A match and, when spaces group it, every run of its neighbouring groups. */
function pieces(match: Run): Run[] {
  const groups: Run[] = [];
  let start = match.start;
  for (const text of match.text.split(GROUP_SPACE)) {
    groups.push({ text, start, end: start + text.length });
    start += text.length + 1;
  }
  return groups.flatMap((first, i) =>
    groups.slice(i).map((last) => ({
      text: match.text.slice(first.start - match.start, last.end - match.start),
      start: first.start,
      end: last.end,
    })),
  );
}

/**
 * Every way to read a match: its pieces and, when a dash stands right before
 * its digits, its pieces with that dash as a sign. The grammar left the dash
 * out because a letter or digit comes before it ("Scope 1-850", "land-850"),
 * but whether it is a sign or a joiner is a reading.
 */
function readings(text: string, match: Run): Run[] {
  const dash = text.charAt(match.start - 1);
  if (!SIGN.test(dash)) return pieces(match);
  const signed = { ...match, text: dash + match.text, start: match.start - 1 };
  return [...pieces(match), ...pieces(signed)];
}

/**
 * Where the value is printed in the text, split by whether it is a whole
 * number there. The text is read as given, without its OCR marks, and without
 * them and with plain spaces (see `withPlainSpaces`). A token is the same whole
 * number in the first two readings, grouped by no space; its edges are certain
 * from characters alone unless the third reading joins it to its neighbours
 * (`joined`). The value is uncertain when any reading prints it otherwise:
 * - next to a group space, which may as well separate two things ("Scope 1
 *   850"), or glued to a letter, as part of a name ("S10 500"). The value may
 *   be the whole match or a piece of it: which one is meant is a reading;
 * - as a number that the marks cut out of a longer one ("1,**200**");
 * - with a sign that may be a joiner (see `readings`).
 * A value that no reading prints is in neither list. The `text` of an uncertain
 * run has no marks and plain spaces; `start` and `end` are places in the given
 * text.
 */
function valueMatches(
  text: string,
  value: string,
  tm: TextMatch,
): { tokens: Token[]; uncertain: Run[] } {
  const target = foldSign(tm.normalize(value));
  const { stripped, rawIndex } = withoutMarks(text);
  const { plain, rawIndex: plainIndex } = withPlainSpaces(text);
  const whole = new Set(
    rawRuns(plain).map((r) => `${plainIndex[r.start]}:${r.text}`),
  );
  const tokens = valueRuns(text, value, tm)
    .filter((r) => !GROUP_SPACE.test(r.text))
    .map((r) => ({ ...r, joined: !whole.has(`${r.start}:${r.text}`) }));
  const printed = (reading: string, index: (i: number) => number) =>
    numberMatches(reading)
      .flatMap((match) => readings(reading, match))
      .filter((r) => foldSign(tm.normalize(r.text)) === target)
      .map((r) => ({
        text: withPlainSpaces(r.text).plain,
        start: index(r.start),
        end: index(r.end - 1) + 1,
      }));
  const uncertain = [
    ...printed(text, (i) => i),
    ...printed(stripped, (i) => rawIndex[i]),
    ...printed(plain, (i) => plainIndex[i]),
  ].filter((r) => !tokens.some((token) => token.start === r.start));
  return { tokens, uncertain };
}

/**
 * Verified only by a token with certain edges: a `joined` one verifies nothing.
 * What kind of amount the number is, whatever is printed around it, is the
 * model's reading.
 */
function numberOutcome(
  runs: (Run & Partial<Token>)[],
  method: FieldOutcome["method"],
): FieldOutcome {
  if (runs.some((r) => EXPONENT.test(r.text)))
    return inconclusive("ambiguous_number_format");
  if (runs.some((r) => !r.joined)) return { status: "verified", method };
  return runs.length > 0
    ? inconclusive("visual_review_required")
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

/** Start of each occurrence not flanked by a letter or digit, so "Zone 1" is not in "Zone 12". */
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
 * Whether a number other than `allowedValue` is left once the observation's
 * printed context texts are blanked out. Such a number may be the one the
 * context belongs to, as in "Zone 1: 1,200; Zone 2: 800", or the digit of
 * another category in a "Zone 1 + 2" header. Only a letter or digit before
 * the digits makes them part of a name ("A1", "H2"): OCR glues an amount to
 * the unit after it ("900tCO2e").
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
    for (const i of contextStarts(text, target)) {
      if (i < end) continue; // overlaps the previous occurrence
      kept += `${text.slice(end, i)} `;
      end = i + target.length;
    }
    text = kept + text.slice(end);
  }
  const allowed =
    allowedValue === null ? null : foldSign(tm.normalize(allowedValue));
  return [...text.matchAll(NUMBER_RUN)].some(
    (m) =>
      foldSign(m[0]) !== allowed &&
      !/[\p{L}\p{N}]/u.test(text.charAt(m.index - 1)),
  );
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
    if (tableCells(page, ev.quote, tm).length === 0) {
      const { tokens, uncertain } = valueMatches(page.text, value, tm);
      return tokens.length + uncertain.length > 0
        ? inconclusive("visual_review_required")
        : fail("quote_not_on_page");
    }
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
    const cell = tm.normalize(table.rows[row][col]);
    const { tokens, uncertain } = valueMatches(cell, value, tm);
    // Normalizing removed the marks, so the cell as printed is read too.
    const printed = valueMatches(table.rows[row][col], value, tm);
    // The borders of the cell make the edges of a value that fills it certain.
    const whole = [...tokens, ...uncertain].filter((r) => r.text === cell);
    // A value that does not fill the cell counts only when the cell as printed
    // holds it as a token too.
    const readWhole = whole.length > 0 || printed.tokens.length === 0;
    const matches = readWhole ? whole : tokens;
    if (
      matches.length === 0 &&
      tokens.length + uncertain.length + printed.uncertain.length > 0
    )
      return inconclusive("visual_review_required");
    const outcome = numberOutcome(matches, "exact_cell");
    return outcome.status === "verified" && cell !== tm.normalize(ev.quote)
      ? inconclusive("visual_review_required")
      : outcome;
  }
  const source = prose ?? page.text;
  const raw = source.includes(ev.quote);
  const text = raw ? source : tm.normalize(source);
  const quote = raw ? ev.quote : locateQuote(text, tm.normalize(ev.quote));
  if (quote === null)
    return source !== page.text &&
      locateQuote(tm.normalize(page.text), tm.normalize(ev.quote)) !== null
      ? inconclusive("visual_review_required")
      : fail("quote_not_on_page");
  const starts = quoteStarts(text, quote);
  // Runs are read from the raw page, where line breaks and soft hyphens still
  // split numbers, and must lie inside a quote occurrence, so a quote that cuts
  // into a number ("1,200" out of "-1,200" or "1,200.75") does not count. On
  // the normalized path each run is mapped through its first and last
  // characters: normalize keeps them, and what it does to the marks before a
  // digit depends on that digit.
  const at = (i: number) =>
    raw ? i : tm.normalize(source.slice(0, i + 1)).length - 1;
  const inQuote = <R extends Run>(
    runs: R[],
    printed = (slice: string) => slice,
  ) =>
    runs
      .map((r) => ({ ...r, start: at(r.start), end: at(r.end - 1) + 1 }))
      .filter(
        (r) =>
          printed(text.slice(r.start, r.end)) ===
            (raw ? r.text : tm.normalize(r.text)) &&
          starts.some((i) => r.start >= i && r.end <= i + quote.length),
      );
  const matches = valueMatches(source, value, tm);
  const tokens = inQuote(matches.tokens);
  const uncertain = inQuote(
    matches.uncertain,
    (slice) => withPlainSpaces(slice).plain,
  );
  if (tokens.length === 0 && uncertain.length > 0)
    return inconclusive("visual_review_required");
  return numberOutcome(tokens, raw ? "exact_text" : "normalized_text");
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
  // The page's own text of the quote and of the value from here on.
  const located = locateQuote(text, quote) ?? "";
  const starts = quoteStarts(text, located);
  if (starts.length === 0)
    return source !== page.text &&
      locateQuote(tm.normalize(page.text), quote) !== null
      ? inconclusive("visual_review_required")
      : fail("quote_not_on_page");
  const printed = locateQuote(located, claim) ?? claim;
  const found = (wholeWords ? occurrences : quoteStarts)(located, printed);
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
    starts.every((q) => wholeWord(q + found[0], q + found[0] + printed.length))
    ? { status: "verified", method: "in_quote" }
    : inconclusive("visual_review_required");
}

/**
 * A notation replaces an amount, so it never prints one and is never printed
 * next to one: an empty notation, a notation with a digit ("850.2" sent as a
 * notation) or a prose quote that holds a number beyond the observation's own
 * context ("25 °C", "Sector C-1: 850.2 tCO2e") is inconclusive. Otherwise it
 * is checked as whole words, and fails like a number when its quote lacks it.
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
    return inconclusive("visual_review_required");
  const outcome = verifyTextValue(
    ev,
    page,
    prose,
    value,
    tm,
    fail("number_not_in_quote"),
    true,
  );
  return outcome.status === "verified" &&
    ev?.kind === "text" &&
    hasOtherNumber(ev.quote, contextTexts, null, tm)
    ? inconclusive("visual_review_required")
    : outcome;
}

function verifyTableContext(
  { field, claim, contextTexts, evidence, value, reading, scale }: Claim,
  ev: Evidence,
  page: PageText,
  tm: TextMatch,
  units: UnitVocabulary,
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

  if (field === "rowLabel" || field === "reference") {
    const label = table.rows[row][0];
    const text = tm.normalize(label);
    const target = tm.normalize(claim);
    // A row label is the whole label of its row: "Transportation" is another
    // row than "On-Road Transportation". Only the number printed before it
    // may be left out: a list number, or a reference numeral of the field's
    // label notation. A reference is the row's own only when it is the whole
    // label, or opens it before a space or a colon and no other reference
    // (in the field's notation) or number follows: "Excluding I.1.1
    // Residential" names another row's reference, and "I.4.1/2/3",
    // "I.4.1 / 2 / 3" or "I.1.1 and I.1.2 buildings" cover more than "I.4.1"
    // or "I.1.1".
    const rest = text.slice(target.length);
    const { rowLabelNumber, reference } = reading.label;
    const matches =
      target !== "" &&
      (field === "rowLabel"
        ? text === target ||
          text.replace(LABEL_NUMBER, "") === target ||
          (rowLabelNumber !== null &&
            text.replace(rowLabelNumber, "") === target)
        : text.startsWith(target) &&
          (rest === "" ||
            (/^[:\s]/u.test(rest) &&
              !reference?.test(rest) &&
              numberRuns(rest).length === 0)));
    return cites(label, 0) && matches
      ? { status: "verified", method: "row_label" }
      : inconclusive("visual_review_required");
  }
  const inHeader = (h: string) => occurs(h, claim, tm);
  const own = table.headers[col];
  const printedScale = scale === null ? null : tm.normalize(scale);
  if (field === "unit") {
    const claimed = units(claim);
    const cellText = tm.normalize(table.rows[row][col]);
    const bare = BARE_NUMBER.test(cellText);
    const inlineUnit = bare
      ? null
      : printedCellUnit(cellText, value, tm, printedScale);
    if (!bare && (!claimed || units(inlineUnit) !== claimed))
      return inconclusive("visual_review_required");

    const { unit } = reading;
    const ownHeader = inspectUnitHeader(
      tm.normalize(own),
      units,
      unit,
      printedScale,
    );
    const labelHeader = inspectUnitHeader(
      tm.normalize(table.headers[0]),
      units,
      unit,
      printedScale,
    );
    // A header that prints the conversion's unit mark names a unit.
    const namesUnit = (header: string) => unit?.inText.test(header) ?? false;
    const compatible = (found: string[]) =>
      claimed !== null && found.length > 0 && found.every((u) => u === claimed);
    if (ownHeader.qualified || (namesUnit(own) && !compatible(ownHeader.units)))
      return inconclusive("visual_review_required");

    // A row-label unit applies only to an otherwise unqualified data column.
    const plain = BORROWING_HEADER.test(
      tm
        .normalize(own)
        .replace(/[_[\]]/g, "")
        .trim(),
    );
    const compatibleLabel =
      !namesUnit(table.headers[0]) ||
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
    return inconclusive("visual_review_required");
  }
  if (cites(own, col) && inHeader(own)) {
    return !hasOtherNumber(own, contextTexts, null, tm) &&
      !(field === "scope" && printsOtherLabel(tm.normalize(own), claim, tm))
      ? { status: "verified", method: "column_header" }
      : inconclusive("visual_review_required");
  }
  // The claim names another column of this table: the value belongs to it.
  if (table.headers.some((h, i) => i !== col && inHeader(h)))
    return fail("context_mismatch");
  return inconclusive("visual_review_required");
}

// The list number printed before a row label: "3.", "2)", "1.1.1". A plain
// or decimal number is not one: "2022" may be a year and "1.5" an amount.
const LABEL_NUMBER = /^(?:\d+(?:\.\d+)*[.)]|\d+(?:\.\d+){2,})\s+/u;
// A data column that names nothing but a year, or nothing at all, borrows the
// unit of the row-label column. What a worded header names is not read.
const BORROWING_HEADER = /^(?:(?:19|20)\d{2})?$/;
// Digits with an optional sign, grouping and decimal mark: "-1,200.5", "1 200".
const BARE_NUMBER =
  /^[-+\u2010-\u2015\u2212]?\d(?:[\d.,\s\u00a0\u2009\u202f]*\d)?$/u;

function printedCellUnit(
  cell: string,
  value: string,
  tm: TextMatch,
  scale: string | null,
): string | null {
  const amount = valueRuns(cell, value, tm).find((run) => run.start === 0);
  if (!amount) return null;
  const suffix = cell.slice(afterScale(cell, amount.end, scale)).trim();
  const wrapped = /^(?:\((.*)\)|\[(.*)\])$/.exec(suffix);
  return (wrapped?.[1] ?? wrapped?.[2] ?? suffix).trim();
}

/**
 * The units a header prints, found by the conversion's `unitMark`; without one
 * no unit is. `qualified` when a marked unit is not the plain unit the
 * vocabulary knows: a unit it does not know may be another one, and a word it
 * does not know right before a unit ("thousand tonnes CO2e") may scale it. The
 * model's own printed scale there ("million" in "million tonnes CO2e") is its
 * reading, so it does not qualify the unit. What the symbols around a unit mean
 * ("('000)", "/person") is the model's reading too.
 */
function inspectUnitHeader(
  header: string,
  vocabulary: UnitVocabulary,
  unit: UnitPatterns | null,
  scale: string | null,
) {
  const units: string[] = [];
  let qualified = false;
  for (const m of unit === null ? [] : header.matchAll(unit.inHeader)) {
    const prefix = /[\p{L}]+(?:\s+[\p{L}]+)?\s*$/u.exec(
      header.slice(0, m.index),
    );
    if (!prefix) continue;
    const end = m.index + m[0].length;
    if (/^[\p{L}\p{N}]/u.test(header.slice(end))) continue;
    const full = vocabulary(prefix[0] + m[0]);
    const last = prefix[0].trim().split(/\s+/).at(-1)!;
    const unit = full ?? vocabulary(last + " " + m[0]);
    if (!unit) {
      qualified = true;
      continue;
    }
    units.push(unit);
    // A word the vocabulary does not know right before the unit ("thousand
    // tonnes CO2e", "mil toneladas CO2e") may scale or qualify it, and code
    // reads no such word, unless it is the model's printed scale.
    const before = prefix[0].slice(0, prefix[0].lastIndexOf(last)).trim();
    qualified ||= full === null && before !== scale;
  }
  return { units, qualified };
}

const UNIT_PUNCTUATION = /^\s*(?:[()[\],:\u2010-\u2015-]\s*)*/u;

function inlineUnitEnd(quote: string, amountEnd: number, unit: string) {
  const tail = quote.slice(amountEnd).trimStart();
  return tail.startsWith(unit)
    ? quote.length - tail.length + unit.length
    : undefined;
}

/** Whether no letter or digit is glued after the unit. */
function absoluteUnitTail(after: string): boolean {
  return !/^[\p{L}\p{N}]/u.test(after);
}

// A line break also ends a clause: a list or a flattened table prints each
// label and amount on its own line.
const CLAUSE_BREAK = /[.!?;](?:["'”’)\]]*)\s+|\n/u;

/**
 * Where the claimed year (four digits) is printed in the quote: exactly once
 * as a whole number run, at the same place on the page wherever the quote is
 * printed, and not an amount: no unit of the conversion follows ("2022
 * tCO2e"). Digits printed twice may be a
 * second quantity ("in 2022 ... 2022 t"), so neither occurrence counts and
 * neither is masked from the other-number guard. Whether the year is the
 * period the value covers is the model's reading (`interpretation.period`),
 * checked by `checkInterpretation`; code only checks that it is printed.
 */
function yearOccurrences(
  quote: string,
  pageText: string,
  year: string | null,
  tm: TextMatch,
  reading: FieldReading,
): Run[] {
  const target = year === null ? "" : tm.normalize(year);
  if (target === "") return [];
  const pageStarts = new Set(contextStarts(pageText, target));
  const quotes = quoteStarts(pageText, quote);
  const inQuote = contextStarts(quote, target);
  if (quotes.length === 0 || inQuote.length !== 1) return [];
  const start = inQuote[0];
  const end = start + target.length;
  const unit = reading.unit?.afterDigits;
  return quotes.every(
    (q) =>
      pageStarts.has(q + start) &&
      !(unit?.test(pageText.slice(q + end)) ?? false),
  )
    ? [{ text: target, start, end }]
    : [];
}

/**
 * The normalized text with every line break of the raw text kept as "\n" at
 * the same offset: normalizing folds the break into one space. Null when the
 * two do not line up, so the lines cannot be told apart.
 */
function withLineBreaks(
  source: string,
  text: string,
  tm: TextMatch,
): string | null {
  const lined = source
    .split("\n")
    .map((line) => tm.normalize(line))
    .filter((line) => line !== "")
    .join("\n");
  return lined.replace(/\n/g, " ") === text ? lined : null;
}

/**
 * Whether no clause boundary lies between the claim and the amount. `text`
 * keeps the page's line breaks (see `withLineBreaks`). A comma between the
 * amount and a claim printed after it is a boundary too: in a list
 * ("Scope 1: 1,200 tCO2e, Scope 2: 800 tCO2e") the label after the comma
 * names the next amount. A claim before the comma stays tied ("In 2022,
 * emissions were 900 tCO2e").
 */
function sameProseClause(
  text: string,
  start: number,
  claim: Pick<Run, "start" | "end">,
  amount: Run,
) {
  if (claim.end <= amount.start)
    return !CLAUSE_BREAK.test(
      text.slice(start + claim.end, start + amount.start),
    );
  const between = text.slice(start + amount.end, start + claim.start);
  return !CLAUSE_BREAK.test(between) && !between.includes(",");
}

/**
 * The page clause that holds the stretch `from`..`to` of `text`, which keeps
 * the page's line breaks (see `withLineBreaks`). Null when a clause break
 * falls inside the stretch, so it lies in no single clause.
 */
function pageClause(
  text: string,
  from: number,
  to: number,
): { start: number; end: number } | null {
  let start = 0;
  for (const m of text.matchAll(new RegExp(CLAUSE_BREAK.source, "gu"))) {
    const breakEnd = m.index + m[0].length;
    if (breakEnd <= from) start = breakEnd;
    else if (breakEnd <= to) return null;
    else return { start, end: Math.max(to, m.index) };
  }
  return { start, end: text.length };
}

/**
 * Whether the unit is printed in the quote right after the value, with only
 * whitespace and the model's own printed scale between.
 * Anything else between them may scale the value: "1.2 million tonnes CO2e"
 * is not 1.2 tonnes CO2e, unless the model reports the scale "million" (see
 * `printed.scale`), which the value is then multiplied by. What follows the
 * unit is read from the page, past the end of the quote, at every place the
 * quote is printed: a quote that stops at "1.2 t" may cut "tonnes". A scale
 * printed after the unit ("tCO2e (millions)") does not follow the amount, so
 * the model's scale leaves the value inconclusive (see `scalePrinted`).
 */
function unitFollowsValue(
  page: string,
  valueQuoteStarts: number[],
  amounts: Run[],
  unit: string,
  scale: string | null,
  cites: (start: number, end: number) => boolean,
): boolean {
  return (
    unit !== "" &&
    valueQuoteStarts.every((start) =>
      amounts.every((run) => {
        const end = inlineUnitEnd(
          page,
          afterScale(page, start + run.end, scale),
          unit,
        );
        return (
          end !== undefined &&
          cites(end - start - unit.length, end - start) &&
          absoluteUnitTail(page.slice(end))
        );
      }),
    )
  );
}

/**
 * Where the text continues after the scale when it is printed right after
 * `at`, with only whitespace between and no letter or digit glued after it
 * ("mil" is not in "5 milhões"): else `at` itself.
 */
function afterScale(text: string, at: number, scale: string | null): number {
  if (scale === null) return at;
  const gap = text.slice(at);
  const lead = gap.length - gap.trimStart().length;
  const end = lead + scale.length;
  return gap.startsWith(scale, lead) && !/[\p{L}\p{N}]/u.test(gap.charAt(end))
    ? at + end
    : at;
}

/**
 * Whether the text, past leading whitespace, starts with `token` and no letter
 * or digit is glued after it: "tonnes CO2e" does not start with the token "t".
 */
function startsWithToken(text: string, token: string): boolean {
  const rest = text.trimStart();
  return (
    rest.startsWith(token) && !/[\p{L}\p{N}]/u.test(rest.charAt(token.length))
  );
}

/**
 * Whether the scale stands in the column header where it can scale the
 * column, found by position and punctuation only: right before a unit
 * ("million tonnes CO2e"), right after one ("tCO2e (thousands)") or as the
 * whole of a bracket group ("(thousands)"). Only a field whose conversion has
 * a unit mark tells where its units are; without one, a bracket group may as
 * well hold a unit ("(residents)"), so no header scale counts.
 */
function headerScale(
  header: string,
  scale: string,
  unit: UnitPatterns | null,
): boolean {
  if (unit === null) return false;
  for (const i of occurrences(header, scale)) {
    const before = header.slice(0, i).trimEnd().slice(-1);
    const after = header
      .slice(i + scale.length)
      .trimStart()
      .charAt(0);
    if (
      (before === "(" && after === ")") ||
      (before === "[" && after === "]") ||
      unit.afterAmount.test(header.slice(i + scale.length))
    )
      return true;
  }
  return [...header.matchAll(unit.inHeader)].some((m) =>
    startsWithToken(
      header.slice(m.index + m[0].length).replace(UNIT_PUNCTUATION, ""),
      scale,
    ),
  );
}

/**
 * Whether the model's printed scale scales the amount: printed right after
 * every run of the amount in the quote (see `afterScale`) or, for a table
 * cell, in the cited column header where it can scale the column (see
 * `headerScale`), which the locator ties to the cell. Code reads no scale
 * word: it only finds the model's own text where it has to stand.
 */
function scalePrinted(
  ev: Evidence | undefined,
  value: string,
  scale: string,
  tm: TextMatch,
  reading: FieldReading,
): boolean {
  const target = tm.normalize(scale);
  if (!ev || target === "") return false;
  const quote = tm.normalize(ev.quote);
  const runs = valueRuns(quote, value, tm);
  if (
    runs.length > 0 &&
    runs.every((r) => afterScale(quote, r.end, target) !== r.end)
  )
    return true;
  const header = ev.kind === "table" ? ev.locator?.columnHeader : null;
  return (
    header != null && headerScale(tm.normalize(header), target, reading.unit)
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
    return inconclusive("visual_review_required");
  const cited = c.evidence;
  if (cited?.kind !== "text" || cited.page !== ev.page)
    return inconclusive("visual_review_required");
  const copied = tm.normalize(ev.quote);
  const source = prose ?? page.text;
  const text = tm.normalize(source);
  // The page's own text of the quote, so positions below line up with it.
  const quote = locateQuote(text, copied) ?? "";
  const starts = quoteStarts(text, quote);
  if (starts.length === 0) return inconclusive("visual_review_required");
  const lined = withLineBreaks(source, text, tm);
  if (lined === null) return inconclusive("visual_review_required");
  // The claim's own quote, as the page prints it when it is the value's quote.
  const fragment = cited === ev ? quote : tm.normalize(cited.quote);
  let offset = 0;
  if (cited !== ev) {
    // Independent citations must identify one overlapping occurrence on the page.
    const citedStarts = quoteStarts(text, fragment);
    if (starts.length !== 1 || citedStarts.length !== 1)
      return inconclusive("visual_review_required");
    offset = citedStarts[0] - starts[0];
    if (offset >= quote.length || offset + fragment.length <= 0)
      return inconclusive("visual_review_required");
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
  const dates = yearOccurrences(dateQuote, text, c.year, tm, c.reading).map(
    (date) => ({
      ...date,
      start: date.start + dateOffset,
      end: date.end + dateOffset,
    }),
  );
  const amounts = valueRuns(quote, c.value, tm).filter((run) =>
    dates.every((date) => run.end <= date.start || run.start >= date.end),
  );
  // The year is printed in the amount's own clause.
  const yearInClause = dates.some(
    (date) =>
      cites(date.start, date.end) &&
      amounts.some((amount) =>
        starts.every((start) => sameProseClause(lined, start, date, amount)),
      ),
  );
  const claim = tm.normalize(c.claim);
  const inQuote =
    c.field === "unit"
      ? unitFollowsValue(
          text,
          starts,
          amounts,
          claim,
          c.scale === null ? null : tm.normalize(c.scale),
          cites,
        )
      : c.field === "year"
        ? yearInClause && amounts.length === 1
        : occurrences(quote, claim).some(
            (start) =>
              cites(start, start + claim.length) &&
              starts.every((q) => {
                const from = q + start;
                const to = from + claim.length;
                return (
                  standalone(text, from, to) &&
                  amounts.every((amount) =>
                    sameProseClause(
                      lined,
                      q,
                      { start, end: start + claim.length },
                      amount,
                    ),
                  )
                );
              }),
          );
  // Mask only the printed year, not every run with its digits: another
  // measurement can match them ("2022 kg CO2e").
  let guardText = c.field === "unit" ? fragment : quote;
  const guardOffset = c.field === "unit" ? offset : 0;
  for (const date of dates) {
    const start = date.start - guardOffset;
    const end = date.end - guardOffset;
    if (0 <= start && end <= guardText.length)
      guardText =
        guardText.slice(0, start) +
        " ".repeat(end - start) +
        guardText.slice(end);
  }
  const contextTexts = c.contextTexts.filter((t) => t !== c.year);
  // A quote can be cut so that the amount a scope or year belongs to falls
  // outside it ("1,200 tCO2e Scope 2" out of "Scope 1: 1,200 tCO2e Scope 2:
  // 800 tCO2e"). So the page clause around the quote, wherever the quote is
  // printed, has to hold no other amount, and no other scope written with the
  // claimed label (see `printsOtherLabel`). The claimed year is the
  // observation's own when the clause prints it once.
  const aloneInClause =
    c.field === "unit" ||
    starts.every((q) => {
      const clause = pageClause(
        lined,
        q + dateOffset,
        q + Math.max(quote.length, offset + fragment.length),
      );
      if (clause === null) return false;
      let clauseText = text.slice(clause.start, clause.end);
      if (c.field === "scope" && printsOtherLabel(clauseText, c.claim, tm))
        return false;
      for (const date of yearOccurrences(
        clauseText,
        text,
        c.year,
        tm,
        c.reading,
      ))
        clauseText =
          clauseText.slice(0, date.start) +
          " ".repeat(date.end - date.start) +
          clauseText.slice(date.end);
      return !hasOtherNumber(clauseText, contextTexts, c.value, tm);
    });
  return inQuote &&
    amounts.length > 0 &&
    aloneInClause &&
    !hasOtherNumber(guardText, contextTexts, c.value, tm)
    ? { status: "verified", method: "in_quote" }
    : inconclusive("visual_review_required");
}

/**
 * Whether the text prints the claimed scope label with another digit: the
 * label's text before its digit ("Scope", "Escopo") followed by a different
 * single digit, not glued to a letter before it or to a letter or digit after
 * it ("Scope1 excludes ... Scope2"). Such a text may give the amount to the
 * other scope. Only the model's own label is compared, so no word of any
 * language is read; a label without text before its digit is not checked.
 */
function printsOtherLabel(text: string, claim: string, tm: TextMatch): boolean {
  const label = tm.normalize(claim);
  let digitsAt = label.length;
  while (digitsAt > 0 && /\d/.test(label[digitsAt - 1])) digitsAt -= 1;
  const digit = label.slice(digitsAt);
  const prefix = label.slice(0, digitsAt).trimEnd().toLowerCase();
  if (digit === "" || prefix === "") return false;
  const lower = text.toLowerCase();
  for (
    let i = lower.indexOf(prefix);
    i !== -1;
    i = lower.indexOf(prefix, i + 1)
  ) {
    if (/\p{L}/u.test(lower.charAt(i - 1))) continue;
    let at = i + prefix.length;
    while (/\s/.test(lower.charAt(at))) at += 1;
    const other = lower.charAt(at);
    if (
      /\d/.test(other) &&
      other !== digit &&
      !/[\p{L}\p{N}]/u.test(lower.charAt(at + 1))
    )
      return true;
  }
  return false;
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
    const unitReading = obs.interpretation.unit ?? null;
    const units: UnitVocabulary = conversion
      ? modelUnit(obs.printed.unit ?? null, unitReading, conversion, textMatch)
      : plainUnit;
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
    const scope = obs.printed.scope ?? null;
    const reading = fieldPatterns(adapterField);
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
              inconclusive("visual_review_required"),
              false,
            )
          : verifyValue(ev, page, prose, value, textMatch),
    };
    const valueVerified = outcomes.value?.status === "verified";

    for (const field of CLAIM_FIELDS) {
      if (field === "value") continue;
      const claim = obs.printed[field] ?? null;
      if (claim === null) continue;
      // A notation has no unit, and a unit the model cannot tell stays
      // inconclusive. A missing reading is flagged by `checkInterpretation`.
      if (
        field === "unit" &&
        (notation || unitReading === UNIT_READING_UNCLEAR)
      ) {
        outcomes.unit = inconclusive("visual_review_required");
        continue;
      }
      // A year claim is four digits. Anything else ("FY2022", "12", a word)
      // may not be a year at all: it stays inconclusive.
      if (field === "year" && !/^\d{4}$/.test(textMatch.normalize(claim))) {
        outcomes.year = inconclusive("visual_review_required");
        continue;
      }
      // A scope claim verifies only under a reading its field accepts. Which
      // scope a printed scope names, in any language, is the model's reading;
      // which readings name one scope the adapter says. A missing reading is
      // flagged by `checkInterpretation`.
      const scopeReading = obs.interpretation.scope ?? null;
      if (
        field === "scope" &&
        scopeReading !== null &&
        !(adapterField.acceptedScopes ?? []).includes(scopeReading)
      ) {
        outcomes.scope = inconclusive("visual_review_required");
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
                reading,
                value: obs.printed.value,
                year: obs.printed.year ?? null,
                scale: obs.printed.scale ?? null,
              },
              ev,
              page,
              prose,
              textMatch,
              units,
            )
          : inconclusive("visual_review_required");
    }

    const issues: IssueDraft[] = [];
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

    // The model's interpretation can only leave the value, the year, the scope
    // or the unit inconclusive: a failed claim stays failed, and every flag is
    // reported as an issue.
    const flags = checkInterpretation({
      interpretation: obs.interpretation,
      field: adapterField,
      valueKind: obs.valueKind,
      printedValue: obs.printed.value,
      valueQuote: ev?.quote,
      printedYear: obs.printed.year ?? null,
      printedScope: scope,
      printedUnit: obs.printed.unit ?? null,
      printedScale: obs.printed.scale ?? null,
      scalePrinted:
        obs.printed.scale != null &&
        scalePrinted(ev, value, obs.printed.scale, textMatch, reading),
      textMatch,
    });
    if (flags.length > 0) {
      for (const field of ["value", "year", "scope", "unit"] as const) {
        const first = flags.find((flag) => flag.field === field);
        if (first && outcomes[field]?.status === "verified")
          outcomes[field] = inconclusive(first.code);
      }
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
      const {
        statement,
        quantity,
        sign,
        period,
        multiplier,
        reason,
        reasonQuote,
      } = obs.interpretation;
      // Only an adapter with the scope claim has a scope reading to report, and
      // only one with a conversion a unit reading.
      const { scope: scopeReading, unit: reportedUnit } = obs.interpretation;
      for (const { code, field, check } of flags) {
        issueCount += 1;
        issues.push({
          id: `i${issueCount}`,
          code,
          observationId,
          field,
          detail: {
            ...(check ? { check } : {}),
            statement,
            quantity,
            sign,
            period,
            ...(scopeReading !== undefined ? { scope: scopeReading } : {}),
            ...(reportedUnit !== undefined ? { unit: reportedUnit } : {}),
            multiplier,
            reason,
            reasonQuote,
          },
        });
      }
    }
    return { observationId, status, fields: outcomes, issues };
  });
}
