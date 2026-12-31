import Excel from "exceljs";
import ECRFImportService, {
  type ECRFImportResult,
} from "@/backend/ECRFImportService";
import {
  isC40ReportingToolWorkbook,
  isC40TableSheet,
} from "@/backend/c40-workbook";
import {
  cirisLegacySectorSheetNames,
  filterSpreadsheetToSheets,
  cirisHasLegacySectorSheets,
  listSpreadsheetSheetNames,
} from "@/backend/ciris-workbook";
import { normalizeSpreadsheetCellValue } from "@/backend/FileParserService";
import type { ExtractedRow } from "@/backend/InventoryExtractionService";
import { isOmittedGPCReference } from "@/util/GHGI/reported-totals";
import { toCanonical } from "@/util/notation-keys";
import { parseNumericCell } from "@/util/parse-numeric-cell";

const GPC_REF = /^(I|II|III|IV|V|VI)(\.\d+){1,2}$/i;

const SECTOR_BY_PREFIX: Record<string, string> = {
  I: "Stationary Energy",
  II: "Transportation",
  III: "Waste",
  IV: "Industrial Processes and Product Use",
  V: "Agriculture, Forestry and Other Land Use",
  VI: "Other Scope 3",
};

type ColKey =
  | "gpc"
  | "scope"
  | "subcategory"
  | "activity"
  | "description"
  | "notation"
  | "amount"
  | "unit"
  | "efName"
  | "efUnit"
  | "efCO2"
  | "efCH4"
  | "efN2O"
  | "efSource"
  | "co2"
  | "ch4"
  | "n2o"
  | "total"
  | "methods"
  | "adQuality"
  | "adSource";

type HeaderMap = Partial<Record<ColKey, number>> & {
  co2Cols?: number[];
  ch4Cols?: number[];
  n2oCols?: number[];
  totalCols?: number[];
};

function cellText(value: unknown): string {
  const normalized = normalizeSpreadsheetCellValue(value);
  if (normalized == null) return "";
  return String(normalized).replace(/\s+/g, " ").trim();
}

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

function looksLikeGpcHeader(text: string): boolean {
  const t = fold(text);
  if (/gpc\s*ref/.test(t)) return true;
  if (/ref(?:erencia)?\b.*\bgpc\b/.test(t)) return true;
  if (/no\.?\s*de\s*ref.*gpc/.test(t)) return true;
  return false;
}

function isGhgGroup(group: string): boolean {
  const t = fold(group);
  return /\b(ghgs?|geis?|ges)\b/.test(t);
}

function isEfGroup(group: string, ghg: boolean): boolean {
  if (ghg) return false;
  const t = fold(group);
  return /emission factor|factor de emisi|facteurs? d.emission/.test(t);
}

function isBlankOrPlaceholder(text: string): boolean {
  if (!text) return true;
  const t = fold(text);
  if (/^please select$/.test(t)) return true;
  if (/^seleccione$/.test(t)) return true;
  if (/^(veuillez )?selectionner$/.test(t)) return true;
  if (text === "-" || text === "–" || text === "—" || /^x$/i.test(text)) {
    return true;
  }
  return false;
}

function romanPrefix(gpcRef: string): string {
  return gpcRef.split(".")[0]!.toUpperCase();
}

function findHeaderRow(ws: Excel.Worksheet): { groupRow: number; fieldRow: number } | null {
  let gpcRow: number | null = null;
  const scanTo = Math.min(40, ws.rowCount || 40);
  for (let r = 1; r <= scanTo; r++) {
    const row = ws.getRow(r);
    let found = false;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (looksLikeGpcHeader(cellText(cell.value))) found = true;
    });
    if (found) {
      gpcRow = r;
      break;
    }
  }
  if (gpcRow == null) return null;
  const next = ws.getRow(gpcRow + 1);
  let nextLooksLikeFields = false;
  next.eachCell({ includeEmpty: false }, (cell) => {
    const t = cellText(cell.value);
    if (
      /^(amount|cantidad|quantite|unit|unidad|sub-category|sub-categoria|sous-categorie|activity|actividad|activite|notation|notacion|alcance|clave)/i.test(
        fold(t),
      )
    ) {
      nextLooksLikeFields = true;
    }
  });
  if (nextLooksLikeFields) {
    return { groupRow: gpcRow, fieldRow: gpcRow + 1 };
  }
  return { groupRow: gpcRow, fieldRow: gpcRow };
}

