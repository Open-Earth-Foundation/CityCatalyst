import fs from "node:fs";
import path from "node:path";
import Excel from "exceljs";
import { describe, expect, it } from "@jest/globals";
import { classifyBulkInventoryFile } from "@/backend/InventoryFileAutoImportService";
import { shouldCommitViaGhgiRunner } from "@/backend/ingest/ghgi-run";
import FileParserService, {
  type ParsedFileData,
  type ParsedSheet,
} from "@/backend/FileParserService";
import {
  classifyNiccdiesMobile,
  isNiccdiesWastewaterOtherSourcesLabel,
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
  it("detects 44- and 46-tab sheet lists by name", () => {
    expect(isNiccdiesSheetList(SAMPLE_44)).toBe(true);
    expect(isNiccdiesSheetList(SAMPLE_46)).toBe(true);
    expect(isNiccdiesSheetList(["eCRF_3", "Report", "CIRIS"])).toBe(false);
    expect(niccdiesSheetsToParse(SAMPLE_46)).toEqual([
      "Summary-Overall",
      "General Info",
      "Stat Comb-Residential Data",
    ]);
  });

  it("maps Summary-Overall labels and Elec-Other keywords", () => {
    expect(
      matchNiccdiesSummaryMapping(
        "GHG Emissions from Community-Level Residential Stationary Fuel Use",
      )?.gpcRef,
    ).toBe("I.1.1");
    expect(matchNiccdiesSummaryMapping("Total Scope 1")).toBeUndefined();
    expect(matchElecOtherKeyword("utility system losses").gpcRef).toBe("I.6.3");
    expect(matchElecOtherKeyword("street lights").gpcRef).toBe("I.2.2");
    expect(matchElecOtherKeyword("mystery bucket").reviewFlag).toBe(
      "unclassified_electricity",
    );
    expect(
      matchElecOtherKeyword("Streetlights, Public buildings, etc").gpcRef,
    ).toBe("I.2.2");
    expect(
      matchNiccdiesSummaryMapping(
        "GHG Emissions from Wastewater Treatment and Discharge (Other Sources)",
      ),
    ).toBeUndefined();
    expect(
      isNiccdiesWastewaterOtherSourcesLabel(
        "GHG Emission from Wastewater Treatment and Discharge (Other sources)",
      ),
    ).toBe(true);
    expect(
      classifyNiccdiesMobile("Agricultural Machinery On-Road Diesel").gpcRef,
    ).toBe("I.5.1");
    expect(classifyNiccdiesMobile("Jet Fuel").gpcRef).toBe("II.4.1");
    expect(
      classifyNiccdiesMobile("Residual Fuel Oil (3s 5 and 6)").gpcRef,
    ).toBe("II.3.1");
    expect(classifyNiccdiesMobile("Gasoline/Petrol").gpcRef).toBe("II.1.1");
  });

  it("does not treat NICCDIES as a column-mapping file", () => {
    expect(
      shouldCommitViaGhgiRunner({
        fileType: "xlsx",
        validationResults: { isNICCDIES: true },
      }),
    ).toBe(true);
    expect(
      classifyBulkInventoryFile({
        isValid: true,
        errors: [],
        warnings: [],
        fileType: "xlsx",
        isNICCDIES: true,
      }).kind,
    ).toBe("niccdies");
  });

  it("classifies NICCDIES as Path A, not AI", () => {
    const classified = classifyBulkInventoryFile({
      isValid: true,
      errors: [],
      warnings: [],
      fileType: "xlsx",
      isNICCDIES: true,
    });
    expect(classified).toEqual({ kind: "niccdies", detectedType: "niccdies" });
    expect(
      shouldCommitViaGhgiRunner({
        fileType: "xlsx",
        validationResults: { isNICCDIES: true },
      }),
    ).toBe(true);
  });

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

  it("applies inventory field mapping overrides", () => {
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
  });
});

function formSheet(
  name: string,
  matrix: Array<Array<string | number | null>>,
): ParsedSheet {
  const maxCol = matrix.reduce((max, line) => Math.max(max, line.length), 1);
  return {
    name,
    headers: Array.from(
      { length: maxCol },
      (_, index) => `Column ${index + 1}`,
    ),
    rows: matrix.map((line) => {
      const row: Record<string, string | number | null> = {};
      for (let col = 1; col <= maxCol; col++) {
        row[`Column ${col}`] = line[col - 1] ?? null;
      }
      return row;
    }),
    rowNumbers: matrix.map((_, index) => index + 1),
    rowCount: matrix.length,
    columnCount: maxCol,
  };
}

function parsed(sheets: ParsedSheet[]): ParsedFileData {
  return { sheets, fileType: "xlsx", isNICCDIES: true };
}

