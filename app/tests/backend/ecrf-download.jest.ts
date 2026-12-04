/**
 * @jest-environment node
 *
 * CC-1017: eCRF export must not 500 on eCRF-imported inventories
 * (empty activity gasValues, missing emissions factors).
 */
import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import ECRFDownloadService from "@/backend/ECRFDownloadService";
import type { InventoryWithInventoryValuesAndActivityValues } from "@/util/types";
import { cases } from "../helpers/cases";

function baseInventory(
  activityValues: Record<string, unknown>[],
): InventoryWithInventoryValuesAndActivityValues {
  return {
    inventoryId: "inv-1",
    year: 2016,
    inventoryType: "gpc_basic",
    city: {
      cityId: "city-1",
      name: "Mexico City",
      locode: "MX MEX",
      country: "Mexico",
      region: "CDMX",
    },
    inventoryValues: [
      {
        id: "iv-1",
        gpcReferenceNumber: "I.1.1",
        co2eq: 1000000n,
        inputMethodology: "direct-measure",
        dataSource: null,
        unavailableReason: null,
        activityValues,
      },
    ],
  } as unknown as InventoryWithInventoryValuesAndActivityValues;
}

describe("ECRFDownloadService.downloadECRF (CC-1017)", () => {
  it(
    "exports activities without gas values or emission factors",
    () =>
      cases({
        "exports when activity has empty gasValues (eCRF import shape)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 1000000n,
                  activityData: {
                    "activity-value": 10,
                    "activity-value-unit": "units-tonnes",
                    co2_amount: 900,
                    ch4_amount: 1,
                    n2o_amount: 0.5,
                    "data-source": "eCRF import",
                  },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                  },
                  gasValues: [],
                },
              ]),
            );

            expect(Buffer.isBuffer(buffer)).toBe(true);
            expect(buffer.length).toBeGreaterThan(1000);
          },
        "exports when GasValue has amount but no emissionsFactor": async () => {
          const buffer = await ECRFDownloadService.downloadECRF(
            baseInventory([
              {
                co2eq: 500000n,
                activityData: { "activity-value": 1 },
                metadata: {
                  activityTitle: "activity-value",
                  dataQuality: "low",
                },
                gasValues: [
                  { gas: "CO2", gasAmount: 400000n, emissionsFactor: null },
                  { gas: "CH4", gasAmount: 1000n, emissionsFactor: null },
                ],
              },
            ]),
          );

          expect(Buffer.isBuffer(buffer)).toBe(true);
          expect(buffer.length).toBeGreaterThan(1000);
        },
      }),
    30000,
  );

  it(
    "writes notation keys on eCRF_3 only for rows the inventory reported",
    () =>
      cases({
        "writes the inventory year on eCRF_3 and English template text (CC-1153)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF({
              ...baseInventory([]),
              inventoryValues: [
                {
                  id: "iv-ne",
                  gpcReferenceNumber: "I.1.1",
                  co2eq: 0n,
                  inputMethodology: "direct-measure",
                  dataSource: null,
                  unavailableReason: "no-occurrance",
                  unavailableExplanation: "not occurring",
                  activityValues: [],
                },
              ],
            } as unknown as InventoryWithInventoryValuesAndActivityValues);

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const sheet2 = workbook.getWorksheet(2);
            const sheet3 = workbook.getWorksheet(3);
            expect(sheet2).toBeDefined();
            expect(sheet3).toBeDefined();

            const sheet2Text: string[] = [];
            sheet2?.eachRow((row) => {
              row.eachCell((cell) => {
                if (typeof cell.value === "string") sheet2Text.push(cell.value);
              });
            });
            expect(sheet2Text.join(" ")).toContain(
              "Institutional emissions are included in commercial emissions record",
            );
            expect(sheet2Text.join(" ")).not.toContain(
              "Las emisiones institucionales están incluidas",
            );

            const i11 = sheet3?.getRow(2);
            expect(i11?.getCell(2).value).toBe("I.1.1");
            expect(i11?.getCell(1).value).toBe(2016);
            expect(i11?.getCell(1).value).not.toBe("Please select");
          },
        "does not write a numeric value on a notation-key eCRF_3 row (CC-1153)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF({
              ...baseInventory([]),
              inventoryValues: [
                {
                  id: "iv-ne",
                  gpcReferenceNumber: "I.1.1",
                  co2eq: 0n,
                  inputMethodology: "direct-measure",
                  dataSource: null,
                  unavailableReason: "not-estimated",
                  activityValues: [],
                },
              ],
            } as unknown as InventoryWithInventoryValuesAndActivityValues);

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const sheet3 = workbook.getWorksheet(3);
            const i11 = sheet3?.getRow(2);
            expect(i11?.getCell(2).value).toBe("I.1.1");
            expect(i11?.getCell(7).value).toBe("NE");
            expect(i11?.getCell(28).value).toBe("");
          },
        "writes CIRIS notation justification on eCRF_3 (CC-1329)": async () => {
          const buffer = await ECRFDownloadService.downloadECRF({
            ...baseInventory([]),
            inventoryValues: [
              {
                id: "iv-ii53",
                gpcReferenceNumber: "II.5.3",
                co2eq: 0n,
                inputMethodology: "direct-measure",
                dataSource: null,
                unavailableReason: "not-estimated",
                unavailableExplanation: "not required for BASIC",
                activityValues: [],
              },
            ],
          } as unknown as InventoryWithInventoryValuesAndActivityValues);

          const workbook = new Excel.Workbook();
          await workbook.xlsx.load(
            buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
          );
          const sheet3 = workbook.getWorksheet(3);
          let found: Excel.Row | undefined;
          sheet3?.eachRow((row) => {
            if (row.getCell(2).value === "II.5.3") found = row;
          });
          expect(found?.getCell(7).value).toBe("NE");
          expect(String(found?.getCell(10).value ?? "")).toContain(
            "not required for BASIC",
          );
        },
        "clones I.7.1 so CIRIS I.7.3 notation round-trips on eCRF_3":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF({
              ...baseInventory([]),
              inventoryValues: [
                {
                  id: "iv-i73",
                  gpcReferenceNumber: "I.7.3",
                  co2eq: 0n,
                  inputMethodology: "direct-measure",
                  dataSource: null,
                  unavailableReason: "not-estimated",
                  unavailableExplanation: "fugitive emissions outside the city",
                  activityValues: [],
                },
              ],
            } as unknown as InventoryWithInventoryValuesAndActivityValues);

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const sheet3 = workbook.getWorksheet(3);
            let found: Excel.Row | undefined;
            sheet3?.eachRow((row) => {
              if (row.getCell(2).value === "I.7.3") found = row;
            });
            expect(found).toBeDefined();
            expect(found?.getCell(7).value).toBe("NE");
            expect(found?.getCell(5).value).toBe("Outside city boundary");
          },
        "does not export empty I.4.1 / I.4.3 progress rows": async () => {
          const buffer = await ECRFDownloadService.downloadECRF({
            ...baseInventory([]),
            inventoryValues: [
              {
                id: "iv-i11",
                gpcReferenceNumber: "I.1.1",
                co2eq: 1000000n,
                inputMethodology: "direct-measure",
                dataSource: null,
                unavailableReason: null,
                activityValues: [
                  {
                    co2eq: 1000000n,
                    activityData: { "activity-value": 1 },
                    metadata: { activityTitle: "activity-value" },
                    gasValues: [],
                  },
                ],
              },
              {
                id: "iv-i41",
                gpcReferenceNumber: "I.4.1",
                co2eq: null,
                inputMethodology: null,
                dataSource: null,
                unavailableReason: null,
                activityValues: [],
              },
              {
                id: "iv-i43",
                gpcReferenceNumber: "I.4.3",
                co2eq: 0n,
                inputMethodology: null,
                dataSource: null,
                unavailableReason: null,
                activityValues: [],
              },
            ],
          } as unknown as InventoryWithInventoryValuesAndActivityValues);

          const workbook = new Excel.Workbook();
          await workbook.xlsx.load(
            buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
          );
          const sheet3 = workbook.getWorksheet(3);
          const notations: Record<string, Excel.CellValue | undefined> = {};
          const totals: Record<string, Excel.CellValue | undefined> = {};
          sheet3?.eachRow((row) => {
            const gpc = row.getCell(2).value;
            if (gpc === "I.4.1" || gpc === "I.4.3") {
              notations[String(gpc)] = row.getCell(7).value;
              totals[String(gpc)] = row.getCell(28).value;
            }
          });
          expect(notations["I.4.1"]).not.toBe("NE");
          expect(notations["I.4.3"]).not.toBe("NE");
          expect(totals["I.4.1"] === "" || totals["I.4.1"] == null).toBe(true);
          expect(totals["I.4.3"] === "" || totals["I.4.3"] == null).toBe(true);
        },
        "does not invent NE for GPC refs the inventory never reported (CC-1153)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([]),
            );
            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );

            const sheet3 = workbook.getWorksheet(3);
            let i12Notation: Excel.CellValue | undefined;
            sheet3?.eachRow((row) => {
              if (row.getCell(2).value === "I.1.2") {
                i12Notation = row.getCell(7).value;
              }
            });
            expect(i12Notation).not.toBe("NE");
            expect(i12Notation).not.toMatch(/\{\{/);
          },
      }),
    90000,
  );

  it("writes IE and a note for a subsector value not split by scope (CC-1311)", async () => {
    const value = (gpcReferenceNumber: string, co2eq: bigint) => ({
      id: `iv-${gpcReferenceNumber}`,
      gpcReferenceNumber,
      co2eq,
      inputMethodology: "direct-measure",
      dataSource: null,
      unavailableReason: null,
      activityValues: [],
    });
    const buffer = await ECRFDownloadService.downloadECRF({
      ...baseInventory([]),
      inventoryValues: [
        value("I.3", 50000000n),
        value("I.3.1", 1000000n),
        value("I.1.1", 2000000n),
      ],
    } as unknown as InventoryWithInventoryValuesAndActivityValues);
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const sheet2 = workbook.getWorksheet(2)!;
    // Template row 7: I.3.1..I.3.3 total / notation key pairs, then I.3_explanation.
    const i3 = sheet2.getRow(7);
    expect(i3.getCell(2).value).toBe(1000);
    expect(i3.getCell(3).value).toBe("");
    expect(i3.getCell(5).value).toBe("IE");
    expect(i3.getCell(7).value).toBe("IE");
    expect(i3.getCell(8).value).toBe(
      "Included in I.3: 50,000 t CO2e, not split by scope in the source",
    );
    // Row 10: scope totals. Scope 1 and 2 are never summed with an unsplit value (GPC p. 71).
    expect(sheet2.getRow(10).getCell(2).value).toBe(3000);
    // A subsector without an unsplit value keeps its blanks.
    expect(sheet2.getRow(4).getCell(5).value).toBe("");
  });

  describe("the shared fugitive row (I.7.1 and I.8.1)", () => {
    const value = (
      gpcReferenceNumber: string,
      co2eq: bigint | null,
      unavailableReason: string | null = null,
    ) => ({
      id: `iv-${gpcReferenceNumber}`,
      gpcReferenceNumber,
      co2eq,
      inputMethodology: "direct-measure",
      dataSource: null,
      unavailableReason,
      unavailableExplanation: unavailableReason ? "Does not occur" : null,
      activityValues: [],
    });
    async function fugitiveRow(values: ReturnType<typeof value>[]) {
      const buffer = await ECRFDownloadService.downloadECRF({
        ...baseInventory([]),
        inventoryValues: values,
      } as unknown as InventoryWithInventoryValuesAndActivityValues);
      const workbook = new Excel.Workbook();
      await workbook.xlsx.load(
        buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
      );
      const sheet2 = workbook.getWorksheet(2)!;
      // Template row 9: fugitive_total, fugitive_notation, fugitive_explanation.
      const row = sheet2.getRow(9);
      return {
        total: row.getCell(2).value,
        notation: row.getCell(3).value,
        explanation: row.getCell(8).value,
        // Row 10: stationary energy scope 1 total.
        scope1Total: sheet2.getRow(10).getCell(2).value,
      };
    }

    it(
      "writes the total, notation key and unsplit note of I.7.1 and I.8.1",
      () =>
        cases({
          "writes IE and a note for an unsplit I.7 value (Mirco, CC-1311)":
            async () => {
              const row = await fugitiveRow([value("I.7", 50000n)]);
              expect(row.total).toBe("");
              expect(row.notation).toBe("IE");
              expect(row.explanation).toBe(
                "Included in I.7: 50 t CO2e, not split by scope in the source",
              );
              expect(row.scope1Total).toBe(0);
            },
          "keeps a value of its own and adds the note of an unsplit I.8":
            async () => {
              const row = await fugitiveRow([
                value("I.7.1", 10000n),
                value("I.8", 30000n),
              ]);
              expect(row.total).toBe(10);
              expect(row.notation).toBe("");
              expect(row.explanation).toBe(
                "Included in I.8: 30 t CO2e, not split by scope in the source",
              );
              expect(row.scope1Total).toBe(10);
            },
          "writes the notation keys of I.7.1 and I.8.1": async () => {
            const row = await fugitiveRow([
              value("I.7.1", null, "no-occurrance"),
              value("I.8.1", null, "no-occurrance"),
            ]);
            expect(row.total).toBe("");
            expect(row.notation).toBe("NO / NO");
          },
        }),
      45000,
    );
  });

  function sheet3RowByGpc(sheet: Excel.Worksheet | undefined, gpc: string) {
    let found: Excel.Row | undefined;
    sheet?.eachRow((row) => {
      if (row.getCell(2).value === gpc) found = row;
    });
    return found;
  }

  it(
    "writes gas amounts and emission factor details on eCRF_3",
    () =>
      cases({
        "writes eCRF/CIRIS gas amounts as tCO2e without applying GWP (CC-1329)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 1000000n,
                  activityData: {
                    "activity-value": 10,
                    co2_amount: 900,
                    ch4_amount: 1,
                    n2o_amount: 5069,
                  },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                    ecrfActivityType: "Natural gas",
                    ecrfMethodology: "Fuel sales survey",
                    emissionFactorUnit: "tCO2e/Therm",
                    emissionFactorCO2: 69.3,
                  },
                  gasValues: [],
                },
              ]),
            );

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const row = sheet3RowByGpc(workbook.getWorksheet(3), "I.1.1");
            expect(row?.getCell(25).value).toBe(900);
            expect(row?.getCell(26).value).toBe(1);
            expect(row?.getCell(27).value).toBe(5069);
            expect(row?.getCell(27).value).not.toBe(5069 * 265);
            expect(row?.getCell(6).value).toBe("Natural gas");
            expect(row?.getCell(10).value).toBe("Fuel sales survey");
            expect(row?.getCell(13).value).toBe("tCO2e/Therm");
            expect(row?.getCell(14).value).toBe(69.3);
          },
        "writes CIRIS EF year, description, and source (columns T, V, W)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 1000000n,
                  activityData: { "activity-value": 10 },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                    emissionFactorYear: 2023,
                    emissionFactorTypeReference: "US EPA Emissions Factor",
                    emissionFactorName: "EPA_EF",
                    emissionFactorUnit: "tCO2e/Therm",
                  },
                  gasValues: [],
                },
              ]),
            );

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const row = sheet3RowByGpc(workbook.getWorksheet(3), "I.1.1");
            expect(row?.getCell(20).value).toBe(2023);
            expect(row?.getCell(22).value).toBe("US EPA Emissions Factor");
            expect(row?.getCell(23).value).toBe("EPA_EF");
          },
        "still applies AR5 GWP when only native GasValue kg amounts exist":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 500000n,
                  activityData: { "activity-value": 1 },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                  },
                  gasValues: [
                    { gas: "CH4", gasAmount: 1000n, emissionsFactor: null },
                    { gas: "N2O", gasAmount: 1000n, emissionsFactor: null },
                  ],
                },
              ]),
            );

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const row = sheet3RowByGpc(workbook.getWorksheet(3), "I.1.1");
            expect(row?.getCell(26).value).toBe(28);
            expect(row?.getCell(27).value).toBe(265);
          },
        "applies AR5 GWP for manual Direct Measure CH4 (10,000 kg → 280 tCO2e)":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 280000n,
                  activityData: { "activity-value": 1 },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                  },
                  gasValues: [
                    { gas: "CH4", gasAmount: 10_000n, emissionsFactor: null },
                  ],
                },
              ]),
            );

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const row = sheet3RowByGpc(workbook.getWorksheet(3), "I.1.1");
            expect(row?.getCell(26).value).toBe(280);
          },
        "prefers GasValue kg × GWP over activityData tonnes when both exist":
          async () => {
            const buffer = await ECRFDownloadService.downloadECRF(
              baseInventory([
                {
                  co2eq: 280000n,
                  activityData: { "activity-value": 1, ch4_amount: 10 },
                  metadata: {
                    activityTitle: "activity-value",
                    dataQuality: "low",
                  },
                  gasValues: [
                    { gas: "CH4", gasAmount: 10_000n, emissionsFactor: null },
                  ],
                },
              ]),
            );

            const workbook = new Excel.Workbook();
            await workbook.xlsx.load(
              buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
            );
            const row = sheet3RowByGpc(workbook.getWorksheet(3), "I.1.1");
            expect(row?.getCell(26).value).toBe(280);
            expect(row?.getCell(26).value).not.toBe(10);
          },
      }),
    75000,
  );
});