function mapHeaders(ws: Excel.Worksheet, header: { groupRow: number; fieldRow: number }): HeaderMap {
  const map: HeaderMap = {
    co2Cols: [],
    ch4Cols: [],
    n2oCols: [],
    totalCols: [],
  };
  const groupRow = ws.getRow(header.groupRow);
  const fieldRow = ws.getRow(header.fieldRow);
  const maxCol = Math.max(groupRow.cellCount, fieldRow.cellCount, 55);
  let lastGroup = "";
  for (let c = 1; c <= maxCol; c++) {
    // Formatting the tab as an Excel table unmerges the group headers and
    // names the leftover cells "Column1", "Column2"… They still belong to the
    // group on their left (San Francisco 2016–2018).
    const groupCell = cellText(groupRow.getCell(c).value);
    const fieldRaw = cellText(fieldRow.getCell(c).value);
    // Same when the unmerged cells are left blank over a gas title (Nice 2018).
    const isGasTitle = /^(co2(\(b\))?|ch4|n2o|total t?co2e|tco2e total)$/i.test(fieldRaw);
    const groupRaw =
      /^column\d+$/i.test(groupCell) || (!groupCell && isGasTitle)
        ? lastGroup
        : groupCell;
    lastGroup = groupRaw;
    if (!groupRaw && !fieldRaw) continue;
    const group = fold(groupRaw);
    const field = fold(fieldRaw);
    const ghg = isGhgGroup(groupRaw);
    const efGroup = isEfGroup(groupRaw, ghg);
    if (looksLikeGpcHeader(fieldRaw) || looksLikeGpcHeader(groupRaw)) {
      map.gpc = c;
    } else if (/^scope$|^alcance$/.test(field)) map.scope = c;
    else if (/sub-category|subcategory|sub-categoria|sous-categorie/.test(field)) {
      map.subcategory ??= c;
    } else if (/^activit[ye]$|^actividad$/.test(field)) map.activity ??= c;
    else if (/^description$|^descripcion$/.test(field)) map.description ??= c;
    else if (
      /notation|notacion/.test(field) ||
      /notation|notacion|clave de nota/.test(group)
    ) {
      map.notation ??= c;
    } else if (/^amount$|^cantidad$|^quantite$/.test(field)) map.amount ??= c;
    else if (
      /^(units?|unites?|unidad(es)?)$/.test(field) &&
      map.amount != null &&
      map.unit == null &&
      !efGroup
    ) {
      map.unit = c;
    } else if (
      efGroup &&
      /^(emission factor|factor de emision|facteurs? d.emissions?)$/.test(field)
    ) {
      map.efName ??= c;
    } else if (efGroup && /^(units?|unites?|unidad(es)?)$/.test(field)) {
      map.efUnit ??= c;
    } else if (efGroup && /^co2$/.test(field) && !/b/.test(field)) map.efCO2 = c;
    else if (efGroup && /^ch4$/.test(field)) map.efCH4 = c;
    else if (efGroup && /^n2o$/.test(field)) map.efN2O = c;
    else if (efGroup && /source|fuente/.test(field)) map.efSource ??= c;
    else if (ghg && /^co2$/.test(field) && !/b/.test(field)) {
      map.co2Cols!.push(c);
      map.co2 = c;
    } else if (ghg && /^ch4$/.test(field)) {
      map.ch4Cols!.push(c);
      map.ch4 = c;
    } else if (ghg && /^n2o$/.test(field)) {
      map.n2oCols!.push(c);
      map.n2o = c;
    } else if (ghg && /total/.test(field)) {
      map.totalCols!.push(c);
      map.total = c;
    } else if (/^ad$|^da$/.test(field) && /quality|calidad|qualite/.test(group)) {
      map.adQuality = c;
    } else if (
      /description of method/.test(field) ||
      /descripcion del metodo/.test(field) ||
      /description de la methode/.test(field)
    ) {
      map.methods ??= c;
    } else if (/^source$|^fuente$/.test(field)) map.adSource ??= c;
    else if (
      /source|fuente/.test(field) &&
      /activity|data|dato|actividad/.test(`${group} ${field}`)
    ) {
      map.adSource ??= c;
    }
  }
  return map;
}

