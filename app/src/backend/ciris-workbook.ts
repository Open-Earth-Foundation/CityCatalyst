import JSZip from "jszip";
import * as XLSX from "xlsx";

/** First bytes of an OLE file, the container of Excel 97–2003 .xls. */
const OLE_SIGNATURE = Buffer.from("d0cf11e0a1b11ae1", "hex");

/**
 * True for the binary formats ExcelJS cannot read: .xls (an OLE file) and
 * .xlsb (a zip like .xlsx, but with xl/workbook.bin instead of workbook.xml).
 */
export async function isBinaryExcelWorkbook(buffer: Buffer): Promise<boolean> {
  if (buffer.subarray(0, OLE_SIGNATURE.length).equals(OLE_SIGNATURE)) {
    return true;
  }
  // Not a zip ("PK"): let the normal loader report the bad file.
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false;
  const zip = await JSZip.loadAsync(buffer);
  return zip.file("xl/workbook.bin") !== null;
}

/**
 * Convert an .xls or .xlsb to an xlsx buffer ExcelJS can load.
 * Pass keepSheetNames to avoid expanding every CIRIS helper tab.
 */
export function binaryExcelToXlsxBuffer(
  buffer: Buffer,
  keepSheetNames?: string[],
): Buffer {
  const wb = XLSX.read(buffer, {
    type: "buffer",
    cellDates: true,
    sheets: keepSheetNames?.length ? keepSheetNames : undefined,
  });
  if (keepSheetNames?.length) {
    const keep = new Set(keepSheetNames);
    for (const name of [...wb.SheetNames]) {
      if (keep.has(name)) continue;
      delete wb.Sheets[name];
      wb.SheetNames.splice(wb.SheetNames.indexOf(name), 1);
    }
  }
  if (wb.SheetNames.length === 0) {
    throw new Error("Requested sheets were not found in the workbook");
  }
  const out = XLSX.write(wb, {
    type: "buffer",
    bookType: "xlsx",
    compression: true,
  });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

/** CIRIS eCRF_3 extras that must not show as "needs mapping". */
export const CIRIS_ECRF3_IGNORE_HEADERS = [
  "Active",
  "Row",
  "Sheet",
  "AD - Amount",
  "AD conversion - Default",
  "AD - override",
  "AD Unit",
  "AD conversion - EF Unit",
  "Description",
  "Description of method(s) used or explanation for using notation key(s)",
  "Fleet type",
  "Transport_method",
  "Type of waste",
  "Industrial process/Product use",
  "AD - Source",
  "AD - Data Quality",
  "EF - Unit",
  "EF - CO2",
  "EF- CH4",
  "EF - N2O",
  "EF - Total CO2e",
  "EF - Biogenic CO2",
  "Oxidation factor-default",
  "Oxidation factor-override",
  "Emission factor - Oxidation factor",
  "EF ID",
  "I.4.4 Sub-category",
] as const;

const CIRIS_SHEET_INDICATORS =
  /^(ciris|cdp|overview|summary|boundary|governance|city information|disclosure|questionnaire|report|home|gpc)$/i;

/** Sheets loaded for CIRIS Path A + Report reconciliation. Prefer exact eCRF_3. */
export const CIRIS_PARSE_SHEET_NAMES = [
  "eCRF_3",
  "eCRF_1",
  "Report",
  "Results_Overview",
] as const;

export function sheetNameLooksLikeEcrf3(name: string): boolean {
  return /^ecrf_3$/i.test(name.trim());
}

export function preferEcrf3SheetName(names: string[]): string | undefined {
  return (
    names.find((name) => name === "eCRF_3") ??
    names.find((name) => sheetNameLooksLikeEcrf3(name))
  );
}

/**
 * CIRIS Standard workbooks expose eCRF_3 plus CIRIS/CDP helper sheets.
 * Do not treat Light_eCRF_3 alone as enough.
 */
export function isCirisSheetList(sheetNames: string[]): boolean {
  const hasEcrf3 = sheetNames.some(sheetNameLooksLikeEcrf3);
  if (!hasEcrf3) return false;
  const hasCirisSheets = sheetNames.some((name) =>
    CIRIS_SHEET_INDICATORS.test(name.trim()),
  );
  return sheetNames.length > 5 || hasCirisSheets;
}

/** CIRIS 2.0–2.4 activity tabs (eCRF_3 is a later flatten of these). */
export function isCirisLegacySectorSheet(name: string): boolean {
  const n = name.trim();
  // CIRIS 0.9/1.9 also ship calculated copies of each tab ("I - Stationary (SI)",
  // "I - StationaryOut"). Reading those as well double-counts every emission.
  if (/(\(SI\)|Out)$/i.test(n)) return false;
  return (
    /^I\s*[-–.]\s*Stationary/i.test(n) ||
    /^II\s*[-–.]\s*Transport/i.test(n) ||
    /^III\s*[-–.]\s*Waste/i.test(n) ||
    /^IV\s*[-–.]\s*IPPU/i.test(n) ||
    /^V\s*[-–.]\s*AFOLU/i.test(n) ||
    /^VI\s*[-–.]\s*/i.test(n)
  );
}

export function cirisLegacySectorSheetNames(sheetNames: string[]): string[] {
  return sheetNames.filter(isCirisLegacySectorSheet);
}

export function cirisHasLegacySectorSheets(sheetNames: string[]): boolean {
  return cirisLegacySectorSheetNames(sheetNames).length >= 3;
}

/** The "IV - IPPU" tab, which holds the full industrial totals. */
export function cirisIppuSheetName(sheetNames: string[]): string | undefined {
  return sheetNames.find(
    (name) => isCirisLegacySectorSheet(name) && /^IV\b/i.test(name.trim()),
  );
}

/** True for a "Total tCO2e" column title ("tCO2e total" in the French template). */
const isTotalCo2eTitle = (value: unknown): boolean =>
  /^(total\s*t?\s*co2\s*e|t?\s*co2\s*e\s*total)$/i.test(
    String(value ?? "").trim(),
  );

/**
 * Take the industrial (IV) totals of eCRF_3 from the "IV - IPPU" tab.
 *
 * The CIRIS 2.5 template points eCRF_3 "Total CO2e" for IV rows at the wrong
 * column (usually empty, sometimes a stray number), and eCRF_3 has no columns
 * for PFC, HFC, SF6 or NF3. Without this, those rows import with only CO2, CH4
 * and N2O, or not at all (CC-1456).
 * The eCRF_3 helper column "Row" says which tab row each line came from.
 *
 * @param ecrf3Rows - parsed eCRF_3 rows; changed in place
 * @param ippuRows - tab cells by 1-based row and column, already flattened
 */
export function fillCirisIppuTotals(
  ecrf3Headers: string[],
  ecrf3Rows: Record<string, string | number | null>[],
  ippuRows: (string | number | null)[][],
): void {
  const gpcHeader = ecrf3Headers.find((h) => /^gpc ref/i.test(h.trim()));
  const totalHeader = ecrf3Headers.find((h) =>
    /^ghgs.*- total co2e$/i.test(h.trim()),
  );
  const titleRow = ippuRows.find((row) => row?.some(isTotalCo2eTitle));
  if (!gpcHeader || !totalHeader || !titleRow) return;
  // The last total is the calculated one that the Report adds up.
  const totalCol = titleRow.findLastIndex(isTotalCo2eTitle);

  for (const row of ecrf3Rows) {
    const gpcRef = String(row[gpcHeader] ?? "").trim();
    if (!/^IV\./i.test(gpcRef)) continue;
    const source = ippuRows[Number(row["Row"])];
    // Column B is the GPC reference: never copy from a row it does not match.
    if (String(source?.[2] ?? "").trim() !== gpcRef) continue;
    // Without a tab total, null lets the import add up the gases instead.
    row[totalHeader] = numericCell(source[totalCol]) || null;
  }
}

/** CIRIS-like workbook with no usable eCRF_3 (e.g. older packs without the tab). */
export function cirisMissingEcrf3(sheetNames: string[]): boolean {
  const looksCiris =
    sheetNames.some((name) => /^ciris$/i.test(name.trim())) ||
    sheetNames.some((name) => /cdp|disclosure|questionnaire/i.test(name)) ||
    cirisHasLegacySectorSheets(sheetNames);
  return looksCiris && !sheetNames.some(sheetNameLooksLikeEcrf3);
}

/** Older CIRIS that Path A can read from sector activity tabs. */
export function isCirisLegacyWorkbook(sheetNames: string[]): boolean {
  return cirisMissingEcrf3(sheetNames) && cirisHasLegacySectorSheets(sheetNames);
}

export function cirisSheetsToParse(sheetNames: string[]): string[] {
  const ecrf3 = preferEcrf3SheetName(sheetNames);
  const keep = new Set<string>();
  if (ecrf3) {
    keep.add(ecrf3);
    const ippu = cirisIppuSheetName(sheetNames);
    if (ippu) keep.add(ippu);
  } else {
    // CIRIS 2.0–2.4: activity lives on I–VI, not a flattened eCRF_3 tab.
    for (const name of cirisLegacySectorSheetNames(sheetNames)) {
      keep.add(name);
    }
  }
  for (const name of sheetNames) {
    if (
      /^ecrf_1$/i.test(name) ||
      /^report$/i.test(name) ||
      /^results_overview$/i.test(name)
    ) {
      keep.add(name);
    }
  }
  return [...keep];
}

export function isCirisIgnorableHeader(header: string): boolean {
  const normalized = header.trim().toLowerCase();
  if (!normalized) return false;
  // CIRIS sometimes emits a stray numeric header from a formula column.
  if (/^\d+(\.\d+)?$/.test(normalized)) return true;
  return CIRIS_ECRF3_IGNORE_HEADERS.some(
    (known) => known.toLowerCase() === normalized,
  );
}

/**
 * Read sheet names from an xlsx/xlsm zip without materializing cell data.
 * .xls and .xlsb have no workbook.xml, so SheetJS reads their names.
 */
export async function listSpreadsheetSheetNames(
  buffer: Buffer,
): Promise<string[]> {
  if (await isBinaryExcelWorkbook(buffer)) {
    const wb = XLSX.read(buffer, { type: "buffer", bookSheets: true });
    return wb.SheetNames.slice();
  }
  const zip = await JSZip.loadAsync(buffer);
  const workbookXml = await zip.file("xl/workbook.xml")?.async("text");
  if (!workbookXml) return [];
  const names: string[] = [];
  const sheetTag =
    /<sheet\b[^>]*\bname="([^"]+)"[^>]*>|<sheet\b[^>]*\bname='([^']+)'[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = sheetTag.exec(workbookXml))) {
    const name = (match[1] ?? match[2] ?? "").trim();
    if (name) names.push(decodeXmlEntities(name));
  }
  return names;
}

