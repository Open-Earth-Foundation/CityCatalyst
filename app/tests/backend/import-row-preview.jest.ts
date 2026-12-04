import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { db } from "@/models";
import ECRFImportService, {
  countRowsSkippedEmptyEmissions,
  type ECRFImportResult,
  type ECRFRowData,
} from "@/backend/ECRFImportService";
import {
  importRowSkipReason,
  shouldSkipInferredNotationOverwrite,
} from "@/backend/InventoryImportService";
import InventoryProgressService from "@/backend/InventoryProgressService";
import {
  findPendingRows,
  findReviewRows,
  previewImportRows,
  reviewIssue,
} from "@/backend/ImportRowPreviewService";
import { applyReviewedRows } from "@/backend/ImportResultBuilder";
import type { Sector } from "@/models/Sector";
import { InventoryTypeEnum } from "@/util/enums";
import { cases } from "../helpers/cases";

const STRUCTURE = [
  {
    sectorId: "sector-I",
    referenceNumber: "I",
    subSectors: [
      {
        referenceNumber: "I.1",
        subCategories: [
          { referenceNumber: "I.1.1", scope: { scopeName: "1" } },
          { referenceNumber: "I.1.2", scope: { scopeName: "2" } },
          { referenceNumber: "I.1.3", scope: { scopeName: "3" } },
        ],
      },
    ],
  },
] as unknown as Sector[];

function row(rowIndex: number, fields: Partial<ECRFRowData> = {}): ECRFRowData {
  return {
    gpcRefNo: "I.1.1",
    sectorId: "sector-I",
    subsectorId: "subsector-I.1",
    subcategoryId: "subcategory-I.1.1",
    scopeId: "scope-1",
    rowIndex,
    sourceRowNumber: rowIndex + 2,
    ...fields,
  };
}

function importResult(rows: ECRFRowData[]): ECRFImportResult {
  return {
    rows,
    errors: [],
    warnings: [],
    rowCount: rows.length,
    validRowCount: rows.filter((r) => !r.errors?.length).length,
    rowsSkippedEmptyEmissions: countRowsSkippedEmptyEmissions(rows),
  };
}

const restoreMocks = () => {
  jest.restoreAllMocks();
};

afterEach(restoreMocks);

describe("importRowSkipReason", () => {
  it("imports rows with a value or a known notation key and skips the rest", () =>
    cases(
      {
        "imports rows with emissions, even when a notation key is also present":
          () => {
            expect(importRowSkipReason(row(0, { totalCO2e: 12 }))).toBeNull();
            expect(importRowSkipReason(row(0, { co2: 3, ch4: 1 }))).toBeNull();
            expect(importRowSkipReason(row(0, { totalCO2e: -4 }))).toBeNull();
            expect(
              importRowSkipReason(row(0, { totalCO2e: 5, notationKey: "XX" })),
            ).toBeNull();
          },

        "imports rows with a known notation key": () => {
          expect(importRowSkipReason(row(0, { notationKey: "IE" }))).toBeNull();
          expect(importRowSkipReason(row(0, { notationKey: "no" }))).toBeNull();
          expect(
            importRowSkipReason(row(0, { notationKey: "Not Occuring" })),
          ).toBeNull();
          expect(
            importRowSkipReason(row(0, { notationKey: "Not Estimated" })),
          ).toBeNull();
        },

        "skips rows with an unknown notation key or no data at all": () => {
          expect(importRowSkipReason(row(0, { notationKey: "XX" }))).toBe(
            "unknown-notation-key",
          );
          expect(importRowSkipReason(row(0, { totalCO2e: 0 }))).toBe(
            "no-value-or-notation-key",
          );
          expect(importRowSkipReason(row(0))).toBe("no-value-or-notation-key");
        },
      },
      { reset: restoreMocks },
    ));
});

describe("shouldSkipInferredNotationOverwrite", () => {
  it("keeps a stated NO/IE when a later inferred NE lands on the same GPC", () => {
    expect(
      shouldSkipInferredNotationOverwrite("no-occurrance", "inferred"),
    ).toBe(true);
    expect(
      shouldSkipInferredNotationOverwrite("no-occurrance", "document"),
    ).toBe(false);
    expect(shouldSkipInferredNotationOverwrite(null, "inferred")).toBe(false);
  });
});

