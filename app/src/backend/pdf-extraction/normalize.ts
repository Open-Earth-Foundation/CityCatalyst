// Turns printed numbers into exact decimals and converts emissions units to
// tonnes CO2e. A wrong parse produces a wrong "verified" value, so anything
// that cannot be read with certainty is refused instead of guessed.
import Decimal from "decimal.js";
import type { NumberFormat } from "./contracts";

export const NORMALIZE_RULE_VERSION = "1";

export type CanonicalUnit = "t_CO2e" | "kg_CO2e" | "kt_CO2e" | "Mt_CO2e";

const MARKS: Record<NumberFormat, { group: string; decimal: string }> = {
  "en-US": { group: ",", decimal: "." },
  "de-DE": { group: ".", decimal: "," },
};

/**
 * The format a single number token proves, or null when it proves nothing.
 * Only evidence that one format can read counts: both marks present (the last
 * is the decimal mark), one mark repeated (it groups thousands), or one mark
 * that is not followed by exactly three digits (it is the decimal mark).
 * Repeated marks that do not group in threes (dates such as 10.12.2026) prove
 * nothing, nor does a grouping whose first group is not 1-999 ("0.500",
 * "1234,567").
 */
const GROUP_HEAD = /^[1-9]\d{0,2}$/;

function formatOfToken(token: string): NumberFormat | null {
  const parts = token.split(/[.,]/);
  const marks = token.match(/[.,]/g) ?? [];
  const distinct = new Set(marks);
  const groupsOfThree = parts.slice(1).every((p) => p.length === 3);

  if (distinct.size === 2) {
    // Everything before the last mark must group in threes.
    const last = marks[marks.length - 1];
    const head = token.slice(0, token.lastIndexOf(last));
    const headParts = head.split(/[.,]/);
    const groupMark = last === "." ? "," : ".";
    const headMarks = head.match(/[.,]/g) ?? [];
    if (
      headMarks.some((m) => m !== groupMark) ||
      !GROUP_HEAD.test(headParts[0]) ||
      !headParts.slice(1).every((p) => p.length === 3)
    ) {
      return null;
    }
    return last === "." ? "en-US" : "de-DE";
  }
  if (marks.length >= 2) {
    if (!groupsOfThree || !GROUP_HEAD.test(parts[0])) return null;
    return marks[0] === "," ? "en-US" : "de-DE";
  }
  if (parts[1].length === 3) return null;
  return marks[0] === "." ? "en-US" : "de-DE";
}

export function inferNumberFormat(
  pageTexts: string[],
  hint?: NumberFormat,
): {
  format: NumberFormat | null;
  basis: "document" | "caller" | "none" | "conflict";
} {
  const found = new Set<NumberFormat>();
  for (const text of pageTexts) {
    for (const token of text.match(/\d+(?:[.,]\d+)+/g) ?? []) {
      const f = formatOfToken(token);
      if (f) found.add(f);
    }
  }
  if (found.size > 1) return { format: null, basis: "conflict" };
  if (found.size === 1) return { format: [...found][0], basis: "document" };
  if (hint) return { format: hint, basis: "caller" };
  return { format: null, basis: "none" };
}

const AMBIGUOUS = { ok: false, issue: "ambiguous_number_format" } as const;

