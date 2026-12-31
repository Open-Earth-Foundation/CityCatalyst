import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import * as XLSX from "xlsx";
import CirisLegacyImportService, {
  cirisLegacyColumnMappings,
} from "@/backend/ingest/CirisLegacyImportService";
import { isBinaryExcelWorkbook } from "@/backend/ciris-workbook";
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

describe("CIRIS 2.5+ with eCRF_3 (CC-1466)", () => {
  it("reads the sector tabs, not eCRF_3", async () => {
    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      (await ciris24Fixture()) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    // As in Toronto 2021: the diesel row moved, so eCRF_3 has it under I.1.2.
    const ecrf3 = wb.addWorksheet("eCRF_3");
    ecrf3.addRow([
      "Inventory year",
      "GPC ref. no.",
      "CRF - Sector",
      "CRF - Sub-sector",
      "Scope",
      "GHGs (metric tonnes CO2e) - Total CO2e",
    ]);
    ecrf3.addRow([2018, "I.1.2", "Stationary energy", "Residential", 2, 3468.25]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    const validation = await FileValidatorService.validateFileStructure(
      new File([new Uint8Array(buffer)], "Toronto_2021_CIRIS-2.5.xlsx"),
    );
    // Still CIRIS, so the Report check and the eCRF_1 details are kept.
    expect(validation.isValid).toBe(true);
    expect(validation.isCIRIS).toBe(true);
    expect(classifyBulkInventoryFile(validation)).toEqual({
      kind: "ciris-legacy",
      detectedType: "ciris",
    });
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows.map((r) => [r.gpcRefNo, r.totalCO2e])).toEqual([
      ["I.1.1", 3468.25],
      ["I.1.2", null],
    ]);
  });
});

describe("French CIRIS sector tabs", () => {
  it("reads the French headers and skips the placeholders", async () => {
    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      (await ciris24Fixture()) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const ws = wb.getWorksheet("I - Stationary")!;
    const french: Record<string, string> = {
      "GPC ref No.": "Num. de réf GPC",
      "GHG Emissions Source": "Sources d'émissions de GES",
      "Notation keys": "Clé de Notation",
      "Activity data": "Données d'activité",
      "Emission factor": "Facteur d'émission",
      "GHGs (metric tonnes CO2e)": "GES (en tonnes de CO2e)",
      "Data Quality": "Qualité",
      "Sub-category": "Sous-catégorie",
      Activity: "Activité",
      Amount: "Quantité",
      Unit: "Unité",
      Units: "Unités",
      "Total tCO2e": "tCO2e total",
      AD: "DA",
    };
    for (const r of [12, 13]) {
      ws.getRow(r).eachCell((cell) => {
        cell.value = french[String(cell.value)] ?? cell.value;
      });
    }
    ws.getCell(16, 7).value = "Veuillez sélectionner";
    const { rows } = await CirisLegacyImportService.extractRows(
      Buffer.from(await wb.xlsx.writeBuffer()),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      gpcRefNo: "I.1.1",
      activityType: "Diesel oil",
      activityAmount: 1283240.07,
      activityUnit: "l (liter)",
      totalCO2e: 3468.25,
      co2: 3447.8,
      emissionFactorDescription: "EF_Diesel",
      emissionFactorUnit: "tCO2e/l (liter)",
      emissionFactorCO2: 0.0026868,
      activityDataQuality: "L",
    });
    expect(rows[1]).toMatchObject({
      gpcRefNo: "I.1.2",
      notationKey: "no-occurrance",
      activityType: null,
    });
  });
});

