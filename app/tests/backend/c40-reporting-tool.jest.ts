import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import { isC40ReportingToolWorkbook } from "@/backend/c40-workbook";
import CirisLegacyImportService from "@/backend/ingest/CirisLegacyImportService";
import FileValidatorService from "@/backend/FileValidatorService";
import { classifyBulkInventoryFile } from "@/backend/InventoryFileAutoImportService";
import { shouldCommitViaGhgiRunner } from "@/backend/ingest/ghgi-run";

async function c40Fixture(): Promise<Buffer> {
  const wb = new Excel.Workbook();
  wb.addWorksheet("Reference Tables");
  wb.addWorksheet("Data sources");
  const stationary = wb.addWorksheet("I - Stationary");
  const groups: Array<[number, string]> = [
    [2, "GPC ref No."],
    [3, "Scope"],
    [4, "GHG Emissions Source"],
    [5, "GHG Emissions Source"],
    [6, "Notation keys"],
    [7, "Activity data"],
    [8, "Activity data"],
    [13, "Emission factor"],
    [14, "Emission factor"],
    [15, "Emission factor"],
    [23, "GHGs (metric tonnes CO2e)"],
    [24, "GHGs (metric tonnes CO2e)"],
    [25, "GHGs (metric tonnes CO2e)"],
    [26, "GHGs (metric tonnes CO2e)"],
    [28, "GHGs (metric tonnes CO2e)"],
    [29, "GHGs (metric tonnes CO2e)"],
    [30, "GHGs (metric tonnes CO2e)"],
    [31, "GHGs (metric tonnes CO2e)"],
    [36, "Source"],
  ];
  const fields: Array<[number, string]> = [
    [2, "GPC ref No."],
    [3, "Scope"],
    [4, "Activity"],
    [5, "Description"],
    [6, "Notation keys"],
    [7, "Amount"],
    [8, "Units"],
    [13, "Emission factor"],
    [14, "Units"],
    [15, "CO2"],
    [23, "CO2"],
    [24, "CH4"],
    [25, "N2O"],
    [26, "Total tCO2e"],
    [28, "CO2"],
    [29, "CH4"],
    [30, "N2O"],
    [31, "Total tCO2e"],
    [36, "Source"],
  ];
  for (const [col, value] of groups) stationary.getCell(8, col).value = value;
  for (const [col, value] of fields) stationary.getCell(9, col).value = value;

  stationary.getCell(10, 2).value = "I.1.1";
  stationary.getCell(10, 3).value = 1;
  stationary.getCell(10, 4).value = "Emissions from fuel combustion within the city boundary";

  stationary.getCell(11, 2).value = "I.1.1";
  stationary.getCell(11, 3).value = 1;
  stationary.getCell(11, 4).value = "Diesel oil";
  stationary.getCell(11, 5).value = "Diesel for heating in residential buildings";
  stationary.getCell(11, 7).value = 815.88;
  stationary.getCell(11, 8).value = "TJ";
  stationary.getCell(11, 13).value = "EF_Diesel for Heating";
  stationary.getCell(11, 14).value = "tCO2e/TJ";
  stationary.getCell(11, 15).value = 73.6;
  stationary.getCell(11, 28).value = 60052.7;
  stationary.getCell(11, 29).value = 178.13;
  stationary.getCell(11, 30).value = 504.95;
  stationary.getCell(11, 31).value = 60735.78;
  stationary.getCell(11, 36).value = "Total Consumption of petroleum products";

  wb.addWorksheet("II - Transport");
  wb.addWorksheet("III - Waste");
  const tableB = wb.addWorksheet("Table B. Summary");
  tableB.getCell("B6").value = "INVENTORY YEAR:";
  tableB.getCell("D6").value = "01/01/2014-31/12/2014";

  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("C40 reporting tool Path A (CC-1456)", () => {
  it("detects Table A/B + Data sources + I–VI, not CIRIS-without-eCRF", async () => {
    const names = [
      "Reference Tables",
      "Data sources",
      "I - Stationary",
      "II - Transport",
      "III - Waste",
      "IV - IPPU",
      "V - AFOLU",
      "VI - Other scope 3",
      "Table A. Overview",
      "Table B. Summary",
    ];
    expect(isC40ReportingToolWorkbook(names)).toBe(true);
    expect(
      isC40ReportingToolWorkbook([
        "CIRIS",
        "I - Stationary",
        "II - Transport",
        "III - Waste",
        "Data sources",
        "Table B. Summary",
      ]),
    ).toBe(false);

    const buffer = await c40Fixture();
    const file = new File(
      [new Uint8Array(buffer)],
      "Athens_2014_inventory_C40-reporting-tool.xlsm",
      {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    );
    const validation = await FileValidatorService.validateFileStructure(file);
    expect(validation.isC40ReportingTool).toBe(true);
    expect(validation.isCIRISLegacy).toBeFalsy();
    expect(validation.cirisWithoutEcrf).toBeFalsy();
    expect(validation.isValid).toBe(true);
    expect(classifyBulkInventoryFile(validation)).toEqual({
      kind: "c40-reporting-tool",
      detectedType: "c40-reporting-tool",
    });
    expect(
      shouldCommitViaGhgiRunner({
        fileType: "xlsx",
        validationResults: { isC40ReportingTool: true },
      }),
    ).toBe(true);
  });

  it("reads I–VI activity rows and inventory year from Table B", async () => {
    const buffer = await c40Fixture();
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      gpcRefNo: "I.1.1",
      year: 2014,
      activityType: "Diesel oil",
      category: "Diesel for heating in residential buildings",
      activityAmount: 815.88,
      activityUnit: "TJ",
      totalCO2e: 60735.78,
      co2: 60052.7,
      emissionFactorDescription: "EF_Diesel for Heating",
      activityDataSource: "Total Consumption of petroleum products",
    });
  });
});

describe("C40 reporting tool drop (skipped if not on disk)", () => {
  const athens = path.join(
    os.homedir(),
    "Downloads",
    "drive-download-20261217T100454Z-1-001",
    "GPC Compliant",
    "Athens_2014_inventory_C40-reporting-tool_e3f5ae.xlsm",
  );

  it("extracts Athens 2014 diesel heating without committing the file", async () => {
    if (!fs.existsSync(athens)) return;
    const buffer = fs.readFileSync(athens);
    const file = new File(
      [new Uint8Array(buffer)],
      "Athens_2014_inventory_C40-reporting-tool_e3f5ae.xlsm",
      {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    );
    const validation = await FileValidatorService.validateFileStructure(file);
    expect(validation.isC40ReportingTool).toBe(true);
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows.length).toBeGreaterThan(10);
    const diesel = rows.find(
      (r) => r.gpcRefNo === "I.1.1" && r.activityType === "Diesel oil",
    );
    expect(diesel?.year).toBe(2014);
    expect(diesel?.totalCO2e).toBeGreaterThan(60000);
  }, 120000);
});