describe("previewImportRows", () => {
  it(
    "lists skipped, not-counted and at-risk rows with their file row number",
    () =>
      cases(
        {
          "explains every skipped and not-counted row in file order":
            async () => {
              jest
                .spyOn(InventoryProgressService, "getSortedInventoryStructure")
                .mockResolvedValue(STRUCTURE);

              const preview = await previewImportRows(
                importResult([
                  row(0, { totalCO2e: 10 }),
                  row(1, { gpcRefNo: "I.1.3", totalCO2e: 2 }),
                  row(2, {
                    gpcRefNo: "",
                    issue: "missing-gpc-reference",
                    errors: ["No GPC reference number found"],
                  }),
                  row(3, {
                    gpcRefNo: "",
                    sourceLabel: "Energy / Mystery",
                    issue: "gpc-reference-unresolved",
                    errors: ["Could not resolve"],
                  }),
                  row(4, {
                    gpcRefNo: "I.9.9",
                    issue: "gpc-reference-unknown",
                    errors: ["not found"],
                  }),
                  row(5, { notationKey: "XX" }),
                  row(6),
                  row(7, { errors: ["legacy error without a code"] }),
                ]),
                InventoryTypeEnum.GPC_BASIC,
              );

              expect(preview).toMatchObject({
                totalRows: 8,
                importedRows: 2,
                skippedRows: 6,
                skippedByIssue: {
                  "missing-gpc-reference": 1,
                  "gpc-reference-unresolved": 1,
                  "gpc-reference-unknown": 1,
                  "unknown-notation-key": 1,
                  "no-value-or-notation-key": 1,
                  "invalid-row": 1,
                },
              });
              expect(
                preview.rows.map(({ rowNumber, gpcRefNo, status, issue }) => [
                  rowNumber,
                  gpcRefNo,
                  status,
                  issue,
                ]),
              ).toEqual([
                [3, "I.1.3", "not-counted", "outside-inventory-type"],
                [4, null, "skipped", "missing-gpc-reference"],
                [5, null, "skipped", "gpc-reference-unresolved"],
                [6, "I.9.9", "skipped", "gpc-reference-unknown"],
                [7, "I.1.1", "skipped", "unknown-notation-key"],
                [8, "I.1.1", "skipped", "no-value-or-notation-key"],
                [9, "I.1.1", "skipped", "invalid-row"],
              ]);
              expect(preview.rows[2].sourceLabel).toBe("Energy / Mystery");
              expect(preview.rows[4].notationKey).toBe("XX");
            },

          "counts every imported row for GPC BASIC+": async () => {
            jest
              .spyOn(InventoryProgressService, "getSortedInventoryStructure")
              .mockResolvedValue(STRUCTURE);

            const preview = await previewImportRows(
              importResult([row(0, { gpcRefNo: "I.1.3", totalCO2e: 2 })]),
              InventoryTypeEnum.GPC_BASIC_PLUS,
            );

            expect(preview).toMatchObject({ importedRows: 1, rows: [] });
          },

          // CC-1311: GPC Table 2.1, BASIC needs the scope split, so the user sees it.
          "flags an imported subsector row not split by scope": async () => {
            jest
              .spyOn(InventoryProgressService, "getSortedInventoryStructure")
              .mockResolvedValue(STRUCTURE);

            const preview = await previewImportRows(
              importResult([
                row(0, {
                  gpcRefNo: "I.1",
                  subcategoryId: null,
                  scopeId: "",
                  totalCO2e: 500,
                }),
                row(1, {
                  gpcRefNo: "IV.1",
                  sectorId: "sector-IV",
                  subsectorId: "subsector-IV.1",
                  subcategoryId: null,
                  totalCO2e: 50,
                }),
              ]),
              InventoryTypeEnum.GPC_BASIC_PLUS,
            );

            expect(preview.importedRows).toBe(2);
            expect(
              preview.rows.map(({ gpcRefNo, status, issue }) => [
                gpcRefNo,
                status,
                issue,
              ]),
            ).toEqual([["I.1", "imported", "gpc-subsector-total-at-risk"]]);
          },

          "falls back to Excel row index+2 when there is no file row number":
            async () => {
              jest
                .spyOn(InventoryProgressService, "getSortedInventoryStructure")
                .mockResolvedValue(STRUCTURE);

              const preview = await previewImportRows(
                importResult([row(4, { sourceRowNumber: undefined })]),
                InventoryTypeEnum.GPC_BASIC,
              );

              expect(preview.rows[0].rowNumber).toBe(6);
            },
        },
        { reset: restoreMocks },
      ),
    60000,
  );
});

describe("ECRFImportService.fromExtractedRows empty rows", () => {
  it("keeps empty extracted rows as skipped with the Excel row number", async () => {
    jest
      .spyOn(db.models.Scope, "findAll")
      .mockResolvedValue([{ scopeId: "scope-1", scopeName: "1" }] as never);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockResolvedValue({
      sectorId: "sector-I",
      subsectorId: "subsector-I.1",
      subcategoryId: "subcategory-I.1.1",
      scopeId: "scope-1",
    } as Awaited<ReturnType<typeof ECRFImportService.lookupGPCReference>>);

    const result = await ECRFImportService.fromExtractedRows([
      {
        year: null,
        sector: null,
        subsector: null,
        category: null,
        totalCO2e: null,
        sourceRowNumber: 11,
      },
      {
        year: 2021,
        sector: "Stationary Energy",
        subsector: "Residential Buildings",
        scope: "1",
        category: "Residential Buildings",
        totalCO2e: 10,
        sourceRowNumber: 12,
      },
    ]);

    expect(result.rowCount).toBe(2);
    expect(result.rows[0].issue).toBe("no-value-or-notation-key");
    expect(result.rows[0].sourceRowNumber).toBe(11);
    expect(result.warnings[0]).toMatch(/^Row 11:/);
  });
});

