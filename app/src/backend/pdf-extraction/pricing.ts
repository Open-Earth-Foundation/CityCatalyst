import Decimal from "decimal.js";
import type { UsageRecord } from "./contracts";

export const PRICE_TABLE_VERSION = "2026-12-09";

export interface ModelPrice {
  inputPerMTok: string;
  outputPerMTok: string;
}

/**
 * USD per million tokens, by model name. Empty on purpose: add a model only
 * when a captured response used it, with the price from the provider's price
 * page at capture time (page URL in a comment), and bump PRICE_TABLE_VERSION.
 */
export const PRICE_TABLE: Record<string, ModelPrice> = {};

export function estimateCost(
  usage: {
    model: string | null;
    promptTokens: number;
    completionTokens: number;
  },
  table: Record<string, ModelPrice> = PRICE_TABLE,
): UsageRecord {
  // hasOwn: a model named "constructor" must not find Object.prototype.
  const price =
    usage.model !== null && Object.hasOwn(table, usage.model)
      ? table[usage.model]
      : undefined;
  const estimatedCostUsd = price
    ? new Decimal(usage.promptTokens)
        .times(price.inputPerMTok)
        .plus(new Decimal(usage.completionTokens).times(price.outputPerMTok))
        .div(1_000_000)
        .toFixed(6)
    : null;
  return {
    model: usage.model,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    estimatedCostUsd,
    priceTableVersion: PRICE_TABLE_VERSION,
  };
}
