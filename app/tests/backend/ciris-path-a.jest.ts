import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import {
  cirisMissingEcrf3,
  cirisSheetsToParse,
  isCirisLegacyWorkbook,
  extractCirisCityContext,
  extractCirisDifferingSectors,
  extractCirisInventorySourceMetadata,
  extractCirisWorkbookTotalTonnes,
  fillCirisIppuTotals,
  isCirisIgnorableHeader,
  isCirisSheetList,
  listSpreadsheetSheetNames,
} from "@/backend/ciris-workbook";
import FileParserService from "@/backend/FileParserService";
import FileValidatorService from "@/backend/FileValidatorService";
import { classifyBulkInventoryFile } from "@/backend/InventoryFileAutoImportService";
import { detectCoarseFileKind } from "@/backend/ingest/coarse-kind";
import { shouldCommitViaGhgiRunner } from "@/backend/ingest/ghgi-run";
import { fileTypeOf } from "@/backend/InventoryFileAutoImportService";
import { isNonGpcStructuralReference } from "@/util/GHGI/reported-totals";

const FIXTURES = path.join(process.cwd(), "tests", "fixtures");
const DOWNLOADS = path.join(os.homedir(), "Downloads");

function fixture(name: string): string {
  return path.join(FIXTURES, name);
}

function downloads(name: string): string | null {
  const full = path.join(DOWNLOADS, name);
  return fs.existsSync(full) ? full : null;
}

