/** Classification stored on legacy imports and shown during review. */
export const ACTIVITY_CLASSES = [
  "fuel_combustion",
  "grid_energy",
  "td_losses",
  "grid_supply",
  "industrial_process",
  "product_use",
  "other",
] as const;

export type ActivityClass = (typeof ACTIVITY_CLASSES)[number];

const LOSS_OR_CONSUMPTION =
  /\b(loss(es)?|consumption|perdas?|p[ée]rdidas?|consumo)\b/i;

/** True when any label says the row is about losses or consumption. */
export function hasLossOrConsumptionLabel(
  ...labels: (string | null | undefined)[]
): boolean {
  return labels.some((label) => !!label && LOSS_OR_CONSUMPTION.test(label));
}
