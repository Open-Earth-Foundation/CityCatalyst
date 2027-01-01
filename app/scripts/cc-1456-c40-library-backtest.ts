/**
 * CC-1456: re-score the C40 historical library through Path A (no DS write)
 * against Export_GHG Data.xlsx. Same rules as CC-1434, plus recall / precision / F1
 * and BASIC+; completeness uses rows that actually had the field in the file.
 *
 * Output stays in the shared folder (not git):
 *   %USERPROFILE%\Downloads\cc-1456-backtest\
 *
 *   npx tsx scripts/cc-1456-c40-library-backtest.ts
 *   npx tsx scripts/cc-1456-c40-library-backtest.ts --limit 8
 *   npx tsx scripts/cc-1456-c40-library-backtest.ts --from-json
 *   npx tsx scripts/cc-1456-c40-library-backtest.ts --resume
 *   npx tsx scripts/cc-1456-c40-library-backtest.ts --resume --retry "Tokyo,Mumbai"
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import env from "@next/env";
import Excel from "exceljs";
import { db } from "@/models";
import { isC40ReportingToolWorkbook } from "@/backend/c40-workbook";
import {
  cirisHasLegacySectorSheets,
  isCirisSheetList,
  listSpreadsheetSheetNames,
} from "@/backend/ciris-workbook";
import { isNiccdiesSheetList } from "@/backend/ingest/niccdies-workbook";
import FileValidatorService from "@/backend/FileValidatorService";
import CirisLegacyImportService from "@/backend/ingest/CirisLegacyImportService";
import {
  buildBulkInventoryImportResult,
  classifyBulkInventoryFile,
  fileTypeOf,
  type BulkInventoryAcceptedKind,
} from "@/backend/InventoryFileAutoImportService";
import type { ECRFRowData } from "@/backend/ECRFImportService";
import type { ExtractedRow } from "@/backend/InventoryExtractionService";
import { resolveImportedTotalCO2e } from "@/backend/InventoryImportService";
import { INVENTORY_IMPORT_MAX_FILE_SIZE_BYTES } from "@/backend/inventory-import-file-limits";
import { hasSignedNumericValue } from "@/util/parse-numeric-cell";
import { toShort } from "@/util/notation-keys";
import { isOmittedGPCReference } from "@/util/GHGI/reported-totals";

const HOME = process.env.USERPROFILE ?? process.env.HOME ?? "";
const DROP = path.join(
  HOME,
  "Downloads",
  "drive-download-20261217T100454Z-1-001",
);
const MANIFEST = path.join(HOME, "Downloads", "cc-1434-backtest", "files.csv");
const EXPORT_XLSX = path.join(DROP, "Export_GHG Data.xlsx");
const OUT_DIR = path.join(HOME, "Downloads", "cc-1456-backtest");
const FILE_TIMEOUT_MS = 120_000;
const VALUE_TOL = 0.01;

const BASELINE = {
  opened: 425,
  imported: 138,
  coverageOpened: 0.325,
  refsWithin: 2778,
  refsCompared: 3123,
  valueAcc: 0.89,
  notationMatched: 3954,
  notationCompared: 4175,
  notationAcc: 0.947,
  basicWithin: 94,
  basicCompared: 125,
};

type Cause =
  | ""
  | "missing_file"
  | "format_not_supported"
  | "parse_error"
  | "too_large"
  | "multi_city"
  | "empty_file"
  | "no_emissions"
  | "timeout";

interface ManifestRow {
  file: string;
  city: string;
  year: string;
  format: string;
  finalStatus: string;
  confidential: boolean;
}

interface ExportCell {
  kind: "number" | "notation" | "empty";
  value: number | null;
  notation: string | null;
}

export interface ExportYear {
  city: string;
  year: number;
  cells: Map<string, ExportCell>;
  basic: number | null;
  basicPlus: number | null;
}

interface FileScore {
  file: string;
  city: string;
  year: string;
  format: string;
  confidential: boolean;
  result: "imported" | "rejected" | "error" | "missing";
  detectedType: string;
  cause: Cause | "total_definition" | "mapping_error" | "";
  sheet: string;
  dataRows: number;
  activityPct: number | null;
  unitPct: number | null;
  gasPct: number | null;
  factorPct: number | null;
  sourcePct: number | null;
  qualityPct: number | null;
  exportFound: boolean;
  refsCompared: number;
  refsWithin1Pct: number;
  notationCompared: number;
  notationMatched: number;
  recall: number | null;
  precision: number | null;
  f1: number | null;
  basicImport: number | null;
  basicExport: number | null;
  basicWithin1Pct: boolean | null;
  basicPlusImport: number | null;
  basicPlusExport: number | null;
  basicPlusWithin1Pct: boolean | null;
  basicGapRefs: string;
  /** Why BASIC misses the export; empty when it does not. */
  basicMissReason?: string;
  message: string;
  ms: number;
}

/** BASIC misses caused by data missing from the file, traced by hand. */
const INCOMPLETE_FILES: Array<[RegExp, string]> = [
  [
    /^Boston_2023_inventory_CIRIS-2\.5/,
    "Import is incomplete: the file has no `I - Stationary` tab",
  ],
];

export function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return undefined;
}

export function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