describe("ECRFImportService.processECRFFile", () => {
  const mockScopes = () => {
    jest
      .spyOn(db.models.Scope, "findAll")
      .mockResolvedValue([{ scopeId: "scope-1", scopeName: "1" }] as never);
  };
  const resetMocks = () => {
    restoreMocks();
    mockScopes();
  };

  beforeEach(mockScopes);

  it(
    "reads sheet rows, rejecting rows without a reference and skipping blank ones",
    () =>
      cases(
        {
          "reads activity_name as fuel and ignores gas columns as emission factors":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockResolvedValue({
                  sectorId: "sector-I",
                  subsectorId: "subsector-I.1",
                  subcategoryId: "subcategory-I.1.1",
                  scopeId: "scope-1",
                } as Awaited<
                  ReturnType<typeof ECRFImportService.lookupGPCReference>
                >);

              const headers = [
                "gpc_ref_no",
                "sector",
                "subsector",
                "activity_name",
                "activity_amount",
                "scope",
                "co2",
                "ch4",
                "n2o",
                "total_co2e",
                "year",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "Sheet1",
                    headers,
                    rows: [
                      {
                        gpc_ref_no: "I.1.1",
                        sector: "Stationary Energy",
                        subsector: "Residential",
                        activity_name: "Gas natural",
                        activity_amount: 10,
                        scope: "1",
                        co2: 6139026,
                        ch4: 1,
                        n2o: 2,
                        total_co2e: 100,
                        year: 2020,
                      },
                      {
                        gpc_ref_no: "I.1.2",
                        sector: "Stationary Energy",
                        subsector: "Residential",
                        activity_name: "Not Occuring",
                        activity_amount: null,
                        scope: "1",
                        co2: null,
                        ch4: null,
                        n2o: null,
                        total_co2e: null,
                        year: 2020,
                      },
                    ],
                    rowCount: 3,
                    columnCount: headers.length,
                  },
                },
                {
                  gpcRefNo: 0,
                  sector: 1,
                  subsector: 2,
                  activityType: 3,
                  activityAmount: 4,
                  scope: 5,
                  co2: 6,
                  ch4: 7,
                  n2o: 8,
                  totalCO2e: 9,
                  year: 10,
                  // Simulate the pre-fix bad binding so the importer still rejects it
                  emissionFactorCO2: 6,
                  emissionFactorCH4: 7,
                  emissionFactorN2O: 8,
                  emissionFactorTotalCO2e: 6,
                },
              );

              expect(result.rows[0]).toMatchObject({
                activityType: "Gas natural",
                co2: 6139026,
                emissionFactorCO2: undefined,
                emissionFactorCH4: undefined,
                emissionFactorN2O: undefined,
                emissionFactorTotalCO2e: undefined,
                notationKey: undefined,
              });
              expect(result.rows[1]).toMatchObject({
                activityType: undefined,
                notationKey: "Not Occuring",
              });
              expect(importRowSkipReason(result.rows[1])).toBeNull();
            },

          "keeps rows without a GPC reference as rejected rows with their file row number":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockResolvedValue({
                  sectorId: "sector-I",
                  subsectorId: "subsector-I.1",
                  subcategoryId: "subcategory-I.1.1",
                  scopeId: "scope-1",
                } as Awaited<
                  ReturnType<typeof ECRFImportService.lookupGPCReference>
                >);

              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "Inventory",
                    headers: ["GPC ref. no.", "Total CO2e"],
                    rows: [
                      { "GPC ref. no.": "I.1.1", "Total CO2e": 10 },
                      { "GPC ref. no.": null, "Total CO2e": 99 },
                    ],
                    rowNumbers: [2, 4],
                    rowCount: 4,
                    columnCount: 2,
                  },
                },
                { gpcRefNo: 0, totalCO2e: 1 },
              );

              expect(result.validRowCount).toBe(1);
              expect(result.rows[0]).toMatchObject({
                gpcRefNo: "I.1.1",
                sourceRowNumber: 2,
              });
              expect(result.rows[1]).toMatchObject({
                gpcRefNo: "",
                sourceRowNumber: 4,
                issue: "missing-gpc-reference",
              });
            },

          "counts fully blank sheet rows as skipped empty rows, not missing GPC":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockResolvedValue({
                  sectorId: "sector-I",
                  subsectorId: "subsector-I.1",
                  subcategoryId: "subcategory-I.1.1",
                  scopeId: "scope-1",
                } as Awaited<
                  ReturnType<typeof ECRFImportService.lookupGPCReference>
                >);

              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "Inventory",
                    headers: ["GPC ref. no.", "Total CO2e"],
                    rows: [
                      { "GPC ref. no.": "I.1.1", "Total CO2e": 10 },
                      { "GPC ref. no.": null, "Total CO2e": null },
                      { "GPC ref. no.": "I.1.2", "Total CO2e": 4 },
                    ],
                    rowNumbers: [2, 3, 4],
                    rowCount: 4,
                    columnCount: 2,
                  },
                },
                { gpcRefNo: 0, totalCO2e: 1 },
              );

              // Blank template rows are skipped silently (CC-1217 CIRIS Path A hygiene).
              expect(result.rowCount).toBe(3);
              expect(result.rowsSkippedEmptyEmissions).toBe(1);
              expect(result.rows).toHaveLength(2);
              expect(result.rows.map((row) => row.sourceRowNumber)).toEqual([
                2, 4,
              ]);
              expect(
                result.rows.every(
                  (row) => row.issue !== "no-value-or-notation-key",
                ),
              ).toBe(true);
            },

          "skips CIRIS template rows with sector labels but no GPC, emissions, or notation":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockResolvedValue({
                  sectorId: "sector-I",
                  subsectorId: "subsector-I.1",
                  subcategoryId: "subcategory-I.1.1",
                  scopeId: "scope-1",
                } as Awaited<
                  ReturnType<typeof ECRFImportService.lookupGPCReference>
                >);

              const headers = [
                "GPC ref. no.",
                "CRF - Sector",
                "CRF - Sub-sector",
                "Fuel type or activity",
                "Notation key",
                "GHGs (metric tonnes CO2e) - Total CO2e",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "eCRF_3",
                    headers,
                    rows: [
                      {
                        "GPC ref. no.": "I.1.1",
                        "CRF - Sector": "Stationary Energy",
                        "CRF - Sub-sector": "Residential buildings",
                        "Fuel type or activity": "Natural gas",
                        "Notation key": null,
                        "GHGs (metric tonnes CO2e) - Total CO2e": 12,
                      },
                      {
                        "GPC ref. no.": null,
                        "CRF - Sector": "Stationary Energy",
                        "CRF - Sub-sector": "Please select",
                        "Fuel type or activity": "{{Activity}}",
                        "Notation key": null,
                        "GHGs (metric tonnes CO2e) - Total CO2e": null,
                      },
                    ],
                    rowNumbers: [10, 2721],
                    rowCount: 3,
                    columnCount: headers.length,
                  },
                },
                {
                  gpcRefNo: 0,
                  sector: 1,
                  subsector: 2,
                  activityType: 3,
                  notationKey: 4,
                  totalCO2e: 5,
                },
              );

              expect(result.rowsSkippedEmptyEmissions).toBe(1);
              expect(result.rows.map((row) => row.gpcRefNo)).toEqual(["I.1.1"]);
              expect(
                result.rows.some(
                  (row) => row.issue === "missing-gpc-reference",
                ),
              ).toBe(false);
            },
        },
        { reset: resetMocks },
      ),
    60000,
  );

  it(
    "handles I.4.4, II.5.3 and I.7.3 rows the sheet or the catalogue leaves open",
    () =>
      cases(
        {
          "infers Generation of grid-supplied energy as I.4.4, not I.4.1":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockImplementation(async (gpcRefNo: string) => ({
                  sectorId: "sector-I",
                  subsectorId: "subsector-I.4",
                  subcategoryId: `sub-${gpcRefNo}`,
                  scopeId: "scope-1",
                }));

              const headers = [
                "GPC ref. no.",
                "CRF - Sector",
                "CRF - Sub-sector",
                "Fuel type or activity",
                "Scope",
                "Notation key",
                "GHGs (metric tonnes CO2e) - Total CO2e",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "eCRF_3",
                    headers,
                    rows: [
                      {
                        "GPC ref. no.": null,
                        "CRF - Sector": "Stationary Energy",
                        "CRF - Sub-sector": "Energy industries",
                        "Fuel type or activity":
                          "Generation of grid-supplied energy",
                        Scope: "Direct emissions",
                        "Notation key": "NE",
                        "GHGs (metric tonnes CO2e) - Total CO2e": null,
                      },
                    ],
                    rowNumbers: [40],
                    rowCount: 2,
                    columnCount: headers.length,
                  },
                },
                {
                  gpcRefNo: 0,
                  sector: 1,
                  subsector: 2,
                  activityType: 3,
                  scope: 4,
                  notationKey: 5,
                  totalCO2e: 6,
                },
              );

              expect(result.rows).toHaveLength(1);
              expect(result.rows[0].gpcRefNo).toBe("I.4.4");
              expect(result.rows[0].review?.refSource).toBe("inferred");
              expect(result.rows[0].notationKey).toBe("NE");
            },

          "stores II.5.3 with sibling sector IDs and no sibling subcategory":
            async () => {
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockImplementation(async (gpcRefNo: string) => {
                  if (gpcRefNo === "II.5.3") return null;
                  return {
                    sectorId: "sector-II",
                    subsectorId: "subsector-II.5",
                    subcategoryId: `sub-${gpcRefNo}`,
                    scopeId: "scope-1",
                  };
                });

              const headers = [
                "GPC ref. no.",
                "Notation key",
                "Description of method(s) used or explanation for using notation key(s)",
                "GHGs (metric tonnes CO2e) - Total CO2e",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "eCRF_3",
                    headers,
                    rows: [
                      {
                        "GPC ref. no.": "II.5.3",
                        "Notation key": "NE",
                        "Description of method(s) used or explanation for using notation key(s)":
                          "Not in BASIC",
                        "GHGs (metric tonnes CO2e) - Total CO2e": null,
                      },
                    ],
                    rowNumbers: [80],
                    rowCount: 2,
                    columnCount: headers.length,
                  },
                },
                { gpcRefNo: 0, notationKey: 1, totalCO2e: 3 },
              );

              expect(result.rows).toHaveLength(1);
              expect(result.rows[0]).toMatchObject({
                gpcRefNo: "II.5.3",
                sectorId: "sector-II",
                subsectorId: "subsector-II.5",
                subcategoryId: null,
                notationKey: "NE",
                notationExplanation: "Not in BASIC",
              });
            },

          "does not hold II.5.3 NE with outside city boundary as a scope conflict":
            async () => {
              jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([
                { scopeId: "scope-1", scopeName: "1" },
                { scopeId: "scope-3", scopeName: "3" },
              ] as never);
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockImplementation(async (gpcRefNo: string) => {
                  if (gpcRefNo === "II.5.3") return null;
                  return {
                    sectorId: "sector-II",
                    subsectorId: "subsector-II.5",
                    subcategoryId: `sub-${gpcRefNo}`,
                    scopeId: "scope-1",
                  };
                });

              const headers = [
                "GPC ref. no.",
                "Scope",
                "Notation key",
                "GHGs (metric tonnes CO2e) - Total CO2e",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "eCRF_3",
                    headers,
                    rows: [
                      {
                        "GPC ref. no.": "II.5.3",
                        Scope: "Outside city boundary",
                        "Notation key": "NE",
                        "GHGs (metric tonnes CO2e) - Total CO2e": null,
                      },
                    ],
                    rowNumbers: [80],
                    rowCount: 2,
                    columnCount: headers.length,
                  },
                },
                { gpcRefNo: 0, scope: 1, notationKey: 2, totalCO2e: 3 },
              );

              expect(result.rows[0]).toMatchObject({
                gpcRefNo: "II.5.3",
                scopeId: "scope-3",
                notationKey: "NE",
              });
              expect(result.rows[0].review?.catalogueScope).toBeUndefined();
              expect(reviewIssue(result.rows[0])).toBeNull();
              expect(findReviewRows(result)).toEqual([]);
            },

          "imports CIRIS fugitive outside-boundary NE as I.7.3 without a scope conflict":
            async () => {
              jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([
                { scopeId: "scope-1", scopeName: "1" },
                { scopeId: "scope-3", scopeName: "3" },
              ] as never);
              jest
                .spyOn(ECRFImportService, "lookupGPCReference")
                .mockImplementation(async (gpcRefNo: string) => {
                  if (gpcRefNo === "I.7.3") return null;
                  return {
                    sectorId: "sector-I",
                    subsectorId: "subsector-I.7",
                    subcategoryId: `sub-${gpcRefNo}`,
                    scopeId: "scope-1",
                  };
                });

              const headers = [
                "GPC ref. no.",
                "CRF - Sector",
                "CRF - Sub-sector",
                "Scope",
                "Notation key",
                "GHGs (metric tonnes CO2e) - Total CO2e",
              ];
              const result = await ECRFImportService.processECRFFile(
                {
                  fileType: "xlsx",
                  sheets: [],
                  primarySheet: {
                    name: "eCRF_3",
                    headers,
                    rows: [
                      {
                        "GPC ref. no.": null,
                        "CRF - Sector": "Stationary Energy",
                        "CRF - Sub-sector": "Fugitive emissions",
                        Scope: "Outside city boundary",
                        "Notation key": "NE",
                        "GHGs (metric tonnes CO2e) - Total CO2e": null,
                      },
                    ],
                    rowNumbers: [1079],
                    rowCount: 2,
                    columnCount: headers.length,
                  },
                },
                {
                  gpcRefNo: 0,
                  sector: 1,
                  subsector: 2,
                  scope: 3,
                  notationKey: 4,
                  totalCO2e: 5,
                },
              );

              expect(result.rows[0]).toMatchObject({
                gpcRefNo: "I.7.3",
                subcategoryId: null,
                scopeId: "scope-3",
                notationKey: "NE",
              });
              expect(result.rows[0].errors).toBeUndefined();
              expect(result.rows[0].review?.catalogueScope).toBeUndefined();
              expect(reviewIssue(result.rows[0])).toBeNull();
            },
        },
        { reset: resetMocks },
      ),
    60000,
  );
});

