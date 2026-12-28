import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import CirisLegacyImportService, {
  cirisLegacyColumnMappings,
} from "@/backend/ingest/CirisLegacyImportService";
import FileValidatorService from "@/backend/FileValidatorService";
import { classifyBulkInventoryFile } from "@/backend/InventoryFileAutoImportService";

async function ciris24Fixture(): Promise<Buffer> {
  const wb = new Excel.Workbook();
  wb.addWorksheet("CIRIS");
  const stationary = wb.addWorksheet("I - Stationary");
  // Group row + field row, same layout as CIRIS 2.0–2.4 sector tabs.
  const groups: Array<[number, string]> = [
    [2, "GPC ref No."],
    [3, "Scope"],
    [4, "GHG Emissions Source"],
    [7, "GHG Emissions Source"],
    [10, "GHG Emissions Source"],
    [13, "Notation keys"],
    [14, "Activity data"],
    [15, "Activity data"],
    [20, "Emission factor"],
    [21, "Emission factor"],
    [22, "Emission factor"],
    [23, "Emission factor"],
    [24, "Emission factor"],
    [25, "Emission factor"],
    [30, "GHGs (metric tonnes CO2e)"],
    [31, "GHGs (metric tonnes CO2e)"],
    [32, "GHGs (metric tonnes CO2e)"],
    [33, "GHGs (metric tonnes CO2e)"],
    [40, "Data Quality"],
  ];
  const fields: Array<[number, string]> = [
    [2, "GPC ref No."],
    [3, "Scope"],
    [4, "Sub-category"],
    [7, "Activity"],
    [10, "Description"],
    [13, "Notation keys"],
    [14, "Amount"],
    [15, "Unit"],
    [20, "Emission factor"],
    [21, "Units"],
    [22, "CO2"],
    [23, "CH4"],
    [24, "N2O"],
    [25, "Total tCO2e"],
    [30, "CO2"],
    [31, "CH4"],
    [32, "N2O"],
    [33, "Total tCO2e"],
    [40, "AD"],
  ];
  for (const [col, value] of groups) stationary.getCell(12, col).value = value;
  for (const [col, value] of fields) stationary.getCell(13, col).value = value;

  stationary.getCell(14, 2).value = "I.1.1";
  stationary.getCell(14, 3).value = 1;
  stationary.getCell(14, 4).value = "Residential (1.A.4.b)";
  stationary.getCell(14, 7).value = "Please select";

  stationary.getCell(15, 2).value = "I.1.1";
  stationary.getCell(15, 3).value = 1;
  stationary.getCell(15, 4).value = "Residential (1.A.4.b)";
  stationary.getCell(15, 7).value = "Diesel oil";
  stationary.getCell(15, 10).value = "Gas oil used for electricity auto-generation";
  stationary.getCell(15, 14).value = 1283240.07;
  stationary.getCell(15, 15).value = "l (liter)";
  stationary.getCell(15, 20).value = "EF_Diesel";
  stationary.getCell(15, 21).value = "tCO2e/l (liter)";
  stationary.getCell(15, 22).value = 0.0026868;
  stationary.getCell(15, 30).value = 3447.8;
  stationary.getCell(15, 31).value = 13.0;
  stationary.getCell(15, 32).value = 7.4;
  stationary.getCell(15, 33).value = 3468.25;
  stationary.getCell(15, 40).value = "L";

  stationary.getCell(16, 2).value = "I.1.2";
  stationary.getCell(16, 3).value = 2;
  stationary.getCell(16, 4).value = "Residential electricity";
  stationary.getCell(16, 7).value = "Electricity";
  stationary.getCell(16, 10).value = "Unit sales of electricity in group Residential";
  stationary.getCell(16, 13).value = "NO";

  wb.addWorksheet("II - Transport");
  wb.addWorksheet("III - Waste");
  const overview = wb.addWorksheet("Results_Overview");
  overview.getCell("B10").value = "INVENTORY YEAR:";
  overview.getCell("D10").value = 2018;

  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("CIRIS 2.0–2.4 sector adapter (CC-1456)", () => {
  it("validates and classifies a workbook with I–VI tabs and no eCRF_3", async () => {
    const buffer = await ciris24Fixture();
    const file = new File([new Uint8Array(buffer)], "Accra_2018_CIRIS-2.4.xlsm", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    expect(validation.isCIRISLegacy).toBe(true);
    expect(validation.cirisWithoutEcrf).toBe(true);
    expect(validation.isValid).toBe(true);
    expect(validation.errors.join(" ")).not.toMatch(/eCRF_3/);
    expect(classifyBulkInventoryFile(validation)).toEqual({
      kind: "ciris-legacy",
      detectedType: "ciris_without_ecrf",
    });
  });

  it("reads activity, gases, notation, and EF from the Stationary tab", async () => {
    const buffer = await ciris24Fixture();
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows).toHaveLength(2);

    const diesel = rows.find((r) => r.activityType === "Diesel oil");
    expect(diesel).toMatchObject({
      gpcRefNo: "I.1.1",
      scope: "1",
      year: 2018,
      activityAmount: 1283240.07,
      activityUnit: "l (liter)",
      totalCO2e: 3468.25,
      co2: 3447.8,
      emissionFactorDescription: "EF_Diesel",
      activityDataQuality: "L",
      sector: "Stationary Energy",
    });

    const none = rows.find((r) => r.gpcRefNo === "I.1.2");
    expect(none?.notationKey).toBe("no-occurrance");
    expect(none?.activityType).toBe("Electricity");

    const columns = cirisLegacyColumnMappings(rows);
    const gpc = columns.find((c) => c.columnName === "GPC ref No.");
    expect(gpc?.interpretedAs).toBe("GPC Reference Number");
    expect(gpc?.exampleValue).toBe("I.1.1");
    expect(
      columns.find((c) => c.columnName === "Activity")?.exampleValue,
    ).toBe("Diesel oil");
    expect(
      columns.find((c) => c.columnName === "Description")?.exampleValue,
    ).toBe("Gas oil used for electricity auto-generation");
    expect(
      columns.find((c) => c.columnName === "Description")?.interpretedAs,
    ).toBe("GHG Emissions Source Description");
    expect(columns.find((c) => c.columnName === "EF CO2")?.exampleValue).toBe(
      "0.0026868",
    );
    expect(columns.find((c) => c.columnName === "EF CH4")?.interpretedAs).toBe(
      "Emission Factor - CH4",
    );
    expect(columns.find((c) => c.columnName === "EF N2O")?.interpretedAs).toBe(
      "Emission Factor - N2O",
    );
    expect(
      columns.find((c) => c.columnName === "EF Units")?.exampleValue,
    ).toBe("tCO2e/l (liter)");
    expect(
      columns.find((c) => c.columnName === "Emission factor")?.exampleValue,
    ).toBe("EF_Diesel");
    expect(
      columns.find((c) => c.columnName === "EF Source")?.interpretedAs,
    ).toBe("Emission Factor Source");
  });
});

describe("CIRIS 2.4 Accra drop (skipped if not on disk)", () => {
  const accra = path.join(
    os.homedir(),
    "Downloads",
    "drive-download-20261217T100454Z-1-001",
    "GPC Compliant",
    "Accra_2018_inventory_CIRIS-2.4_0f338a.xlsm",
  );

  it("extracts Accra 2018 I.1.1 diesel without committing the file", async () => {
    if (!fs.existsSync(accra)) return;
    const buffer = fs.readFileSync(accra);
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows.length).toBeGreaterThan(10);
    const diesel = rows.find(
      (r) => r.gpcRefNo === "I.1.1" && r.activityType === "Diesel oil",
    );
    expect(diesel?.totalCO2e).toBeGreaterThan(3000);
    expect(diesel?.activityAmount).toBeGreaterThan(1_000_000);
  }, 120000);
});
