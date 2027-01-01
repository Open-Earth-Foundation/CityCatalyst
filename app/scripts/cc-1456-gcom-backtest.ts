/**
 * CC-1456: run every spreadsheet in the GCoM folder through Path A (no Data
 * Store write) and score what comes out.
 *
 * Most GCoM files have no C40 export row, so the main check is the workbook's
 * own results table (CIRIS "Report", C40 tool "Table A"), which lists every GPC
 * reference with its total and notation key. It is read with SheetJS, separately
 * from the import code. The C40 export is a second check where city and
 * inventory year match.
 *
 * Files are parsed in child processes, so a workbook that hangs is killed
 * instead of stopping the run.
 *
 * Output stays in the shared folder (not git):
 *   %USERPROFILE%\Downloads\cc-1456-gcom-backtest\
 *
 *   npx tsx scripts/cc-1456-gcom-backtest.ts
 *   npx tsx scripts/cc-1456-gcom-backtest.ts --only "Quito,Rome"
 *   npx tsx scripts/cc-1456-gcom-backtest.ts --resume     (keeps finished files)
 *   npx tsx scripts/cc-1456-gcom-backtest.ts --from-json  (report only)
 */
import { fork, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import env from "@next/env";
import * as XLSX from "xlsx";
import { db } from "@/models";
import { isC40ReportingToolWorkbook } from "@/backend/c40-workbook";
import {
  cirisHasLegacySectorSheets,
  listSpreadsheetSheetNames,
  sheetNameLooksLikeEcrf3,
} from "@/backend/ciris-workbook";
import type { ECRFRowData } from "@/backend/ECRFImportService";
import type { ExtractedRow } from "@/backend/InventoryExtractionService";
import FileValidatorService, {
  MAX_FILE_SIZE,
} from "@/backend/FileValidatorService";
import { findPendingRows } from "@/backend/ImportRowPreviewService";
import CirisLegacyImportService from "@/backend/ingest/CirisLegacyImportService";
import {
  buildBulkInventoryImportResult,
  classifyBulkInventoryFile,
  fileTypeOf,
} from "@/backend/InventoryFileAutoImportService";
import { isOmittedGPCReference } from "@/util/GHGI/reported-totals";
import { hasSignedNumericValue } from "@/util/parse-numeric-cell";
import {
  aggregateImport,
  argValue,
  completenessFromExtract,
  csvEscape,
  exportKey,
  gpcNorm,
  hasFlag,
  isBasicRef,
  isNotationToken,
  loadExport,
  withinTol,
  type ExportYear,
} from "./cc-1456-c40-library-backtest";

const HOME = process.env.USERPROFILE ?? process.env.HOME ?? "";
export const ROOT = path.join(
  HOME,
  "Downloads",
  "Classified_by_Format_v2-20261214T113556Z-1-003",
  "Classified_by_Format_v2",
);
const OUT_DIR = path.join(HOME, "Downloads", "cc-1456-gcom-backtest");
const FILE_TIMEOUT_MS = 180_000;
const WORKERS = 2;

const CIRIS_ECRF3 = "CIRIS with eCRF_3 (2.5+)";
const CIRIS_TABS = "CIRIS, sector tabs only (before 2.5)";
const C40_TOOL = "C40 / GPC reporting tool";
const ECRF_EXPORT = "eCRF export";
const DANISH_ECRF = "Danish workbook with eCRF_3";
const SPANISH_TOOL = "GPC reporting tool, Spanish tabs";
/** Layouts CC-1456 is about. The rest are listed, not counted in the headline. */
const IN_SCOPE = [CIRIS_ECRF3, CIRIS_TABS, C40_TOOL, ECRF_EXPORT, DANISH_ECRF];

export interface RefCell {
  value: number;
  notation: string | null;
}

type Completeness = ReturnType<typeof completenessFromExtract>;

/**
 * Rows that have a field filled in the file (had), how many still have it after
 * the import (kept), and how many of the filled rows were imported at all.
 */
export type FieldCounts = Record<
  keyof Completeness,
  { had: number; kept: number; hadImported: number }
>;

export interface FileResult {
  file: string;
  folder: string;
  ext: string;
  sha: string;
  overUploadLimit: boolean;
  layout: string;
  version: string;
  result: "imported" | "rejected" | "error";
  cause: string;
  detectedType: string;
  message: string;
  year: number | null;
  rows: number;
  /** Rows a bulk import would hold for a person to decide on. */
  rowsNeedingReview: number;
  imported: Record<string, RefCell>;
  /** The workbook's own results table; null when it has none. */
  own: Record<string, RefCell> | null;
  ownBasic: number | null;
  ownBasicPlus: number | null;
  /** eCRF_2 "Total Emissions" row, for eCRF exports without a results table. */
  ownEcrf2Total: number | null;
  completeness: Completeness | null;
  fieldCounts: FieldCounts | null;
  /** eCRF_2 cells of an eCRF export, by GPC reference (I.7.1 includes I.8.1). */
  ecrf2: Record<string, RefCell> | null;
  /** Rows with an activity amount but no emissions or notation key: skipped. */
  activityOnlyRows: number;
  /** eCRF_3 rows holding a total that did not come through the import. */
  lostEcrf3Rows: number | null;
  /** Import warnings for rows the workbook's own results do not count. */
  leftOutRows: string[];
  ms: number;
}

type Grid = unknown[][];

export function gridOf(wb: XLSX.WorkBook, name: string | undefined): Grid {
  const sheet = name ? wb.Sheets[name] : undefined;
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    blankrows: true,
    defval: null,
    // Keep absolute row numbers even when the used range starts lower down.
    range: {
      s: { r: 0, c: 0 },
      e: XLSX.utils.decode_range(sheet["!ref"] ?? "A1").e,
    },
  });
}

const text = (value: unknown): string =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Remaining mismatches that were traced by hand, by file name. */
const KNOWN_REASONS: Array<[RegExp, string]> = [
  [
    /Dubai_2022_CIRIS/i,
    "The file's own table drops a 382,385 t cement row, because it is marked `1` instead of `T`. The import has it.",
  ],
  [
    /V1\.9_2017_Barreiro/i,
    "The file's own table misses the diesel rows, whose total cell is blank. The import adds up their gases.",
  ],
  [
    /2018_Rome_1301_CIRIS/i,
    "The file's own table misses a typed number the city marked `T` and ticked ✓. The import has it, and so does the C40 export.",
  ],
];

