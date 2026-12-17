/**
 * CC-1406 Phase B — Nairobi 2023 CIRIS fixture.
 * Real file: tests/fixtures/A3-05_Nairobi_2023_eCRF_only.xlsx
 * (same eCRF_1 / eCRF_3 content as the shared Nairobi CIRIS workbook).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import Excel from "exceljs";
import {
  extractCirisCityContext,
  extractCirisInventorySourceMetadata,
} from "@/backend/ciris-workbook";
import FileParserService from "@/backend/FileParserService";
import FileValidatorService from "@/backend/FileValidatorService";
import ECRFImportService from "@/backend/ECRFImportService";
import ECRFDownloadService from "@/backend/ECRFDownloadService";
import { db } from "@/models";
import type { InventoryWithInventoryValuesAndActivityValues } from "@/util/types";

const NAIROBI = path.join(
  process.cwd(),
  "tests/fixtures/A3-05_Nairobi_2023_eCRF_only.xlsx",
);

/** Ground truth from Nairobi eCRF_1 (shared CIRIS inventory). */
const NAIROBI_CITY_CONTEXT = {
  population: 4750056,
  landAreaKm2: 707,
  populationYear: 2023,
  boundaryType: "County",
};

const NAIROBI_SOURCE_META = {
  gwp: "IPCC Fifth Assessment Report (2013)",
  gasesIncluded: "CO2, CH4, N2O",
  inventoryTool: "CIRIS Standard 2,5",
  methodology:
    "Aimed to compile this using local data with bottom up calculations where possible but had to use scaled national data for several data points.",
  compiler: "Katharina Schmitt",
  webpage: "ricardo.com",
};

const NAIROBI_IV1_AD_SOURCE =
  "The Kenya National Greenhouse Gases (GHG) Inventory Report (NIR) 1995-2015";

function sheet1CellByLabel(
  sheet: Excel.Worksheet,
  labelNeedle: string,
): Excel.CellValue | undefined {
  const want = labelNeedle.toLowerCase().trim();
  let found: Excel.CellValue | undefined;
  sheet.eachRow((row) => {
    const label = String(row.getCell(2).value ?? "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    if (label === want || label.startsWith(want)) {
      found = row.getCell(3).value;
    }
  });
  return found;
}

function sheet3RowByGpc(sheet: Excel.Worksheet | undefined, gpc: string) {
  let found: Excel.Row | undefined;
  sheet?.eachRow((row) => {
    if (row.getCell(2).value === gpc) found = row;
  });
  return found;
}