/** Headline metrics: CIRIS 0.9–2.6 and C40 only. Skip unknown CIRIS / other formats. */
function isInScopeFormat(format: string): boolean {
  if (format === "C40-reporting-tool") return true;
  return /^CIRIS-(0\.9|1\.9|2\.[0-6])$/.test(format);
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
        continue;
      }
      q = !q;
      continue;
    }
    if (ch === "," && !q) {
      cols.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  cols.push(cur);
  return cols;
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    return Object.fromEntries(header.map((h, i) => [h, cols[i] ?? ""]));
  });
}

export function csvEscape(value: unknown): string {
  const s = value == null ? "" : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Export year for a manifest label. The export files a reporting year that spans
 * two calendar years ("2019-2020") under the first one; longer ranges
 * ("2019-2022") are filed under the last.
 */
export function yearFromLabel(label: string): number | null {
  const years = [...label.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) =>
    Number(m[1]),
  );
  if (years.length === 0) return null;
  const first = years[0]!;
  const last = years[years.length - 1]!;
  return last === first + 1 ? first : last;
}

function normCity(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function exportKey(city: string, year: number): string {
  return `${normCity(city)}|${year}`;
}

export function isNotationToken(text: string): string | null {
  const t = text.trim().toUpperCase();
  if (/^(NE|NO|IE|NA|C|X)$/.test(t)) return t;
  return null;
}

function parseExportCell(value: unknown): ExportCell {
  if (value == null || value === "") return { kind: "empty", value: null, notation: null };
  if (typeof value === "object" && value !== null && "result" in value) {
    return parseExportCell((value as { result: unknown }).result);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return { kind: "number", value, notation: null };
  }
  const text = String(value).trim();
  const notation = isNotationToken(text);
  if (notation) return { kind: "notation", value: null, notation };
  const n = Number(text.replace(/,/g, ""));
  if (Number.isFinite(n)) return { kind: "number", value: n, notation: null };
  return { kind: "empty", value: null, notation: null };
}

export function withinTol(actual: number, expected: number): boolean {
  const denom = Math.max(Math.abs(actual), Math.abs(expected));
  if (denom === 0) return true;
  return Math.abs(actual - expected) / denom <= VALUE_TOL;
}

export function isBasicRef(ref: string): boolean {
  return /^(I|II|III)\.\d+\.[12]$/i.test(ref);
}

export function gpcNorm(ref: string): string {
  return ref.trim().toUpperCase().replace(/\s/g, "");
}

function importNotationShort(row: ECRFRowData): string | null {
  if (!row.notationKey) return null;
  const short = toShort(row.notationKey);
  return short ?? row.notationKey.toUpperCase();
}

export function aggregateImport(rows: ECRFRowData[]): Map<
  string,
  { value: number; notation: string | null }
> {
  const map = new Map<string, { value: number; notation: string | null }>();
  for (const row of rows) {
    if (!row.gpcRefNo || row.errors?.length) continue;
    const ref = gpcNorm(row.gpcRefNo);
    if (!/^(I|II|III|IV|V|VI)/.test(ref)) continue;
    const prev = map.get(ref) ?? { value: 0, notation: null };
    // Same rule as the real import: the gases stand in for a blank total.
    const total = resolveImportedTotalCO2e(row);
    if (hasSignedNumericValue(total)) prev.value += total!;
    const n = importNotationShort(row);
    if (n && !prev.notation) prev.notation = n;
    map.set(ref, prev);
  }
  return map;
}

function pct(kept: number, had: number): number | null {
  if (had === 0) return null;
  return Math.round((1000 * kept) / had) / 10;
}

export function completenessFromExtract(
  extracted: ExtractedRow[],
  imported: ECRFRowData[],
): {
  activityPct: number | null;
  unitPct: number | null;
  gasPct: number | null;
  factorPct: number | null;
  sourcePct: number | null;
  qualityPct: number | null;
} {
  const importedByRow = new Map<string, ECRFRowData[]>();
  for (const row of imported) {
    const key = `${row.gpcRefNo}|${row.sourceRowNumber ?? row.rowIndex}`;
    const list = importedByRow.get(key) ?? [];
    list.push(row);
    importedByRow.set(key, list);
  }
  const findMatch = (ex: ExtractedRow): ECRFRowData | undefined => {
    const key = `${ex.gpcRefNo}|${ex.sourceRowNumber ?? ""}`;
    const hit = importedByRow.get(key)?.[0];
    if (hit) return hit;
    return imported.find((r) => r.gpcRefNo === ex.gpcRefNo);
  };
  const fields = {
    activity: { had: 0, kept: 0 },
    unit: { had: 0, kept: 0 },
    gas: { had: 0, kept: 0 },
    factor: { had: 0, kept: 0 },
    source: { had: 0, kept: 0 },
    quality: { had: 0, kept: 0 },
  };
  for (const ex of extracted) {
    if (!ex.gpcRefNo) continue;
    const imp = findMatch(ex);
    if (ex.activityAmount != null && ex.activityAmount !== 0) {
      fields.activity.had++;
      if (imp && hasSignedNumericValue(imp.activityAmount)) fields.activity.kept++;
    }
    if (ex.activityUnit) {
      fields.unit.had++;
      if (imp?.activityUnit) fields.unit.kept++;
    }
    if (
      hasSignedNumericValue(ex.co2) ||
      hasSignedNumericValue(ex.ch4) ||
      hasSignedNumericValue(ex.n2o)
    ) {
      fields.gas.had++;
      if (
        imp &&
        (hasSignedNumericValue(imp.co2) ||
          hasSignedNumericValue(imp.ch4) ||
          hasSignedNumericValue(imp.n2o))
      ) {
        fields.gas.kept++;
      }
    }
    if (
      ex.emissionFactorDescription ||
      hasSignedNumericValue(ex.emissionFactorCO2) ||
      hasSignedNumericValue(ex.emissionFactorCH4) ||
      hasSignedNumericValue(ex.emissionFactorN2O)
    ) {
      fields.factor.had++;
      if (
        imp &&
        (imp.emissionFactorDescription ||
          hasSignedNumericValue(imp.emissionFactorCO2) ||
          hasSignedNumericValue(imp.emissionFactorCH4) ||
          hasSignedNumericValue(imp.emissionFactorN2O))
      ) {
        fields.factor.kept++;
      }
    }
    if (ex.activityDataSource) {
      fields.source.had++;
      if (imp?.activityDataSource) fields.source.kept++;
    }
    if (ex.activityDataQuality) {
      fields.quality.had++;
      if (imp?.activityDataQuality) fields.quality.kept++;
    }
  }
  return {
    activityPct: pct(fields.activity.kept, fields.activity.had),
    unitPct: pct(fields.unit.kept, fields.unit.had),
    gasPct: pct(fields.gas.kept, fields.gas.had),
    factorPct: pct(fields.factor.kept, fields.factor.had),
    sourcePct: pct(fields.source.kept, fields.source.had),
    qualityPct: pct(fields.quality.kept, fields.quality.had),
  };
}

export async function loadExport(): Promise<Map<string, ExportYear>> {
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(EXPORT_XLSX);
  const ws = wb.worksheets[0]!;
  const header = ws.getRow(3);
  const refCols: Array<{ col: number; ref: string }> = [];
  let basicCol = 0;
  let basicPlusCol = 0;
  header.eachCell({ includeEmpty: false }, (cell, col) => {
    const t = String(cell.value ?? "").trim();
    if (/^(I|II|III|IV|V|VI)(\.|$)/i.test(t) && !/^credits/i.test(t)) {
      refCols.push({ col, ref: gpcNorm(t) });
    }
    if (t === "BASIC") basicCol = col;
    if (t === "BASIC+") basicPlusCol = col;
  });
  const map = new Map<string, ExportYear>();
  for (let r = 4; r <= (ws.rowCount || 4); r++) {
    const row = ws.getRow(r);
    const city = String(row.getCell(1).value ?? "").trim();
    const year = Number(row.getCell(4).value);
    if (!city || !Number.isFinite(year)) continue;
    const cells = new Map<string, ExportCell>();
    for (const { col, ref } of refCols) {
      cells.set(ref, parseExportCell(row.getCell(col).value));
    }
    const rec: ExportYear = {
      city,
      year,
      cells,
      basic: parseExportCell(row.getCell(basicCol).value).value,
      basicPlus: parseExportCell(row.getCell(basicPlusCol).value).value,
    };
    map.set(exportKey(city, year), rec);
    const cityYear = String(row.getCell(68).value ?? "").trim();
    if (cityYear) map.set(normCity(cityYear), rec);
  }
  return map;
}

async function indexDrop(): Promise<Map<string, string>> {
  const folders = [
    path.join(DROP, "GPC Compliant"),
    path.join(DROP, "GPC compliant but confidential (excl. China)"),
  ];
  const map = new Map<string, string>();
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    const names = await readdir(folder);
    for (const name of names) {
      map.set(name.toLowerCase(), path.join(folder, name));
    }
  }
  return map;
}

