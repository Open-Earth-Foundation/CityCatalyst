import fs from "node:fs";
import path from "node:path";
import Excel from "exceljs";
import { describe, expect, it } from "@jest/globals";
import { classifyBulkInventoryFile } from "@/backend/InventoryFileAutoImportService";
import { shouldCommitViaGhgiRunner } from "@/backend/ingest/ghgi-run";
import FileParserService from "@/backend/FileParserService";
import {
  matchElecOtherKeyword,
  matchNiccdiesSummaryMapping,
} from "@/backend/ingest/niccdies-mapping";
import {
  applyNiccdiesStructureFieldOverrides,
  extractNiccdiesInventory,
  niccdiesMappingPreview,
} from "@/backend/ingest/NiccdiesImportService";
import { niccdiesFieldOverrideKey } from "@/util/GHGI/niccdies-field-map";
import { niccdiesGpcChoices } from "@/backend/ingest/niccdies-mapping";
import {
  isNiccdiesSheetList,
  niccdiesSheetsToParse,
} from "@/backend/ingest/niccdies-workbook";
import { cases } from "../helpers/cases";

const SAMPLE_44 = [
  "Instructions",
  "InternalControl",
  "Summary-Overall",
  "General Info",
  "Stat Comb-Residential Data",
];

const SAMPLE_46 = [...SAMPLE_44, "Change Log", "For Updating"];