/** Which known layout a workbook is, from its sheet names. */
function layoutOf(names: string[]): string {
  const has = (re: RegExp) => names.some((name) => re.test(name.trim()));
  if (names.some(sheetNameLooksLikeEcrf3)) {
    if (has(/^ciris$/i)) return CIRIS_ECRF3;
    return names.length <= 5 ? ECRF_EXPORT : DANISH_ECRF;
  }
  if (isC40ReportingToolWorkbook(names)) return C40_TOOL;
  if (has(/^ciris$/i) && cirisHasLegacySectorSheets(names)) return CIRIS_TABS;
  if (has(/^tablas de referencia$/i)) return SPANISH_TOOL;
  if (has(/^mastertable$|^intro - cdp report$/i)) return "SCATTER";
  if (has(/^reporte emisiones/i)) return "LatAm planilla";
  if (names.filter((name) => /^2\.[1-5]/.test(name.trim())).length >= 2) {
    return "BIOMATEC";
  }
  if (has(/^residential energy$/i) && has(/^solid waste$|transportation/i)) {
    return "ClearPath detail";
  }
  if (names.length === 1 && has(/^overview$/i)) return "ClearPath overview";
  if (names.length <= 2 && has(/^gcom - crf$/i)) return "GCoM CRF matrix";
  return "One-off / other";
}