describe("excluded reference needs a decision (Net 1)", () => {
  function reviewed(
    ref: string,
    review: Record<string, unknown>,
    fields: Partial<ECRFRowData> = {},
  ): ECRFRowData {
    return row(0, {
      gpcRefNo: ref,
      totalCO2e: 1710,
      review: {
        sector: "Stationary Energy",
        subsector: "Energy generation",
        category: null,
        scope: null,
        refSource: "inferred",
        directionEvidence: null,
        directionEvidenceFound: null,
        page: 1,
        source: null,
        decision: null,
        suggestedRefNo: ref,
        ...review,
      } as ECRFRowData["review"],
      ...fields,
    });
  }

  function reviewResult(rows: ECRFRowData[]): ECRFImportResult {
    return { ...importResult(rows), requiresReferenceReview: true };
  }

  const mockStructure = () => {
    jest
      .spyOn(InventoryProgressService, "getSortedInventoryStructure")
      .mockResolvedValue(STRUCTURE);
  };
  const resetMocks = () => {
    restoreMocks();
    mockStructure();
  };

  beforeEach(mockStructure);

  async function preview(rows: ECRFRowData[]) {
    return previewImportRows(
      reviewResult(rows),
      InventoryTypeEnum.GPC_BASIC_PLUS,
    );
  }

  const heldClasses: [string, Record<string, unknown>][] = [
    ["no activity class", { activityClass: null }],
    ["activity class other", { activityClass: "other" }],
    [
      "grid supply labelled as losses",
      { activityClass: "grid_supply", category: "Electricity T&D Losses" },
    ],
    [
      "grid supply labelled as losses in Portuguese",
      { activityClass: "grid_supply", category: "Perdas de distribuição" },
    ],
  ];

  it(
    "holds an inferred I.4.4 row with a value and no confirmed grid supply",
    () =>
      cases(
        [
          ...heldClasses.map(
            ([name, review]) =>
              [
                `holds a valued I.4.4 row with ${name}`,
                async () => {
                  const result = await preview([reviewed("I.4.4", review)]);
                  expect(result.pendingRows).toBe(1);
                  expect(result.reviewRows[0].issue).toBe(
                    "excluded-reference-unconfirmed",
                  );
                  expect(result.rows[0]).toMatchObject({
                    status: "pending",
                    issue: "excluded-reference-unconfirmed",
                  });
                  expect(result.reviewRows[0].referenceOptions).toEqual(
                    expect.arrayContaining(["I.4.3", "I.6.2", "I.6.3"]),
                  );
                },
              ] as const,
          ),
          [
            "holds a gas-only I.4.4 row without totalCO2e",
            async () => {
              const result = await preview([
                reviewed(
                  "I.4.4",
                  { activityClass: null },
                  { totalCO2e: undefined, co2: 1000 },
                ),
              ]);
              expect(result.pendingRows).toBe(1);
              expect(result.reviewRows[0].issue).toBe(
                "excluded-reference-unconfirmed",
              );
            },
          ],
        ],
        { reset: resetMocks },
      ),
    75000,
  );

  it(
    "leaves rows outside the excluded-reference rule to the other rules",
    () =>
      cases(
        {
          "does not hold genuine grid supply": async () => {
            const result = await preview([
              reviewed("I.4.4", {
                activityClass: "grid_supply",
                category: "Electricity supplied to grid",
              }),
            ]);
            expect(result.pendingRows).toBe(0);
            expect(result.rows[0]).toMatchObject({
              status: "not-counted",
              issue: "reported-apart-from-total",
            });
          },

          "does not hold a reference the document printed": async () => {
            const result = await preview([
              reviewed("I.4.4", { activityClass: null, refSource: "document" }),
            ]);
            expect(result.pendingRows).toBe(0);
          },

          "does not hold a legacy row without an activity class": async () => {
            const result = await preview([reviewed("I.4.4", {})]);
            expect(result.pendingRows).toBe(0);
          },

          "does not hold a notation key row": async () => {
            const result = await preview([
              reviewed(
                "I.4.4",
                { activityClass: null },
                { totalCO2e: undefined, notationKey: "IE" },
              ),
            ]);
            expect(result.pendingRows).toBe(0);
          },

          "does not hold a VI.1 row with class other (Net 1 is I.4.4 only)":
            async () => {
              const result = await preview([
                reviewed("VI.1", {
                  activityClass: "other",
                  subsector: "Other Scope 3",
                }),
              ]);
              expect(result.pendingRows).toBe(0);
              expect(result.reviewRows).toEqual([]);
              expect(result.rows[0]).toMatchObject({
                status: "not-counted",
                issue: "reported-apart-from-total",
              });
            },

          "keeps a III.1.3 row with class other on direction-unconfirmed":
            async () => {
              const result = await preview([
                reviewed("III.1.3", {
                  activityClass: "other",
                  sector: "Waste",
                  subsector: "Solid Waste Disposal",
                }),
              ]);
              expect(result.reviewRows.map((r) => r.issue)).toEqual([
                "direction-unconfirmed",
              ]);
              expect(result.reviewRows[0].referenceOptions).not.toContain(
                "I.6.2",
              );
            },

          "does not flag a corrected row as a reference conflict": async () => {
            const result = await preview([
              reviewed("I.6.2", {
                activityClass: "td_losses",
                scope: "2",
                scopeSource: "inferred",
                originalScope: "1",
              }),
            ]);
            expect(result.reviewRows.map((r) => r.issue)).not.toContain(
              "reference-conflict",
            );
          },
        },
        { reset: resetMocks },
      ),
    105000,
  );

  it(
    "lists imported rows with an inferred scope in inferredScopeRows",
    () =>
      cases(
        {
          "lists imported rows whose scope was inferred from the activity type":
            async () => {
              const result = await preview([
                {
                  ...reviewed("I.1.2", { scope: "2", scopeSource: "inferred" }),
                  rowIndex: 0,
                },
                {
                  ...reviewed("I.1.2", {
                    scope: "2",
                    scopeSource: "inferred",
                    originalScope: "1",
                  }),
                  rowIndex: 1,
                  sourceRowNumber: 3,
                },
                {
                  ...reviewed("I.1.1", { scope: "1", scopeSource: "document" }),
                  rowIndex: 2,
                  sourceRowNumber: 4,
                },
              ]);
              expect(result.inferredScopeRows).toHaveLength(2);
              expect(result.inferredScopeRows).toMatchObject([
                {
                  rowNumber: 2,
                  gpcRefNo: "I.1.2",
                  scope: "2",
                  originalScope: null,
                  scopeOrigin: "activity-type",
                },
                {
                  rowNumber: 3,
                  gpcRefNo: "I.1.2",
                  scope: "2",
                  originalScope: "1",
                  scopeOrigin: "activity-type",
                },
              ]);
            },

          "compares the original scope with the inferred one after normalizing":
            async () => {
              const result = await preview([
                reviewed("I.1.2", {
                  scope: "2",
                  scopeSource: "inferred",
                  originalScope: "Scope 2",
                }),
              ]);
              expect(result.inferredScopeRows).toMatchObject([
                {
                  rowNumber: 2,
                  gpcRefNo: "I.1.2",
                  scope: "2",
                  originalScope: null,
                },
              ]);
            },

          "leaves an inferred row held for review out of inferredScopeRows":
            async () => {
              const result = await preview([
                reviewed("I.4.4", {
                  activityClass: "other",
                  scope: "2",
                  scopeSource: "inferred",
                }),
              ]);
              expect(result.pendingRows).toBe(1);
              expect(result.inferredScopeRows).toEqual([]);
            },
        },
        { reset: resetMocks },
      ),
    45000,
  );
});