describe("CIRIS sector tab formatted as an Excel table", () => {
  it("reads gases and factors under auto-named Column1, Column2… headers", async () => {
    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      (await ciris24Fixture()) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const ws = wb.getWorksheet("I - Stationary")!;
    // Excel keeps the first header of each group and renames the rest.
    [15, 21, 22, 23, 24, 25, 31, 32, 33].forEach((col, i) => {
      ws.getCell(12, col).value = `Column${i + 1}`;
    });
    const { rows } = await CirisLegacyImportService.extractRows(
      Buffer.from(await wb.xlsx.writeBuffer()),
    );
    expect(rows.find((r) => r.activityType === "Diesel oil")).toMatchObject({
      activityUnit: "l (liter)",
      totalCO2e: 3468.25,
      co2: 3447.8,
      ch4: 13,
      n2o: 7.4,
      emissionFactorUnit: "tCO2e/l (liter)",
      emissionFactorCO2: 0.0026868,
    });
  });
});

describe("CIRIS sector rows the workbook's own results do not count", () => {
  /** The 2.4 fixture plus the calculated GHG block that "Report" adds up. */
  async function withCalculatedBlock(
    change: (wb: Excel.Workbook, ws: Excel.Worksheet) => void,
  ): Promise<Buffer> {
    const wb = new Excel.Workbook();
    await wb.xlsx.load(
      (await ciris24Fixture()) as unknown as Parameters<typeof wb.xlsx.load>[0],
    );
    const ws = wb.getWorksheet("I - Stationary")!;
    ["CO2", "CH4", "N2O", "Total tCO2e"].forEach((title, i) => {
      ws.getCell(12, 35 + i).value = "GHGs (metric tonnes CO2e)";
      ws.getCell(13, 35 + i).value = title;
    });
    // Row 15 (diesel) is counted: marked "T" with a calculated total.
    ws.getCell(15, 1).value = "T";
    ws.getCell(15, 38).value = 3468.25;
    change(wb, ws);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  function addRow(
    ws: Excel.Worksheet,
    row: number,
    cells: Record<number, string | number>,
  ): void {
    ws.getCell(row, 2).value = "I.8.1";
    ws.getCell(row, 7).value = "Natural gas";
    for (const [col, value] of Object.entries(cells)) {
      ws.getCell(row, Number(col)).value = value;
    }
  }

  it("leaves out unmarked rows and typed-only totals, with a warning", async () => {
    const buffer = await withCalculatedBlock((_wb, ws) => {
      addRow(ws, 17, { 38: 500 }); // calculated, but no "T"
      addRow(ws, 18, { 1: "T", 33: 700 }); // "T", but only typed
      addRow(ws, 19, { 1: "T", 33: 999, 38: 900 }); // calculated wins
    });
    const { rows, warnings } =
      await CirisLegacyImportService.extractRows(buffer);
    const totals = rows
      .filter((r) => r.gpcRefNo === "I.8.1")
      .map((r) => r.totalCO2e);
    expect(totals).toEqual([900]);
    expect(rows.find((r) => r.gpcRefNo === "I.1.1")?.totalCO2e).toBe(3468.25);
    expect(warnings).toEqual([
      expect.stringMatching(/^Row 17 \(I - Stationary\): I\.8\.1 = 500 t left out/),
      expect.stringMatching(/^Row 18 \(I - Stationary\): I\.8\.1 = 700 t left out/),
    ]);
  });

  it("counts a lowercase mark, and a ticked typed total with no calculation", async () => {
    const buffer = await withCalculatedBlock((_wb, ws) => {
      addRow(ws, 17, { 1: "t", 38: 500 });
      addRow(ws, 18, { 1: "T", 29: "✓", 33: 700, 38: "-" });
      addRow(ws, 19, { 29: "✓", 33: 800 }); // ticked, but not marked
    });
    const { rows, warnings } =
      await CirisLegacyImportService.extractRows(buffer);
    expect(
      rows.filter((r) => r.gpcRefNo === "I.8.1").map((r) => r.totalCO2e),
    ).toEqual([500, 700]);
    expect(warnings).toEqual([expect.stringMatching(/^Row 19 /)]);
  });

  it("applies the rule to a tab where nothing is counted", async () => {
    const buffer = await withCalculatedBlock((wb, ws) => {
      const waste = wb.getWorksheet("III - Waste")!;
      for (const r of [12, 13]) {
        ws.getRow(r).eachCell((cell, col) => {
          waste.getCell(r, col).value = cell.value;
        });
      }
      addRow(waste, 15, { 33: 1942 });
    });
    const { rows, warnings } =
      await CirisLegacyImportService.extractRows(buffer);
    expect(rows.some((r) => r.source === "III - Waste")).toBe(false);
    expect(warnings).toHaveLength(1);
  });

  it("keeps typed totals when the workbook has no calculated values", async () => {
    const buffer = await withCalculatedBlock((_wb, ws) => {
      ws.getCell(15, 38).value = null;
    });
    const { rows, warnings } =
      await CirisLegacyImportService.extractRows(buffer);
    expect(rows.find((r) => r.gpcRefNo === "I.1.1")?.totalCO2e).toBe(3468.25);
    expect(warnings).toEqual([]);
  });

  it("counts unmarked rows in the C40 tool, but not typed subtotals", async () => {
    const buffer = await withCalculatedBlock((wb, ws) => {
      wb.removeWorksheet("CIRIS");
      wb.addWorksheet("Table A. Report");
      wb.addWorksheet("Data sources");
      ws.getCell(15, 1).value = null;
      addRow(ws, 17, { 33: 3468.25 }); // heading row repeating the subtotal
    });
    const { rows, warnings } =
      await CirisLegacyImportService.extractRows(buffer);
    expect(rows.find((r) => r.gpcRefNo === "I.1.1")?.totalCO2e).toBe(3468.25);
    expect(rows.some((r) => r.gpcRefNo === "I.8.1")).toBe(false);
    expect(warnings).toHaveLength(1);
  });

  it("reads gas columns whose group header cells are blank", async () => {
    const buffer = await withCalculatedBlock((_wb, ws) => {
      for (const col of [36, 37, 38]) ws.getCell(12, col).value = null;
    });
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows.find((r) => r.gpcRefNo === "I.1.1")?.totalCO2e).toBe(3468.25);
  });
});

