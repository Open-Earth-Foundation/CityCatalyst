import Decimal from "decimal.js";

/** Round half-up to whole units (kg). Truncation dropped sub-kg CIRIS fractions (CC-1406). */
export function decimalToBigInt(decimal: Decimal): bigint {
  return BigInt(decimal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString());
}

export function bigIntToDecimal(bigIntValue: bigint): Decimal {
  return new Decimal(bigIntValue.toString());
}
