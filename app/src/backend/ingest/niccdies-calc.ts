/**
 * Row-level splits for NICCDIES summary labels that several mapping ids share.
 * Values come from the tab's column header, never from a cell address (R01).
 */

import type { ExtractedRow } from "@/backend/InventoryExtractionService";
import type { ParsedSheet } from "@/backend/FileParserService";
import {
  classifyNiccdiesMobile,
  matchElecOtherKeyword,
  niccdiesMappingById,
  type NiccdiesMappingRow,
} from "@/backend/ingest/niccdies-mapping";
import {
  NICCDIES_COMMERCIAL_DATA_SHEET,
  NICCDIES_ELEC_OTHER_SHEET,
  NICCDIES_FORESTRY_DATA_SHEET,
  NICCDIES_INDUSTRIAL_DATA_SHEET,
  NICCDIES_MOBILE_DATA_SHEET,
  NICCDIES_MOBILE_GHG_SHEET,
  NICCDIES_RESIDENTIAL_DATA_SHEET,
  NICCDIES_WW_SCOPE1_DATA_SHEET,
  NICCDIES_WW_SCOPE1_GHG_SHEET,
  NICCDIES_WW_SCOPE3_DATA_SHEET,
  NICCDIES_WW_SCOPE3_GHG_SHEET,
} from "@/backend/ingest/niccdies-workbook";

export type NiccdiesBuiltRow = {
  mapping: NiccdiesMappingRow;
  value: number;
  label: string;
  sourceRowNumber: number;
  source: string;
  reviewFlag?: string;
  basis?: string;
  /** Held for review and left out of the emissions total (R02, R11, R12). */
  omitFromTotal?: boolean;
};

function sheetByName(
  sheets: ParsedSheet[],
  expected: string,
): ParsedSheet | undefined {
  const needle = expected.trim().toLowerCase();
  return sheets.find((sheet) => sheet.name.trim().toLowerCase() === needle);
}

function columnKey(
  row: Record<string, string | number | null>,
  col: number,
): string {
  const exact = `Column ${col}`;
  if (Object.prototype.hasOwnProperty.call(row, exact)) return exact;
  return Object.keys(row)[col - 1] ?? exact;
}

function cellText(
  row: Record<string, string | number | null>,
  col: number,
): string {
  return String(row[columnKey(row, col)] ?? "").trim();
}

function numericCell(
  value: string | number | null | undefined,
): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function numericAt(
  row: Record<string, string | number | null>,
  col: number,
): number | undefined {
  return numericCell(row[columnKey(row, col)]);
}

function findColumn(
  row: Record<string, string | number | null>,
  pattern: RegExp,
): number | undefined {
  for (let col = 1; col <= 20; col++) {
    if (pattern.test(cellText(row, col))) return col;
  }
  return undefined;
}

function indexedRows(
  sheet: ParsedSheet | undefined,
): Array<{ rowNumber: number; row: Record<string, string | number | null> }> {
  if (!sheet) return [];
  return sheet.rows.map((row, index) => ({
    rowNumber: sheet.rowNumbers?.[index] ?? index + 1,
    row,
  }));
}

function findHeader(
  rows: Array<{
    rowNumber: number;
    row: Record<string, string | number | null>;
  }>,
  pattern: RegExp,
  also?: RegExp,
): { index: number; column: number } | undefined {
  for (let index = 0; index < rows.length; index++) {
    const column = findColumn(rows[index].row, pattern);
    if (column == null) continue;
    // Guidance cells quote a header. A real header row carries the sibling column too.
    if (also && findColumn(rows[index].row, also) == null) continue;
    return { index, column };
  }
  return undefined;
}

/** Last row absorbs the rounding so the parts equal the summary total. */
function scaleToTotal(weights: number[], total: number): number[] {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (sum <= 0 || weights.length === 0) return weights.map(() => 0);
  const out: number[] = [];
  let allocated = 0;
  weights.forEach((weight, index) => {
    if (index === weights.length - 1) {
      out.push(total - allocated);
      return;
    }
    const value = (total * weight) / sum;
    allocated += value;
    out.push(value);
  });
  return out;
}

/**
 * Elec-Other rows share one summary total (M10–M14, R06).
 * Match text is the identifier, the ownership cell, and the summary-block
 * label at the same position. kWh only weights the split; the tonnes are
 * the Summary-Overall total, so a bad district rollup on the GHG tab is ignored.
 */