describe("Spanish CIRIS 2.4 sector adapter", () => {
  async function spanishFixture(): Promise<Buffer> {
    const wb = new Excel.Workbook();
    wb.addWorksheet("CIRIS");
    const ws = wb.addWorksheet("I - Stationary");
    ws.getCell(12, 2).value = "No.de ref del GPC";
    ws.getCell(12, 13).value = "Clave de notación";
    ws.getCell(12, 14).value = "Datos de actividad (DA)";
    ws.getCell(12, 20).value = "Factor de emisión";
    ws.getCell(12, 30).value = "GEIs (toneladas CO2e)";
    ws.getCell(12, 33).value = "GEIs (toneladas CO2e)";
    ws.getCell(12, 38).value = "GEIs (toneladas CO2e)";
    ws.getCell(13, 2).value = "No.de ref del GPC";
    ws.getCell(13, 3).value = "Alcance";
    ws.getCell(13, 7).value = "Actividad";
    ws.getCell(13, 13).value = "Clave de notación";
    ws.getCell(13, 14).value = "Cantidad";
    ws.getCell(13, 15).value = "Unidad";
    ws.getCell(13, 21).value = "Unidades";
    ws.getCell(13, 22).value = "CO2";
    ws.getCell(13, 30).value = "CO2";
    ws.getCell(13, 33).value = "Total tCO2e";
    ws.getCell(13, 38).value = "Total tCO2e";
    ws.getCell(12, 20).value = "Factor de emisión";
    ws.getCell(13, 20).value = "Factor de emisión";
    ws.getCell(15, 2).value = "I.1.1";
    ws.getCell(15, 3).value = 1;
    ws.getCell(15, 7).value = "Gas natural";
    ws.getCell(15, 14).value = 1000;
    ws.getCell(15, 15).value = "m³";
    ws.getCell(15, 20).value = "FE_Gas";
    ws.getCell(15, 33).value = null;
    ws.getCell(15, 38).value = 3324.25;
    wb.addWorksheet("II - Transport");
    wb.addWorksheet("III - Waste");
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  it("reads GPC headers and the live GHG block on a Spanish CIRIS tab", async () => {
    const { rows } = await CirisLegacyImportService.extractRows(
      await spanishFixture(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      gpcRefNo: "I.1.1",
      activityType: "Gas natural",
      activityAmount: 1000,
      activityUnit: "m³",
      totalCO2e: 3324.25,
      emissionFactorDescription: "FE_Gas",
    });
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

describe("Spanish CIRIS drop (skipped if not on disk)", () => {
  const lima = path.join(
    os.homedir(),
    "Downloads",
    "drive-download-20261217T100454Z-1-001",
    "GPC Compliant",
    "Lima_2015_inventory_CIRIS-2.4.xlsx",
  );

  it("extracts Lima 2015 activity rows that used to come back empty", async () => {
    if (!fs.existsSync(lima)) return;
    const buffer = fs.readFileSync(lima);
    const { rows, warnings } = await CirisLegacyImportService.extractRows(
      buffer,
    );
    expect(warnings.join(" ")).not.toMatch(/no activity/);
    expect(rows.length).toBeGreaterThan(10);
    const gas = rows.find(
      (r) => r.gpcRefNo === "I.1.1" && r.activityType === "Gas natural",
    );
    expect(gas?.totalCO2e).toBeGreaterThan(3000);
  }, 120000);
});

describe("CIRIS binary Excel Path A", () => {
  it.each(["xlsb", "biff8"] as const)("extracts the same Stationary rows from %s", async (bookType) => {
    const xlsxBuf = await ciris24Fixture();
    const wb = XLSX.read(xlsxBuf, { type: "buffer" });
    const binary = Buffer.from(
      XLSX.write(wb, { type: "buffer", bookType }) as Buffer,
    );
    expect(await isBinaryExcelWorkbook(binary)).toBe(true);
    expect(await isBinaryExcelWorkbook(xlsxBuf)).toBe(false);
    const { rows } = await CirisLegacyImportService.extractRows(binary);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.activityType === "Diesel oil")?.totalCO2e).toBe(
      3468.25,
    );
  });
});

describe("CIRIS binary Excel upload validation", () => {
  it.each([
    ["xlsb", "Heidelberg_2015.xlsb"],
    ["biff8", "Rome_2015.xls"],
  ] as const)("validates and classifies %s like the same .xlsx", async (bookType, name) => {
    const wb = XLSX.read(await ciris24Fixture(), { type: "buffer" });
    const binary = XLSX.write(wb, { type: "buffer", bookType }) as Buffer;
    const file = new File([new Uint8Array(binary)], name);
    const validation = await FileValidatorService.validateFileStructure(file);
    expect(validation.errors).toEqual([]);
    expect(validation.isValid).toBe(true);
    expect(classifyBulkInventoryFile(validation).kind).toBe("ciris-legacy");
  });
});

describe("CIRIS 0.9/1.9 calculated sector copies", () => {
  it("skips (SI) and Out tabs so emissions are not counted twice", async () => {
    const wb = XLSX.read(await ciris24Fixture(), { type: "buffer" });
    const stationary = wb.Sheets["I - Stationary"]!;
    XLSX.utils.book_append_sheet(wb, stationary, "I - Stationary (SI)");
    XLSX.utils.book_append_sheet(wb, stationary, "I - StationaryOut");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.source))).toEqual(
      new Set(["I - Stationary"]),
    );
  });
});

describe("CIRIS 0.9 xlsb drop (skipped if not on disk)", () => {
  const barcelona = path.join(
    os.homedir(),
    "Downloads",
    "drive-download-20261217T100454Z-1-001",
    "GPC Compliant",
    "Barcelona_2013_inventory_CIRIS-0.9.xlsb",
  );

  it("opens Barcelona 2013 .xlsb without rejecting the container", async () => {
    if (!fs.existsSync(barcelona)) return;
    const buffer = fs.readFileSync(barcelona);
    const { rows } = await CirisLegacyImportService.extractRows(buffer);
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.some((r) => (r.totalCO2e ?? 0) > 0)).toBe(true);
  }, 120000);
});