function includedTonnes(
  rows: ReturnType<typeof extractNiccdiesInventory>["rows"],
  gpcRef?: string,
): number {
  return rows
    .filter(
      (row) =>
        row.totalCO2e != null &&
        !row.notationKey &&
        row.omitFromTotal !== true &&
        (gpcRef == null || row.gpcRefNo === gpcRef),
    )
    .reduce((sum, row) => sum + (row.totalCO2e ?? 0), 0);
}

describe("CC-1286 NICCDIES calc-tab splits", () => {
  it("splits Elec-Other by keyword and keeps the summary tonnes", () => {
    const extracted = extractNiccdiesInventory(
      parsed([
        formSheet("Summary-Overall", [
          [
            null,
            null,
            null,
            "GHG Emissions from Purchased Electricity at Community-Level for All Other Sources",
            125,
          ],
        ]),
        formSheet("Elec-Other", [
          [null, "District", "Other Electricity Consumption Attributable"],
          [null, "City", "Industrial plant"],
          [null, "City", "Street Lights"],
          [
            null,
            "District",
            "Data Source Identifier (e.g. Streetlights)",
            "Data Type",
            "Actual Annual Electricity Consumption (kWh)",
            "Estimated Annual Consumption",
            null,
            null,
            null,
            "Ownership and Storage Location of Data",
          ],
          [null, "City", "Factory line", "Utility", 100, "N/A"],
          [null, "City", "Street Lights", "Utility", 25, "N/A"],
        ]),
      ]),
    );
    expect(includedTonnes(extracted.rows, "I.3.2")).toBeCloseTo(100, 5);
    expect(includedTonnes(extracted.rows, "I.2.2")).toBeCloseTo(25, 5);
    expect(includedTonnes(extracted.rows, "I.6.2")).toBe(0);
    expect(
      extracted.rows.some((row) =>
        String(row.methodology).includes("unclassified"),
      ),
    ).toBe(false);
  });

  it("keeps own-LGU wastewater and holds a full Scope 3 share out of the total", () => {
    const extracted = extractNiccdiesInventory(
      parsed([
        formSheet("Summary-Overall", [
          [
            null,
            null,
            null,
            "GHG Emissions from Wastewater Treatment and Discharge",
            100,
          ],
          [
            null,
            null,
            null,
            "GHG Emissions from Wastewater Treatment and Discharge (Other Sources)",
            40,
          ],
        ]),
        formSheet("Wastewater-Data-Scope1", [
          [
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            "% population using the system",
          ],
          [null, "Totals", null, null, null, null, null, null, null, 1],
        ]),
        formSheet("Wastewater-Data-Scope3", [
          [
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            "% population using the system",
          ],
          [null, "Totals", null, null, null, null, null, null, null, 0.999],
        ]),
        formSheet("Wastewater-GHG-Scope3", [
          [
            null,
            "LGU",
            null,
            null,
            "Total LGU Wastewater GHG Emissions (All Sources, tonnes CO2e)",
          ],
          [null, null, null, null, 40],
          [null, "Total GHG emissions from Wastewater Treatment and Disposal"],
        ]),
      ]),
    );
    expect(includedTonnes(extracted.rows, "III.4.1")).toBe(100);
    expect(includedTonnes(extracted.rows, "III.4.2")).toBe(0);
    const held = extracted.rows.find((row) => row.gpcRefNo === "III.4.2");
    expect(held?.totalCO2e).toBe(40);
    expect(held?.omitFromTotal).toBe(true);
    expect(extracted.warnings).toContain(
      "niccdies-warning-wastewater-double-count",
    );
    expect(includedTonnes(extracted.rows)).toBe(100);
  });

  it("sends agricultural machinery to I.5.1 and stores removals as a positive magnitude", () => {
    const extracted = extractNiccdiesInventory(
      parsed([
        formSheet("Summary-Overall", [
          [
            null,
            null,
            null,
            "GHG Emissions from Community Mobile Combustion",
            105,
          ],
          [null, null, null, "GHG Removal from Sink", -20],
        ]),
        formSheet("Mobile Comb-Community-All Data", [
          [
            null,
            "District",
            "Identifier",
            "Type of Data",
            "Application (Vehicle Type) if Using Distance-Based Method",
            "Application if Using Fuel Consumption-Based Method",
          ],
          [
            null,
            "City",
            "Supplier",
            "Fuel Supplier Data",
            null,
            "Gasoline/Petrol",
          ],
          [
            null,
            "City",
            "Tractor",
            "Agricultural Machinery",
            "Tractor - Diesel",
            "On-Road Diesel Fuel",
          ],
        ]),
        formSheet("Mobile Combustion-GHG", [
          [
            null,
            null,
            "District",
            "Identifier",
            null,
            null,
            null,
            "Fuel Type",
            null,
            null,
            "CO2 Emissions (tonnes CO2)",
          ],
          [
            null,
            null,
            "City",
            "Supplier",
            null,
            null,
            null,
            "Gasoline/Petrol",
            null,
            null,
            100,
          ],
          [
            null,
            null,
            "City",
            "Tractor",
            null,
            null,
            null,
            "On-Road Diesel Fuel",
            null,
            null,
            5,
          ],
        ]),
      ]),
    );
    expect(includedTonnes(extracted.rows, "II.1.1")).toBeCloseTo(100, 5);
    expect(includedTonnes(extracted.rows, "I.5.1")).toBeCloseTo(5, 5);
    const removal = extracted.rows.find((row) => row.subsector === "M31");
    expect(removal?.totalCO2e).toBe(20);
    expect(removal?.omitFromTotal).toBe(true);
    expect(
      niccdiesMappingPreview(extracted.rows).find(
        (row) => row.mappingId === "M31",
      )?.flow,
    ).toBe("removal");
  });
});