export function splitNiccdiesElecOther(
  sheets: ParsedSheet[],
  summaryTonnes: number | undefined,
): NiccdiesBuiltRow[] {
  if (summaryTonnes == null || summaryTonnes === 0) return [];
  const sheet = sheetByName(sheets, NICCDIES_ELEC_OTHER_SHEET);
  const rows = indexedRows(sheet);
  const blockHeader = findHeader(
    rows,
    /other electricity consumption attributable/i,
  );
  const dataHeader = findHeader(
    rows,
    /data source identifier/i,
    /actual annual electricity/i,
  );
  if (!dataHeader) return [];
  const kwhCol = findColumn(
    rows[dataHeader.index].row,
    /actual annual electricity/i,
  );
  const estimatedCol = findColumn(
    rows[dataHeader.index].row,
    /estimated annual consumption/i,
  );
  const ownershipCol = findColumn(
    rows[dataHeader.index].row,
    /ownership and storage/i,
  );
  if (kwhCol == null) return [];

  const blockLabels: string[] = [];
  if (blockHeader) {
    for (let index = blockHeader.index + 1; index < dataHeader.index; index++) {
      const label = [cellText(rows[index].row, 3), cellText(rows[index].row, 6)]
        .filter(Boolean)
        .join(" ");
      if (!label) continue;
      if (/all other electricity consumption/i.test(label)) break;
      blockLabels.push(label);
    }
  }

  const data: Array<{
    rowNumber: number;
    text: string;
    kwh: number;
    label: string;
  }> = [];
  for (let index = dataHeader.index + 1; index < rows.length; index++) {
    const identifier = cellText(rows[index].row, dataHeader.column);
    const kwh =
      numericAt(rows[index].row, kwhCol) ??
      (estimatedCol != null
        ? numericAt(rows[index].row, estimatedCol)
        : undefined);
    if (!identifier && (kwh == null || kwh === 0)) {
      if (data.length > 0) break;
      continue;
    }
    if (kwh == null || kwh === 0) continue;
    const ownership =
      ownershipCol != null ? cellText(rows[index].row, ownershipCol) : "";
    const block = blockLabels[data.length] ?? "";
    const text = [identifier, ownership, block].filter(Boolean).join(" ");
    data.push({
      rowNumber: rows[index].rowNumber,
      text,
      kwh,
      label: identifier || block || "Elec-Other",
    });
  }
  if (data.length === 0) return [];

  const tonnes = scaleToTotal(
    data.map((row) => row.kwh),
    summaryTonnes,
  );
  return data.map((row, index) => {
    const rule = matchElecOtherKeyword(row.text);
    const mapping =
      niccdiesMappingById(rule.mappingId) ?? niccdiesMappingById("M12")!;
    return {
      mapping,
      value: tonnes[index],
      label: row.label,
      sourceRowNumber: row.rowNumber,
      source: "elec-other",
      reviewFlag: rule.reviewFlag,
    };
  });
}

/**
 * Mobile combustion shares one summary total. The GHG tab already has tonnes
 * per fuel row; agricultural machinery on the data tab overrides that fuel (M07).
 */