describe("scope notes", () => {
  function noted(
    ref: string,
    review: Record<string, unknown>,
    fields: Partial<ECRFRowData> = {},
  ): ECRFRowData {
    return row(0, {
      gpcRefNo: ref,
      totalCO2e: 100,
      review: {
        sector: "Stationary Energy",
        subsector: "Residential buildings",
        category: null,
        scope: null,
        refSource: "document",
        directionEvidence: null,
        directionEvidenceFound: null,
        page: 1,
        source: null,
        decision: null,
        suggestedRefNo: ref,
        ...review,
      } as ECRFRowData["review"],
      ...fields,
    });
  }

  async function notes(rows: ECRFRowData[]) {
    jest
      .spyOn(InventoryProgressService, "getSortedInventoryStructure")
      .mockResolvedValue(STRUCTURE);
    return previewImportRows(
      { ...importResult(rows), requiresReferenceReview: true },
      InventoryTypeEnum.GPC_BASIC_PLUS,
    );
  }

  it(
    "notes a scope taken from the reference and warns when there is none",
    () =>
      cases(
        {
          "lists a row with no stated scope as inferred from the reference":
            async () => {
              const result = await notes([noted("I.1.1", { finalScope: "1" })]);
              expect(result.scopeWarnings).toEqual([]);
              expect(result.inferredScopeRows?.[0]).toMatchObject({
                scopeOrigin: "reference",
                scope: "1",
                originalScope: null,
              });
            },

          "uses the taxonomy scope for waste: III.1.2 is scope 3, III.1.3 is scope 1":
            async () => {
              const result = await notes([
                noted("III.1.2", { finalScope: "3" }),
                noted("III.1.3", { finalScope: "1" }, { rowIndex: 1 }),
              ]);
              expect(result.scopeWarnings).toEqual([]);
              expect(result.inferredScopeRows).toMatchObject([
                { gpcRefNo: "III.1.2", scope: "3", scopeOrigin: "reference" },
                { gpcRefNo: "III.1.3", scope: "1", scopeOrigin: "reference" },
              ]);
            },

          "gives a notation-key row with a total of 0 no value": async () => {
            const result = await notes([
              noted(
                "I.1.1",
                { finalScope: "1" },
                { totalCO2e: 0, notationKey: "NO" },
              ),
            ]);
            expect(result.inferredScopeRows?.[0]).toMatchObject({
              gpcRefNo: "I.1.1",
              value: null,
            });
          },

          "lists I.4.4 as an information note, not a warning, even when finalScope is 1":
            async () => {
              const result = await notes([
                noted("I.4.4", {
                  finalScope: "1",
                  activityClass: "grid_supply",
                }),
              ]);
              expect(result.scopeWarnings).toEqual([]);
              expect(result.inferredScopeRows?.[0]).toMatchObject({
                scopeOrigin: "not-applicable",
                gpcRefNo: "I.4.4",
                scope: null,
              });
            },

          "warns on an unknown reference": async () => {
            const result = await notes([noted("I.9.9", { finalScope: null })]);
            expect(result.scopeWarnings?.[0].scopeOrigin).toBe("none");
            expect(result.inferredScopeRows).toEqual([]);
          },

          "warns when finalScope does not match the reference scope":
            async () => {
              const result = await notes([noted("I.1.1", { finalScope: "2" })]);
              expect(result.scopeWarnings?.[0].scopeOrigin).toBe("none");
            },
        },
        { reset: restoreMocks },
      ),
    90000,
  );

  it(
    "fills scope notes from the stated scope, the activity type and the row content",
    () =>
      cases(
        {
          "keeps an unrecognized stated scope as originalScope": async () => {
            const result = await notes([
              noted("I.1.1", { scope: "Scope 1+2", finalScope: "1" }),
            ]);
            expect(result.inferredScopeRows?.[0]).toMatchObject({
              scopeOrigin: "reference",
              originalScope: "Scope 1+2",
            });
          },

          "lists activity-type inference with origin activity-type":
            async () => {
              const result = await notes([
                noted("I.1.2", { scopeSource: "inferred", scope: "2" }),
              ]);
              expect(result.inferredScopeRows?.[0].scopeOrigin).toBe(
                "activity-type",
              );
            },

          "leaves document scopes out of both lists": async () => {
            const result = await notes([
              noted("I.1.2", { scope: "2", finalScope: "2" }),
            ]);
            expect(result.scopeWarnings).toEqual([]);
            expect(result.inferredScopeRows).toEqual([]);
          },

          "fills the row content": async () => {
            const result = await notes([
              noted(
                "I.1.1",
                {
                  category: "Electricity – Residential",
                  finalScope: "1",
                  page: 4,
                },
                { totalCO2e: 16119 },
              ),
              noted(
                "I.1.1",
                { category: null, activityType: "Diesel", finalScope: "1" },
                { rowIndex: 1 },
              ),
            ]);
            expect(result.inferredScopeRows).toMatchObject([
              {
                page: 4,
                text: "Electricity – Residential",
                value: 16119,
                sector: "Stationary Energy",
                subsector: "Residential buildings",
              },
              { text: "Diesel" },
            ]);
          },

          "omits rows without review data and rows pending a decision":
            async () => {
              const result = await notes([
                row(0, { totalCO2e: 5 }),
                noted(
                  "I.4.4",
                  {
                    activityClass: "other",
                    refSource: "inferred",
                    scope: "2",
                    scopeSource: "inferred",
                  },
                  { rowIndex: 1 },
                ),
              ]);
              expect(result.pendingRows).toBe(1);
              expect(result.scopeWarnings).toEqual([]);
              expect(result.inferredScopeRows).toEqual([]);
            },

          "carries activityType and scopeOrigin on a review row": async () => {
            const result = await notes([
              noted("I.4.4", {
                activityClass: "other",
                refSource: "inferred",
                activityType: "Grid",
                scope: "2",
              }),
            ]);
            expect(result.reviewRows[0]).toMatchObject({
              activityType: "Grid",
              scopeOrigin: "document",
            });
          },
        },
        { reset: restoreMocks },
      ),
    90000,
  );
});