export function parsePrintedNumber(
  printed: string,
  format: NumberFormat | null,
):
  | { ok: true; value: Decimal; numberFormat: NumberFormat | "none" }
  | { ok: false; issue: "ambiguous_number_format" } {
  let body = printed.trim();
  let negative = false;
  if (body.startsWith("-") || body.startsWith("\u2212")) {
    negative = true;
    body = body.slice(1);
  }
  // Space grouping (regular, no-break, narrow no-break, thin space) between
  // digit groups of three. Parentheses and anything else fail the checks below.
  body = body.replace(/(\d)[ \u00a0\u202f\u2009](?=\d{3}(?!\d))/g, "$1");

  if (/^\d+$/.test(body)) {
    const value = new Decimal(body);
    return {
      ok: true,
      value: negative ? value.neg() : value,
      numberFormat: "none",
    };
  }
  if (!format) return AMBIGUOUS;

  const { group, decimal } = MARKS[format];
  const g = `\\${group}`;
  const d = `\\${decimal}`;
  // A grouped number starts with 1-999: "0.500" under de-DE is not 500.
  const pattern = new RegExp(
    `^(?:[1-9]\\d{0,2}(?:${g}\\d{3})+|\\d+)(?:${d}\\d+)?$`,
  );
  if (!pattern.test(body)) return AMBIGUOUS;

  const value = new Decimal(body.split(group).join("").replace(decimal, "."));
  return {
    ok: true,
    value: negative ? value.neg() : value,
    numberFormat: format,
  };
}

// Maps, not object literals: unit text comes from PDFs and model output, and a
// plain object would resolve keys like "constructor" from Object.prototype.
const SYMBOL_UNITS = new Map<string, CanonicalUnit>(
  Object.entries({
    t: "t_CO2e",
    kg: "kg_CO2e",
    kt: "kt_CO2e",
    Mt: "Mt_CO2e",
  } as Record<string, CanonicalUnit>),
);
const WORD_UNITS = new Map<string, CanonicalUnit>(
  Object.entries({
    tonne: "t_CO2e",
    tonnes: "t_CO2e",
    "metric tonne": "t_CO2e",
    "metric tonnes": "t_CO2e",
    "metric ton": "t_CO2e",
    "metric tons": "t_CO2e",
    kilogram: "kg_CO2e",
    kilograms: "kg_CO2e",
    kilotonne: "kt_CO2e",
    kilotonnes: "kt_CO2e",
    megatonne: "Mt_CO2e",
    megatonnes: "Mt_CO2e",
    "million tonnes": "Mt_CO2e",
  } as Record<string, CanonicalUnit>),
);

/** Only units that print the CO2e basis are supported: a bare "t" or "tCO2" is not. */
export function canonicalUnit(printed: string | null): CanonicalUnit | null {
  if (!printed) return null;
  const m = /^(.*?)\s*CO[2₂][\s-]?e(?:q(?:uivalents?)?)?$/i.exec(
    printed.trim(),
  );
  if (!m) return null;
  const prefix = m[1].trim().replace(/\s+/g, " ");
  return (
    SYMBOL_UNITS.get(prefix) ?? WORD_UNITS.get(prefix.toLowerCase()) ?? null
  );
}

// Moves the decimal point exactly; Decimal.times would round past 20 digits.
function shift(value: Decimal, places: number): Decimal {
  return new Decimal(`${value.toFixed()}e${places}`);
}

const RULES = new Map<
  CanonicalUnit,
  { rule: ReturnType<typeof convertToTarget>["rule"]; places: number }
>(
  Object.entries({
    t_CO2e: { rule: "identity@1", places: 0 },
    kg_CO2e: { rule: "kg_to_t@1", places: -3 },
    kt_CO2e: { rule: "kt_to_t@1", places: 3 },
    Mt_CO2e: { rule: "Mt_to_t@1", places: 6 },
  } as const) as [
    CanonicalUnit,
    {
      rule: "identity@1" | "kg_to_t@1" | "kt_to_t@1" | "Mt_to_t@1";
      places: number;
    },
  ][],
);

export function convertToTarget(
  value: Decimal,
  unit: CanonicalUnit,
  _target: "t_CO2e",
): {
  value: string;
  unit: "t_CO2e";
  rule: "identity@1" | "kg_to_t@1" | "kt_to_t@1" | "Mt_to_t@1";
} {
  const entry = RULES.get(unit);
  if (!entry) throw new Error(`Unsupported unit: ${String(unit)}`);
  const { rule, places } = entry;
  return {
    value: shift(value, places).toFixed(), // plain notation, no trailing zeros
    unit: "t_CO2e",
    rule,
  };
}