function decodeXmlEntities(value: string): string {
  // Decode &amp; last so sequences like &amp;lt; stay a single unescape.
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Build a smaller xlsx that only contains the named worksheets so ExcelJS
 * never expands the full CIRIS template into memory.
 */
export async function filterSpreadsheetToSheets(
  buffer: Buffer,
  keepSheetNames: string[],
): Promise<Buffer> {
  if (keepSheetNames.length === 0) {
    throw new Error("At least one sheet must be kept");
  }
  if (await isBinaryExcelWorkbook(buffer)) {
    return binaryExcelToXlsxBuffer(buffer, keepSheetNames);
  }
  const keep = new Set(keepSheetNames);
  const zip = await JSZip.loadAsync(buffer);
  const workbookPath = "xl/workbook.xml";
  const relsPath = "xl/_rels/workbook.xml.rels";
  const contentTypesPath = "[Content_Types].xml";
  const workbookXml = await zip.file(workbookPath)?.async("text");
  const relsXml = await zip.file(relsPath)?.async("text");
  const contentTypesXml = await zip.file(contentTypesPath)?.async("text");
  if (!workbookXml || !relsXml || !contentTypesXml) {
    throw new Error("Invalid spreadsheet package");
  }

  const sheets: { name: string; rId: string; fullTag: string }[] = [];
  const sheetTag =
    /<sheet\b[^>]*\/>|<sheet\b[^>]*>\s*<\/sheet>/gi;
  let match: RegExpExecArray | null;
  while ((match = sheetTag.exec(workbookXml))) {
    const fullTag = match[0];
    const name =
      decodeXmlEntities(
        /name="([^"]+)"/i.exec(fullTag)?.[1] ??
          /name='([^']+)'/i.exec(fullTag)?.[1] ??
          "",
      ).trim();
    const rId =
      /r:id="([^"]+)"/i.exec(fullTag)?.[1] ??
      /r:id='([^']+)'/i.exec(fullTag)?.[1] ??
      "";
    if (name && rId) sheets.push({ name, rId, fullTag });
  }

  const keptSheets = sheets.filter((sheet) => keep.has(sheet.name));
  if (keptSheets.length === 0) {
    throw new Error("Requested sheets were not found in the workbook");
  }

  const ridToTarget = new Map<string, string>();
  const relTag =
    /<Relationship\b[^>]*\/>|<Relationship\b[^>]*>\s*<\/Relationship>/gi;
  while ((match = relTag.exec(relsXml))) {
    const tag = match[0];
    const id =
      /Id="([^"]+)"/i.exec(tag)?.[1] ?? /Id='([^']+)'/i.exec(tag)?.[1] ?? "";
    const target =
      /Target="([^"]+)"/i.exec(tag)?.[1] ??
      /Target='([^']+)'/i.exec(tag)?.[1] ??
      "";
    if (id && target) ridToTarget.set(id, target.replace(/^\.\//, ""));
  }

  const keptTargets = new Set<string>();
  for (const sheet of keptSheets) {
    const target = ridToTarget.get(sheet.rId);
    if (target) keptTargets.add(target.replace(/^\/+/, ""));
  }

  // Drop worksheet parts that are not kept.
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normalized = path.replace(/^\/+/, "");
    if (!normalized.startsWith("xl/worksheets/")) continue;
    if (normalized.includes("/_rels/")) continue;
    const relative = normalized.slice("xl/".length);
    if (!keptTargets.has(relative) && !keptTargets.has(normalized)) {
      zip.remove(path);
      const base = relative.split("/").pop();
      const sheetRels = `xl/worksheets/_rels/${base}.rels`;
      if (zip.file(sheetRels)) zip.remove(sheetRels);
    }
  }

  // ExcelJS crashes if sheet drawing/vml rels point at parts we do not need.
  // Strip those relationships, drawing tags in sheet XML, and drop media/vba.
  for (const sheet of keptSheets) {
    const target = ridToTarget.get(sheet.rId);
    if (!target) continue;
    const sheetPath = target.startsWith("xl/")
      ? target
      : `xl/${target.replace(/^\/+/, "")}`;
    const base = target.split("/").pop();
    const sheetXml = await zip.file(sheetPath)?.async("text");
    if (sheetXml) {
      const cleanedSheet = sheetXml
        .replace(/<drawing\b[^>]*\/>/gi, "")
        .replace(/<drawing\b[^>]*>[\s\S]*?<\/drawing>/gi, "")
        .replace(/<legacyDrawing\b[^>]*\/>/gi, "")
        .replace(/<legacyDrawingHF\b[^>]*\/>/gi, "")
        .replace(/<oleObjects\b[^>]*>[\s\S]*?<\/oleObjects>/gi, "")
        .replace(/<controls\b[^>]*>[\s\S]*?<\/controls>/gi, "")
        // NICCDIES .xlsm sheets keep hyperlink rIds after rels are stripped;
        // ExcelJS then crashes on rels[hyperlink.rId].Target.
        .replace(/<hyperlinks\b[^>]*>[\s\S]*?<\/hyperlinks>/gi, "")
        .replace(/<tableParts\b[^>]*>[\s\S]*?<\/tableParts>/gi, "");
      zip.file(sheetPath, cleanedSheet);
    }
    const sheetRelsPath = `xl/worksheets/_rels/${base}.rels`;
    const sheetRelsXml = await zip.file(sheetRelsPath)?.async("text");
    if (!sheetRelsXml) continue;
    const cleaned = sheetRelsXml.replace(relTag, (tag) => {
      const relType =
        /Type="([^"]+)"/i.exec(tag)?.[1] ??
        /Type='([^']+)'/i.exec(tag)?.[1] ??
        "";
      if (
        /drawing|vml|chart|hyperlink|printerSettings|oleObject|ctrlProp/i.test(
          relType,
        )
      ) {
        return "";
      }
      return tag;
    });
    zip.file(sheetRelsPath, cleaned);
  }

  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (
      /^xl\/(drawings|charts|media|embeddings|activeX|printerSettings|cdata)\//i.test(
        path,
      ) ||
      /vbaProject/i.test(path) ||
      /xl\/calcChain\.xml$/i.test(path)
    ) {
      zip.remove(path);
    }
  }

  const sheetsXml = keptSheets
    .map((sheet, index) =>
      sheet.fullTag
        .replace(/\bsheetId="[^"]*"/i, `sheetId="${index + 1}"`)
        .replace(/\bsheetId='[^']*'/i, `sheetId='${index + 1}'`),
    )
    .join("");
  let nextWorkbookXml = workbookXml.replace(
    /<sheets\b[^>]*>[\s\S]*?<\/sheets>/i,
    `<sheets>${sheetsXml}</sheets>`,
  );
  // Drop workbook-level drawing/vba pointers that confuse ExcelJS after pruning.
  nextWorkbookXml = nextWorkbookXml
    .replace(/<vbaProject[^>]*\/>/gi, "")
    .replace(/<legacyDrawing[^>]*\/>/gi, "");
  zip.file(workbookPath, nextWorkbookXml);

  // Keep only relationships for retained sheets (plus non-worksheet/core rels).
  const keptRels = new Set(keptSheets.map((sheet) => sheet.rId));
  const nextRels = relsXml.replace(relTag, (tag) => {
    const id =
      /Id="([^"]+)"/i.exec(tag)?.[1] ?? /Id='([^']+)'/i.exec(tag)?.[1] ?? "";
    const target =
      /Target="([^"]+)"/i.exec(tag)?.[1] ??
      /Target='([^']+)'/i.exec(tag)?.[1] ??
      "";
    if (/worksheets\//i.test(target) && !keptRels.has(id)) return "";
    if (/vbaProject|drawings\/|charts\//i.test(target)) return "";
    return tag;
  });
  zip.file(relsPath, nextRels);

  let nextContentTypes = contentTypesXml.replace(
    /<Override\b[^>]*PartName="\/xl\/worksheets\/[^"]+"[^>]*\/>/gi,
    (tag) => {
      const part =
        /PartName="([^"]+)"/i.exec(tag)?.[1]?.replace(/^\//, "") ?? "";
      const relative = part.startsWith("xl/") ? part.slice(3) : part;
      return keptTargets.has(relative) || keptTargets.has(part) ? tag : "";
    },
  );
  nextContentTypes = nextContentTypes.replace(
    /<Override\b[^>]*PartName="\/xl\/(drawings|charts|media|embeddings|activeX|printerSettings|cdata)\/[^"]+"[^>]*\/>/gi,
    "",
  );
  nextContentTypes = nextContentTypes.replace(
    /<Override\b[^>]*PartName="[^"]*vbaProject[^"]*"[^>]*\/>/gi,
    "",
  );
  zip.file(contentTypesPath, nextContentTypes);

  return Buffer.from(
    await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
  );
}