function readCell(ws: Excel.Worksheet, row: number, col: number | undefined): string {
  if (col == null) return "";
  return cellText(ws.getRow(row).getCell(col).value);
}

function readNumber(ws: Excel.Worksheet, row: number, col: number | undefined): number | null {
  if (col == null) return null;
  const parsed = parseNumericCell(ws.getRow(row).getCell(col).value);
  return parsed == null ? null : parsed;
}

/** CIRIS keeps an empty GHG block at cols 30–33 and the live totals at 35–38. */
function readLastNumber(
  ws: Excel.Worksheet,
  row: number,
  cols: number[] | undefined,
  fallback?: number,
): number | null {
  const list = [...(cols ?? [])].reverse();
  if (fallback != null && !list.includes(fallback)) list.push(fallback);
  for (const col of list) {
    const n = readNumber(ws, row, col);
    if (n != null && n !== 0) return n;
  }
  for (const col of list) {
    const n = readNumber(ws, row, col);
    if (n != null) return n;
  }
  return null;
}

/**
 * Whether the workbook's own results count a row. CIRIS "Report" adds up only
 * rows marked "T" left of the GPC reference (in either case, like SUMIFS);
 * C40 "Table A" adds up every row.
 */
function isCountedRow(
  ws: Excel.Worksheet,
  row: number,
  gpcCol: number,
  isC40: boolean,
): boolean {
  return isC40 || readCell(ws, row, gpcCol - 1).toUpperCase() === "T";
}

/**
 * Sector tabs have a typed and a calculated GHG block, and the workbook's own
 * results add up only the calculated one. True when this tab has calculated
 * values; false for files saved without them, where typed values are all we have.
 */
function hasCalculatedResults(ws: Excel.Worksheet, isC40: boolean): boolean {
  const header = findHeaderRow(ws);
  const cols = header ? mapHeaders(ws, header) : {};
  if (!header || !cols.gpc || (cols.totalCols?.length ?? 0) < 2) return false;
  for (let r = header.fieldRow + 1; r <= ws.rowCount; r++) {
    if (
      readNumber(ws, r, cols.total) &&
      isCountedRow(ws, r, cols.gpc, isC40)
    ) {
      return true;
    }
  }
  return false;
}