describe("CC-1406 Phase B — Nairobi CIRIS fixture", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("extracts eCRF_1 city context and inventory metadata from Nairobi", async () => {
    const buffer = readFileSync(NAIROBI);
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.sheets.some((s) => /^ecrf_1$/i.test(s.name))).toBe(true);

    expect(extractCirisCityContext(parsed.sheets)).toEqual(NAIROBI_CITY_CONTEXT);
    expect(extractCirisInventorySourceMetadata(parsed.sheets)).toEqual(
      NAIROBI_SOURCE_META,
    );
    // Geographic boundary wins; "Type of economy" (Services) must not leak in.
    expect(extractCirisCityContext(parsed.sheets)?.boundaryType).toBe("County");
    expect(extractCirisCityContext(parsed.sheets)?.boundaryType).not.toBe(
      "Services",
    );
  }, 60000);

  it("rejects label-echo GWP/boundary rows (synthetic regression)", () => {
    expect(
      extractCirisInventorySourceMetadata([
        {
          name: "eCRF_1",
          rows: [
            { a: "Global Warming Potential" },
            {
              a: "Please explain your choice of GWP (if not AR4 or AR5)",
              b: "because AR5",
            },
            { a: "Inventory tool used", b: "Inventory tool used" },
            { a: "Compiler name", b: "Katharina Schmitt" },
          ],
        },
      ]),
    ).toEqual({ compiler: "Katharina Schmitt" });
    expect(
      extractCirisCityContext([
        {
          name: "eCRF_1",
          rows: [
            { a: "Geographic boundary" },
            { a: "Geographic boundary", b: "County" },
            { a: "Type of economy", b: "Services" },
            { a: "Resident population within city boundary", b: 4750056 },
          ],
        },
      ]),
    ).toEqual({
      population: 4750056,
      boundaryType: "County",
    });
  });

  it("imports Nairobi IV.1 notation AD source/quality and I.1.2 EF total/quality", async () => {
    jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([] as never);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockResolvedValue({
      sectorId: "sector",
      subsectorId: "subsector",
      subcategoryId: "subcategory",
      scopeId: "scope",
    } as Awaited<ReturnType<typeof ECRFImportService.lookupGPCReference>>);

    const buffer = readFileSync(NAIROBI);
    const file = new File([new Uint8Array(buffer)], "nairobi-ecrf.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    const parsed = await FileParserService.parseXLSX(buffer);
    const result = await ECRFImportService.processECRFFile(
      parsed,
      validation.detectedColumns ?? {},
    );

    expect(validation.detectedColumns?.activityDataSource).toBeDefined();
    expect(validation.detectedColumns?.activityDataQuality).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorTotalCO2e).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorQuality).toBeDefined();

    const iv1 = result.rows.find(
      (row) =>
        row.gpcRefNo === "IV.1" &&
        !row.errors?.length &&
        row.notationKey &&
        row.activityDataSource,
    );
    expect(iv1).toMatchObject({
      notationKey: expect.stringMatching(/NO|no-occurrance/i),
      activityDataSource: NAIROBI_IV1_AD_SOURCE,
      activityDataQuality: "L",
    });

    const electricity = result.rows.find(
      (row) =>
        row.gpcRefNo === "I.1.2" &&
        !row.errors?.length &&
        row.emissionFactorTotalCO2e != null &&
        row.emissionFactorQuality,
    );
    expect(electricity).toMatchObject({
      emissionFactorTotalCO2e: 0.000097,
      emissionFactorQuality: "M",
    });
  }, 60000);

  it("re-exports Nairobi eCRF_1 pop/area/boundary + inventory metadata from import extras", async () => {
    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue({
      mappingConfiguration: {
        cityContext: NAIROBI_CITY_CONTEXT,
        inventorySourceMetadata: NAIROBI_SOURCE_META,
      },
    } as never);

    const buffer = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-nairobi",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "city-nairobi",
        name: "Nairobi CC city name",
        locode: "KE NBO",
        country: "Kenya",
        region: "Africa",
        area: 9999,
      },
      inventoryValues: [],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const sheet1 = workbook.getWorksheet(1)!;

    // Prefer file city context over city master area.
    expect(sheet1CellByLabel(sheet1, "Resident population within city boundary")).toBe(
      4750056,
    );
    expect(
      sheet1CellByLabel(sheet1, "Land area (km2) within city boundary"),
    ).toBe(707);
    expect(sheet1CellByLabel(sheet1, "Geographic boundary")).toBe("County");

    expect(sheet1CellByLabel(sheet1, "Inventory tool used")).toBe(
      NAIROBI_SOURCE_META.inventoryTool,
    );
    expect(
      sheet1CellByLabel(sheet1, "Greenhouse gases included in inventory"),
    ).toBe(NAIROBI_SOURCE_META.gasesIncluded);
    expect(sheet1CellByLabel(sheet1, "Global Warming Potential")).toBe(
      NAIROBI_SOURCE_META.gwp,
    );
    expect(
      sheet1CellByLabel(
        sheet1,
        "Description of overall methodology and tools used",
      ),
    ).toBe(NAIROBI_SOURCE_META.methodology);
    expect(sheet1CellByLabel(sheet1, "Compiler name")).toBe(
      NAIROBI_SOURCE_META.compiler,
    );
    expect(sheet1CellByLabel(sheet1, "Webpage")).toBe(
      NAIROBI_SOURCE_META.webpage,
    );

    // City name still comes from CC city master (intentional Phase B choice).
    expect(sheet1CellByLabel(sheet1, "Name of city")).toBe(
      "Nairobi CC city name",
    );
  });

  it("refuses to write label-echo inventory metadata on eCRF_1 export", async () => {
    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue({
      mappingConfiguration: {
        inventorySourceMetadata: {
          inventoryTool: "Inventory tool used",
          gasesIncluded: "CO2, CH4, N2O",
          compiler: "Compiler name",
        },
      },
    } as never);

    const buffer = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-echo",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "city-1",
        name: "Test",
        locode: "XX TST",
        country: "X",
        region: "Y",
      },
      inventoryValues: [],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const sheet1 = workbook.getWorksheet(1)!;
    expect(sheet1CellByLabel(sheet1, "Inventory tool used")).not.toBe(
      "Inventory tool used",
    );
    expect(sheet1CellByLabel(sheet1, "Compiler name")).not.toBe("Compiler name");
    expect(
      sheet1CellByLabel(sheet1, "Greenhouse gases included in inventory"),
    ).toBe("CO2, CH4, N2O");
  });

  it("exports Nairobi-shaped notation AD source/quality and EF total/quality on eCRF_3", async () => {
    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue(
      null as never,
    );

    const buffer = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-nairobi-rows",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "city-nairobi",
        name: "Nairobi",
        locode: "KE NBO",
        country: "Kenya",
        region: "Africa",
      },
      inventoryValues: [
        {
          id: "iv-iv1",
          gpcReferenceNumber: "IV.1",
          co2eq: 0n,
          inputMethodology: "direct-measure",
          dataSource: null,
          unavailableReason: "no-occurrance",
          unavailableExplanation: null,
          activityValues: [
            {
              co2eq: 0n,
              activityData: { "data-source": NAIROBI_IV1_AD_SOURCE },
              metadata: {
                activityTitle: "activity-value",
                dataQuality: "L",
                sourceExplanation: NAIROBI_IV1_AD_SOURCE,
              },
              gasValues: [],
            },
          ],
        },
        {
          id: "iv-i12",
          gpcReferenceNumber: "I.1.2",
          co2eq: 1000000n,
          inputMethodology: "direct-measure",
          dataSource: null,
          unavailableReason: null,
          activityValues: [
            {
              co2eq: 1000000n,
              activityData: { "activity-value": 1 },
              metadata: {
                activityTitle: "activity-value",
                dataQuality: "medium",
                emissionFactorTotalCO2e: 0.000097,
                emissionFactorQuality: "M",
                emissionFactorUnit: "kg/kWh",
              },
              gasValues: [],
            },
          ],
        },
      ],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const sheet3 = workbook.getWorksheet(3);

    const iv1 = sheet3RowByGpc(sheet3, "IV.1");
    expect(iv1?.getCell(7).value).toBe("NO");
    expect(String(iv1?.getCell(11).value ?? "")).toContain(
      "Kenya National Greenhouse Gases",
    );
    expect(iv1?.getCell(12).value).toBe("L");

    const i12 = sheet3RowByGpc(sheet3, "I.1.2");
    expect(i12?.getCell(17).value).toBe(0.000097);
    expect(i12?.getCell(24).value).toBe("M");
  });
});