export function splitNiccdiesMobile(
  sheets: ParsedSheet[],
  summaryTonnes: number | undefined,
): NiccdiesBuiltRow[] {
  const dataSheet = indexedRows(
    sheetByName(sheets, NICCDIES_MOBILE_DATA_SHEET),
  );
  const ghgSheet = indexedRows(sheetByName(sheets, NICCDIES_MOBILE_GHG_SHEET));
  const dataHeader = findHeader(
    dataSheet,
    /fuel consumption-based method/i,
    /type of data/i,
  );
  const ghgHeader = findHeader(
    ghgSheet,
    /co2 emissions \(tonnes co2\)/i,
    /fuel type/i,
  );
  if (!ghgHeader && summaryTonnes == null) return [];

  const typeCol = dataHeader
    ? findColumn(dataSheet[dataHeader.index].row, /type of data/i)
    : undefined;
  const distanceCol = dataHeader
    ? findColumn(dataSheet[dataHeader.index].row, /distance-based method/i)
    : undefined;
  const fuelCol = dataHeader ? dataHeader.column : undefined;

  const descriptions: string[] = [];
  if (dataHeader) {
    for (let index = dataHeader.index + 1; index < dataSheet.length; index++) {
      const typeOfData =
        typeCol != null ? cellText(dataSheet[index].row, typeCol) : "";
      const distance =
        distanceCol != null ? cellText(dataSheet[index].row, distanceCol) : "";
      const fuel =
        fuelCol != null ? cellText(dataSheet[index].row, fuelCol) : "";
      if (!typeOfData && !distance && !fuel) {
        if (descriptions.length > 0) break;
        continue;
      }
      if (/^0$/.test(typeOfData) && !fuel) continue;
      descriptions.push([typeOfData, distance, fuel].filter(Boolean).join(" "));
    }
  }

  if (summaryTonnes === 0) return [];

  const ghgRows: Array<{ rowNumber: number; co2: number; fuel: string }> = [];
  if (ghgHeader) {
    const fuelTypeCol = findColumn(ghgSheet[ghgHeader.index].row, /fuel type/i);
    for (let index = ghgHeader.index + 1; index < ghgSheet.length; index++) {
      const co2 = numericAt(ghgSheet[index].row, ghgHeader.column);
      const fuel =
        fuelTypeCol != null ? cellText(ghgSheet[index].row, fuelTypeCol) : "";
      const district = cellText(ghgSheet[index].row, 3);
      if ((co2 == null || co2 === 0) && !fuel) {
        if (ghgRows.length > 0) break;
        continue;
      }
      if (/^0$/.test(district) && (co2 == null || co2 === 0)) continue;
      if (co2 == null || co2 === 0) continue;
      ghgRows.push({
        rowNumber: ghgSheet[index].rowNumber,
        co2,
        fuel,
      });
    }
  }
  if (ghgRows.length === 0) return [];

  const weights = ghgRows.map((row) => row.co2);
  const tonnes =
    summaryTonnes != null && summaryTonnes !== 0
      ? scaleToTotal(weights, summaryTonnes)
      : weights;
  return ghgRows.map((row, index) => {
    const text = [descriptions[index], row.fuel].filter(Boolean).join(" ");
    const mapping = classifyNiccdiesMobile(text);
    return {
      mapping,
      value: tonnes[index],
      label: descriptions[index] || row.fuel || mapping.category,
      sourceRowNumber: row.rowNumber,
      source: "mobile",
      basis: mapping.id === "M04" ? "fuel_sales" : undefined,
    };
  });
}

function populationShare(sheet: ParsedSheet | undefined): number | undefined {
  const rows = indexedRows(sheet);
  const header = findHeader(rows, /% population using the system/i);
  if (!header) return undefined;
  for (let index = header.index + 1; index < rows.length; index++) {
    if (!/^totals?$/i.test(cellText(rows[index].row, 2))) continue;
    return numericAt(rows[index].row, header.column);
  }
  return undefined;
}

/** Within 1 percentage point of 100%, whether the cell is 1 or 100 (R02). */
function shareIsFull(value: number | undefined): boolean {
  if (value == null) return false;
  const fraction = value > 2 ? value / 100 : value;
  return Math.abs(fraction - 1) <= 0.01;
}

function wastewaterTotalColumn(
  rows: Array<{
    rowNumber: number;
    row: Record<string, string | number | null>;
  }>,
): { index: number; column: number } | undefined {
  return findHeader(rows, /total lgu wastewater ghg emissions/i);
}

/**
 * M25 from the Scope 1 "other sources" line. M26 from the Scope 3 total.
 * When both population shares are about 100%, Scope 3 is queued and left
 * out of the total (R02). Summary row 19 is not a mapping label.
 */
export function readNiccdiesWastewater(
  sheets: ParsedSheet[],
  summaryEchoTonnes: number | undefined,
): { rows: NiccdiesBuiltRow[]; warnings: string[] } {
  const warnings: string[] = [];
  const rows: NiccdiesBuiltRow[] = [];
  const scope1 = indexedRows(sheetByName(sheets, NICCDIES_WW_SCOPE1_GHG_SHEET));
  const scope1Total = wastewaterTotalColumn(scope1);
  if (scope1Total) {
    for (let index = scope1Total.index + 1; index < scope1.length; index++) {
      const label = cellText(scope1[index].row, 2);
      if (/^total\b/i.test(label)) break;
      const value = numericAt(scope1[index].row, scope1Total.column);
      if (value == null || value === 0) continue;
      if (!/other source/i.test(label)) continue;
      const mapping = niccdiesMappingById("M25")!;
      rows.push({
        mapping,
        value,
        label,
        sourceRowNumber: scope1[index].rowNumber,
        source: "wastewater",
        omitFromTotal: true,
        reviewFlag: "territorial_only",
      });
    }
  }

  const scope3 = indexedRows(sheetByName(sheets, NICCDIES_WW_SCOPE3_GHG_SHEET));
  const scope3Total = wastewaterTotalColumn(scope3);
  let scope3Value: number | undefined;
  let scope3Row = 0;
  if (scope3Total) {
    for (let index = scope3Total.index + 1; index < scope3.length; index++) {
      const label = cellText(scope3[index].row, 2);
      if (/^total\b/i.test(label)) break;
      const value = numericAt(scope3[index].row, scope3Total.column);
      if (value == null) continue;
      scope3Value = value;
      scope3Row = scope3[index].rowNumber;
      break;
    }
  }
  if (scope3Value == null || scope3Value === 0) scope3Value = summaryEchoTonnes;
  if (scope3Value == null || scope3Value === 0) {
    return { rows, warnings };
  }

  const doubleCount =
    shareIsFull(
      populationShare(sheetByName(sheets, NICCDIES_WW_SCOPE1_DATA_SHEET)),
    ) &&
    shareIsFull(
      populationShare(sheetByName(sheets, NICCDIES_WW_SCOPE3_DATA_SHEET)),
    );
  if (doubleCount) {
    warnings.push("niccdies-warning-wastewater-double-count");
  }
  rows.push({
    mapping: niccdiesMappingById("M26")!,
    value: scope3Value,
    label: "Wastewater treated outside the LGU",
    sourceRowNumber: scope3Row,
    source: "wastewater",
    omitFromTotal: doubleCount,
    reviewFlag: doubleCount ? "possible_double_count" : undefined,
  });
  return { rows, warnings };
}