describe("decisions on held rows (applyReviewedRows)", () => {
  const SCOPE_IDS: Record<string, string> = {
    "scope-1": "1",
    "scope-2": "2",
    "scope-3": "3",
  };
  const REF_SCOPE: Record<string, string> = {
    "I.4.4": "scope-1",
    "I.6.2": "scope-2",
    "I.6.3": "scope-3",
    "I.1.1": "scope-1",
  };

  function held(
    ref: string,
    review: Record<string, unknown>,
  ): ECRFImportResult {
    const rows = [
      row(0, {
        gpcRefNo: ref,
        totalCO2e: 1710,
        review: {
          sector: "Stationary Energy",
          subsector: "Energy generation",
          category: null,
          scope: "1",
          refSource: "inferred",
          directionEvidence: null,
          directionEvidenceFound: null,
          page: 1,
          source: null,
          decision: null,
          suggestedRefNo: ref,
          decisionToken: "tok",
          activityClass: null,
          ...review,
        } as ECRFRowData["review"],
      }),
    ];
    return { ...importResult(rows), requiresReferenceReview: true };
  }

  const decide = (extra: Record<string, unknown>) => ({
    "0": {
      decisionFileId: "file",
      decisionToken: "tok",
      decisionRef: "I.4.4",
      decisionScope: "1",
      decisionValue: 1710,
      ...extra,
    },
  });

  const mockLookups = () => {
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockImplementation(
      async (ref: string) =>
        ({
          sectorId: "s",
          subsectorId: "ss",
          subcategoryId: `sub-${ref}`,
          scopeId: REF_SCOPE[ref],
        }) as never,
    );
    jest
      .spyOn(db.models.Scope, "findByPk")
      .mockImplementation(
        async (id: unknown) =>
          ({ scopeId: id, scopeName: SCOPE_IDS[String(id)] }) as never,
      );
    jest
      .spyOn(db.models.Scope, "findOne")
      .mockImplementation(async (opts: never) => {
        const name = (opts as { where: { scopeName: string } }).where.scopeName;
        const id = Object.keys(SCOPE_IDS).find((k) => SCOPE_IDS[k] === name);
        return { scopeId: id, scopeName: name } as never;
      });
  };

  beforeEach(mockLookups);

  it(
    "keeps a held row pending until a keep, skip or valid reclassify decision",
    () =>
      cases(
        [
          [
            "is pending until decided",
            () => {
              expect(findPendingRows(held("I.4.4", {}))).toHaveLength(1);
            },
          ],
          ...["keep", "skip"].map(
            (kind) =>
              [
                `clears a held row on ${kind}`,
                async () => {
                  const result = held("I.4.4", {});
                  await applyReviewedRows(
                    result,
                    decide({ reviewDecision: kind }),
                    "file",
                  );
                  expect(findPendingRows(result)).toHaveLength(0);
                },
              ] as const,
          ),
          ...[
            ["I.6.3", "3"],
            ["I.6.2", "2"],
          ].map(
            ([ref, scope]) =>
              [
                `reclassifies to ${ref} with the target scope`,
                async () => {
                  const result = held("I.4.4", {});
                  await applyReviewedRows(
                    result,
                    decide({ reviewDecision: "reclassify", gpcRefNo: ref }),
                    "file",
                  );
                  expect(findPendingRows(result)).toHaveLength(0);
                  expect(result.rows[0].gpcRefNo).toBe(ref);
                  expect(result.rows[0].review?.finalScope).toBe(scope);
                  expect(result.rows[0].scopeId).toBe(`scope-${scope}`);
                },
              ] as const,
          ),
          [
            "still rejects a reclassify on a reference-conflict row whose scope mismatches",
            async () => {
              // I.1.1 is scope 1; the document states scope 2, so this is a conflict.
              const result = held("I.1.1", {
                scope: "2",
                refSource: "document",
              });
              await applyReviewedRows(
                result,
                decide({
                  decisionRef: "I.1.1",
                  decisionScope: "2",
                  reviewDecision: "reclassify",
                  gpcRefNo: "I.6.3",
                }),
                "file",
              );
              expect(result.rows[0].gpcRefNo).toBe("I.1.1");
              expect(findPendingRows(result)).toHaveLength(1);
            },
          ],
        ],
        {
          reset: () => {
            restoreMocks();
            mockLookups();
          },
        },
      ),
    90000,
  );
});