async function withTimeout<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function scoreOne(
  row: ManifestRow,
  drop: Map<string, string>,
  exports: Map<string, ExportYear>,
): Promise<FileScore> {
  const started = Date.now();
  const yearNum = yearFromLabel(row.year);
  const exp =
    (yearNum != null ? exports.get(exportKey(row.city, yearNum)) : undefined) ??
    exports.get(normCity(`${row.city}_${row.year}`));
  const base: FileScore = {
    file: row.file,
    city: row.city,
    year: row.year,
    format: row.format,
    confidential: row.confidential,
    result: "missing",
    detectedType: "",
    cause: "missing_file",
    sheet: "",
    dataRows: 0,
    activityPct: null,
    unitPct: null,
    gasPct: null,
    factorPct: null,
    sourcePct: null,
    qualityPct: null,
    exportFound: !!exp,
    refsCompared: 0,
    refsWithin1Pct: 0,
    notationCompared: 0,
    notationMatched: 0,
    recall: null,
    precision: null,
    f1: null,
    basicImport: null,
    basicExport: exp?.basic ?? null,
    basicWithin1Pct: null,
    basicPlusImport: null,
    basicPlusExport: exp?.basicPlus ?? null,
    basicPlusWithin1Pct: null,
    basicGapRefs: "",
    message: "",
    ms: 0,
  };
  if (!row.file || row.file.startsWith("(no new_name)")) {
    base.message = "Manifest row has no new_name";
    base.ms = Date.now() - started;
    return base;
  }
  const disk = drop.get(row.file.toLowerCase());
  if (!disk) {
    base.message = "new_name not in the drop";
    base.ms = Date.now() - started;
    return base;
  }
  if (!isInScopeFormat(row.format) || /other-format/i.test(row.format)) {
    base.result = "rejected";
    base.detectedType = "unknown";
    base.cause = "format_not_supported";
    base.message =
      "Out of report scope (not CIRIS 0.9–2.6 / C40); skip ExcelJS";
    base.ms = Date.now() - started;
    return base;
  }
  const ext = path.extname(row.file).toLowerCase();
  const fileType = fileTypeOf(row.file);
  if (fileType !== "xlsx") {
    base.result = "rejected";
    base.detectedType = fileType;
    base.cause = "format_not_supported";
    base.message = `unsupported container ${ext || fileType}`;
    base.ms = Date.now() - started;
    return base;
  }

  try {
    return await withTimeout(FILE_TIMEOUT_MS, async () => {
      const buffer = await readFile(disk);
      // ExcelJS can pin the event loop on huge unknown workbooks (Amsterdam
      // ~3.5M cells), so withTimeout never fires. Skip those before zip parse.
      if (
        /other-format/i.test(row.format) &&
        buffer.length > 8 * 1024 * 1024
      ) {
        base.result = "rejected";
        base.detectedType = "unknown";
        base.cause = "format_not_supported";
        base.message = "other-format over 8MB; skipped before ExcelJS";
        base.ms = Date.now() - started;
        return base;
      }
      const names = await listSpreadsheetSheetNames(buffer);
      const knownLayout =
        isC40ReportingToolWorkbook(names) ||
        cirisHasLegacySectorSheets(names) ||
        isCirisSheetList(names) ||
        isNiccdiesSheetList(names);
      if (!knownLayout && buffer.length > 8 * 1024 * 1024) {
        base.result = "rejected";
        base.detectedType = "unknown";
        base.cause = "format_not_supported";
        base.message = "Unknown layout; skipped full ExcelJS load (>8MB)";
        base.ms = Date.now() - started;
        return base;
      }
      const file = new File([new Uint8Array(buffer)], row.file, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      let classified: ReturnType<typeof classifyBulkInventoryFile>;
      let validation: Awaited<
        ReturnType<typeof FileValidatorService.validateFileStructure>
      >;
      if (isC40ReportingToolWorkbook(names)) {
        classified = {
          kind: "c40-reporting-tool",
          detectedType: "c40-reporting-tool",
        };
        validation = {
          isValid: true,
          errors: [],
          warnings: [],
          fileType: "xlsx",
          isC40ReportingTool: true,
        };
      } else if (cirisHasLegacySectorSheets(names)) {
        classified = {
          kind: "ciris-legacy",
          detectedType: "ciris_without_ecrf",
        };
        validation = {
          isValid: true,
          errors: [],
          warnings: [],
          fileType: "xlsx",
          isCIRISLegacy: true,
          cirisWithoutEcrf: true,
        };
      } else {
        validation = await FileValidatorService.validateFileStructure(file);
        if (
          validation.errors.some((e) => /too large/i.test(e)) &&
          buffer.length > INVENTORY_IMPORT_MAX_FILE_SIZE_BYTES
        ) {
          if (isCirisSheetList(names)) {
            validation = {
              ...validation,
              isValid: true,
              errors: [],
              isCIRIS: true,
            };
          } else {
            base.result = "rejected";
            base.cause = "too_large";
            base.detectedType = "too_large";
            base.message =
              "Over the 20MB Path A limit and not a known CIRIS/C40 layout";
            base.ms = Date.now() - started;
            return base;
          }
        }
        classified = classifyBulkInventoryFile(validation);
      }
      base.detectedType = classified.detectedType;
      base.sheet = validation.detectedColumns
        ? Object.keys(validation.detectedColumns)[0] ?? ""
        : "";
      if (classified.kind === "multi_city") {
        base.result = "rejected";
        base.cause = "multi_city";
        base.message = "multi_city";
        base.ms = Date.now() - started;
        return base;
      }
      if (classified.kind === "not_ecrf") {
        base.result = "rejected";
        base.cause = "format_not_supported";
        base.message =
          validation.errors.join("; ") || classified.detectedType || "unknown";
        base.ms = Date.now() - started;
        return base;
      }
      const importResult =
        classified.kind === "ciris-legacy" ||
        classified.kind === "c40-reporting-tool"
          ? await CirisLegacyImportService.process(buffer)
          : await buildBulkInventoryImportResult({
              kind: classified.kind as BulkInventoryAcceptedKind,
              buffer,
              fileType: "xlsx",
              validation,
              inventoryYear: yearNum,
            });
      const rows = importResult.rows;
      base.dataRows = importResult.validRowCount || rows.length;
      if (rows.length === 0) {
        base.result = "error";
        base.cause = "empty_file";
        base.message =
          importResult.errors.join("; ") ||
          importResult.warnings.join("; ") ||
          "No valid rows";
        base.ms = Date.now() - started;
        return base;
      }

      let extracted: ExtractedRow[] = [];
      if (
        classified.kind === "ciris-legacy" ||
        classified.kind === "c40-reporting-tool"
      ) {
        extracted = (await CirisLegacyImportService.extractRows(buffer)).rows;
      }
      // eCRF_3 files have no separate extract to compare with, so completeness
      // stays null (not measured) for them.
      if (extracted.length > 0) {
        Object.assign(base, completenessFromExtract(extracted, rows));
      }

      const imported = aggregateImport(
        rows.filter((r) => !r.errors?.length || hasSignedNumericValue(r.totalCO2e) || r.notationKey),
      );
      let basicImport = 0;
      let basicPlusImport = 0;
      for (const [ref, cell] of imported) {
        if (hasSignedNumericValue(cell.value) && !isOmittedGPCReference(ref)) {
          basicPlusImport += cell.value;
          if (isBasicRef(ref)) basicImport += cell.value;
        }
      }
      base.basicImport = basicImport;
      base.basicPlusImport = basicPlusImport;
      if (exp?.basic != null) {
        base.basicWithin1Pct = withinTol(basicImport, exp.basic);
      }
      if (exp?.basicPlus != null) {
        base.basicPlusWithin1Pct = withinTol(basicPlusImport, exp.basicPlus);
      }

      if (exp) {
        const exportRefs = [...exp.cells.keys()];
        const importedRefs = [...imported.keys()];
        const exportSet = new Set(exportRefs);
        const importSet = new Set(importedRefs);
        const exportHas = exportRefs.filter((ref) => {
          const c = exp.cells.get(ref)!;
          return c.kind !== "empty";
        });
        const hit = exportHas.filter((ref) => importSet.has(ref)).length;
        const extra = importedRefs.filter((ref) => !exportSet.has(ref)).length;
        const recall = exportHas.length ? hit / exportHas.length : null;
        const precision = importedRefs.length
          ? (importedRefs.length - extra) / importedRefs.length
          : null;
        base.recall = recall;
        base.precision = precision;
        if (recall != null && precision != null && recall + precision > 0) {
          base.f1 = (2 * recall * precision) / (recall + precision);
        }

        // `key` is set when the export has no number for a reference we import.
        const gaps: Array<{ ref: string; delta: number; key?: string }> = [];
        for (const [ref, imp] of imported) {
          const cell = exp.cells.get(ref);
          if (cell?.kind === "number" && cell.value != null) continue;
          if (!isBasicRef(ref) || isOmittedGPCReference(ref)) continue;
          gaps.push({ ref, delta: imp.value, key: cell?.notation ?? "blank" });
        }
        for (const ref of exportRefs) {
          const cell = exp.cells.get(ref)!;
          const imp = imported.get(ref);
          if (cell.kind === "number" && cell.value != null) {
            base.refsCompared++;
            const actual = imp?.value ?? 0;
            if (withinTol(actual, cell.value)) base.refsWithin1Pct++;
            if (isBasicRef(ref)) {
              gaps.push({ ref, delta: actual - cell.value });
            }
          } else if (cell.kind === "notation" && cell.notation) {
            base.notationCompared++;
            const sameKey =
              imp?.notation &&
              imp.notation.toUpperCase() === cell.notation.toUpperCase() &&
              !hasSignedNumericValue(imp.value);
            const emptyOk =
              (!imp || (!hasSignedNumericValue(imp.value) && !imp.notation)) &&
              (cell.notation === "NE" || cell.notation === "NO");
            if (sameKey || emptyOk) base.notationMatched++;
          }
        }
        if (base.basicWithin1Pct === false) {
          const real = gaps
            .filter((g) => Math.abs(g.delta) >= 1)
            .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
          base.basicGapRefs = real
            .slice(0, 8)
            .map(
              (g) =>
                `${g.ref}:${g.delta.toFixed(0)}${g.key ? ` (export: ${g.key})` : ""}`,
            )
            .join(";");
          const keyed = real
            .filter((g) => g.key)
            .reduce((sum, g) => sum + g.delta, 0);
          const differing = real.filter((g) => !g.key).length;
          base.basicMissReason =
            INCOMPLETE_FILES.find(([re]) => re.test(row.file))?.[1] ??
            (exp.basic === 0
              ? "Export BASIC total is 0"
              : keyed !== 0 && withinTol(basicImport - keyed, exp.basic!)
                ? "Export has a notation key where the file has a number"
                : `Export has different values (${differing} references)`);
        }
      }

      const valueAcc =
        base.refsCompared > 0 ? base.refsWithin1Pct / base.refsCompared : 1;
      // Clear the "missing_file" default: this file was found and imported.
      base.cause = "";
      if (base.basicWithin1Pct === false) {
        base.cause = "total_definition";
      } else if (valueAcc < 0.8 && base.refsCompared >= 8) {
        base.cause = "mapping_error";
      }
      base.result = "imported";
      // Rows came through but every total is empty or zero: nothing usable.
      // Scores stay on the row so the report can show accuracy with and without.
      if (![...imported.values()].some((c) => c.value !== 0)) {
        base.result = "error";
        base.cause = "no_emissions";
        base.message = "Rows parsed, but no row has an emissions value";
      }
      base.ms = Date.now() - started;
      return base;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    base.result = message === "timeout" ? "error" : "error";
    base.cause = message === "timeout" ? "timeout" : "parse_error";
    base.message = message === "timeout" ? "Path A parse exceeded 120s" : message;
    base.ms = Date.now() - started;
    return base;
  }
}

function avg(nums: number[]): string {
  if (nums.length === 0) return "—";
  return (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1) + "%";
}

function writeReport(allScores: FileScore[]): string {
  const excluded = allScores.filter((s) => !isInScopeFormat(s.format));
  const scores = allScores.filter((s) => isInScopeFormat(s.format));
  const opened = scores.filter((s) => s.result !== "missing");
  const imported = scores.filter((s) => s.result === "imported");
  const withExport = imported.filter((s) => s.exportFound);
  const refsCompared = withExport.reduce((n, s) => n + s.refsCompared, 0);
  const refsWithin = withExport.reduce((n, s) => n + s.refsWithin1Pct, 0);
  const notationCompared = withExport.reduce((n, s) => n + s.notationCompared, 0);
  const notationMatched = withExport.reduce((n, s) => n + s.notationMatched, 0);
  const basicRows = withExport.filter((s) => s.basicExport != null);
  const basicWithin = basicRows.filter((s) => s.basicWithin1Pct).length;
  const basicPlusRows = withExport.filter((s) => s.basicPlusExport != null);
  const basicPlusWithin = basicPlusRows.filter((s) => s.basicPlusWithin1Pct).length;
  const recalls = withExport
    .map((s) => s.recall)
    .filter((n): n is number => n != null);
  const precisions = withExport
    .map((s) => s.precision)
    .filter((n): n is number => n != null);
  const f1s = withExport.map((s) => s.f1).filter((n): n is number => n != null);

  const byFormat = new Map<string, FileScore[]>();
  for (const s of scores) {
    const key = s.format || "(blank)";
    const list = byFormat.get(key) ?? [];
    list.push(s);
    byFormat.set(key, list);
  }

  const below: string[] = [];
  for (const [format, list] of [...byFormat.entries()].sort()) {
    const scored = list.filter((s) => s.result === "imported" && s.exportFound);
    const rc = scored.reduce((n, s) => n + s.refsCompared, 0);
    const rw = scored.reduce((n, s) => n + s.refsWithin1Pct, 0);
    const nc = scored.reduce((n, s) => n + s.notationCompared, 0);
    const nm = scored.reduce((n, s) => n + s.notationMatched, 0);
    const valueAcc = rc ? rw / rc : null;
    const notationAcc = nc ? nm / nc : null;
    if (valueAcc != null && valueAcc < 0.89) {
      below.push(
        `${format}: value accuracy ${(valueAcc * 100).toFixed(1)}% (${rw}/${rc})`,
      );
    }
    if (notationAcc != null && notationAcc < 0.95) {
      below.push(
        `${format}: notation accuracy ${(notationAcc * 100).toFixed(1)}% (${nm}/${nc})`,
      );
    }
  }

  const fails = scores.filter((s) => s.result !== "imported");
  const lines: string[] = [];
  lines.push("# CC-1456 — Path A backtest of the C40 historical inventory library");
  lines.push("");
  lines.push(`**Date:** ${new Date().toISOString().slice(0, 10)}`);
  lines.push(
    "**Scope:** Path A vs C40 export for **CIRIS 0.9–2.6** and **C40 reporting tool** only. Unknown CIRIS, unversioned CIRIS, `other-format`, and other layouts are skipped (no ExcelJS). `.xlsb` and `.xls` files are included. No Data Store load.",
  );
  lines.push("");
  lines.push(
    `In-scope files: ${scores.length}. Excluded from headlines: ${excluded.length} (unknown CIRIS / other formats).`,
  );
  lines.push("");
  lines.push("## Coverage");
  lines.push("");
  lines.push(
    `| | CC-1434 baseline | This run |`,
  );
  lines.push(`| --- | ---: | ---: |`);
  lines.push(
    `| Opened files | ${BASELINE.opened} | ${opened.length} |`,
  );
  lines.push(
    `| Imported | ${BASELINE.imported} (${(BASELINE.coverageOpened * 100).toFixed(1)}% of opened) | ${imported.length} (${opened.length ? ((100 * imported.length) / opened.length).toFixed(1) : "0"}% of opened) |`,
  );
  lines.push(`| Missing from drop | — | ${scores.filter((s) => s.result === "missing").length} |`);
  lines.push(`| Rejected | — | ${scores.filter((s) => s.result === "rejected").length} |`);
  lines.push(`| Error | — | ${scores.filter((s) => s.result === "error").length} |`);
  lines.push("");
  lines.push("## Emissions vs C40 export (imported files with an export row)");
  lines.push("");
  lines.push("| Metric | CC-1434 baseline | This run |");
  lines.push("| --- | ---: | ---: |");
  lines.push(
    `| GPC refs present: recall (mean per file) | — | ${avg(recalls.map((n) => n * 100))} |`,
  );
  lines.push(
    `| GPC refs present: precision (mean per file) | — | ${avg(precisions.map((n) => n * 100))} |`,
  );
  lines.push(`| GPC refs present: F1 (mean per file) | — | ${avg(f1s.map((n) => n * 100))} |`);
  lines.push(
    `| Value accuracy (±1%) | ${BASELINE.refsWithin}/${BASELINE.refsCompared} (${(BASELINE.valueAcc * 100).toFixed(1)}%) | ${refsWithin}/${refsCompared} (${refsCompared ? ((100 * refsWithin) / refsCompared).toFixed(1) : "0"}%) |`,
  );
  lines.push(
    `| Notation accuracy | ${BASELINE.notationMatched}/${BASELINE.notationCompared} (${(BASELINE.notationAcc * 100).toFixed(1)}%) | ${notationMatched}/${notationCompared} (${notationCompared ? ((100 * notationMatched) / notationCompared).toFixed(1) : "0"}%) |`,
  );
  lines.push(
    `| BASIC ±1% | ${BASELINE.basicWithin}/${BASELINE.basicCompared} | ${basicWithin}/${basicRows.length} |`,
  );
  lines.push(
    `| BASIC+ ±1% | — | ${basicPlusWithin}/${basicPlusRows.length} |`,
  );
  lines.push("");
  const noEmissions = scores.filter((s) => s.cause === "no_emissions");
  const strictCompared =
    refsCompared + noEmissions.reduce((n, s) => n + s.refsCompared, 0);
  const strictWithin =
    refsWithin + noEmissions.reduce((n, s) => n + s.refsWithin1Pct, 0);
  lines.push(
    `"GPC refs present" only checks that a reference exists on both sides, not that its value is right. Value accuracy covers imported files; counting files that parsed with no emissions as well (${noEmissions.length}), it is ${strictWithin}/${strictCompared} (${strictCompared ? ((100 * strictWithin) / strictCompared).toFixed(1) : "0"}%).`,
  );
  lines.push("");
  lines.push("## Completeness (rows that had the field in the file)");
  lines.push("");
  lines.push(
    "Denominator is rows that already had the field in the file. CIRIS / C40: I–VI extract vs import. Not measured (—) for files read from eCRF_3 (no sector tabs): there is no separate extract to compare the import with. The All measured column leaves those files out.",
  );
  lines.push("");
  const completeCols = [
    ["Activity amount", "activityPct"],
    ["Activity unit", "unitPct"],
    ["Gas split", "gasPct"],
    ["Emission factor", "factorPct"],
    ["Data source", "sourcePct"],
    ["Data quality", "qualityPct"],
  ] as const;
  lines.push("| Field | CIRIS 2.5/2.6 | CIRIS 2.0–2.4 | C40 reporting tool | All measured |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  const slice = (pred: (s: FileScore) => boolean, key: keyof FileScore) =>
    avg(
      imported
        .filter(pred)
        .map((s) => s[key] as number | null)
        .filter((n): n is number => n != null),
    );
  for (const [label, key] of completeCols) {
    lines.push(
      `| ${label} | ${slice((s) => /CIRIS-2\.[56]/.test(s.format), key)} | ${slice((s) => /^CIRIS-2\.[0-4]/.test(s.format), key)} | ${slice((s) => s.format === "C40-reporting-tool", key)} | ${slice(() => true, key)} |`,
    );
  }
  lines.push("");
  lines.push("## By manifest format");
  lines.push("");
  lines.push(
    "| Format | Imported | Rejected | Error | Missing | Value acc | Notation acc | BASIC ±1% |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const format of [...byFormat.keys()].sort()) {
    const list = byFormat.get(format)!;
    const scored = list.filter((s) => s.result === "imported" && s.exportFound);
    const rc = scored.reduce((n, s) => n + s.refsCompared, 0);
    const rw = scored.reduce((n, s) => n + s.refsWithin1Pct, 0);
    const nc = scored.reduce((n, s) => n + s.notationCompared, 0);
    const nm = scored.reduce((n, s) => n + s.notationMatched, 0);
    const bc = scored.filter((s) => s.basicExport != null);
    const bw = bc.filter((s) => s.basicWithin1Pct).length;
    lines.push(
      `| ${format} | ${list.filter((s) => s.result === "imported").length} | ${list.filter((s) => s.result === "rejected").length} | ${list.filter((s) => s.result === "error").length} | ${list.filter((s) => s.result === "missing").length} | ${rc ? `${((100 * rw) / rc).toFixed(0)}% (${rw}/${rc})` : "—"} | ${nc ? `${((100 * nm) / nc).toFixed(0)}% (${nm}/${nc})` : "—"} | ${bc.length ? `${bw}/${bc.length}` : "—"} |`,
    );
  }
  lines.push("");
  lines.push("## Formats below CIRIS 2.5 bars (89% value / 95% notation)");
  lines.push("");
  if (below.length === 0) {
    lines.push("None.");
  } else {
    for (const line of below) lines.push(`- ${line}`);
  }
  lines.push("");
  lines.push("## BASIC totals that miss the export");
  lines.push("");
  const basicMiss = withExport.filter((s) => s.basicWithin1Pct === false);
  if (basicMiss.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| City | Year | Format | Import BASIC | Export BASIC | Likely reason | Largest gaps (import minus export, t) |");
    lines.push("| --- | ---: | --- | ---: | ---: | --- | --- |");
    for (const s of basicMiss) {
      lines.push(
        `| ${s.city} | ${s.year} | ${s.format} | ${s.basicImport?.toFixed(0) ?? ""} | ${s.basicExport?.toFixed(0) ?? ""} | ${s.basicMissReason ?? "—"} | ${s.basicGapRefs || "—"} |`,
      );
    }
  }
  lines.push("");
  lines.push("## Files that still fail");
  lines.push("");
  const byCause = new Map<string, FileScore[]>();
  for (const s of fails) {
    const c = s.cause || s.result;
    const list = byCause.get(c) ?? [];
    list.push(s);
    byCause.set(c, list);
  }
  if (fails.length === 0) {
    lines.push("None.");
  } else {
    lines.push("| Cause | Files |");
    lines.push("| --- | ---: |");
    for (const [cause, list] of [...byCause.entries()].sort(
      (a, b) => b[1].length - a[1].length,
    )) {
      lines.push(`| ${cause} | ${list.length} |`);
    }
    lines.push("");
    const failOrder = [...byCause.entries()].sort(
      (a, b) => b[1].length - a[1].length,
    );
    for (const [cause, list] of failOrder) {
      lines.push(`### ${cause} (${list.length})`);
      lines.push("");
      lines.push("| File | City | Year | Format | Result | Message |");
      lines.push("| --- | --- | --- | --- | --- | --- |");
      const sorted = [...list].sort((a, b) =>
        `${a.city} ${a.year} ${a.file}`.localeCompare(
          `${b.city} ${b.year} ${b.file}`,
        ),
      );
      for (const s of sorted) {
        const name = s.file || "(no file name)";
        const msg = (s.message || "—").replace(/\|/g, "/").replace(/\n/g, " ");
        lines.push(
          `| ${name} | ${s.city} | ${s.year} | ${s.format} | ${s.result} | ${msg} |`,
        );
      }
      lines.push("");
    }
  }
  lines.push("Per-file table: `files.csv` in this folder.");
  return lines.join("\n");
}

async function writeOutputs(scores: FileScore[]): Promise<void> {
  const header = [
    "file",
    "city",
    "year",
    "format",
    "confidential",
    "result",
    "detected_type",
    "cause",
    "data_rows",
    "activity_pct",
    "unit_pct",
    "gas_pct",
    "factor_pct",
    "source_pct",
    "quality_pct",
    "export_found",
    "refs_compared",
    "refs_within_1pct",
    "notation_compared",
    "notation_matched",
    "recall",
    "precision",
    "f1",
    "basic_import",
    "basic_export",
    "basic_within_1pct",
    "basic_plus_import",
    "basic_plus_export",
    "basic_plus_within_1pct",
    "basic_gap_refs",
    "message",
    "ms",
  ];
  const csv = [
    header.join(","),
    ...scores.map((s) =>
      [
        s.file,
        s.city,
        s.year,
        s.format,
        s.confidential,
        s.result,
        s.detectedType,
        s.cause,
        s.dataRows,
        s.activityPct,
        s.unitPct,
        s.gasPct,
        s.factorPct,
        s.sourcePct,
        s.qualityPct,
        s.exportFound,
        s.refsCompared,
        s.refsWithin1Pct,
        s.notationCompared,
        s.notationMatched,
        s.recall,
        s.precision,
        s.f1,
        s.basicImport,
        s.basicExport,
        s.basicWithin1Pct,
        s.basicPlusImport,
        s.basicPlusExport,
        s.basicPlusWithin1Pct,
        s.basicGapRefs,
        s.message,
        s.ms,
      ]
        .map(csvEscape)
        .join(","),
    ),
  ].join("\n");
  await writeFile(path.join(OUT_DIR, "files.csv"), csv, "utf8");
  await writeFile(path.join(OUT_DIR, "report.md"), writeReport(scores), "utf8");
  await writeFile(
    path.join(OUT_DIR, "files.json"),
    JSON.stringify(scores, null, 2),
    "utf8",
  );
}

async function main(): Promise<void> {
  if (hasFlag("--from-json")) {
    const jsonPath = path.join(OUT_DIR, "files.json");
    const scores = JSON.parse(
      await readFile(jsonPath, "utf8"),
    ) as FileScore[];
    await mkdir(OUT_DIR, { recursive: true });
    await writeOutputs(scores);
    console.log(`Wrote ${path.join(OUT_DIR, "report.md")} from ${jsonPath}`);
    return;
  }
  env.loadEnvConfig(process.cwd());
  await db.initialize();
  const limit = argValue("--limit") ? Number(argValue("--limit")) : Infinity;
  const raw = await readFile(MANIFEST, "utf8");
  const manifest: ManifestRow[] = parseCsv(raw).map((r) => ({
    file: r.file ?? "",
    city: r.city ?? "",
    year: r.year ?? "",
    format: r.format ?? "",
    finalStatus: r.final_status ?? "",
    confidential: r.confidential === "true",
  }));
  const inScope = manifest.filter((r) => isInScopeFormat(r.format));
  const slice = inScope.slice(
    0,
    Number.isFinite(limit) ? limit : inScope.length,
  );
  console.log(
    `Scoring ${slice.length} in-scope CIRIS/C40 of ${manifest.length} manifest rows`,
  );
  const drop = await indexDrop();
  const exports = await loadExport();
  const jsonPath = path.join(OUT_DIR, "files.json");
  let scores: FileScore[] = [];
  if (hasFlag("--resume") && existsSync(jsonPath)) {
    // Keep imported files; re-parse the rest, plus any file whose name or format
    // contains one of the comma-separated --retry texts.
    const retry = (argValue("--retry") ?? "")
      .toLowerCase()
      .split(",")
      .map((text) => text.trim())
      .filter(Boolean);
    scores = (
      JSON.parse(await readFile(jsonPath, "utf8")) as FileScore[]
    ).filter(
      (s) =>
        s.result === "imported" &&
        !retry.some((text) =>
          `${s.file} ${s.format}`.toLowerCase().includes(text),
        ),
    );
    console.log(`Resume: keeping ${scores.length} imported scores`);
  }
  const done = new Set(scores.map((s) => s.file));
  const remaining = slice.filter((r) => !done.has(r.file));
  await mkdir(OUT_DIR, { recursive: true });
  for (let i = 0; i < remaining.length; i++) {
    const row = remaining[i]!;
    process.stdout.write(
      `[${scores.length + 1}/${slice.length}] ${row.file} … `,
    );
    const score = await scoreOne(row, drop, exports);
    scores.push(score);
    console.log(
      `${score.result} ${score.detectedType || score.cause} rows=${score.dataRows} ${score.ms}ms ${score.message.slice(0, 80)}`,
    );
    if ((i + 1) % 10 === 0 || i + 1 === remaining.length) {
      await writeOutputs(scores);
    }
    const gc = (globalThis as { gc?: () => void }).gc;
    if (typeof gc === "function") gc();
  }
  console.log(`Wrote ${path.join(OUT_DIR, "report.md")}`);
  await db.sequelize?.close();
}

// The GCoM backtest imports the helpers above; only run when called directly.
if (path.basename(process.argv[1] ?? "").startsWith("cc-1456-c40-library")) {
  main().catch(async (err) => {
    console.error(err);
    await db.sequelize?.close();
    process.exit(1);
  });
}