function extractSheet(
  ws: Excel.Worksheet,
  year: number | null,
  options: {
    isC40: boolean;
    /** Import only what the workbook's own results count. */
    calculatedOnly: boolean;
    warnings: string[];
  },
): ExtractedRow[] {
  const header = findHeaderRow(ws);
  const cols = header ? mapHeaders(ws, header) : {};
  if (!header || !cols.gpc) return [];
  const rows: ExtractedRow[] = [];
  const last = ws.rowCount || header.fieldRow + 1;
  const calculatedOnly =
    options.calculatedOnly && (cols.totalCols?.length ?? 0) >= 2;
  for (let r = header.fieldRow + 1; r <= last; r++) {
    const gpcRaw = readCell(ws, r, cols.gpc);
    if (!GPC_REF.test(gpcRaw)) continue;
    const gpcRefNo = gpcRaw.toUpperCase().replace(/\s/g, "");
    const activity = readCell(ws, r, cols.activity);
    const notationRaw = readCell(ws, r, cols.notation);
    const notationKey = toCanonical(notationRaw);
    const amount = readNumber(ws, r, cols.amount);
    let totalCO2e = readLastNumber(ws, r, cols.totalCols, cols.total);
    let co2 = readLastNumber(ws, r, cols.co2Cols, cols.co2);
    let ch4 = readLastNumber(ws, r, cols.ch4Cols, cols.ch4);
    let n2o = readLastNumber(ws, r, cols.n2oCols, cols.n2o);
    if (calculatedOnly) {
      // cols.total, cols.co2… are the last block, the calculated one.
      const counted = isCountedRow(ws, r, cols.gpc, options.isC40);
      const typedTotal = totalCO2e;
      // The ✓ left of the typed block means "use my number". Keep it when the
      // calculated cells are blank or "-" (Salvador 2018, aviation fuel).
      const ticked = /^[✓✔√]$/.test(
        readCell(ws, r, (cols.co2Cols?.[0] ?? 1) - 1),
      );
      const useTyped = counted && ticked && !readNumber(ws, r, cols.total);
      if (!useTyped) {
        totalCO2e = counted ? readNumber(ws, r, cols.total) : null;
        co2 = counted ? readNumber(ws, r, cols.co2) : null;
        ch4 = counted ? readNumber(ws, r, cols.ch4) : null;
        n2o = counted ? readNumber(ws, r, cols.n2o) : null;
      }
      if (typedTotal && !totalCO2e && !co2 && !ch4 && !n2o) {
        options.warnings.push(
          `Row ${r} (${ws.name}): ${gpcRefNo} = ${typedTotal} t left out because the row is not marked as counted, or its number is typed in and not calculated`,
        );
      }
    }
    const hasActivity = !isBlankOrPlaceholder(activity);
    const hasAmount = amount != null && amount !== 0;
    const hasEmissions =
      (totalCO2e != null && totalCO2e !== 0) ||
      (co2 != null && co2 !== 0) ||
      (ch4 != null && ch4 !== 0) ||
      (n2o != null && n2o !== 0);
    // Template / section rows often have a GPC ref and an activity label
    // with no amount, gases, or notation. Those are not inventory lines.
    if (!hasAmount && !hasEmissions && !notationKey) continue;

    const scope = readCell(ws, r, cols.scope);
    const subsector = readCell(ws, r, cols.subcategory);
    const description = readCell(ws, r, cols.description);
    rows.push({
      year,
      sector: SECTOR_BY_PREFIX[romanPrefix(gpcRefNo)] ?? null,
      subsector: isBlankOrPlaceholder(subsector) ? null : subsector,
      scope: isBlankOrPlaceholder(scope) ? null : scope,
      // GHG Emissions Source → Description (not the Activity/fuel dropdown).
      category: isBlankOrPlaceholder(description) ? null : description,
      totalCO2e,
      omitFromTotal: isOmittedGPCReference(gpcRefNo),
      co2,
      ch4,
      n2o,
      gpcRefNo,
      refSource: "document",
      activityAmount: hasAmount ? amount : null,
      activityUnit: (() => {
        const unit = readCell(ws, r, cols.unit);
        return isBlankOrPlaceholder(unit) ? null : unit;
      })(),
      activityType: hasActivity ? activity : null,
      activityDataSource: (() => {
        const src = readCell(ws, r, cols.adSource);
        return isBlankOrPlaceholder(src) ? null : src;
      })(),
      activityDataQuality: (() => {
        const q = readCell(ws, r, cols.adQuality);
        return isBlankOrPlaceholder(q) ? null : q;
      })(),
      notationKey,
      rowType: "line_item",
      emissionFactorUnit: (() => {
        const u = readCell(ws, r, cols.efUnit);
        return isBlankOrPlaceholder(u) ? null : u;
      })(),
      emissionFactorDescription: (() => {
        const n = readCell(ws, r, cols.efName);
        return isBlankOrPlaceholder(n) ? null : n;
      })(),
      emissionFactorSource: (() => {
        const src = readCell(ws, r, cols.efSource);
        return isBlankOrPlaceholder(src) ? null : src;
      })(),
      emissionFactorCO2: readNumber(ws, r, cols.efCO2),
      emissionFactorCH4: readNumber(ws, r, cols.efCH4),
      emissionFactorN2O: readNumber(ws, r, cols.efN2O),
      source: ws.name,
      sourceRowNumber: r,
      methodology: (() => {
        const methods = readCell(ws, r, cols.methods);
        if (!isBlankOrPlaceholder(methods)) return methods;
        return isBlankOrPlaceholder(description) ? null : description;
      })(),
    });
  }
  return rows;
}