// CC-1311, GPC Box 4.1 p. 40: an unsplit subsector total may hide parts the
// totals treat differently (scope 3 T&D losses, I.4.4, III.x.3).
describe("unsplit subsector total at risk", () => {
  function unsplit(
    ref: string,
    review: Record<string, unknown> = {},
  ): ECRFRowData {
    return row(0, {
      gpcRefNo: ref,
      subcategoryId: null,
      scopeId: "",
      totalCO2e: 500,
      review: {
        sector: null,
        subsector: null,
        category: "Residential buildings",
        scope: null,
        refSource: "inferred",
        directionEvidence: null,
        directionEvidenceFound: null,
        page: 1,
        source: null,
        decision: null,
        suggestedRefNo: ref,
        decisionToken: "tok",
        ...review,
      } as ECRFRowData["review"],
    });
  }
  const result = (rows: ECRFRowData[]): ECRFImportResult => ({
    ...importResult(rows),
    requiresReferenceReview: true,
  });
  const outcome = async (r: ECRFImportResult) =>
    (await previewImportRows(r, InventoryTypeEnum.GPC_BASIC_PLUS)).rows.map(
      ({ gpcRefNo, status, issue }) => [gpcRefNo, status, issue],
    );

  const mockServices = () => {
    jest
      .spyOn(InventoryProgressService, "getSortedInventoryStructure")
      .mockResolvedValue(STRUCTURE);
    jest
      .spyOn(InventoryProgressService, "findReferencesOutsideInventoryType")
      .mockResolvedValue([]);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockImplementation(
      async () =>
        ({
          sectorId: "s",
          subsectorId: "ss",
          subcategoryId: null,
          scopeId: null,
        }) as never,
    );
  };
  const resetMocks = () => {
    restoreMocks();
    mockServices();
  };

  beforeEach(mockServices);

  it(
    "warns without holding when nothing says the scopes are combined",
    () =>
      cases(
        [
          ...["I.3", "III.1"].map(
            (ref) =>
              [
                `warns on unsplit ${ref} and counts it`,
                async () => {
                  const r = result([unsplit(ref)]);
                  expect(findPendingRows(r)).toHaveLength(0);
                  expect(await outcome(r)).toEqual([
                    [ref, "imported", "gpc-subsector-total-at-risk"],
                  ]);
                },
              ] as const,
          ),
          [
            "does not warn on sector II without scope text",
            async () => {
              expect(await outcome(result([unsplit("II.1")]))).toEqual([
                ["II.1", "imported", "subsector-not-split-by-scope"],
              ]);
            },
          ],
          [
            "never flags a scoped child row",
            async () => {
              const r = result([
                row(0, {
                  gpcRefNo: "I.1.1",
                  totalCO2e: 5,
                  review: {
                    ...unsplit("I.1.1").review!,
                    scope: "Scope 1, 2 & 3",
                    scopeBasis: "combined",
                  },
                }),
              ]);
              expect(findPendingRows(r).map((p) => p.issue)).not.toContain(
                "gpc-subsector-scope-combined",
              );
              expect(await outcome(r)).toEqual([]);
            },
          ],
        ],
        { reset: resetMocks },
      ),
    60000,
  );

  const combined: [string, Record<string, unknown>][] = [
    ["scope text", { scope: "Scope 1, 2 & 3" }],
    ["scope text in the label", { category: "Residential (Scopes 1-3)" }],
    ["combined scope basis", { scopeBasis: "combined" }],
    ["unclear total inclusion", { totalInclusion: "unclear" }],
  ];
  const quoted: [Record<string, unknown>, string | null][] = [
    [{ scope: "Scope 1, 2 & 3" }, "Scope 1, 2 & 3"],
    [{ category: "Residential (Scopes 1-3)" }, "Residential (Scopes 1-3)"],
    [{ totalInclusion: "unclear" }, null],
    [{ scopeBasis: "combined" }, null],
  ];

  it(
    "asks and holds the row when the scopes are combined or unclear",
    () =>
      cases(
        [
          ...combined.map(
            ([name, review]) =>
              [
                `asks on ${name} and holds the row`,
                async () => {
                  const r = result([unsplit("I.3", review)]);
                  const pending = findPendingRows(r);
                  expect(pending.map((p) => p.issue)).toEqual([
                    "gpc-subsector-scope-combined",
                  ]);
                  expect(await outcome(r)).toEqual([
                    ["I.3", "pending", "gpc-subsector-scope-combined"],
                  ]);
                },
              ] as const,
          ),
          ...quoted.map(
            ([review, scopeText]) =>
              [
                `quotes only real scope text (${JSON.stringify(review)})`,
                () => {
                  const [held] = findPendingRows(
                    result([unsplit("I.3", review)]),
                  );
                  expect(held.scopeText ?? null).toBe(scopeText);
                },
              ] as const,
          ),
          [
            "asks on sector II with scope text",
            () => {
              expect(
                findPendingRows(
                  result([unsplit("II.1", { scope: "Scope 1 + 2" })]),
                ),
              ).toHaveLength(1);
            },
          ],
        ],
        { reset: resetMocks },
      ),
    135000,
  );

  const decide = (reviewDecision: string) => ({
    "0": {
      decisionFileId: "file",
      decisionToken: "tok",
      decisionRef: "I.3",
      decisionScope: "Scope 1, 2 & 3",
      decisionValue: 500,
      reviewDecision,
    },
  });

  const decisions: [string, boolean, string, string][] = [
    ["keep", false, "subsector-not-split-by-scope", "imported"],
    ["omit", true, "reported-apart-from-total", "not-counted"],
    // Not sure leaves the amount out of the total until it is resolved (Stefania, GPC accuracy).
    ["unsure", true, "gpc-subsector-pending-review", "not-counted"],
  ];

  it(
    "applies keep, omit and unsure decisions to a held row",
    () =>
      cases(
        decisions.map(
          ([decision, omitted, issue, status]) =>
            [
              `applies ${decision}`,
              async () => {
                const r = result([unsplit("I.3", { scope: "Scope 1, 2 & 3" })]);
                await applyReviewedRows(r, decide(decision), "file");
                expect(findPendingRows(r)).toHaveLength(0);
                expect(r.rows[0].omitFromTotal === true).toBe(omitted);
                expect(r.rows[0].review?.decision).toBe(decision);
                expect(await outcome(r)).toEqual([["I.3", status, issue]]);
              },
            ] as const,
        ),
        { reset: resetMocks },
      ),
    45000,
  );
});
