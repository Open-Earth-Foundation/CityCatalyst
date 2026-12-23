/**
 * CC-1406 acceptance-criteria smoke (Phase A + B).
 * Uses shared Boston / Nairobi fixtures — no live UI required.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import Decimal from "decimal.js";
import Excel from "exceljs";
import { decimalToBigInt } from "@/util/big_int";
import {
  extractCirisCityContext,
  extractCirisDifferingSectors,
  extractCirisInventorySourceMetadata,
} from "@/backend/ciris-workbook";
import { isNonGpcStructuralReference } from "@/util/GHGI/reported-totals";
import FileParserService from "@/backend/FileParserService";
import FileValidatorService from "@/backend/FileValidatorService";
import ECRFImportService from "@/backend/ECRFImportService";
import ECRFDownloadService from "@/backend/ECRFDownloadService";
import { db } from "@/models";
import type { InventoryWithInventoryValuesAndActivityValues } from "@/util/types";
import enOnboarding from "@/i18n/locales/en/onboarding.json";

const FIXTURES = path.join(process.cwd(), "tests", "fixtures");
const BOSTON = path.join(FIXTURES, "A3-04_Boston_2023_CIRIS_slim.xlsx");
const NAIROBI = path.join(FIXTURES, "A3-05_Nairobi_2023_eCRF_only.xlsx");

function sheet3RowByGpc(sheet: Excel.Worksheet | undefined, gpc: string) {
  let found: Excel.Row | undefined;
  sheet?.eachRow((row) => {
    if (row.getCell(2).value === gpc) found = row;
  });
  return found;
}

describe("CC-1406 AC check", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("AC item 5: 29003.8169 t stores full kg precision via half-up (not trunc)", () => {
    // Truncation to 3 dp on tonnes → 29003.816 → 29003816 kg (lost 0.0009 t).
    // Half-up on kg: 29003816.9 → 29003817 kg → export can restore 29003.817.
    const tonnes = new Decimal("29003.8169");
    const kg = tonnes.mul(1000);
    expect(decimalToBigInt(kg)).toBe(29003817n);
    expect(Number(decimalToBigInt(kg)) / 1000).not.toBe(29003.816);
    // Sub-kg fraction that trunc would drop entirely.
    expect(decimalToBigInt(new Decimal("0.6"))).toBe(1n);
    expect(decimalToBigInt(new Decimal("0.4"))).toBe(0n);
  });

  it("AC items 6–7: known non-GPC structural refs are flagged for silent skip", () => {
    for (const ref of ["I.7.3", "I.8.3", "IV.1.3", "IV.2.3", "V.1.3", "V.3.3"]) {
      expect(isNonGpcStructuralReference(ref)).toBe(true);
    }
    expect(isNonGpcStructuralReference("I.1.1")).toBe(false);
  });

  it("AC items 9–10 helpers: Report differing sectors; review copy has unit + city compare", () => {
    // Report totals must be ≥ 10k t to count; eCRF_3 IPPU empty → mismatch.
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

    expect(enOnboarding["import-ciris-city-compare"]).toMatch(/file reports/);
    expect(enOnboarding["import-ciris-city-compare"]).toMatch(/city data is used/i);
    expect(enOnboarding["import-ciris-city-compare"]).toMatch(
      /keep the file's values/i,
    );
  });

  it("AC item 2 + 1: Nairobi eCRF_1 metadata + city context extract for review", async () => {
    const parsed = await FileParserService.parseXLSX(readFileSync(NAIROBI));
    expect(extractCirisCityContext(parsed.sheets)).toEqual(
      expect.objectContaining({
        population: 4750056,
        landAreaKm2: 707,
        boundaryType: "County",
      }),
    );
    expect(extractCirisInventorySourceMetadata(parsed.sheets)).toEqual(
      expect.objectContaining({
        gwp: "IPCC Fifth Assessment Report (2013)",
        gasesIncluded: "CO2, CH4, N2O",
        inventoryTool: "CIRIS Standard 2,5",
        compiler: "Katharina Schmitt",
        webpage: "ricardo.com",
      }),
    );
  }, 60000);

  it("AC item 3: Boston steam/electricity EF Total CO2e + Data Quality import→export", async () => {
    jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([] as never);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockResolvedValue({
      sectorId: "sector",
      subsectorId: "subsector",
      subcategoryId: "subcategory",
      scopeId: "scope",
    } as Awaited<ReturnType<typeof ECRFImportService.lookupGPCReference>>);
    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue(
      null as never,
    );

    const buffer = readFileSync(BOSTON);
    const file = new File([new Uint8Array(buffer)], "boston-ciris.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    const parsed = await FileParserService.parseXLSX(buffer);
    const result = await ECRFImportService.processECRFFile(
      parsed,
      validation.detectedColumns ?? {},
    );

    const steam = result.rows.find(
      (row) =>
        row.gpcRefNo === "I.1.2" &&
        !row.errors?.length &&
        row.emissionFactorTotalCO2e != null &&
        row.emissionFactorQuality === "H",
    );
    expect(steam).toBeDefined();
    expect(steam!.emissionFactorTotalCO2e).toBeCloseTo(0.05524811757, 8);

    const exportBuf = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-bos",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "c",
        name: "Boston",
        locode: "US BOS",
        country: "USA",
        region: "MA",
      },
      inventoryValues: [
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
                dataQuality: "high",
                ecrfActivityType: "Steam (CHP)",
                emissionFactorTotalCO2e: steam!.emissionFactorTotalCO2e,
                emissionFactorQuality: steam!.emissionFactorQuality,
              },
              gasValues: [],
            },
          ],
        },
      ],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      exportBuf as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const row = sheet3RowByGpc(wb.getWorksheet(3), "I.1.2");
    expect(row?.getCell(6).value).toBe("Steam (CHP)");
    expect(row?.getCell(17).value).toBeCloseTo(0.05524811757, 8);
    expect(row?.getCell(24).value).toBe("H");
  }, 90000);

  it("AC item 4: Nairobi IV.1 / IV.2 notation AD source + quality import→export", async () => {
    jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([] as never);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockResolvedValue({
      sectorId: "sector",
      subsectorId: "subsector",
      subcategoryId: "subcategory",
      scopeId: "scope",
    } as Awaited<ReturnType<typeof ECRFImportService.lookupGPCReference>>);
    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue(
      null as never,
    );

    const buffer = readFileSync(NAIROBI);
    const file = new File([new Uint8Array(buffer)], "nairobi.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    const parsed = await FileParserService.parseXLSX(buffer);
    const result = await ECRFImportService.processECRFFile(
      parsed,
      validation.detectedColumns ?? {},
    );

    const iv1 = result.rows.find(
      (r) =>
        r.gpcRefNo === "IV.1" &&
        !r.errors?.length &&
        r.activityDataSource &&
        r.activityDataQuality,
    );
    const iv2 = result.rows.find(
      (r) =>
        r.gpcRefNo === "IV.2" &&
        !r.errors?.length &&
        r.activityDataSource &&
        r.activityDataQuality,
    );
    expect(iv1?.activityDataSource).toMatch(/Kenya National Greenhouse Gases/i);
    expect(iv1?.activityDataQuality).toBe("L");
    expect(iv2?.activityDataSource).toBeTruthy();
    expect(iv2?.activityDataQuality).toBeTruthy();

    const exportBuf = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-nbo",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "c",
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
          activityValues: [
            {
              co2eq: 0n,
              activityData: { "data-source": iv1!.activityDataSource },
              metadata: {
                activityTitle: "activity-value",
                dataQuality: iv1!.activityDataQuality,
                sourceExplanation: iv1!.activityDataSource,
              },
              gasValues: [],
            },
          ],
        },
        {
          id: "iv-iv2",
          gpcReferenceNumber: "IV.2",
          co2eq: 0n,
          inputMethodology: "direct-measure",
          dataSource: null,
          unavailableReason: "no-occurrance",
          activityValues: [
            {
              co2eq: 0n,
              activityData: { "data-source": iv2!.activityDataSource },
              metadata: {
                activityTitle: "activity-value",
                dataQuality: iv2!.activityDataQuality,
                sourceExplanation: iv2!.activityDataSource,
              },
              gasValues: [],
            },
          ],
        },
      ],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      exportBuf as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const sheet3 = wb.getWorksheet(3);
    for (const gpc of ["IV.1", "IV.2"] as const) {
      const row = sheet3RowByGpc(sheet3, gpc);
      expect(row?.getCell(7).value).toBe("NO");
      expect(String(row?.getCell(11).value ?? "").length).toBeGreaterThan(5);
      expect(row?.getCell(12).value).toBeTruthy();
    }
  }, 90000);

  it("AC item 2 export: Nairobi eCRF_1 metadata fills from import extras", async () => {
    const parsed = await FileParserService.parseXLSX(readFileSync(NAIROBI));
    const cityContext = extractCirisCityContext(parsed.sheets)!;
    const meta = extractCirisInventorySourceMetadata(parsed.sheets)!;

    jest.spyOn(db.models.ImportedInventoryFile, "findOne").mockResolvedValue({
      mappingConfiguration: { cityContext, inventorySourceMetadata: meta },
    } as never);

    const exportBuf = await ECRFDownloadService.downloadECRF({
      inventoryId: "inv-meta",
      year: 2023,
      inventoryType: "gpc_basic",
      city: {
        cityId: "c",
        name: "Nairobi CC",
        locode: "KE NBO",
        country: "Kenya",
        region: "Africa",
        area: 1,
      },
      inventoryValues: [],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);

    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      exportBuf as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const sheet1 = wb.getWorksheet(1)!;
    const byLabel = (needle: string) => {
      const want = needle.toLowerCase();
      let v: Excel.CellValue | undefined;
      sheet1.eachRow((row) => {
        const label = String(row.getCell(2).value ?? "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        if (label === want || label.startsWith(want)) v = row.getCell(3).value;
      });
      return v;
    };

    expect(byLabel("Resident population within city boundary")).toBe(4750056);
    expect(byLabel("Land area (km2) within city boundary")).toBe(707);
    expect(byLabel("Geographic boundary")).toBe("County");
    expect(byLabel("Inventory tool used")).toBe("CIRIS Standard 2,5");
    expect(byLabel("Global Warming Potential")).toBe(
      "IPCC Fifth Assessment Report (2013)",
    );
    expect(byLabel("Compiler name")).toBe("Katharina Schmitt");
    expect(byLabel("Webpage")).toBe("ricardo.com");
  }, 60000);
});
