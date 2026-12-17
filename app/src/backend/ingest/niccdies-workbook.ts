/**
 * NICCDIES "GHG Local" Community-level GHG Quantification Spreadsheet
 * (v210528). Detect by sheet name, never by tab index (44- vs 46-tab packs).
 */

export const NICCDIES_SUMMARY_SHEET = "Summary-Overall";
export const NICCDIES_GENERAL_INFO_SHEET = "General Info";

/** Sheets loaded for Path A. Calc tabs are added in a later slice. */
export const NICCDIES_PARSE_SHEET_NAMES = [
  NICCDIES_SUMMARY_SHEET,
  NICCDIES_GENERAL_INFO_SHEET,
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
  return (
    n === normName(NICCDIES_SUMMARY_SHEET) ||
    n === normName(NICCDIES_GENERAL_INFO_SHEET)
  );
}