/** CIRIS version, from the file name or the workbook's cover sheet. */
function versionOf(fileName: string, wb: XLSX.WorkBook): string {
  const named = /v[\s._]?(\d\.\d)(?!\d)/i.exec(fileName)?.[1];
  for (const row of gridOf(
    wb,
    wb.SheetNames.find((n) => /^ciris$/i.test(n)),
  )) {
    // The template's own version sits next to "#" ("Version #" before 2.0). The
    // "Version" on City information is the city's, for its inventory.
    const cells = row.map(text).filter(Boolean);
    const at = cells.findIndex((cell) => /^(version\s*)?#$/i.test(cell));
    const stated =
      at >= 0 ? /^\d(\.\d)?$/.exec(cells[at + 1] ?? "")?.[0] : undefined;
    if (stated) return stated.includes(".") ? stated : `${stated}.0`;
  }
  return named ?? "";
}

/** GPC reference -> total and notation key, from "Report" or "Table A". */
export function ownResultsTable(grid: Grid): Record<string, RefCell> | null {
  const header = grid.findIndex((row) =>
    row.some((cell) => /^total\s*t?\s*co2\s*e/i.test(text(cell))),
  );
  if (header < 0) return null;
  const totalCol = grid[header]!.findIndex((cell) =>
    /^total\s*t?\s*co2\s*e/i.test(text(cell)),
  );
  // "Notation keys" sits in the merged header row above.
  let notationCol = -1;
  for (const row of grid.slice(Math.max(0, header - 2), header + 1)) {
    const col = row.findIndex((cell) =>
      /notation|notaci|clave/i.test(text(cell)),
    );
    if (col >= 0 && col < totalCol) notationCol = col;
  }
  const out: Record<string, RefCell> = {};
  for (const row of grid.slice(header + 1)) {
    const ref = gpcNorm(text(row[1]) || text(row[0]));
    if (!/^(I|II|III|IV|V|VI)(\.\d+){1,2}$/.test(ref)) continue;
    const total = row[totalCol];
    const notation =
      notationCol >= 0 ? isNotationToken(text(row[notationCol])) : null;
    // Heading rows ("I.1 Residential buildings") hold neither.
    if (typeof total !== "number" && !notation) continue;
    out[ref] = { value: typeof total === "number" ? total : 0, notation };
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** eCRF_2 row labels and the GPC sub-sector each one stands for. */
const ECRF2_SUBSECTORS: Array<[RegExp, string]> = [
  [/^stationary energy > resid/i, "I.1"],
  [/^stationary energy > (comm|inst)/i, "I.2"],
  [/^stationary energy > indus/i, "I.3"],
  [/^stationary energy > agri/i, "I.5"],
  [/^stationary energy > fugi/i, "I.7"],
  [/^transportation > on-?road/i, "II.1"],
  [/^transportation > rail/i, "II.2"],
  [/^transportation > water/i, "II.3"],
  [/^transportation > avia/i, "II.4"],
  [/^transportation > off-?road/i, "II.5"],
  [/^waste > solid/i, "III.1"],
  [/^waste > biolog/i, "III.2"],
  [/^waste > incin/i, "III.3"],
  [/^waste > waste ?water/i, "III.4"],
  [/^ippu > industrial/i, "IV.1"],
  [/^ippu > prod/i, "IV.2"],
  [/^afolu > live/i, "V.1"],
  [/^afolu > land/i, "V.2"],
  [/^afolu > other/i, "V.3"],
];

/** eCRF_2 has a value and a notation column for each of the three scopes. */
function ecrf2Table(grid: Grid): Record<string, RefCell> | null {
  const out: Record<string, RefCell> = {};
  for (const row of grid) {
    const sub = ECRF2_SUBSECTORS.find(([re]) => re.test(text(row[0])))?.[1];
    if (!sub) continue;
    for (const [i, scope] of [1, 2, 3].entries()) {
      // IPPU and AFOLU have one reference each. Waste has no scope 2, and its
      // emissions outside the city are reference .2 (scope 3).
      const single = /^(IV|V)\./.test(sub);
      const waste = /^III\./.test(sub);
      if ((single && scope > 1) || (waste && scope === 2)) continue;
      const ref = single ? sub : `${sub}.${waste && scope === 3 ? 2 : scope}`;
      const value = row[1 + i * 2];
      const notation = isNotationToken(text(row[2 + i * 2]));
      if (typeof value !== "number" && !notation) continue;
      // Commercial and institutional share I.2, so add up.
      const previous = out[ref];
      out[ref] = {
        value: (previous?.value ?? 0) + (typeof value === "number" ? value : 0),
        notation: previous?.notation ?? notation,
      };
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** BASIC and BASIC+ from the TOTAL row of "Results_Overview" or "Table B". */
function ownTotals(grid: Grid): [number | null, number | null] {
  const fold = (cell: unknown) =>
    text(cell).normalize("NFD").replace(/\p{M}/gu, "");
  const header = grid.findIndex(
    (row) =>
      row.some((cell) => /^basico?$/i.test(fold(cell))) &&
      row.some((cell) => /^basico?\s*\+$/i.test(fold(cell))),
  );
  if (header < 0) return [null, null];
  const basic = grid[header]!.findIndex((c) => /^basico?$/i.test(fold(c)));
  const plus = grid[header]!.findIndex((c) => /^basico?\s*\+$/i.test(fold(c)));
  const total = grid
    .slice(header + 1)
    .find((row) => row.some((cell) => /^total$/i.test(text(cell))));
  const num = (value: unknown) => (typeof value === "number" ? value : null);
  return total ? [num(total[basic]), num(total[plus])] : [null, null];
}

function ownInventoryYear(grids: Grid[]): number | null {
  for (const grid of grids) {
    for (const row of grid.slice(0, 20)) {
      if (
        !row.some((c) =>
          /inventory year|a[nñ]o.*inventario|ann[ée]e/i.test(text(c)),
        )
      ) {
        continue;
      }
      for (const cell of row) {
        const year = Number(/\b((?:19|20)\d{2})\b/.exec(text(cell))?.[1]);
        if (year) return year;
      }
    }
  }
  return null;
}

function ecrf2Total(grid: Grid): number | null {
  const row = grid.find((r) =>
    r.some((c) => /^total emissions \(excl/i.test(text(c))),
  );
  const numbers = (row ?? []).filter((c): c is number => typeof c === "number");
  return numbers.length > 0 ? numbers.reduce((a, b) => a + b, 0) : null;
}

/**
 * eCRF_3 completeness: of the imported rows whose cell is filled in the sheet,
 * how many kept the value. Columns are found by their exact template titles, not
 * by the importer's header matching.
 */
function ecrf3Completeness(
  grid: Grid,
  rows: ECRFRowData[],
): {
  completeness: Completeness;
  fieldCounts: FieldCounts;
  lostRows: number;
} | null {
  const headers = (grid[0] ?? []).map((cell) => text(cell).toLowerCase());
  const cols = (re: RegExp) =>
    headers.flatMap((header, i) => (re.test(header) ? [i] : [])).slice(0, 3);
  const gas = cols(/^ghgs.*- (co2|ch4|n2o)$/);
  const total = cols(/^ghgs.*- total/)[0];
  if (total == null) return null;
  const fields: Record<
    keyof Completeness,
    { cols: number[]; kept: (row: ECRFRowData) => boolean }
  > = {
    activityPct: {
      cols: cols(/^activity data - amount$/).slice(0, 1),
      kept: (r) => hasSignedNumericValue(r.activityAmount),
    },
    unitPct: {
      cols: cols(/^activity data - unit$/).slice(0, 1),
      kept: (r) => !!r.activityUnit,
    },
    gasPct: {
      cols: gas,
      kept: (r) => [r.co2, r.ch4, r.n2o].some(hasSignedNumericValue),
    },
    factorPct: {
      cols: cols(/^emission factor - (co2|ch4|n2o)$/),
      kept: (r) =>
        [r.emissionFactorCO2, r.emissionFactorCH4, r.emissionFactorN2O].some(
          hasSignedNumericValue,
        ),
    },
    sourcePct: {
      cols: cols(/^activity data - source$/).slice(0, 1),
      kept: (r) => !!r.activityDataSource,
    },
    qualityPct: {
      cols: cols(/^activity data - (data )?quality$/).slice(0, 1),
      kept: (r) => !!r.activityDataQuality,
    },
  };
  // Zero, blank, "-" and "Please select" mean nothing to import; "#REF!" is not data.
  const filled = (cell: unknown) =>
    cell != null &&
    cell !== 0 &&
    !/^$|^[-–—]$|^#|^please select$/i.test(text(cell));
  // Some templates pre-fill units and sources on every line. Those only count
  // on rows where the city reported something.
  const amount = fields.activityPct.cols;
  const reported = [...amount, ...gas, total, ...cols(/^notation key$/)];
  const holdsData = (cells: Grid[number], key: string) =>
    (key === "unitPct" ? amount : reported).some((col) => filled(cells[col]));
  const byRow = new Map(
    rows
      .filter((row) => !row.errors?.length)
      .map((row) => [row.sourceRowNumber ?? row.rowIndex + 2, row]),
  );
  const completeness = {} as Completeness;
  const fieldCounts = {} as FieldCounts;
  for (const [key, field] of Object.entries(fields)) {
    const count = { had: 0, kept: 0, hadImported: 0 };
    grid.forEach((cells, i) => {
      if (i === 0 || !field.cols.some((col) => filled(cells[col]))) return;
      if (!holdsData(cells, key)) return;
      count.had++;
      const row = byRow.get(i + 1);
      if (!row) return;
      count.hadImported++;
      if (field.kept(row)) count.kept++;
    });
    fieldCounts[key as keyof Completeness] = count;
    completeness[key as keyof Completeness] =
      count.hadImported > 0
        ? Math.round((1000 * count.kept) / count.hadImported) / 10
        : null;
  }
  const lostRows = grid.filter(
    (cells, i) =>
      i > 0 &&
      typeof cells[total] === "number" &&
      cells[total] !== 0 &&
      !byRow.has(i + 1),
  ).length;
  return { completeness, fieldCounts, lostRows };
}

/** Field counts for the sector-tab layouts: what we extracted against the import. */
function sectorTabFieldCounts(
  extracted: ExtractedRow[],
  rows: ECRFRowData[],
): FieldCounts {
  const keyOf = (row: {
    gpcRefNo?: string | null;
    sourceRowNumber?: number | null;
  }) => `${row.gpcRefNo}|${row.sourceRowNumber}`;
  const imported = new Map(
    rows.filter((r) => !r.errors?.length).map((r) => [keyOf(r), r]),
  );
  type Row = Partial<Pick<ExtractedRow, "gpcRefNo">> & Record<string, unknown>;
  const any = (row: Row, keys: string[]) =>
    keys.some((key) => hasSignedNumericValue(row[key] as number | null));
  const filled: Record<keyof Completeness, (row: Row) => boolean> = {
    activityPct: (r) => any(r, ["activityAmount"]),
    unitPct: (r) => !!r.activityUnit,
    gasPct: (r) => any(r, ["co2", "ch4", "n2o"]),
    factorPct: (r) =>
      !!r.emissionFactorDescription ||
      any(r, ["emissionFactorCO2", "emissionFactorCH4", "emissionFactorN2O"]),
    sourcePct: (r) => !!r.activityDataSource,
    qualityPct: (r) => !!r.activityDataQuality,
  };
  const counts = {} as FieldCounts;
  for (const [key, has] of Object.entries(filled)) {
    const count = { had: 0, kept: 0, hadImported: 0 };
    for (const row of extracted) {
      if (!has(row as unknown as Row)) continue;
      count.had++;
      const match = imported.get(keyOf(row));
      if (!match) continue;
      count.hadImported++;
      if (has(match as unknown as Row)) count.kept++;
    }
    counts[key as keyof Completeness] = count;
  }
  return counts;
}

export async function parseFile(
  file: string,
  root: string,
): Promise<FileResult> {
  const started = Date.now();
  const buffer = await readFile(file);
  const name = path.basename(file);
  const out: FileResult = {
    file: path.relative(root, file),
    folder: path.relative(root, file).split(path.sep)[0]!,
    ext: path.extname(file).toLowerCase(),
    sha: createHash("sha256").update(buffer).digest("hex"),
    overUploadLimit: buffer.length > MAX_FILE_SIZE,
    layout: "One-off / other",
    version: "",
    result: "error",
    cause: "",
    detectedType: "",
    message: "",
    year: null,
    rows: 0,
    rowsNeedingReview: 0,
    imported: {},
    own: null,
    ownBasic: null,
    ownBasicPlus: null,
    ownEcrf2Total: null,
    completeness: null,
    fieldCounts: null,
    ecrf2: null,
    activityOnlyRows: 0,
    lostEcrf3Rows: null,
    leftOutRows: [],
    ms: 0,
  };
  const done = (patch: Partial<FileResult>): FileResult => ({
    ...out,
    ...patch,
    ms: Date.now() - started,
  });
  try {
    const fileType = fileTypeOf(name);
    if (fileType !== "xlsx" && fileType !== "csv") {
      return done({ result: "rejected", cause: "format_not_supported" });
    }
    let ecrf3: Grid = [];
    if (fileType === "xlsx") {
      const names = await listSpreadsheetSheetNames(buffer);
      out.layout = layoutOf(names);
      // The workbook's own answer, read before and apart from the import.
      if (IN_SCOPE.includes(out.layout) || out.layout === SPANISH_TOOL) {
        const find = (re: RegExp) => names.find((n) => re.test(n.trim()));
        // The reporting tool swaps what "Table A" and "Table B" hold between
        // versions, so both are read and the one with the content wins.
        const tables = names.filter((n) => /^tabl[ae] [abc]\./i.test(n.trim()));
        const report = find(/^report$/i);
        const overview = find(/^results_overview$/i);
        const ecrf1 = find(/^ecrf_1$/i);
        const ecrf2 = find(/^ecrf_2$/i);
        const ecrf3Name = names.find(sheetNameLooksLikeEcrf3);
        const wb = XLSX.read(buffer, {
          type: "buffer",
          sheets: [
            ...tables,
            report,
            overview,
            ecrf1,
            ecrf2,
            ecrf3Name,
            find(/^ciris$/i),
          ].filter((n): n is string => !!n),
        });
        out.version = versionOf(name, wb);
        const size = (cells: Record<string, RefCell> | null) =>
          Object.keys(cells ?? {}).length;
        out.own = [report, ...tables]
          .map((name) => ownResultsTable(gridOf(wb, name)))
          .reduce((best, cells) => (size(cells) > size(best) ? cells : best));
        [out.ownBasic, out.ownBasicPlus] = [overview, ...tables]
          .map((name) => ownTotals(gridOf(wb, name)))
          .find(([basic]) => basic != null) ?? [null, null];
        out.ecrf2 = ecrf2Table(gridOf(wb, ecrf2));
        out.ownEcrf2Total = ecrf2Total(gridOf(wb, ecrf2));
        out.year = ownInventoryYear([
          gridOf(wb, report),
          gridOf(wb, overview),
          ...tables.map((name) => gridOf(wb, name)),
          gridOf(wb, ecrf1),
        ]);
        ecrf3 = gridOf(wb, ecrf3Name);
      }
    }

    const upload = new File([new Uint8Array(buffer)], name);
    // The 20MB limit is for browser uploads, not the historical batch. Those
    // files are flagged in the report and parsed anyway.
    if (out.overUploadLimit)
      Object.defineProperty(upload, "size", { value: 1 });
    const validation = await FileValidatorService.validateFileStructure(upload);
    const { kind, detectedType } = classifyBulkInventoryFile(validation);
    out.detectedType = detectedType;
    if (kind === "not_ecrf" || kind === "multi_city") {
      const failed = validation.errors.find((e) => /failed to parse/i.test(e));
      return done({
        result: failed ? "error" : "rejected",
        cause: failed
          ? /password|encrypt/i.test(failed)
            ? "password_protected"
            : "parse_error"
          : kind === "multi_city"
            ? "multi_city"
            : "format_not_supported",
        message: validation.errors.join("; "),
      });
    }
    const result = await buildBulkInventoryImportResult({
      kind,
      buffer,
      fileType,
      validation,
      inventoryYear: out.year,
    });
    out.rows = result.validRowCount;
    out.rowsNeedingReview = findPendingRows(result).length;
    out.imported = Object.fromEntries(aggregateImport(result.rows));
    out.year ??= result.inferredYearFromFile ?? null;
    if (kind === "ciris-legacy" || kind === "c40-reporting-tool") {
      const extracted = await CirisLegacyImportService.extractRows(buffer);
      out.leftOutRows = extracted.warnings.filter((w) => /left out/.test(w));
      const keyOf = (row: {
        gpcRefNo?: string | null;
        sourceRowNumber?: number | null;
      }) => `${row.gpcRefNo}|${row.sourceRowNumber}`;
      const kept = new Set(
        result.rows.filter((r) => !r.errors?.length).map(keyOf),
      );
      out.fieldCounts = sectorTabFieldCounts(extracted.rows, result.rows);
      // Skipped rows are counted on their own, not as lost fields.
      out.completeness = completenessFromExtract(
        extracted.rows.filter((row) => kept.has(keyOf(row))),
        result.rows,
      );
      out.activityOnlyRows = extracted.rows.filter(
        (row) => row.activityAmount && !kept.has(keyOf(row)),
      ).length;
    } else if (ecrf3.length > 0) {
      const measured = ecrf3Completeness(ecrf3, result.rows);
      out.completeness = measured?.completeness ?? null;
      out.fieldCounts = measured?.fieldCounts ?? null;
      out.lostEcrf3Rows = measured?.lostRows ?? null;
    }
    if (result.validRowCount === 0) {
      return done({
        cause: "no_rows",
        message: [...result.errors, ...result.warnings].slice(0, 3).join("; "),
      });
    }
    if (!Object.values(out.imported).some((cell) => cell.value !== 0)) {
      return done({
        cause: "no_emissions",
        message: "Rows were read, but none has an emissions value",
      });
    }
    return done({ result: "imported" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return done({
      cause: /password|encrypt/i.test(message)
        ? "password_protected"
        : /no data rows could be extracted/i.test(message)
          ? "no_rows"
          : "parse_error",
      message,
    });
  }
}

/** Child process: parse the files the parent sends, one at a time. */
export async function runWorker(): Promise<void> {
  env.loadEnvConfig(process.cwd());
  await db.initialize();
  process.on("message", ({ file, root }: { file: string; root: string }) => {
    void parseFile(file, root).then((result) => {
      process.send!(result);
      (globalThis as { gc?: () => void }).gc?.();
    });
  });
  process.send!("ready");
}

export async function parseAll(
  root: string,
  files: string[],
  onResult: (result: FileResult) => Promise<void>,
): Promise<void> {
  const queue = [...files];
  const failedResult = (
    file: string,
    cause: string,
    ms: number,
  ): FileResult => ({
    file: path.relative(root, file),
    folder: path.relative(root, file).split(path.sep)[0]!,
    ext: path.extname(file).toLowerCase(),
    sha: "",
    overUploadLimit: false,
    layout: "One-off / other",
    version: "",
    result: "error",
    cause,
    detectedType: "",
    message:
      cause === "timeout"
        ? `Parsing took over ${FILE_TIMEOUT_MS / 1000}s and was stopped`
        : "The parsing process crashed (most likely out of memory)",
    year: null,
    rows: 0,
    rowsNeedingReview: 0,
    imported: {},
    own: null,
    ownBasic: null,
    ownBasicPlus: null,
    ownEcrf2Total: null,
    completeness: null,
    fieldCounts: null,
    ecrf2: null,
    activityOnlyRows: 0,
    lostEcrf3Rows: null,
    leftOutRows: [],
    ms,
  });

  const lane = async (): Promise<void> => {
    let child: ChildProcess | null = null;
    const start = (): Promise<ChildProcess> =>
      new Promise((resolve, reject) => {
        const c = fork(process.argv[1]!, ["--worker"], {
          stdio: ["ignore", "ignore", "ignore", "ipc"],
        });
        c.once("message", () => resolve(c));
        c.once("exit", (code) => reject(new Error(`worker exited: ${code}`)));
      });
    for (let file = queue.shift(); file; file = queue.shift()) {
      child ??= await start();
      const current = child;
      const began = Date.now();
      const result = await new Promise<FileResult>((resolve) => {
        const finish = (value: FileResult) => {
          clearTimeout(timer);
          current.removeAllListeners("message");
          current.removeAllListeners("exit");
          resolve(value);
        };
        const fail = (cause: string) => {
          child = null;
          finish(failedResult(file!, cause, Date.now() - began));
          current.kill("SIGKILL");
        };
        const timer = setTimeout(() => fail("timeout"), FILE_TIMEOUT_MS);
        current.once("message", (message) => finish(message as FileResult));
        current.once("exit", () => fail("crashed"));
        current.send({ file: file!, root });
      });
      await onResult(result);
    }
    child?.kill();
  };
  await Promise.all(Array.from({ length: WORKERS }, lane));
}

// ---------------------------------------------------------------- scoring

interface Score {
  /** References with a value on either side; both-zero references are left out. */
  compared: number;
  within: number;
  notationCompared: number;
  notationMatched: number;
  /** References with a value in the reference table, and how many we also have. */
  expected: number;
  found: number;
  /** References with an imported value, and how many the table also has. */
  importedRefs: number;
  confirmed: number;
  misses: Array<{ ref: string; imported: number; expected: number }>;
  /** Imported values under a reference the file itself marks NO, NE, IE or C. */
  keptDespiteKey: Array<{ ref: string; value: number; key: string }>;
}

function scoreRefs(
  imported: Record<string, RefCell>,
  expected: Record<string, RefCell>,
): Score {
  const s: Score = {
    compared: 0,
    within: 0,
    notationCompared: 0,
    notationMatched: 0,
    expected: 0,
    found: 0,
    importedRefs: 0,
    confirmed: 0,
    misses: [],
    keptDespiteKey: [],
  };
  for (const ref of new Set([
    ...Object.keys(imported),
    ...Object.keys(expected),
  ])) {
    const got = imported[ref]?.value ?? 0;
    const want = expected[ref]?.value ?? 0;
    if (want !== 0) {
      s.expected++;
      if (got !== 0) s.found++;
    }
    if (got !== 0) {
      s.importedRefs++;
      if (want !== 0) s.confirmed++;
    }
    if (got !== 0 || want !== 0) {
      s.compared++;
      if (withinTol(got, want)) s.within++;
      else s.misses.push({ ref, imported: got, expected: want });
      const key = expected[ref]?.notation;
      if (got !== 0 && want === 0 && key)
        s.keptDespiteKey.push({ ref, value: got, key });
    } else if (expected[ref]?.notation) {
      s.notationCompared++;
      if (imported[ref]?.notation === expected[ref]!.notation)
        s.notationMatched++;
    }
  }
  s.misses.sort(
    (a, b) =>
      Math.abs(b.imported - b.expected) - Math.abs(a.imported - a.expected),
  );
  return s;
}

function importTotals(r: FileResult): { basic: number; basicPlus: number } {
  let basic = 0;
  let basicPlus = 0;
  for (const [ref, cell] of Object.entries(r.imported)) {
    // BASIC+ covers sectors I–V; VI is "other scope 3".
    if (isOmittedGPCReference(ref) || /^VI\b/.test(ref)) continue;
    basicPlus += cell.value;
    if (isBasicRef(ref)) basic += cell.value;
  }
  return { basic, basicPlus };
}

/** "2018_Quito_…" / "2019_Houston, TX_…": leading CDP year, city, original name. */
function cityOf(r: FileResult): string {
  return (path.basename(r.file).split("_")[1] ?? "").replace(
    /,\s*[A-Z]{2}$/,
    "",
  );
}

function exportCells(exp: ExportYear): Record<string, RefCell> {
  return Object.fromEntries(
    [...exp.cells]
      .filter(([, cell]) => cell.kind !== "empty")
      .map(([ref, cell]) => [
        ref,
        { value: cell.value ?? 0, notation: cell.notation },
      ]),
  );
}

const ratio = (a: number, b: number): string =>
  b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : "—";
const sum = <T>(items: T[], pick: (item: T) => number): number =>
  items.reduce((n, item) => n + pick(item), 0);
const tonnes = (n: number | null): string =>
  n == null ? "—" : Math.round(n).toLocaleString("en-US");
const cell = (s: string): string => s.replace(/\|/g, "/").replace(/\s+/g, " ");

function summaryRow(label: string, scores: Score[]): string {
  const recall = [
    sum(scores, (s) => s.found),
    sum(scores, (s) => s.expected),
  ] as const;
  const precision = [
    sum(scores, (s) => s.confirmed),
    sum(scores, (s) => s.importedRefs),
  ] as const;
  const r = recall[1] ? recall[0] / recall[1] : 0;
  const p = precision[1] ? precision[0] / precision[1] : 0;
  return `| ${label} | ${scores.length} | ${ratio(
    sum(scores, (s) => s.within),
    sum(scores, (s) => s.compared),
  )} | ${ratio(
    sum(scores, (s) => s.notationMatched),
    sum(scores, (s) => s.notationCompared),
  )} | ${ratio(...recall)} | ${ratio(...precision)} | ${r + p ? `${((200 * r * p) / (r + p)).toFixed(1)}%` : "—"} |`;
}

function basicHit(r: FileResult, key: "basic" | "basicPlus"): boolean | null {
  const own = key === "basic" ? r.ownBasic : r.ownBasicPlus;
  // A results sheet with a zero total was never calculated; nothing to compare.
  return own ? withinTol(importTotals(r)[key], own) : null;
}

/** Same file saved under two names counts once. */
function uniqueFiles(all: FileResult[]): FileResult[] {
  const seen = new Set<string>();
  return all.filter((r) => {
    if (!r.sha) return true;
    if (seen.has(r.sha)) return false;
    seen.add(r.sha);
    return true;
  });
}

function writeReport(
  all: FileResult[],
  exports: Map<string, ExportYear>,
): string {
  const L: string[] = [];
  const isImported = (r: FileResult) => r.result === "imported";
  const wasImportable = (r: FileResult) =>
    [CIRIS_ECRF3, ECRF_EXPORT, DANISH_ECRF].includes(r.layout) &&
    /^\.xls[xm]$/.test(r.ext);
  const inScope = all.filter((r) => IN_SCOPE.includes(r.layout));
  const importedInScope = inScope.filter(isImported);
  const layouts = [...new Set(all.map((r) => r.layout))].sort((a, b) => {
    const rank = (l: string) =>
      IN_SCOPE.includes(l) ? IN_SCOPE.indexOf(l) : 99;
    return rank(a) - rank(b) || a.localeCompare(b);
  });

  L.push("# CC-1456 — Path A backtest of the GCoM folder", "");
  L.push(`**Date:** ${new Date().toISOString().slice(0, 10)}`);
  L.push(
    `**Input:** all ${all.length} spreadsheets (.xlsx, .xlsm, .xlsb, .xls, .csv) in \`Classified_by_Format_v2\`. PDFs and Word files are not Path A and were not run. Nothing was written to the database or the Data Store.`,
    "",
  );
  L.push("## Coverage", "");
  L.push("| | Before CC-1456 | This run |", "| --- | ---: | ---: |");
  L.push(
    `| CIRIS, C40 tool and eCRF files imported | ${inScope.filter(wasImportable).length} of ${inScope.length} | ${importedInScope.length} of ${inScope.length} |`,
  );
  L.push(
    `| Of all spreadsheets | ${ratio(all.filter(wasImportable).length, all.length)} | ${ratio(all.filter(isImported).length, all.length)} |`,
    "",
  );
  L.push(
    '"Before" is what `INGESTION_FIT_REPORT.md` counted as readable: an `eCRF_3` sheet in an .xlsx or .xlsm. It was counted by layout, not by running the old code.',
    "",
  );
  L.push(
    "| Layout | Files | Imported | Before |",
    "| --- | ---: | ---: | ---: |",
  );
  for (const layout of layouts) {
    const list = all.filter((r) => r.layout === layout);
    L.push(
      `| ${layout} | ${list.length} | ${list.filter(isImported).length} | ${list.filter(wasImportable).length} |`,
    );
  }
  L.push("");
  const exts = [".xls", ".xlsb", ".xlsm", ".xlsx", ".csv"];
  L.push("By file extension, in-scope layouts only:", "");
  L.push("| Extension | Files | Imported |", "| --- | ---: | ---: |");
  for (const ext of exts) {
    const list = inScope.filter((r) => r.ext === ext);
    if (list.length) {
      L.push(`| ${ext} | ${list.length} | ${list.filter(isImported).length} |`);
    }
  }
  L.push("");

  // Accuracy: identical copies counted once.
  const unique = uniqueFiles(importedInScope);
  const scored = unique
    .filter((r) => r.own)
    .map((r) => ({ r, s: scoreRefs(r.imported, r.own!) }));
  L.push("## Does the import match the workbook's own results?", "");
  L.push(
    `CIRIS and the C40 tool carry a results table (\`Report\` / \`Table A\`) with a total per GPC reference. ${scored.length} of ${unique.length} imported files have one (${importedInScope.length - unique.length} identical copies left out). This checks that we read the file correctly. It says nothing about whether the city's numbers are right.`,
    "",
  );
  const head = [
    "Files",
    "Value within 1%",
    "Notation key matches",
    "Recall",
    "Precision",
    "F1",
  ].join(" | ");
  const rule = "| --- | ---: | ---: | ---: | ---: | ---: | ---: |";
  L.push(`| Layout | ${head} |`, rule);
  L.push(
    summaryRow(
      "**All**",
      scored.map((x) => x.s),
    ),
  );
  for (const layout of IN_SCOPE) {
    const list = scored.filter((x) => x.r.layout === layout);
    if (list.length)
      L.push(
        summaryRow(
          layout,
          list.map((x) => x.s),
        ),
      );
  }
  const xls = scored.filter((x) => x.r.ext === ".xls");
  if (xls.length)
    L.push(
      summaryRow(
        ".xls files",
        xls.map((x) => x.s),
      ),
    );
  L.push("");
  L.push(
    "References that are zero or empty on both sides are left out, so they cannot inflate the score. Recall: references with emissions in the table that we also have. Precision: references we give emissions that the table also has.",
    "",
  );
  L.push(`| CIRIS version | ${head} |`, rule);
  const ciris = scored.filter((x) =>
    [CIRIS_ECRF3, CIRIS_TABS].includes(x.r.layout),
  );
  for (const version of [...new Set(ciris.map((x) => x.r.version))].sort()) {
    L.push(
      summaryRow(
        version || "not stated",
        ciris.filter((x) => x.r.version === version).map((x) => x.s),
      ),
    );
  }
  L.push("");

  L.push("### City totals", "");
  L.push(
    "| Layout | BASIC within 1% | BASIC+ within 1% |",
    "| --- | ---: | ---: |",
  );
  for (const layout of [null, ...IN_SCOPE]) {
    const list = unique.filter((r) => layout == null || r.layout === layout);
    const cells = (["basic", "basicPlus"] as const).map((key) => {
      const hits = list.map((r) => basicHit(r, key)).filter((h) => h != null);
      return ratio(hits.filter(Boolean).length, hits.length);
    });
    if (cells.some((c) => c !== "—")) {
      L.push(`| ${layout ?? "**All**"} | ${cells.join(" | ")} |`);
    }
  }
  L.push("");
  // Every reference matches, so a total that is off comes from the file itself.
  const selfConflicting = scored.filter(
    ({ r, s }) =>
      s.misses.length === 0 &&
      (basicHit(r, "basic") === false || basicHit(r, "basicPlus") === false),
  );
  if (selfConflicting.length) {
    L.push(
      `In ${selfConflicting.length} of the files with a total that is off, every GPC reference matches the results table. There the file's summary sheet disagrees with its own results table, not with the import:`,
      "",
      ...selfConflicting.map(({ r }) => {
        const t = importTotals(r);
        return `- ${path.basename(r.file)}: BASIC ${tonnes(t.basic)} / ${tonnes(r.ownBasic)}, BASIC+ ${tonnes(t.basicPlus)} / ${tonnes(r.ownBasicPlus)} (import / summary sheet)`;
      }),
      "",
    );
  }
  const ecrf2 = unique.filter(
    (r) => r.layout === ECRF_EXPORT && r.ownEcrf2Total,
  );
  if (ecrf2.length) {
    const hit = ecrf2.filter((r) =>
      withinTol(importTotals(r).basicPlus, r.ownEcrf2Total!),
    );
    L.push(
      `eCRF exports have no results table. Their \`eCRF_2\` summary total matches the import in ${hit.length} of ${ecrf2.length} files.`,
      "",
    );
    for (const r of ecrf2.filter((x) => !hit.includes(x))) {
      L.push(
        `- ${path.basename(r.file)}: import ${tonnes(importTotals(r).basicPlus)}, eCRF_2 ${tonnes(r.ownEcrf2Total)}`,
      );
    }
    L.push("");
  }

  const gapOf = (s: Score) =>
    sum(s.misses, (m) => Math.abs(m.imported - m.expected));
  const missed = scored
    .filter((x) => x.s.misses.length > 0)
    .sort((a, b) => gapOf(b.s) - gapOf(a.s));
  L.push(`### Files where a reference does not match (${missed.length})`, "");
  if (missed.length) {
    L.push(
      "| File | Layout | References off | BASIC import | BASIC in file | Largest gaps (import / file) | Why |",
      "| --- | --- | ---: | ---: | ---: | --- | --- |",
    );
    for (const { r, s } of missed) {
      L.push(
        `| ${cell(path.basename(r.file))} | ${r.layout} | ${s.misses.length} of ${s.compared} | ${tonnes(importTotals(r).basic)} | ${tonnes(r.ownBasic)} | ${s.misses
          .slice(0, 4)
          .map((m) => `${m.ref} ${tonnes(m.imported)} / ${tonnes(m.expected)}`)
          .join(
            "; ",
          )} | ${KNOWN_REASONS.find(([re]) => re.test(r.file))?.[1] ?? "not traced"} |`,
      );
    }
    L.push("");
  }

  const leftOut = unique.filter((r) => r.leftOutRows?.length);
  L.push(
    `### Rows left out on purpose (${sum(leftOut, (r) => r.leftOutRows.length)} rows in ${leftOut.length} files)`,
    "",
    "Older CIRIS files only add up rows marked `T` in column A, and only the calculated emissions; the C40 tool also uses only the calculated ones. The import follows the same rule, except that it keeps a typed number the city marked `T` and ticked ✓ when nothing was calculated. It warns about each row it leaves out:",
    "",
    ...leftOut.map(
      (r) =>
        `- ${path.basename(r.file)}: ${r.leftOutRows.map((w) => w.replace(/ left out because.*$/, "")).join("; ")}`,
    ),
    "",
  );

  const despite = scored.filter(
    (x) =>
      x.s.keptDespiteKey.length > 0 &&
      !KNOWN_REASONS.some(([re]) => re.test(x.r.file)),
  );
  if (despite.length) {
    L.push(
      `### Values kept under a notation key (${despite.length} files)`,
      "",
      "The city marked these references NO, NE, IE or C but left numbers in the rows below. The workbook leaves the numbers out of its own results; our import keeps them, so our total is higher. These count as misses above.",
      "",
      "| File | References (imported t, key in file) |",
      "| --- | --- |",
    );
    for (const { r, s } of despite) {
      L.push(
        `| ${cell(path.basename(r.file))} | ${s.keptDespiteKey.map((k) => `${k.ref} ${tonnes(k.value)} (${k.key})`).join("; ")} |`,
      );
    }
    const rest = scored.map((x) => ({
      within: x.s.within,
      compared: x.s.compared - x.s.keptDespiteKey.length,
    }));
    L.push(
      "",
      `Leaving these references aside, values match in ${ratio(
        sum(rest, (x) => x.within),
        sum(rest, (x) => x.compared),
      )}.`,
      "",
    );
  }

  L.push("## Against the C40 export", "");
  const paired = unique.flatMap((r) => {
    const exp = r.year ? exports.get(exportKey(cityOf(r), r.year)) : undefined;
    return exp ? [{ r, exp, s: scoreRefs(r.imported, exportCells(exp)) }] : [];
  });
  L.push(
    `${paired.length} imported files have the same city and inventory year in \`Export_GHG Data.xlsx\`. Cities revise inventories, so a miss here can be a different edition of the same year rather than a reading error.`,
    "",
  );
  if (paired.length) {
    L.push(`| Layout | ${head} |`, rule);
    L.push(
      summaryRow(
        "**All**",
        paired.map((x) => x.s),
      ),
    );
    for (const layout of IN_SCOPE) {
      const list = paired.filter((x) => x.r.layout === layout);
      if (list.length)
        L.push(
          summaryRow(
            layout,
            list.map((x) => x.s),
          ),
        );
    }
    const basics = paired.filter((x) => x.exp.basic);
    L.push(
      "",
      `BASIC total within 1% of the export: ${ratio(basics.filter((x) => withinTol(importTotals(x.r).basic, x.exp.basic!)).length, basics.length)}.`,
      "",
    );
  }

  const ownVsExport = paired.filter((x) => x.r.own);
  if (ownVsExport.length) {
    const own = ownVsExport.map((x) => scoreRefs(x.r.own!, exportCells(x.exp)));
    const ours = ownVsExport.map((x) => x.s);
    const rate = (list: Score[]) =>
      ratio(
        sum(list, (s) => s.within),
        sum(list, (s) => s.compared),
      );
    L.push(
      `Is that us or the files? For the ${ownVsExport.length} of these with a results table, the workbook's own table matches the export in ${rate(own)}; our import matches it in ${rate(ours)}. The closer those two are, the more of the gap is a difference between the file and the export, not a reading error.`,
      "",
    );
  }

  L.push("## Completeness", "");
  L.push(
    "Share of imported rows that kept a field the file had filled in (mean per file).",
    "",
  );
  const columns = [CIRIS_ECRF3, CIRIS_TABS, C40_TOOL, ECRF_EXPORT];
  L.push(
    `| Field | ${columns.join(" | ")} |`,
    "| --- | ---: | ---: | ---: | ---: |",
  );
  const fields: Array<[string, keyof Completeness]> = [
    ["Activity amount", "activityPct"],
    ["Activity unit", "unitPct"],
    ["Gas split", "gasPct"],
    ["Emission factor", "factorPct"],
    ["Data source", "sourcePct"],
    ["Data quality", "qualityPct"],
  ];
  for (const [label, key] of fields) {
    const cells = columns.map((layout) => {
      const values = unique
        .filter((r) => r.layout === layout)
        .map((r) => r.completeness?.[key])
        .filter((n): n is number => n != null);
      return values.length
        ? `${(sum(values, (n) => n) / values.length).toFixed(1)}% (${values.length} files)`
        : "—";
    });
    L.push(`| ${label} | ${cells.join(" | ")} |`);
  }
  L.push(
    "",
    "The eCRF_3 columns are checked against the sheet itself. For the sector-tab layouts the comparison is between our extraction and the final import, so a field the extraction never picks up would not show here.",
    "",
  );
  const activityOnly = unique.filter((r) => r.activityOnlyRows > 0);
  L.push(
    `Sector-tab rows with an activity amount but no emissions and no notation key are skipped, not imported: ${sum(activityOnly, (r) => r.activityOnlyRows)} rows in ${activityOnly.length} files.`,
    "",
  );
  const lost = unique.filter((r) => (r.lostEcrf3Rows ?? 0) > 0);
  L.push(
    `eCRF_3 rows with emissions that did not come through: ${sum(lost, (r) => r.lostEcrf3Rows!)} rows in ${lost.length} files.`,
    "",
  );

  L.push("## Things to know before a bulk load", "");
  const over = inScope.filter((r) => r.overUploadLimit);
  L.push(
    `- **Over the 20MB upload limit:** ${over.length} in-scope files. They were parsed here, but the upload screen would refuse them. ${over.map((r) => path.basename(r.file)).join("; ")}`,
  );
  const review = importedInScope.filter((r) => r.rowsNeedingReview > 0);
  L.push(
    `- **Rows waiting for a person:** ${review.length} imported in-scope files have rows that need review. The bulk importer refuses such files until someone decides.${review.length ? " " : ""}${review.map((r) => `${path.basename(r.file)} (${r.rowsNeedingReview})`).join("; ")}`,
  );
  L.push(
    `- **Copies:** ${all.length - uniqueFiles(all).length} files are byte-identical to another file in the folder.`,
    "",
  );

  const failed = (list: FileResult[]) => list.filter((r) => !isImported(r));
  L.push(
    `## In-scope files that did not import (${failed(inScope).length})`,
    "",
  );
  if (failed(inScope).length) {
    L.push("| File | Layout | Cause | Detail |", "| --- | --- | --- | --- |");
    for (const r of failed(inScope)) {
      L.push(
        `| ${cell(r.file)} | ${r.layout} | ${r.cause} | ${cell(r.message).slice(0, 200) || "—"} |`,
      );
    }
    L.push("");
  }
  const outside = all.filter((r) => !IN_SCOPE.includes(r.layout));
  L.push(`## Other layouts (${outside.length} files, outside CC-1456)`, "");
  const lucky = outside.filter(isImported);
  if (lucky.length) {
    L.push(
      `${lucky.length} of these imported through the generic adapters. Nothing in this report checks their values:`,
      "",
      ...lucky.map((r) => `- ${r.file} (${r.detectedType}, ${r.rows} rows)`),
      "",
    );
  }
  L.push("| Layout | Cause | Files |", "| --- | --- | ---: |");
  const groups = new Map<string, number>();
  for (const r of failed(outside)) {
    const key = `${r.layout} | ${r.cause}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  for (const [key, count] of [...groups].sort((a, b) => b[1] - a[1])) {
    L.push(`| ${key} | ${count} |`);
  }
  L.push("", "Every file, with its cause, is in `files.csv`.");
  return L.join("\n");
}

async function writeOutputs(
  results: FileResult[],
  exports: Map<string, ExportYear>,
): Promise<void> {
  const sorted = [...results].sort((a, b) => a.file.localeCompare(b.file));
  const rows = sorted.map((r) => {
    const s = r.own ? scoreRefs(r.imported, r.own) : null;
    const totals = importTotals(r);
    return {
      file: r.file,
      layout: r.layout,
      ciris_version: r.version,
      inventory_year: r.year,
      result: r.result,
      cause: r.cause,
      detected_type: r.detectedType,
      rows: r.rows,
      rows_needing_review: r.rowsNeedingReview,
      over_20mb: r.overUploadLimit,
      refs_compared: s?.compared,
      refs_within_1pct: s?.within,
      notation_compared: s?.notationCompared,
      notation_matched: s?.notationMatched,
      basic_import: totals.basic,
      basic_file: r.ownBasic,
      basic_plus_import: totals.basicPlus,
      basic_plus_file: r.ownBasicPlus,
      ecrf2_total: r.ownEcrf2Total,
      ...(r.completeness ?? {
        activityPct: null,
        unitPct: null,
        gasPct: null,
        factorPct: null,
        sourcePct: null,
        qualityPct: null,
      }),
      activity_only_rows: r.activityOnlyRows,
      lost_ecrf3_rows: r.lostEcrf3Rows,
      message: r.message,
      ms: r.ms,
    };
  });
  const csv = [
    Object.keys(rows[0] ?? {}).join(","),
    ...rows.map((row) => Object.values(row).map(csvEscape).join(",")),
  ].join("\n");
  await mkdir(OUT_DIR, { recursive: true });
  // BOM: without it Excel garbles names such as "Växjö".
  await writeFile(path.join(OUT_DIR, "files.csv"), `\uFEFF${csv}`, "utf8");
  await writeFile(
    path.join(OUT_DIR, "files.json"),
    JSON.stringify(sorted, null, 1),
    "utf8",
  );
  await writeFile(
    path.join(OUT_DIR, "report.md"),
    writeReport(sorted, exports),
    "utf8",
  );
}

async function main(): Promise<void> {
  const jsonPath = path.join(OUT_DIR, "files.json");
  const saved: FileResult[] =
    (hasFlag("--from-json") || hasFlag("--resume")) && existsSync(jsonPath)
      ? JSON.parse(await readFile(jsonPath, "utf8"))
      : [];
  const exports = await loadExport();
  if (hasFlag("--from-json")) {
    await writeOutputs(saved, exports);
    console.log(`Wrote ${OUT_DIR} from files.json`);
    return;
  }
  const only = (argValue("--only") ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const entries = await readdir(ROOT, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(
      (e) =>
        e.isFile() &&
        /\.(xlsx|xlsm|xlsb|xls|csv)$/i.test(e.name) &&
        !e.name.startsWith("~$"),
    )
    .map((e) => path.join(e.parentPath, e.name))
    .filter(
      (f) => !only.length || only.some((p) => f.toLowerCase().includes(p)),
    );
  // --only re-parses its files; everything else already saved is kept.
  const results = saved.filter(
    (r) => !only.length || !files.includes(path.join(ROOT, r.file)),
  );
  const finished = new Set(results.map((r) => path.join(ROOT, r.file)));
  const todo = files.filter((f) => !finished.has(f));
  console.log(`${todo.length} files to parse, ${results.length} kept`);
  let count = 0;
  await parseAll(ROOT, todo, async (r) => {
    results.push(r);
    count++;
    console.log(
      `[${count}/${todo.length}] ${r.result} ${r.cause} | ${r.layout} | rows=${r.rows} ${r.ms}ms | ${r.file}`,
    );
    if (count % 25 === 0) await writeOutputs(results, exports);
  });
  await writeOutputs(results, exports);
  console.log(`Wrote ${OUT_DIR}`);
}

// The scorecard script imports the parser above; only run when called directly.
if (path.basename(process.argv[1] ?? "").startsWith("cc-1456-gcom")) {
  (hasFlag("--worker") ? runWorker() : main()).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