function yearFromCell(value: unknown): number | null {
  const n = parseNumericCell(value);
  if (n != null && n >= 1990 && n <= 2100) return Math.trunc(n);
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.getFullYear();
  }
  const text = cellText(value);
  const match = text.match(/\b((?:19|20)\d{2})\b/);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1990 && year <= 2100 ? year : null;
}

function inventoryYearFromOverview(ws: Excel.Worksheet | undefined): number | null {
  if (!ws) return null;
  const scanTo = Math.min(20, ws.rowCount || 20);
  for (let r = 1; r <= scanTo; r++) {
    const row = ws.getRow(r);
    let sawLabel = false;
    const values: unknown[] = [];
    row.eachCell({ includeEmpty: false }, (cell) => {
      const text = cellText(cell.value);
      if (/inventory year/i.test(text)) sawLabel = true;
      values.push(cell.value);
    });
    if (!sawLabel) continue;
    for (const value of values) {
      const year = yearFromCell(value);
      if (year != null) return year;
    }
  }
  return null;
}

function overviewSheet(
  workbook: Excel.Workbook,
  sourceSheetNames: string[],
): Excel.Worksheet | undefined {
  const preferred =
    sourceSheetNames.find((n) => /^results_overview$/i.test(n)) ??
    sourceSheetNames.find((n) => /^table\s+b\./i.test(n.trim())) ??
    sourceSheetNames.find((n) => /^table\s+a\./i.test(n.trim()));
  if (preferred) {
    return workbook.worksheets.find((s) => s.name === preferred);
  }
  return workbook.worksheets.find(
    (s) => /^results_overview$/i.test(s.name) || isC40TableSheet(s.name),
  );
}

export const CIRIS_LEGACY_MAPPING_FIELDS = [
  { key: "gpcRefNo", columnName: "GPC ref No.", label: "GPC Reference Number" },
  { key: "sector", columnName: "Sector", label: "Sector" },
  { key: "subsector", columnName: "Sub-category", label: "Subsector" },
  { key: "scope", columnName: "Scope", label: "Scope" },
  { key: "activityType", columnName: "Activity", label: "Activity Type / Fuel Type" },
  {
    key: "category",
    columnName: "Description",
    label: "GHG Emissions Source Description",
  },
  { key: "activityAmount", columnName: "Amount", label: "Activity Amount" },
  { key: "activityUnit", columnName: "Unit", label: "Activity Unit" },
  { key: "totalCO2e", columnName: "GHGs Total tCO2e", label: "Total CO2e" },
  { key: "co2", columnName: "CO2", label: "CO2" },
  { key: "ch4", columnName: "CH4", label: "CH4" },
  { key: "n2o", columnName: "N2O", label: "N2O" },
  { key: "notationKey", columnName: "Notation keys", label: "Notation Key" },
  { key: "emissionFactorDescription", columnName: "Emission factor", label: "Emission Factor Description" },
  { key: "emissionFactorUnit", columnName: "EF Units", label: "Emission Factor - Unit" },
  { key: "emissionFactorCO2", columnName: "EF CO2", label: "Emission Factor - CO2" },
  { key: "emissionFactorCH4", columnName: "EF CH4", label: "Emission Factor - CH4" },
  { key: "emissionFactorN2O", columnName: "EF N2O", label: "Emission Factor - N2O" },
  { key: "emissionFactorSource", columnName: "EF Source", label: "Emission Factor Source" },
  { key: "activityDataSource", columnName: "Source", label: "Activity Data Source" },
  { key: "activityDataQuality", columnName: "AD", label: "Activity Data Quality" },
] as const;

