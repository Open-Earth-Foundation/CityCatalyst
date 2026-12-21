import ECRFImportService, {
  type ECRFImportResult,
} from "@/backend/ECRFImportService";
import type { ParsedFileData, ParsedSheet } from "@/backend/FileParserService";
import type { ExtractedRow } from "@/backend/InventoryExtractionService";
import {
  builtRowToExtracted,
  niccdiesActivityWithoutResult,
  niccdiesFuelwoodOverlap,
  readNiccdiesWastewater,
  splitNiccdiesElecOther,
  splitNiccdiesMobile,
} from "@/backend/ingest/niccdies-calc";
import {
  isNiccdiesTemplateTotalLabel,
  isNiccdiesWastewaterOtherSourcesLabel,
  matchNiccdiesSummaryMapping,
  niccdiesScopeForRef,
  NICCDIES_NE_REFS,
  type NiccdiesMappingRow,
} from "@/backend/ingest/niccdies-mapping";
import {
  NICCDIES_GENERAL_INFO_SHEET,
  NICCDIES_SUMMARY_SHEET,
} from "@/backend/ingest/niccdies-workbook";
import {
  NICCDIES_FIELD_OVERRIDE_PREFIX,
  NICCDIES_STRUCTURE_FIELDS,
  niccdiesEffectiveFieldMap,
  type NiccdiesInventoryTargetKey,
  type NiccdiesStructureFieldId,
} from "@/util/GHGI/niccdies-field-map";

export type NiccdiesCityContext = {
  communityName?: string;
  inventoryYear?: number;
  landAreaKm2?: number;
};

export type NiccdiesExtracted = {
  rows: ExtractedRow[];
  warnings: string[];
  cityContext: NiccdiesCityContext;
  summaryTotalTonnes: number | undefined;
};

export type NiccdiesMappingPreviewRow = {
  rowKey: string;
  mappingId: string | null;
  sourceLabel: string;
  value: number;
  gpcRef: string | null;
  gpcScope: number | null;
  year: number | null;
  flow: "emission" | "removal";
};

export function niccdiesRowKey(
  sourceRowNumber: number | null | undefined,
  source = "summary",
): string {
  return `${source}:${sourceRowNumber ?? "unknown"}`;
}

export function niccdiesMappingPreview(
  rows: ExtractedRow[],
): NiccdiesMappingPreviewRow[] {
  return rows
    .filter((row) => !row.notationKey && row.totalCO2e != null)
    .map((row) => ({
      rowKey: niccdiesRowKey(row.sourceRowNumber, row.source ?? "summary"),
      mappingId:
        typeof row.subsector === "string" && /^M\d+$/i.test(row.subsector)
          ? row.subsector
          : null,
      sourceLabel: row.category || row.sector || "Unnamed source",
      value: row.totalCO2e as number,
      gpcRef: row.gpcRefNo?.trim() || null,
      gpcScope: row.scope ? Number(row.scope) || null : null,
      year: row.year,
      flow:
        row.subsector === "M31" || row.subsector === "M32"
          ? "removal"
          : "emission",
    }));
}

function applyNiccdiesRefOverrides(
  rows: ExtractedRow[],
  refOverrides?: Record<string, string>,
): ExtractedRow[] {
  if (!refOverrides || Object.keys(refOverrides).length === 0) return rows;
  return rows.map((row) => {
    if (row.notationKey) return row;
    const next =
      refOverrides[
        niccdiesRowKey(row.sourceRowNumber, row.source ?? "summary")
      ]?.trim();
    if (!next) return row;
    const scope = niccdiesScopeForRef(next);
    return {
      ...row,
      gpcRefNo: next,
      scope: scope != null ? String(scope) : row.scope,
      refSource: "inferred",
    };
  });
}

function fieldSourceValue(
  row: ExtractedRow,
  fieldId: NiccdiesStructureFieldId,
): string | number | null {
  if (fieldId === "summaryLabel") return row.category;
  if (fieldId === "summaryValue") return row.totalCO2e;
  if (fieldId === "gpcRef") return row.gpcRefNo ?? null;
  if (fieldId === "scope") return row.scope ?? null;
  if (fieldId === "mappingId") return row.subsector ?? row.activityType ?? null;
  if (fieldId === "year") return row.year;
  return null;
}

