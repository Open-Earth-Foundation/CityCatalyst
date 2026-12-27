// Turns printed numbers into exact decimals and runs the unit conversion a
// field selects; the unit tables belong to the adapters. A wrong parse
// produces a wrong "verified" value, so anything that cannot be read with
// certainty is refused instead of guessed.
import Decimal from "decimal.js";
import type { NumberFormat, UnitConversion } from "./contracts";

export const NORMALIZE_RULE_VERSION = "3";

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

// A typographic dash (U+2010 to U+2015) copied as the sign is a minus too.
const MINUS_SIGN = /^[-\u2010-\u2015\u2212]/u;

/** Whether the printed number starts with a minus sign. */
export function printsMinus(printed: string): boolean {
  return MINUS_SIGN.test(printed.trim());
}

export function parsePrintedNumber(
  printed: string,
  format: NumberFormat | null,
):
  | { ok: true; value: Decimal; numberFormat: NumberFormat | "none" }
  | { ok: false; issue: "ambiguous_number_format" } {
  let body = printed.trim();
  const negative = printsMinus(body);
  if (negative) body = body.slice(1);
  // Space grouping (regular, no-break, narrow no-break, thin space) between
  // digit groups of three. Parentheses and anything else fail the checks below.
  if (/[ \u00a0\u202f\u2009]/u.test(body)) {
    if (
      !/^[1-9]\d{0,2}(?:[ \u00a0\u202f\u2009]\d{3})+(?:[.,]\d+)?$/u.test(body)
    )
      return AMBIGUOUS;
    body = body.replace(/[ \u00a0\u202f\u2009]/gu, "");
  }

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

/**
 * The unit vocabulary of a field without conversion: the printed text with its
 * whitespace collapsed. Two units match only when this text is equal.
 */
export function plainUnit(printed: string | null): string | null {
  const unit = printed?.trim().replace(/\s+/g, " ") ?? "";
  return unit === "" ? null : unit;
}

// Moves the decimal point exactly; Decimal.times would round past 20 digits.
function shift(value: Decimal, places: number): Decimal {
  return new Decimal(`${value.toFixed()}e${places}`);
}

/**
 * The value times the multiplier of its printed scale, exactly. The output
 * schema allows only powers of ten, so this moves the decimal point.
 */
export function applyMultiplier(value: Decimal, multiplier: number): Decimal {
  if (!/^10+$/.test(String(multiplier)))
    throw new Error(`Multiplier ${multiplier} is not a power of ten`);
  return shift(value, String(multiplier).length - 1);
}

/** `canonical` is a key of the conversion's `rules`: the model's unit reading. */
export function convert(
  value: Decimal,
  canonical: string,
  conversion: UnitConversion,
): { value: string; unit: string; rule: string } {
  const entry = conversion.rules.get(canonical);
  if (!entry) throw new Error(`Unsupported unit: ${canonical}`);
  return {
    value: shift(value, entry.places).toFixed(), // plain notation, no trailing zeros
    unit: conversion.target,
    rule: entry.rule,
  };
}