export type CirisLegacyMappingColumn = {
  columnName: string;
  interpretedAs: string;
  status: "detected";
  exampleValue: string | null;
};

function exampleFromRow(
  row: ExtractedRow | undefined,
  key: (typeof CIRIS_LEGACY_MAPPING_FIELDS)[number]["key"],
): string | null {
  if (!row) return null;
  const value = row[key];
  if (value == null || value === "") return null;
  return String(value);
}

/** eCRF-style mapping rows. Each field samples the first row that has it. */
export function cirisLegacyColumnMappings(
  rows: ExtractedRow[],
): CirisLegacyMappingColumn[] {
  return CIRIS_LEGACY_MAPPING_FIELDS.map((field) => {
    const sample = rows.find((row) => exampleFromRow(row, field.key) != null);
    return {
      columnName: field.columnName,
      interpretedAs: field.label,
      status: "detected" as const,
      exampleValue: exampleFromRow(sample, field.key),
    };
  });
}

/**
 * CIRIS (every version) and C40 reporting-tool Path A: activity rows are read
 * from the I–VI sector tabs, not from eCRF_3. Results_Overview / Table B are totals checks.
 */
export default class CirisLegacyImportService {
  public static async extractRows(buffer: Buffer): Promise<{
    rows: ExtractedRow[];
    warnings: string[];
    sourceSheetNames: string[];
  }> {
    const sourceSheetNames = await listSpreadsheetSheetNames(buffer);
    const warnings: string[] = [];
    const isC40 = isC40ReportingToolWorkbook(sourceSheetNames);
    if (!cirisHasLegacySectorSheets(sourceSheetNames) && !isC40) {
      return {
        rows: [],
        warnings: ["No CIRIS or C40 reporting-tool sector tabs in this workbook"],
        sourceSheetNames,
      };
    }
    const sectorNames = cirisLegacySectorSheetNames(sourceSheetNames);
    const overviewName =
      sourceSheetNames.find((n) => /^results_overview$/i.test(n)) ??
      sourceSheetNames.find((n) => /^table\s+b\./i.test(n.trim())) ??
      sourceSheetNames.find((n) => /^table\s+a\./i.test(n.trim()));
    const keep = overviewName ? [...sectorNames, overviewName] : sectorNames;
    const slim = await filterSpreadsheetToSheets(buffer, keep);
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(
      slim as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const year = inventoryYearFromOverview(
      overviewSheet(workbook, sourceSheetNames),
    );
    const rows: ExtractedRow[] = [];
    const sectorSheets = workbook.worksheets.filter((s) =>
      sectorNames.includes(s.name),
    );
    // Decided for the whole workbook: a tab where nothing is counted has no
    // calculated values of its own, and its typed numbers must stay out too.
    const calculatedOnly = sectorSheets.some((ws) =>
      hasCalculatedResults(ws, isC40),
    );
    for (const ws of sectorSheets) {
      rows.push(...extractSheet(ws, year, { isC40, calculatedOnly, warnings }));
    }
    if (rows.length === 0) {
      warnings.push(
        isC40
          ? "C40 reporting-tool sector tabs had no activity or notation rows"
          : "CIRIS sector tabs had no activity or notation rows",
      );
    }
    return { rows, warnings, sourceSheetNames };
  }

  public static async process(buffer: Buffer): Promise<ECRFImportResult> {
    const extracted = await this.extractRows(buffer);
    if (extracted.rows.length === 0) {
      return {
        rows: [],
        errors: extracted.warnings,
        warnings: extracted.warnings,
        rowCount: 0,
        validRowCount: 0,
        rowsSkippedEmptyEmissions: 0,
      };
    }
    const importResult = await ECRFImportService.fromExtractedRows(extracted.rows);
    return {
      ...importResult,
      warnings: [...extracted.warnings, ...importResult.warnings],
    };
  }
}
