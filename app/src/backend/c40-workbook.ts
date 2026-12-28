import {
  cirisHasLegacySectorSheets,
  cirisLegacySectorSheetNames,
  sheetNameLooksLikeEcrf3,
} from "@/backend/ciris-workbook";

/** C40 GPC reporting tool (pre-CIRIS): Table A/B plus I–VI activity tabs. */
export function isC40TableSheet(name: string): boolean {
  return /^table\s+[ab]\./i.test(name.trim());
}

export function isC40DataSourcesSheet(name: string): boolean {
  return /^data sources$/i.test(name.trim());
}

/**
 * Historical C40 reporting-tool workbooks: I–VI sector tabs, Table A/B,
 * a Data sources sheet, and no eCRF_3. Sheet titles swap (Table B. Summary vs
 * Table B. Overview) between cities; both count.
 */
export function isC40ReportingToolWorkbook(sheetNames: string[]): boolean {
  if (sheetNames.some(sheetNameLooksLikeEcrf3)) return false;
  if (sheetNames.some((name) => /^ciris$/i.test(name.trim()))) return false;
  if (!cirisHasLegacySectorSheets(sheetNames)) return false;
  const hasTable = sheetNames.some(isC40TableSheet);
  const hasSources = sheetNames.some(isC40DataSourcesSheet);
  return hasTable && hasSources;
}

/** Sector activity + Table A/B for year/totals. Skip EF / lists / macros. */
export function c40SheetsToParse(sheetNames: string[]): string[] {
  const keep = new Set<string>(cirisLegacySectorSheetNames(sheetNames));
  for (const name of sheetNames) {
    if (isC40TableSheet(name)) keep.add(name);
  }
  return [...keep];
}