describe("CC-1286 NICCDIES city workbooks", () => {
  const dir = path.join(
    "C:",
    "Users",
    "frank",
    "Desktop",
    "Workspace",
    "CIRIS Files",
    "drive-download-20261130T072639Z-1-001",
  );

  async function load(name: string) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) return undefined;
    const parsed = await FileParserService.parseXLSX(fs.readFileSync(file));
    return extractNiccdiesInventory(parsed);
  }

  it("maps Batangas own-LGU wastewater and splits Elec-Other", async () => {
    const extracted = await load("Batangas City, Philippines 2023.xlsm");
    if (!extracted) return;
    expect(includedTonnes(extracted.rows, "III.4.1")).toBeCloseTo(41537.179, 2);
    expect(includedTonnes(extracted.rows, "III.4.2")).toBe(0);
    expect(
      extracted.rows.find((row) => row.gpcRefNo === "III.4.2")?.omitFromTotal,
    ).toBe(true);
    expect(includedTonnes(extracted.rows, "I.3.2")).toBeGreaterThan(50000);
    expect(includedTonnes(extracted.rows, "I.6.2")).toBe(0);
    expect(
      includedTonnes(extracted.rows, "I.3.2") +
        extracted.rows
          .filter(
            (row) => row.source === "elec-other" && row.gpcRefNo === "I.2.2",
          )
          .reduce((sum, row) => sum + (row.totalCO2e ?? 0), 0),
    ).toBeCloseTo(62411.391, 2);
    expect(includedTonnes(extracted.rows)).toBeCloseTo(759112.72, 1);
    expect(extracted.warnings).toContain(
      "niccdies-warning-wastewater-double-count",
    );
  }, 180000);

  it("maps Ormoc's lumped electricity row to street lights and keeps removals out of the total", async () => {
    const extracted = await load("Ormoc City, Philippines 2017.xlsm");
    if (!extracted) return;
    expect(includedTonnes(extracted.rows, "III.4.1")).toBeCloseTo(17783.948, 2);
    expect(
      extracted.rows.find((row) => row.gpcRefNo === "III.4.2"),
    ).toBeUndefined();
    const elecOther = extracted.rows
      .filter((row) => row.source === "elec-other")
      .reduce((sum, row) => sum + (row.totalCO2e ?? 0), 0);
    expect(elecOther).toBeCloseTo(27565.783, 2);
    expect(
      extracted.rows
        .filter((row) => row.source === "elec-other")
        .every((row) => row.gpcRefNo === "I.2.2"),
    ).toBe(true);
    const removal = extracted.rows.find((row) => row.subsector === "M31");
    expect(removal?.totalCO2e).toBeCloseTo(53277.459, 2);
    expect(removal?.omitFromTotal).toBe(true);
    expect(extracted.warnings).toContain(
      "niccdies-warning-data-entered-result-0:forestry",
    );
  }, 180000);

  it("splits Cagayan de Oro machinery, losses and queued Scope 3 wastewater", async () => {
    const extracted = await load("Cagayan de Oro City, Philippines 2021.xlsm");
    if (!extracted) return;
    expect(includedTonnes(extracted.rows, "I.5.1")).toBeCloseTo(1.306, 2);
    expect(includedTonnes(extracted.rows, "II.1.1")).toBeCloseTo(227661.694, 1);
    expect(includedTonnes(extracted.rows, "III.4.1")).toBeCloseTo(79449.889, 2);
    const scope3 = extracted.rows.find((row) => row.gpcRefNo === "III.4.2");
    expect(scope3?.omitFromTotal).toBe(true);
    expect(scope3?.totalCO2e).toBeCloseTo(610958.311, 1);
    expect(includedTonnes(extracted.rows, "I.6.3")).toBeGreaterThan(0);
    expect(includedTonnes(extracted.rows, "I.6.2")).toBeGreaterThan(0);
    const elecOther = extracted.rows
      .filter((row) => row.source === "elec-other")
      .reduce((sum, row) => sum + (row.totalCO2e ?? 0), 0);
    expect(elecOther).toBeCloseTo(13610.903, 2);
    expect(extracted.warnings).toContain(
      "niccdies-warning-wastewater-double-count",
    );
    expect(extracted.warnings).toContain("niccdies-warning-fuelwood-overlap");
  }, 180000);
});