describe("CC-1217 CIRIS Path A helpers", () => {
  it("flags CIRIS structural non-GPC refs for silent skip (CC-1406)", () => {
    expect(isNonGpcStructuralReference("I.7.3")).toBe(true);
    expect(isNonGpcStructuralReference("I.8.3")).toBe(true);
    expect(isNonGpcStructuralReference("IV.1.3")).toBe(true);
    expect(isNonGpcStructuralReference("IV.2.3")).toBe(true);
    expect(isNonGpcStructuralReference("V.1.3")).toBe(true);
    expect(isNonGpcStructuralReference("V.3.3")).toBe(true);
    expect(isNonGpcStructuralReference("III.1.3")).toBe(false);
    expect(isNonGpcStructuralReference("II.5.3")).toBe(false);
    expect(isNonGpcStructuralReference("I.1.1")).toBe(false);
  });

  it("maps xlsm uploads to xlsx coarse kind and fileType", () => {
    expect(detectCoarseFileKind("Boston.xlsm")).toBe("xlsx");
    expect(fileTypeOf("Boston.xlsm")).toBe("xlsx");
    expect(
      FileValidatorService.validateFileType(
        new File([new Uint8Array([1])], "Boston.xlsm"),
      ),
    ).toBe("xlsx");
  });

  it.each(["Barcelona.xlsb", "Rome.xls"])(
    "maps %s to xlsx coarse kind and fileType",
    (name) => {
      expect(detectCoarseFileKind(name)).toBe("xlsx");
      expect(fileTypeOf(name)).toBe("xlsx");
      expect(
        FileValidatorService.validateFileType(
          new File([new Uint8Array([1])], name),
        ),
      ).toBe("xlsx");
    },
  );

  it("ignores CIRIS-only eCRF_3 headers", () => {
    expect(isCirisIgnorableHeader("EF ID")).toBe(true);
    expect(isCirisIgnorableHeader("AD - Amount")).toBe(true);
    expect(isCirisIgnorableHeader("GPC ref. no.")).toBe(false);
  });

  it("classifies CIRIS with eCRF columns as ecrf for bulk/plugin", () => {
    const classified = classifyBulkInventoryFile({
      isValid: true,
      errors: [],
      warnings: [],
      fileType: "xlsx",
      isCIRIS: true,
      detectedColumns: { gpcRefNo: 0, sector: 1, subsector: 2, scope: 3 },
    });
    expect(classified).toEqual({ kind: "ecrf", detectedType: "ciris" });
    expect(
      shouldCommitViaGhgiRunner({
        fileType: "xlsx",
        validationResults: { isCIRIS: true },
      }),
    ).toBe(true);
  });

  it("reads eCRF_1 population and names IPPU when the Report disagrees", () => {
    expect(
      extractCirisCityContext([
        {
          name: "eCRF_1",
          rows: [
            {
              a: "Boundary",
              b: "Resident population within city boundary",
              c: 706000,
            },
            {
              a: "Boundary",
              b: "Land area (km2) within city boundary",
              c: 125,
            },
            { a: "Boundary", b: "Inventory year", c: 2023 },
            {
              a: "Boundary",
              b: "Boundary type",
              c: "Administrative boundary",
            },
          ],
        },
      ]),
    ).toEqual({
      population: 706000,
      landAreaKm2: 125,
      populationYear: 2023,
      boundaryType: "Administrative boundary",
    });
    expect(
      extractCirisInventorySourceMetadata([
        {
          name: "eCRF_1",
          rows: [
            { a: "GWP", b: "AR5" },
            { a: "Gases included", b: "CO2, CH4, N2O" },
            { a: "Inventory tool", b: "CIRIS" },
            { a: "Compiler", b: "City staff" },
          ],
        },
      ]),
    ).toEqual({
      gwp: "AR5",
      gasesIncluded: "CO2, CH4, N2O",
      inventoryTool: "CIRIS",
      compiler: "City staff",
    });
    expect(
      extractCirisDifferingSectors(
        [
          {
            name: "Report",
            rows: [
              {
                sector: "Industrial processes and product use (IPPU)",
                t: 1_400_000,
              },
              { sector: "Stationary Energy", t: 3_000_000 },
            ],
          },
        ],
        [
          { gpcRefNo: "I.1.1", totalCO2e: 3_000_000 },
          { gpcRefNo: "IV.1", totalCO2e: undefined },
        ],
        () => false,
      ),
    ).toEqual(["IV (IPPU)"]);
  });

  it("rejects CIRIS-like packs without eCRF_3", () => {
    expect(cirisMissingEcrf3(["CIRIS", "CDP", "I - Stationary"])).toBe(true);
    expect(cirisMissingEcrf3(["eCRF_3", "Report", "CIRIS"])).toBe(false);
  });

  it("treats I–VI sector tabs as a CIRIS 2.0–2.4 workbook", () => {
    const names = [
      "CIRIS",
      "I - Stationary",
      "II - Transport",
      "III - Waste",
      "IV - IPPU",
      "V - AFOLU",
      "VI - Other scope 3",
      "Results_Overview",
    ];
    expect(cirisMissingEcrf3(names)).toBe(true);
    expect(isCirisLegacyWorkbook(names)).toBe(true);
    expect(cirisSheetsToParse(names)).toEqual(
      expect.arrayContaining([
        "I - Stationary",
        "II - Transport",
        "III - Waste",
        "Results_Overview",
      ]),
    );
    expect(cirisSheetsToParse(names)).not.toContain("CIRIS");
    expect(
      classifyBulkInventoryFile({
        isValid: true,
        errors: [],
        warnings: [],
        fileType: "xlsx",
        cirisWithoutEcrf: true,
        isCIRISLegacy: true,
      }),
    ).toEqual({ kind: "ciris-legacy", detectedType: "ciris_without_ecrf" });
    expect(
      shouldCommitViaGhgiRunner({
        fileType: "xlsx",
        validationResults: { isCIRISLegacy: true, cirisWithoutEcrf: true },
      }),
    ).toBe(true);
  });

  it("selectively parses Boston CIRIS slim to eCRF_3", async () => {
    const buffer = fs.readFileSync(
      fixture("A3-04_Boston_2023_CIRIS_slim.xlsx"),
    );
    const names = await listSpreadsheetSheetNames(buffer);
    expect(
      isCirisSheetList(names) || names.some((n) => /ecrf_3/i.test(n)),
    ).toBe(true);
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.primarySheet?.name).toMatch(/^eCRF_3$/i);
    expect(parsed.sheets.every((s) => !/^Light_eCRF/i.test(s.name))).toBe(true);
    expect(parsed.primarySheet?.headers.length ?? 0).toBeGreaterThan(20);
  }, 180000);

  it("binds CIRIS EF - columns and I.2.2 N2O as tCO2e (CC-1329)", async () => {
    const buffer = fs.readFileSync(
      fixture("A3-04_Boston_2023_CIRIS_slim.xlsx"),
    );
    const file = new File([new Uint8Array(buffer)], "boston-ciris.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    expect(validation.detectedColumns?.emissionFactorUnit).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorSource).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorDescription).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorYear).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorCO2).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorCH4).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorN2O).toBeDefined();

    const parsed = await FileParserService.parseXLSX(buffer);
    const sheet = parsed.primarySheet;
    expect(sheet).toBeDefined();
    const gpcHeader = sheet!.headers.find((h) => /gpc ref/i.test(h));
    const n2oHeader = sheet!.headers.find((h) => /ghgs.*n2o/i.test(h));
    expect(gpcHeader).toBeDefined();
    expect(n2oHeader).toBeDefined();
    let n2o = 0;
    for (const row of sheet!.rows) {
      const gpc = String(row[gpcHeader!] ?? "").trim();
      if (gpc !== "I.2.2") continue;
      const raw = row[n2oHeader!];
      const value =
        typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
      if (Number.isFinite(value)) n2o += value;
    }
    expect(Math.round(n2o)).toBe(5069);
  }, 180000);

  it("parses Nairobi CIRIS slim eCRF_3 without forcing Light sheet", async () => {
    const buffer = fs.readFileSync(
      fixture("A3-05_Nairobi_2023_CIRIS_slim.xlsx"),
    );
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.primarySheet?.name).toMatch(/^eCRF_3$/i);
  }, 180000);
});