function numericCell(value: string | number | null | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Best-effort city total from CIRIS Results_Overview / Report rows.
 * Prefers a row whose label is exactly TOTAL (Overview BASIC/BASIC+).
 */
export function extractCirisReportTotalTonnes(
  rows: Record<string, string | number | null>[],
): number | undefined {
  let exactTotal: number | undefined;
  let labeledTotal: number | undefined;

  for (const row of rows) {
    const values = Object.values(row);
    const texts = values.map((value) => String(value ?? "").trim());
    const isExactTotalRow = texts.some((text) => /^total$/i.test(text));
    const label = texts.join(" ").toLowerCase();
    const looksLikeTotal =
      isExactTotalRow ||
      /\b(grand total|city total|inventory total|ghg total|emisiones totales)\b/.test(
        label,
      );
    if (!looksLikeTotal) continue;

    for (const value of values) {
      const parsed = numericCell(value);
      // Ignore population / GDP-scale noise and tiny placeholders.
      if (parsed == null || parsed < 10_000) continue;
      if (isExactTotalRow) {
        exactTotal =
          exactTotal == null ? parsed : Math.max(exactTotal, parsed);
      } else {
        labeledTotal =
          labeledTotal == null ? parsed : Math.max(labeledTotal, parsed);
      }
    }
  }

  return exactTotal ?? labeledTotal;
}

/** Prefer Results_Overview (cached BASIC totals) over Report (often formula-only). */
export function extractCirisWorkbookTotalTonnes(
  sheets: Array<{ name: string; rows: Record<string, string | number | null>[] }>,
): number | undefined {
  const overview = sheets.find((sheet) =>
    /^results_overview$/i.test(sheet.name),
  );
  const report = sheets.find((sheet) => /^report$/i.test(sheet.name));
  return (
    (overview ? extractCirisReportTotalTonnes(overview.rows) : undefined) ??
    (report ? extractCirisReportTotalTonnes(report.rows) : undefined)
  );
}

/** Sum eCRF_3 importable totals, excluding GPC refs left out of inventory totals. */
export function sumCirisEcrfImportedTonnes(
  rows: Array<{
    gpcRefNo?: string;
    totalCO2e?: number;
    co2?: number;
    ch4?: number;
    n2o?: number;
    errors?: string[];
    omitFromTotal?: boolean;
  }>,
  isOmitted: (gpcRefNo?: string | null) => boolean,
): number {
  let sum = 0;
  for (const row of rows) {
    if (row.errors && row.errors.length > 0) continue;
    if (row.omitFromTotal || isOmitted(row.gpcRefNo)) continue;
    const value =
      typeof row.totalCO2e === "number" && Number.isFinite(row.totalCO2e)
        ? row.totalCO2e
        : [row.co2, row.ch4, row.n2o].reduce<number>(
            (acc, part) =>
              acc + (typeof part === "number" && Number.isFinite(part) ? part : 0),
            0,
          );
    if (value !== 0) sum += value;
  }
  return sum;
}

export type CirisCityContext = {
  population?: number;
  populationYear?: number;
  landAreaKm2?: number;
  /** e.g. "Administrative boundary" from CIRIS eCRF_1. */
  boundaryType?: string;
};

/** Inventory-level fields from CIRIS eCRF_1 (kept with the import, not city master). */
export type CirisInventorySourceMetadata = {
  gwp?: string;
  gasesIncluded?: string;
  inventoryTool?: string;
  methodology?: string;
  compiler?: string;
  /** eCRF_1 "Webpage" under Compiler/contact. */
  webpage?: string;
};

function rowLabelAndNumber(
  row: Record<string, string | number | null>,
): { label: string; value?: number; text?: string } {
  const texts: string[] = [];
  let value: number | undefined;
  for (const cell of Object.values(row)) {
    const parsed = numericCell(cell);
    if (parsed != null) {
      value = parsed;
      continue;
    }
    const text = String(cell ?? "").trim();
    if (text) texts.push(text);
  }
  // Label cells usually precede the value cell; last non-numeric text is the value.
  const text =
    texts.length > 1 ? texts[texts.length - 1] : texts.length === 1 ? texts[0] : undefined;
  return {
    label: texts.join(" ").toLowerCase(),
    value,
    text,
  };
}

function ecrf1Sheet(
  sheets: Array<{ name: string; rows: Record<string, string | number | null>[] }>,
) {
  return sheets.find((item) => /^ecrf_1$/i.test(item.name));
}

/** Population, inventory year, land area, and boundary type from CIRIS eCRF_1. */
export function extractCirisCityContext(
  sheets: Array<{ name: string; rows: Record<string, string | number | null>[] }>,
): CirisCityContext | undefined {
  const sheet = ecrf1Sheet(sheets);
  if (!sheet) return undefined;
  const context: CirisCityContext = {};
  for (const row of sheet.rows) {
    const { label, value, text } = rowLabelAndNumber(row);
    if (/resident population within city boundary/i.test(label) && value != null) {
      context.population = value;
    } else if (/land area \(km2\) within city boundary/i.test(label) && value != null) {
      context.landAreaKm2 = value;
    } else if (
      (/^boundary inventory year$|^inventory year$/.test(label) ||
        /boundary inventory year/i.test(label)) &&
      value != null
    ) {
      if (value >= 1900 && value <= 2100) context.populationYear = value;
    } else if (
      /geographic boundary/i.test(label) &&
      text &&
      // Skip label-echoes when the value cell is empty / mis-keyed.
      !/^(geographic boundary|boundary type|type of boundary)$/i.test(text)
    ) {
      // Prefer the geographic-boundary cell over looser "boundary type" matches
      // (e.g. "Type of economy" must not become boundaryType).
      context.boundaryType = text;
    } else if (
      !context.boundaryType &&
      /boundary type|type of boundary/i.test(label) &&
      text &&
      !/type of economy/i.test(label) &&
      !/^(geographic boundary|boundary type|type of boundary)$/i.test(text)
    ) {
      context.boundaryType = text;
    }
  }
  if (
    context.population == null &&
    context.landAreaKm2 == null &&
    context.populationYear == null &&
    context.boundaryType == null
  ) {
    return undefined;
  }
  return context;
}

/** GWP, gases, tool, methodology, and compiler from CIRIS eCRF_1. */
export function extractCirisInventorySourceMetadata(
  sheets: Array<{ name: string; rows: Record<string, string | number | null>[] }>,
): CirisInventorySourceMetadata | undefined {
  const sheet = ecrf1Sheet(sheets);
  if (!sheet) return undefined;
  const meta: CirisInventorySourceMetadata = {};
  for (const row of sheet.rows) {
    const { label, text, value } = rowLabelAndNumber(row);
    const stringValue =
      text ?? (value != null ? String(value) : undefined);
    if (!stringValue) continue;
    // Skip the free-text "please explain GWP" prompt row — it is not the GWP value.
    if (/please explain your choice of gwp/i.test(label)) {
      continue;
    }
    // When the value cell is missing, rowLabelAndNumber echoes the label as
    // `text`. Never persist field-name echoes (breaks eCRF_1 re-export).
    const normalizedValue = stringValue.toLowerCase().replace(/\s+/g, " ").trim();
    if (
      /^(inventory tool used|greenhouse gases included in inventory|global warming potential|description of overall methodology and tools used|compiler name|webpage)$/i.test(
        normalizedValue,
      )
    ) {
      continue;
    }
    if (
      /global warming potential/i.test(label) ||
      (/\bgwp\b/i.test(label) && !/explain/i.test(label))
    ) {
      meta.gwp = stringValue;
    } else if (/gases included|ghgs included/i.test(label)) {
      meta.gasesIncluded = stringValue;
    } else if (/inventory tool|tool used|reporting tool/i.test(label)) {
      meta.inventoryTool = stringValue;
    } else if (
      /description of overall methodology|methodology and tools used/i.test(
        label,
      ) ||
      (/methodology|methodologies used|gpc methodology/i.test(label) &&
        !/activity data/i.test(label))
    ) {
      meta.methodology = stringValue;
    } else if (
      /compiler name/i.test(label) ||
      (/^compiler\b/i.test(label) &&
        !/contact|email|department|webpage|website/i.test(label))
    ) {
      meta.compiler = stringValue;
    } else if (/\bwebpage\b|web page|\bwebsite\b/i.test(label)) {
      meta.webpage = stringValue;
    }
  }
  if (
    meta.gwp == null &&
    meta.gasesIncluded == null &&
    meta.inventoryTool == null &&
    meta.methodology == null &&
    meta.compiler == null &&
    meta.webpage == null
  ) {
    return undefined;
  }
  return meta;
}

const CIRIS_SECTOR_REPORT_LABELS: Array<{
  prefix: string;
  display: string;
  match: RegExp;
}> = [
  {
    prefix: "I",
    display: "I (Stationary Energy)",
    match: /stationary energy/i,
  },
  { prefix: "II", display: "II (Transportation)", match: /transport/i },
  { prefix: "III", display: "III (Waste)", match: /\bwaste\b/i },
  {
    prefix: "IV",
    display: "IV (IPPU)",
    match: /ippu|industrial processes?\s*(and|&)?\s*product/i,
  },
  {
    prefix: "V",
    display: "V (AFOLU)",
    match: /\bafolu\b|agriculture,?\s*forestry/i,
  },
];

function gpcSectorPrefix(gpcRefNo?: string): string | undefined {
  const match = gpcRefNo?.trim().match(/^([IVX]+)\b/i);
  return match?.[1]?.toUpperCase();
}

/**
 * Report/Overview sector totals that disagree with eCRF_3 (e.g. IPPU valued
 * on the Report while eCRF_3 is NO).
 */
export function extractCirisDifferingSectors(
  sheets: Array<{ name: string; rows: Record<string, string | number | null>[] }>,
  importedRows: Array<{
    gpcRefNo?: string;
    totalCO2e?: number;
    co2?: number;
    ch4?: number;
    n2o?: number;
    errors?: string[];
  }>,
  isOmitted: (gpcRefNo?: string | null) => boolean,
): string[] {
  const importedByPrefix = new Map<string, number>();
  for (const row of importedRows) {
    if (row.errors && row.errors.length > 0) continue;
    if (isOmitted(row.gpcRefNo)) continue;
    const prefix = gpcSectorPrefix(row.gpcRefNo);
    if (!prefix) continue;
    const value =
      typeof row.totalCO2e === "number" && Number.isFinite(row.totalCO2e)
        ? row.totalCO2e
        : [row.co2, row.ch4, row.n2o].reduce<number>(
            (acc, part) =>
              acc +
              (typeof part === "number" && Number.isFinite(part) ? part : 0),
            0,
          );
    importedByPrefix.set(prefix, (importedByPrefix.get(prefix) ?? 0) + value);
  }

  const reportSheets = sheets.filter(
    (sheet) =>
      /^report$/i.test(sheet.name) || /^results_overview$/i.test(sheet.name),
  );
  const reportByPrefix = new Map<string, number>();
  for (const sheet of reportSheets) {
    for (const row of sheet.rows) {
      const { label, value } = rowLabelAndNumber(row);
      if (value == null || value < 10_000) continue;
      for (const sector of CIRIS_SECTOR_REPORT_LABELS) {
        if (!sector.match.test(label)) continue;
        const previous = reportByPrefix.get(sector.prefix);
        reportByPrefix.set(
          sector.prefix,
          previous == null ? value : Math.max(previous, value),
        );
      }
    }
  }

  const differing: string[] = [];
  for (const sector of CIRIS_SECTOR_REPORT_LABELS) {
    const reported = reportByPrefix.get(sector.prefix);
    if (reported == null) continue;
    const imported = importedByPrefix.get(sector.prefix) ?? 0;
    const deviation = Math.abs(imported - reported) / Math.abs(reported);
    if (deviation > 0.01) differing.push(sector.display);
  }
  return differing;
}