async function niccdiesFixtureBuffer(): Promise<Buffer> {
  const wb = new Excel.Workbook();
  const summary = wb.addWorksheet("Summary-Overall");
  summary.getCell("D5").value =
    "GHG Emissions from Community-Level Residential Stationary Fuel Use";
  summary.getCell("E5").value = 100;
  summary.getCell("D6").value =
    "GHG Emissions from Purchased Electricity at Community-Level Residential Sites";
  summary.getCell("E6").value = 50;
  summary.getCell("D7").value = "Total Emissions";
  summary.getCell("E7").value = 150;
  const info = wb.addWorksheet("General Info");
  info.getCell("B10").value = "GHG Inventory Year:";
  info.getCell("C10").value = "GHG Inventory Year:";
  info.getCell("D10").value = 2023;
  info.getCell("A3").value = "Land area (km2)";
  info.getCell("B3").value = 12.5;
  info.getCell("A4").value = "Population";
  info.getCell("B4").value = 99999;
  wb.addWorksheet("Stat Comb-Residential Data");
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

describe("CC-1286 NICCDIES Path A helpers", () => {
  it("detects, maps and classifies NICCDIES workbooks and applies field overrides", () =>
    cases({
      "detects 44- and 46-tab sheet lists by name": () => {
        expect(isNiccdiesSheetList(SAMPLE_44)).toBe(true);
        expect(isNiccdiesSheetList(SAMPLE_46)).toBe(true);
        expect(isNiccdiesSheetList(["eCRF_3", "Report", "CIRIS"])).toBe(false);
        expect(niccdiesSheetsToParse(SAMPLE_46)).toEqual([
          "Summary-Overall",
          "General Info",
        ]);
      },
      "maps Summary-Overall labels and Elec-Other keywords": () => {
        expect(
          matchNiccdiesSummaryMapping(
            "GHG Emissions from Community-Level Residential Stationary Fuel Use",
          )?.gpcRef,
        ).toBe("I.1.1");
        expect(matchNiccdiesSummaryMapping("Total Scope 1")).toBeUndefined();
        expect(matchElecOtherKeyword("utility system losses").gpcRef).toBe(
          "I.6.3",
        );
        expect(matchElecOtherKeyword("street lights").gpcRef).toBe("I.2.2");
        expect(matchElecOtherKeyword("mystery bucket").reviewFlag).toBe(
          "unclassified_electricity",
        );
      },
      "classifies NICCDIES as Path A, not AI": () => {
        const classified = classifyBulkInventoryFile({
          isValid: true,
          errors: [],
          warnings: [],
          fileType: "xlsx",
          isNICCDIES: true,
        });
        expect(classified).toEqual({
          kind: "niccdies",
          detectedType: "niccdies",
        });
        expect(
          shouldCommitViaGhgiRunner({
            fileType: "xlsx",
            validationResults: { isNICCDIES: true },
          }),
        ).toBe(true);
      },
      "applies inventory field mapping overrides": () => {
        const rows = [
          {
            year: 2023,
            sector: "Stationary Energy",
            subsector: "M01",
            category: "Residential stationary fuel",
            scope: "1",
            totalCO2e: 100,
            gpcRefNo: "I.1.1",
            activityType: "M01",
            activityDataSource: "Residential stationary fuel",
            activityClass: null,
            methodology: "M01",
            sourceRowNumber: 5,
          },
        ];
        const remapped = applyNiccdiesStructureFieldOverrides(rows, {
          [niccdiesFieldOverrideKey("summaryValue")]: "activityAmount",
          [niccdiesFieldOverrideKey("summaryLabel")]: "sector",
        });
        expect(remapped[0].totalCO2e).toBeNull();
        expect(remapped[0].activityAmount).toBe(100);
        expect(remapped[0].sector).toBe("Residential stationary fuel");
        expect(remapped[0].activityDataSource).toBeNull();
        expect(remapped[0].gpcRefNo).toBe("I.1.1");
      },
    }));

  it("parses a slim workbook and maps summary rows without reading population", async () => {
    const buffer = await niccdiesFixtureBuffer();
    const parsed = await FileParserService.parseXLSX(buffer);
    expect(parsed.isNICCDIES).toBe(true);
    expect(parsed.primarySheet?.name).toBe("Summary-Overall");
    const extracted = extractNiccdiesInventory(parsed);
    expect(extracted.cityContext.inventoryYear).toBe(2023);
    expect(extracted.cityContext.landAreaKm2).toBe(12.5);
    const valueRows = extracted.rows.filter((row) => row.totalCO2e != null);
    expect(valueRows.map((row) => row.gpcRefNo).sort()).toEqual([
      "I.1.1",
      "I.1.2",
    ]);
    expect(extracted.rows.some((row) => row.notationKey === "NE")).toBe(true);
    expect(extracted.summaryTotalTonnes).toBe(150);
    const preview = niccdiesMappingPreview(extracted.rows);
    expect(preview.map((row) => row.gpcRef).sort()).toEqual(["I.1.1", "I.1.2"]);
    expect(preview.every((row) => row.year === 2023)).toBe(true);
    expect(extracted.cityContext.communityName).toBeUndefined();
    expect(niccdiesGpcChoices().some((row) => row.gpcRef === "I.1.1")).toBe(
      true,
    );
    expect(
      extracted.rows.some(
        (row) => row.totalCO2e === 99999 || row.activityAmount === 99999,
      ),
    ).toBe(false);
  });
});

describe("CC-1286 NICCDIES sample workbooks (local Downloads)", () => {
  const sample = path.join(
    process.env.USERPROFILE ?? "",
    "Downloads",
    "drive-download-20261130T072639Z-1-001",
    "Batangas City, Philippines 2023.xlsm",
  );

  it("loads Batangas without ExcelJS crash and maps Summary-Overall", async () => {
    if (!fs.existsSync(sample)) return;
    const parsed = await FileParserService.parseXLSX(fs.readFileSync(sample));
    expect(parsed.isNICCDIES).toBe(true);
    expect(parsed.sheets.map((s) => s.name).sort()).toEqual([
      "General Info",
      "Summary-Overall",
    ]);
    const extracted = extractNiccdiesInventory(parsed);
    expect(
      extracted.rows.some((row) => row.gpcRefNo === "I.1.1" && row.totalCO2e),
    ).toBe(true);
    expect(extracted.cityContext.inventoryYear).toBe(2023);
  }, 120000);
});