function columnValuesMatching(
  sheet: ParsedSheet | undefined,
  header: RegExp,
  value: RegExp,
  also?: RegExp,
): boolean {
  const rows = indexedRows(sheet);
  const found = findHeader(rows, header, also);
  if (!found) return false;
  for (let index = found.index + 1; index < rows.length; index++) {
    const text = cellText(rows[index].row, found.column);
    if (value.test(text)) return true;
  }
  return false;
}

/** R10: fuelwood or charcoal in forestry and again on a stationary tab. */
export function niccdiesFuelwoodOverlap(
  sheets: ParsedSheet[],
  forestryTonnes: number | undefined,
): boolean {
  if (forestryTonnes == null || forestryTonnes <= 0) return false;
  const forestry = columnValuesMatching(
    sheetByName(sheets, NICCDIES_FORESTRY_DATA_SHEET),
    /emission source/i,
    /fuelwood|charcoal/i,
    /emission type/i,
  );
  if (!forestry) return false;
  return (
    columnValuesMatching(
      sheetByName(sheets, NICCDIES_RESIDENTIAL_DATA_SHEET),
      /^fuel type/i,
      /wood|charcoal|fuelwood/i,
      /annual total consumption/i,
    ) ||
    columnValuesMatching(
      sheetByName(sheets, NICCDIES_COMMERCIAL_DATA_SHEET),
      /^fuel type/i,
      /wood|charcoal|fuelwood/i,
      /annual total consumption/i,
    )
  );
}

/** R09: a source row was filled in and the summary result is still 0. */
export function niccdiesActivityWithoutResult(
  sheets: ParsedSheet[],
  forestryTonnes: number | undefined,
  industrialTonnes: number | undefined,
): string[] {
  const warnings: string[] = [];
  if (forestryTonnes == null || forestryTonnes === 0) {
    const entered = columnValuesMatching(
      sheetByName(sheets, NICCDIES_FORESTRY_DATA_SHEET),
      /emission type/i,
      /[a-z]{3,}/i,
    );
    if (entered)
      warnings.push("niccdies-warning-data-entered-result-0:forestry");
  }
  if (industrialTonnes == null || industrialTonnes === 0) {
    const entered = columnValuesMatching(
      sheetByName(sheets, NICCDIES_INDUSTRIAL_DATA_SHEET),
      /industry type/i,
      /[a-z]{3,}/i,
    );
    if (entered)
      warnings.push("niccdies-warning-data-entered-result-0:industrial");
  }
  return warnings;
}

export function builtRowToExtracted(
  built: NiccdiesBuiltRow,
  year: number | null,
): ExtractedRow {
  const removal = built.mapping.flow === "removal";
  const omit =
    built.omitFromTotal === true || built.mapping.excludedFromTotals || removal;
  return {
    year,
    sector: built.mapping.category,
    subsector: built.mapping.id,
    category: built.label,
    scope: String(built.mapping.gpcScope),
    totalCO2e: removal ? Math.abs(built.value) : built.value,
    omitFromTotal: omit || undefined,
    gpcRefNo: built.mapping.gpcRef,
    refSource: "inferred",
    activityType: built.basis ?? built.mapping.id,
    activityDataSource: built.label,
    activityClass: null,
    sourceRowNumber: built.sourceRowNumber,
    source: built.source,
    methodology: built.reviewFlag
      ? `${built.mapping.id};${built.reviewFlag}`
      : built.mapping.id,
  };
}