function assignInventoryTarget(
  row: ExtractedRow,
  target: NiccdiesInventoryTargetKey,
  value: string | number | null,
): void {
  const asNumber = (): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value.replace(/,/g, "").trim());
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  };
  const asString = (): string | null => {
    if (value == null) return null;
    const text = String(value).trim();
    return text || null;
  };

  if (
    target === "totalCO2e" ||
    target === "activityAmount" ||
    target === "co2" ||
    target === "ch4" ||
    target === "n2o"
  ) {
    row[target] = asNumber();
    return;
  }
  if (target === "year") {
    const year = asNumber();
    row.year = year != null && year >= 1900 && year <= 2100 ? year : row.year;
    return;
  }
  if (target === "gpcRefNo") {
    row.gpcRefNo = asString();
    return;
  }
  if (target === "scope") {
    row.scope = asString();
    return;
  }
  if (target === "activityType") {
    row.activityType = asString();
    return;
  }
  if (target === "activityUnit") {
    row.activityUnit = asString();
    return;
  }
  if (target === "methodology") {
    row.methodology = asString();
    return;
  }
  if (target === "activityDataSource") {
    row.activityDataSource = asString();
    return;
  }
  if (target === "sector") {
    row.sector = asString();
    return;
  }
  if (target === "subsector") {
    row.subsector = asString();
    return;
  }
  if (target === "notationKey") {
    row.notationKey = asString();
  }
}

function clearInventoryTarget(
  row: ExtractedRow,
  target: NiccdiesInventoryTargetKey,
): void {
  if (target === "year") {
    row.year = null;
    return;
  }
  if (
    target === "totalCO2e" ||
    target === "activityAmount" ||
    target === "co2" ||
    target === "ch4" ||
    target === "n2o"
  ) {
    row[target] = null;
    return;
  }
  assignInventoryTarget(row, target, null);
}

