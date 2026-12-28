// The CO2e units of the GHGI emissions field: every amount is reported in tonnes
// CO2e. Which of them a printed unit is, the model reads; the prompt says what
// each one is.
import type { UnitConversion } from "../../contracts";

export const co2eConversion: UnitConversion = {
  target: "t_CO2e",
  // A Map, not an object literal: the unit comes from model output, and a
  // plain object would resolve keys like "constructor" from Object.prototype.
  rules: new Map(
    Object.entries({
      t_CO2e: { rule: "identity@1", places: 0 },
      kg_CO2e: { rule: "kg_to_t@1", places: -3 },
      kt_CO2e: { rule: "kt_to_t@1", places: 3 },
      Mt_CO2e: { rule: "Mt_to_t@1", places: 6 },
    }),
  ),
};
