/**
 * NICCDIES "GHG Local" Community-level GHG Quantification Spreadsheet
 * (v210528). Detect by sheet name, never by tab index (44- vs 46-tab packs).
 */

export const NICCDIES_SUMMARY_SHEET = "Summary-Overall";
export const NICCDIES_GENERAL_INFO_SHEET = "General Info";
export const NICCDIES_ELEC_OTHER_SHEET = "Elec-Other";
export const NICCDIES_MOBILE_DATA_SHEET = "Mobile Comb-Community-All Data";
export const NICCDIES_MOBILE_GHG_SHEET = "Mobile Combustion-GHG";
export const NICCDIES_WW_SCOPE1_DATA_SHEET = "Wastewater-Data-Scope1";
export const NICCDIES_WW_SCOPE3_DATA_SHEET = "Wastewater-Data-Scope3";
export const NICCDIES_WW_SCOPE1_GHG_SHEET = "Wastewater-GHG-Scope1";
export const NICCDIES_WW_SCOPE3_GHG_SHEET = "Wastewater-GHG-Scope3";
export const NICCDIES_FORESTRY_DATA_SHEET = "Forestry Emission Data";
export const NICCDIES_COMMERCIAL_DATA_SHEET = "Stat Comb-Commercial Data";
export const NICCDIES_RESIDENTIAL_DATA_SHEET = "Stat Comb-Residential Data";
export const NICCDIES_INDUSTRIAL_DATA_SHEET = "Industrial Processes Data";

/**
 * Sheets Path A materializes. Summary labels that several mapping ids share
 * are split from these tabs (R01, R02, R06). The rest of the workbook stays
 * out so ExcelJS never expands the template's VML notes.
 */
export const NICCDIES_PARSE_SHEET_NAMES = [
  NICCDIES_SUMMARY_SHEET,
  NICCDIES_GENERAL_INFO_SHEET,
  NICCDIES_RESIDENTIAL_DATA_SHEET,
  NICCDIES_COMMERCIAL_DATA_SHEET,
  NICCDIES_MOBILE_DATA_SHEET,
  NICCDIES_MOBILE_GHG_SHEET,
  NICCDIES_ELEC_OTHER_SHEET,
  NICCDIES_WW_SCOPE1_DATA_SHEET,
  NICCDIES_WW_SCOPE3_DATA_SHEET,
  NICCDIES_WW_SCOPE1_GHG_SHEET,
  NICCDIES_WW_SCOPE3_GHG_SHEET,
  NICCDIES_FORESTRY_DATA_SHEET,
  NICCDIES_INDUSTRIAL_DATA_SHEET,
] as const;

function normName(name: string): string {
  return name.trim().toLowerCase();
}

export function isNiccdiesSheetList(sheetNames: string[]): boolean {
  const names = new Set(sheetNames.map(normName));
  if (!names.has(normName(NICCDIES_SUMMARY_SHEET))) return false;
  if (!names.has(normName(NICCDIES_GENERAL_INFO_SHEET))) return false;
  return sheetNames.some((name) =>
    /^stat comb-residential data$/i.test(name.trim()),
  );
}

export function niccdiesSheetsToParse(sheetNames: string[]): string[] {
  const keep = new Set(
    NICCDIES_PARSE_SHEET_NAMES.map((name) => normName(name)),
  );
  return sheetNames.filter((name) => keep.has(normName(name)));
}

export function isNiccdiesFormSheet(name: string): boolean {
  const n = normName(name);
  return NICCDIES_PARSE_SHEET_NAMES.some((sheet) => normName(sheet) === n);
}