describe("CIRIS 2.5 industrial totals (CC-1456)", () => {
  const GPC = "GPC ref. no.";
  const TOTAL = "GHGs (metric tonnes CO2e) - Total CO2e";

  /** Tab cells by 1-based row and column: B = reference, D/F = totals. */
  function ippuTab(title: string): (string | number | null)[][] {
    const rows: (string | number | null)[][] = [];
    rows[13] = [null, null, "GPC ref No.", null, title, null, title];
    rows[20] = [null, "T", "IV.1", null, 1, null, 547279];
    rows[21] = [null, "T", "IV.2", null, null, null, null];
    rows[22] = [null, "T", "IV.2", null, null, null, 8800];
    return rows;
  }

  it.each(["Total tCO2e", "tCO2e total"])(
    "takes IV totals from the last %s column of the tab",
    (title) => {
      const rows = [
        { [GPC]: "IV.1", Row: 20, [TOTAL]: 4470 }, // stray number replaced
        { [GPC]: "IV.2", Row: 21, [TOTAL]: 4470 }, // no tab total: use gases
        { [GPC]: "IV.2", Row: 22, [TOTAL]: null }, // F-gases only
        { [GPC]: "IV.1", Row: 22, [TOTAL]: 5 }, // another reference's row
        { [GPC]: "I.1.1", Row: 20, [TOTAL]: 7 }, // not industrial
      ];
      fillCirisIppuTotals([GPC, "Row", TOTAL], rows, ippuTab(title));
      expect(rows.map((row) => row[TOTAL])).toEqual([547279, null, 8800, 5, 7]);
    },
  );

  it("fills eCRF_3 while parsing and does not return the tab", async () => {
    const wb = new Excel.Workbook();
    wb.addWorksheet("CIRIS");
    const ecrf3 = wb.addWorksheet("eCRF_3");
    ecrf3.addRow([GPC, "Row", TOTAL]);
    ecrf3.addRow(["IV.1", 20, null]);
    const tab = wb.addWorksheet("IV - IPPU");
    ippuTab("Total tCO2e").forEach((cells, row) =>
      cells.forEach((value, col) => {
        if (col > 0) tab.getCell(row, col).value = value;
      }),
    );
    const parsed = await FileParserService.parseXLSX(
      Buffer.from(await wb.xlsx.writeBuffer()),
    );
    expect(parsed.primarySheet?.rows[0]?.[TOTAL]).toBe(547279);
    expect(parsed.sheets.map((sheet) => sheet.name)).toEqual(["eCRF_3"]);
  });
});

describe("CC-1217 full CIRIS workbooks (local Downloads)", () => {
  const boston = downloads("Boston, USA 2023 Final CIRIS (2025).xlsm");
  const buenos = downloads("CIRIS_BuenosAires_GEI_2020_CDP.xlsx");

  it("filters full Boston xlsm to eCRF_3 + Report/Overview", async () => {
    if (!boston) return;
    const buffer = fs.readFileSync(boston);
    const names = await listSpreadsheetSheetNames(buffer);
    expect(names.length).toBeGreaterThan(40);
    expect(isCirisSheetList(names)).toBe(true);
    expect(cirisSheetsToParse(names)).toEqual(
      expect.arrayContaining(["eCRF_3", "eCRF_1", "Report"]),
    );
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.isCIRIS).toBe(true);
    expect(parsed.sheets.map((s) => s.name)).toEqual(
      expect.arrayContaining(["eCRF_3", "eCRF_1", "Report"]),
    );
    expect(extractCirisCityContext(parsed.sheets)).toEqual(
      expect.objectContaining({
        population: 706000,
        landAreaKm2: 125,
      }),
    );
    expect(parsed.sheets.length).toBeLessThanOrEqual(5);
    expect(parsed.primarySheet?.name).toBe("eCRF_3");
    const total = extractCirisWorkbookTotalTonnes(parsed.sheets);
    expect(total).toBeGreaterThan(5_000_000);
    expect(Math.round(total!)).toBe(5_555_289);
  }, 120000);

  it("detects Buenos Aires CIRIS and keeps eCRF_3", async () => {
    if (!buenos) return;
    const buffer = fs.readFileSync(buenos);
    const names = await listSpreadsheetSheetNames(buffer);
    expect(isCirisSheetList(names)).toBe(true);
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.isCIRIS).toBe(true);
    expect(parsed.primarySheet?.name).toMatch(/^eCRF_3$/i);
    expect(parsed.sheets.length).toBeLessThanOrEqual(5);
  }, 120000);
});
