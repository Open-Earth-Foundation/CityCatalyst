// The CO2e unit table of the GHGI emissions field: every amount is reported in
// tonnes CO2e.
import type { UnitConversion } from "../../contracts";

// Maps, not object literals: unit text comes from PDFs and model output, and a
// plain object would resolve keys like "constructor" from Object.prototype.
const SYMBOL_UNITS = new Map<string, string>(
  Object.entries({
    t: "t_CO2e",
    kg: "kg_CO2e",
    kt: "kt_CO2e",
    Mt: "Mt_CO2e",
  }),
);
const WORD_UNITS = new Map<string, string>(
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
  }),
);

// The CO2e basis every unit prints: the notation CO2e or CO2eq, never a word.
const CO2E_MARK = /CO[2₂][\s-]?e(?:q)?/i;
const CO2E_UNIT = new RegExp(`^(.*?)\\s*(?:${CO2E_MARK.source})$`, "i");

export const co2eConversion: UnitConversion = {
  target: "t_CO2e",
  /**
   * Only units that print the CO2e basis are supported: a bare "t" or "tCO2" is
   * not.
   */
  canonicalUnit(printed) {
    if (!printed) return null;
    const m = CO2E_UNIT.exec(printed.trim());
    if (!m) return null;
    const prefix = m[1].trim().replace(/\s+/g, " ");
    return (
      SYMBOL_UNITS.get(prefix) ?? WORD_UNITS.get(prefix.toLowerCase()) ?? null
    );
  },
  rules: new Map(
    Object.entries({
      t_CO2e: { rule: "identity@1", places: 0 },
      kg_CO2e: { rule: "kg_to_t@1", places: -3 },
      kt_CO2e: { rule: "kt_to_t@1", places: 3 },
      Mt_CO2e: { rule: "Mt_to_t@1", places: 6 },
    }),
  ),
  unitMark: CO2E_MARK,
};
