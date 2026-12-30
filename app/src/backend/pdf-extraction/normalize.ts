// Reads the model's number as an exact decimal and runs the unit conversion a
// field selects; the unit tables belong to the adapters. How a number is
// written, the model reads; code only compares its digits with the printed ones.
import Decimal from "decimal.js";
import type { UnitConversion } from "./contracts";

export const NORMALIZE_RULE_VERSION = "4";

// A typographic dash (U+2010 to U+2015) copied as the sign is a minus too.
const MINUS_SIGN = /^[-\u2010-\u2015\u2212]/u;

/** Whether the printed number starts with a minus sign. */
export function printsMinus(printed: string): boolean {
  return MINUS_SIGN.test(printed.trim());
}

const digitsOf = (text: string) => text.replace(/[^0-9]/g, "");

/**
 * The model's reading of a printed number (`interpretation.number`), or null
 * when it is missing, is no plain decimal or has other digits than the printed
 * value. The sign and the scale are separate readings.
 */
export function readNumber(
  number: string | null | undefined,
  printedValue: string,
): Decimal | null {
  if (number == null || !/^(\d+(\.\d+)?|\.\d+)$/.test(number)) return null;
  return digitsOf(number) === digitsOf(printedValue)
    ? new Decimal(number)
    : null;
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

/** `ruleUnit` is a key of the conversion's `rules`: the model's unit reading. */
export function convert(
  value: Decimal,
  ruleUnit: string,
  conversion: UnitConversion,
): { value: string; unit: string; rule: string } {
  const entry = conversion.rules.get(ruleUnit);
  if (!entry) throw new Error(`Unsupported unit: ${ruleUnit}`);
  return {
    value: shift(value, entry.places).toFixed(), // plain notation, no trailing zeros
    unit: conversion.target,
    rule: entry.rule,
  };
}