export function applyNiccdiesStructureFieldOverrides(
  rows: ExtractedRow[],
  overrides?: Record<string, string>,
): ExtractedRow[] {
  const hasFieldOverride = Object.keys(overrides ?? {}).some((key) =>
    key.startsWith(NICCDIES_FIELD_OVERRIDE_PREFIX),
  );
  if (!hasFieldOverride) return rows;

  const map = niccdiesEffectiveFieldMap(overrides);
  const usedTargets = new Set(
    Object.values(map).filter((target): target is string => Boolean(target)),
  );

  return rows.map((row) => {
    if (row.notationKey && row.totalCO2e == null) return row;
    const next: ExtractedRow = { ...row };
    const sources = {} as Record<
      NiccdiesStructureFieldId,
      string | number | null
    >;
    for (const field of NICCDIES_STRUCTURE_FIELDS) {
      sources[field.id] = fieldSourceValue(row, field.id);
    }
    for (const field of NICCDIES_STRUCTURE_FIELDS) {
      if (field.defaultMap && !usedTargets.has(field.defaultMap)) {
        clearInventoryTarget(next, field.defaultMap);
      }
    }
    for (const field of NICCDIES_STRUCTURE_FIELDS) {
      const target = map[field.id];
      if (!target) continue;
      assignInventoryTarget(
        next,
        target as NiccdiesInventoryTargetKey,
        sources[field.id],
      );
    }
    return next;
  });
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

/** R01: Summary-Overall label in column D, value in column E. */
function summaryPairs(
  sheet: ParsedSheet,
): Array<{ label: string; value: number; sourceRowNumber: number }> {
  const out: Array<{ label: string; value: number; sourceRowNumber: number }> =
    [];
  sheet.rows.forEach((row, index) => {
    const labelKey = columnKey(row, 4);
    const valueKey = columnKey(row, 5);
    const label = String(row[labelKey] ?? "").trim();
    const value = numericCell(row[valueKey]);
    if (!label || value == null) return;
    out.push({
      label,
      value,
      sourceRowNumber: sheet.rowNumbers?.[index] ?? index + 1,
    });
  });
  return out;
}

function inventoryYearFromCell(
  value: string | number | null | undefined,
): number | undefined {
  if (typeof value === "number" && value >= 1900 && value <= 2100) {
    return Math.trunc(value);
  }
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const iso = Date.parse(text);
  if (Number.isFinite(iso) && /\d{4}/.test(text) && /-|t|\/|,/i.test(text)) {
    const year = new Date(iso).getUTCFullYear();
    if (year >= 1900 && year <= 2100) return year;
  }
  const match = text.match(/\b((?:19|20)\d{2})\b/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1900 && year <= 2100 ? year : undefined;
}

function extractCityContext(
  sheet: ParsedSheet | undefined,
): NiccdiesCityContext {
  const context: NiccdiesCityContext = {};
  if (!sheet) return context;
  for (const row of sheet.rows) {
    const values = Object.values(row);
    const texts = values
      .filter((cell) => typeof cell === "string" && cell.trim())
      .map((cell) => String(cell).toLowerCase());
    const blob = texts.join(" ");
    if (
      context.inventoryYear == null &&
      /ghg inventory year|inventory year|reporting year|year of inventory/.test(
        blob,
      ) &&
      !/reporting date|file date/.test(blob)
    ) {
      for (const cell of values) {
        const year = inventoryYearFromCell(cell as string | number | null);
        if (year != null) {
          context.inventoryYear = year;
          break;
        }
      }
    } else if (
      context.landAreaKm2 == null &&
      /land area|area \(km|area \(sq/.test(blob) &&
      !/urban/.test(blob)
    ) {
      const numbers = values
        .map((cell) => numericCell(cell as string | number | null))
        .filter((n): n is number => n != null);
      if (numbers[0] != null) context.landAreaKm2 = numbers[0];
    } else if (
      !context.communityName &&
      /name of community|community name|lgu name|city name|name of (the )?lgu|name of city/.test(
        blob,
      )
    ) {
      const name = values.find(
        (cell) =>
          typeof cell === "string" &&
          cell.trim().length > 2 &&
          !/name of community|community name|lgu name|city name/i.test(cell),
      );
      if (typeof name === "string") context.communityName = name.trim();
    }
  }
  return context;
}

function toExtracted(
  mapping: NiccdiesMappingRow,
  value: number,
  label: string,
  sourceRowNumber: number,
  year: number | null,
  extra?: { reviewFlag?: string; basis?: string },
): ExtractedRow {
  // R11: removals stay a positive magnitude and are not netted into emissions.
  const removal = mapping.flow === "removal";
  return {
    year,
    sector: mapping.category,
    subsector: mapping.id,
    category: label,
    scope: String(mapping.gpcScope),
    totalCO2e: removal ? Math.abs(value) : value,
    omitFromTotal: removal || mapping.excludedFromTotals || undefined,
    gpcRefNo: mapping.gpcRef,
    refSource: "inferred",
    activityType: extra?.basis ?? mapping.id,
    activityDataSource: label,
    activityClass: null,
    sourceRowNumber,
    source: "summary",
    methodology: extra?.reviewFlag
      ? `${mapping.id};${extra.reviewFlag}`
      : mapping.id,
  };
}

/**
 * Map a NICCDIES workbook to GPC.
 * Population is not read from General Info (inventory population step only).
 * Mobile, Elec-Other and wastewater rows that share a summary label are
 * split from their calc tabs (R02, R06, value_map priority).
 */
export function extractNiccdiesInventory(
  parsed: ParsedFileData,
): NiccdiesExtracted {
  const warnings: string[] = [];
  const summary = sheetByName(parsed.sheets, NICCDIES_SUMMARY_SHEET);
  const general = sheetByName(parsed.sheets, NICCDIES_GENERAL_INFO_SHEET);
  const cityContext = extractCityContext(general);
  const year = cityContext.inventoryYear ?? null;
  const rows: ExtractedRow[] = [];
  const produced = new Set<string>();

  if (!summary) {
    warnings.push("niccdies-warning-missing-summary");
    return { rows, warnings, cityContext, summaryTotalTonnes: undefined };
  }

  const fod: ExtractedRow[] = [];
  const icleiInside: ExtractedRow[] = [];
  let wastewaterOwn: ExtractedRow | undefined;
  let mobileSummary: ExtractedRow | undefined;
  let elecOtherSummary: ExtractedRow | undefined;
  let mobileSummaryTonnes: number | undefined;
  let elecOtherSummaryTonnes: number | undefined;
  let wastewaterEcho: number | undefined;
  let forestryTonnes: number | undefined;
  let industrialTonnes: number | undefined;
  let summaryTotal: number | undefined;

  for (const pair of summaryPairs(summary)) {
    if (isNiccdiesTemplateTotalLabel(pair.label)) {
      if (/^total emissions$/i.test(pair.label.replace(/\s+/g, " ").trim())) {
        summaryTotal = pair.value;
      }
      continue;
    }
    // Scope 3 wastewater is applied from its calc tab (R02), not this echo.
    if (isNiccdiesWastewaterOtherSourcesLabel(pair.label)) {
      wastewaterEcho = pair.value;
      continue;
    }
    const mapping = matchNiccdiesSummaryMapping(pair.label);
    if (!mapping) {
      rows.push({
        year,
        sector: pair.label,
        subsector: null,
        category: pair.label,
        scope: null,
        totalCO2e: pair.value,
        gpcRefNo: null,
        refSource: null,
        activityClass: null,
        sourceRowNumber: pair.sourceRowNumber,
        source: "summary",
        methodology: "review_flag=unmapped",
      });
      warnings.push(`niccdies-warning-unmapped-row:${pair.label}`);
      continue;
    }
    if (mapping.id === "M28") forestryTonnes = pair.value;
    if (mapping.id === "M27") industrialTonnes = pair.value;
    const extra =
      mapping.id === "M04"
        ? { basis: "fuel_sales" }
        : mapping.id === "M12"
          ? { reviewFlag: "unclassified_electricity" }
          : mapping.id === "M23"
            ? { reviewFlag: "CO2_only" }
            : undefined;
    const row = toExtracted(
      mapping,
      pair.value,
      pair.label,
      pair.sourceRowNumber,
      year,
      extra,
    );
    produced.add(mapping.gpcRef);
    if (mapping.id === "M18") fod.push(row);
    else if (mapping.id === "M19") icleiInside.push(row);
    else if (mapping.id === "M24") wastewaterOwn = row;
    else if (mapping.id === "M04") {
      mobileSummary = row;
      mobileSummaryTonnes = pair.value;
    } else if (mapping.id === "M12") {
      elecOtherSummary = row;
      elecOtherSummaryTonnes = pair.value;
    } else rows.push(row);
  }

  // R03/R04: FOD vs ICLEI landfill — one disposal method per record.
  const fodValue = fod.reduce((sum, row) => sum + (row.totalCO2e ?? 0), 0);
  const icleiValue = icleiInside.reduce(
    (sum, row) => sum + (row.totalCO2e ?? 0),
    0,
  );
  if (fodValue > 0 && icleiValue > 0) {
    warnings.push("niccdies-warning-fod-iclei-keep-fod");
    rows.push(...fod);
  } else if (fodValue > 0) {
    rows.push(...fod);
  } else {
    if (fod.length > 0 && icleiValue > 0) {
      warnings.push("niccdies-warning-fod-zero-use-iclei");
    }
    rows.push(...icleiInside);
    if (fodValue <= 0 && icleiValue <= 0) rows.push(...fod);
  }

  if (wastewaterOwn) rows.push(wastewaterOwn);

  const mobileParts = splitNiccdiesMobile(parsed.sheets, mobileSummaryTonnes);
  if (mobileParts.length > 0) {
    for (const part of mobileParts) {
      rows.push(builtRowToExtracted(part, year));
      produced.add(part.mapping.gpcRef);
    }
  } else if (mobileSummary) {
    rows.push(mobileSummary);
  }

  const elecParts = splitNiccdiesElecOther(
    parsed.sheets,
    elecOtherSummaryTonnes,
  );
  if (elecParts.length > 0) {
    for (const part of elecParts) {
      rows.push(builtRowToExtracted(part, year));
      produced.add(part.mapping.gpcRef);
    }
  } else if (elecOtherSummary) {
    rows.push(elecOtherSummary);
  }

  const wastewater = readNiccdiesWastewater(parsed.sheets, wastewaterEcho);
  warnings.push(...wastewater.warnings);
  for (const part of wastewater.rows) {
    rows.push(builtRowToExtracted(part, year));
    produced.add(part.mapping.gpcRef);
  }

  if (niccdiesFuelwoodOverlap(parsed.sheets, forestryTonnes)) {
    warnings.push("niccdies-warning-fuelwood-overlap");
  }
  warnings.push(
    ...niccdiesActivityWithoutResult(
      parsed.sheets,
      forestryTonnes,
      industrialTonnes,
    ),
  );

  for (const ref of NICCDIES_NE_REFS) {
    if (produced.has(ref)) continue;
    rows.push({
      year,
      sector: null,
      subsector: null,
      category: null,
      scope: null,
      totalCO2e: null,
      gpcRefNo: ref,
      notationKey: "NE",
      refSource: "inferred",
      activityClass: null,
    });
  }

  const hasReview = rows.some(
    (row) =>
      !row.gpcRefNo ||
      (typeof row.methodology === "string" &&
        /unmapped|unclassified|possible_double_count/.test(row.methodology)),
  );
  if (hasReview) {
    warnings.push("niccdies-warning-needs-review");
  }

  return {
    rows,
    warnings,
    cityContext,
    summaryTotalTonnes: summaryTotal,
  };
}

export default class NiccdiesImportService {
  static async process(
    parsed: ParsedFileData,
    refOverrides?: Record<string, string>,
  ): Promise<ECRFImportResult> {
    const extracted = extractNiccdiesInventory(parsed);
    const rows = applyNiccdiesStructureFieldOverrides(
      applyNiccdiesRefOverrides(extracted.rows, refOverrides),
      refOverrides,
    );
    const result = await ECRFImportService.fromExtractedRows(rows);
    result.warnings = [...extracted.warnings, ...result.warnings];
    result.inferredYearFromFile =
      extracted.cityContext.inventoryYear ?? result.inferredYearFromFile;
    result.requiresReferenceReview = rows.some(
      (row) =>
        !row.gpcRefNo ||
        (typeof row.methodology === "string" &&
          /unmapped|unclassified|possible_double_count/.test(row.methodology)),
    );
    return result;
  }
}
