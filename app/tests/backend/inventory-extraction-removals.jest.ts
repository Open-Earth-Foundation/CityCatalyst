/**
 * CC-1161: forestry removals missing from a PDF import. The review screen must warn
 * when the selected rows reconcile only to the gross total, or when a removals total
 * has no line items. The LLM is not involved: these tests feed page results straight
 * into the page selection and the review notes.
 *
 * Numbers come from the Masterton 2021/22 report: gross 785,873, forestry removals
 * -811,512, net -25,639 tCO2e.
 */
import { describe, expect, it, jest } from "@jest/globals";
import { cases } from "../helpers/cases";

jest.unstable_mockModule("@/modules/shared/llm", () => ({
  createLLMClient: () => ({ complete: jest.fn() }),
  LLMError: class LLMError extends Error {},
  LLMErrorCode: { BAD_REQUEST: "BAD_REQUEST" },
}));

const { finalizeExtractedRows, selectReconciledPages } =
  await import("@/backend/InventoryExtractionService");
const {
  extractionReviewNotes,
  isNetTotalLabel,
  reconciliationTargets,
  removalsTotals,
} = await import("@/util/GHGI/extraction-summary");
type ExtractedRow = import("@/backend/InventoryExtractionService").ExtractedRow;
type ReportedTotal = import("@/util/GHGI/extraction-summary").ReportedTotal;

const GROSS = 785873;
const REMOVALS = -811512;
const NET = GROSS + REMOVALS; // -25639
const AFOLU = "Agriculture, Forestry And Other Land Use";

const row = (
  gpcRefNo: string | null,
  scope: string | null,
  totalCO2e: number | null,
  extra: Partial<ExtractedRow> = {},
): ExtractedRow => ({
  year: 2021,
  sector: "Stationary Energy",
  subsector: "Residential Buildings",
  category: null,
  totalCO2e,
  scope,
  gpcRefNo,
  ...extra,
});

const CITY = { sector: null, subsector: null };

/** A city-wide total row, as the model returns the "Total" lines of the summary page. */
const total = (value: number, category: string): ExtractedRow =>
  row(null, null, value, { ...CITY, rowType: "total", category });

/** The forestry removals total the model returns without any line item. */
const forestryTotal = (): ExtractedRow =>
  row(null, null, REMOVALS, {
    sector: "Forestry",
    subsector: "Forestry",
    category: "Forestry removals",
    rowType: "total",
  });

const sectorRow = (
  sector: string,
  category: string,
  value: number,
): ExtractedRow =>
  row(null, null, value, { sector, subsector: sector, category });

/** Four sector pages that add up to the gross total. */
const sectorPages = () => [
  pageOf(12, [sectorRow("Stationary Energy", "Electricity", 500000)]),
  pageOf(13, [sectorRow("Transportation", "Diesel", 150000)]),
  pageOf(14, [sectorRow("Agriculture", "Enteric", 100000)]),
  pageOf(15, [sectorRow("Waste", "Landfill", GROSS - 750000)]),
];

const pageOf = (page: number, rows: ExtractedRow[]) => ({
  page,
  result: finalizeExtractedRows(rows, 2021, { deferYearAssumption: true }),
});

const summaryPage = (...totals: ExtractedRow[]) => pageOf(5, totals);

describe("CC-1161 removals missing from the import", () => {
  it("warns when the selected rows leave the forestry removals out", () =>
    cases([
      [
        "1. warns when forestry is only a total row without line items",
        () => {
          const result = selectReconciledPages(
            [
              summaryPage(
                total(GROSS, "Total Emissions (gross)"),
                total(NET, "Total Net Emissions (including Forestry)"),
              ),
              ...sectorPages(),
              pageOf(16, [forestryTotal()]),
            ],
            2021,
          );
          expect(result.summary.importedSum).toBe(GROSS);
          expect(result.summary.orphanRemovals).toEqual([REMOVALS]);
          // Gross-only (A) and orphan total (B) both hold: one warning, the specific one.
          expect(extractionReviewNotes(result.summary).removalsWarning).toEqual(
            {
              kind: "orphan",
              removals: REMOVALS,
              net: NET,
            },
          );
          // The "adds up to the total the document reports" note would contradict it.
          expect(extractionReviewNotes(result.summary).reconciledPages).toEqual(
            [],
          );
        },
      ],
      [
        "2. warns when forestry is missing entirely but the net total is reported",
        () => {
          const result = selectReconciledPages(
            [
              summaryPage(
                total(GROSS, "Total Emissions (gross)"),
                total(NET, "Total Net Emissions (including Forestry)"),
              ),
              ...sectorPages(),
            ],
            2021,
          );
          expect(result.summary.importedSum).toBe(GROSS);
          expect(result.summary.orphanRemovals ?? []).toEqual([]);
          expect(extractionReviewNotes(result.summary).removalsWarning).toEqual(
            {
              kind: "gross-only",
              net: NET,
            },
          );
        },
      ],
      ...(["Net forestry", "Forestry (net)"] as const).map(
        (label) =>
          [
            `8. "${label}" as a total row is an orphan removal, not the net total`,
            () => {
              const result = selectReconciledPages(
                [
                  netSummary(),
                  ...sectorPages(),
                  pageOf(16, [total(REMOVALS, label)]),
                ],
                2021,
              );
              expect(result.summary.importedSum).toBe(GROSS);
              expect(result.summary.orphanRemovals).toEqual([REMOVALS]);
              expect(
                extractionReviewNotes(result.summary).removalsWarning,
              ).toEqual({
                kind: "orphan",
                removals: REMOVALS,
                net: NET,
              });
            },
          ] as const,
      ),
    ]));

  it("raises no removals warning when the import is complete or no net total is reported", () =>
    cases({
      "3. imports the net total, without a warning, when forestry has line items":
        () => {
          const result = selectReconciledPages(
            [
              summaryPage(
                total(GROSS, "Total Emissions (gross)"),
                total(NET, "Total Net Emissions (including Forestry)"),
              ),
              ...sectorPages(),
              pageOf(16, [
                row("V.2.1", "1", REMOVALS, {
                  sector: "Agriculture, Forestry And Other Land Use",
                  subsector: "Land",
                  category: "Forest land",
                }),
                forestryTotal(),
              ]),
            ],
            2021,
          );
          expect(result.summary.pageSelection).toBe("reconciled");
          expect(result.summary.selectedPages).toEqual([12, 13, 14, 15, 16]);
          expect(result.summary.importedSum).toBe(NET);
          expect(result.summary.orphanRemovals ?? []).toEqual([]);
          expect(
            extractionReviewNotes(result.summary).removalsWarning,
          ).toBeNull();
          expect(extractionReviewNotes(result.summary).reconciledPages).toEqual(
            [12, 13, 14, 15, 16],
          );
        },
      "4. does not warn when the document reports no net total": () => {
        const result = selectReconciledPages(
          [summaryPage(total(GROSS, "Total Emissions")), ...sectorPages()],
          2021,
        );
        expect(result.summary.importedSum).toBe(GROSS);
        expect(
          extractionReviewNotes(result.summary).removalsWarning,
        ).toBeNull();
      },
      "9. a positive AFOLU total without V.2 rows raises no warning": () => {
        const result = selectReconciledPages(
          [
            summaryPage(total(GROSS, "Total Emissions")),
            ...sectorPages(),
            pageOf(16, [
              row(null, null, 100000, {
                sector: AFOLU,
                subsector: null,
                category: "Total",
                rowType: "total",
              }),
            ]),
          ],
          2021,
        );
        expect(result.summary.orphanRemovals ?? []).toEqual([]);
        expect(
          extractionReviewNotes(result.summary).removalsWarning,
        ).toBeNull();
      },
      "5. a negative net total without the word net is not an orphan removal":
        () => {
          const result = selectReconciledPages(
            [
              summaryPage(
                total(GROSS, "Total Emissions"),
                total(NET, "Overall balance"),
              ),
              ...sectorPages(),
            ],
            2021,
          );
          expect(result.summary.orphanRemovals ?? []).toEqual([]);
          expect(
            extractionReviewNotes(result.summary).removalsWarning,
          ).toBeNull();
        },
    }));

  const netSummary = () =>
    summaryPage(
      total(GROSS, "Total Emissions (gross)"),
      total(NET, "Total Net Emissions (including Forestry)"),
    );

  it("ranks a run that reaches the net total inside its tier only", () =>
    cases({
      "6. inside one tier, the run that reaches the net total beats the run that reaches only the gross":
        () => {
          const result = selectReconciledPages(
            [
              netSummary(),
              // A GPC table, six rows with scope and reference, that adds up to the gross.
              pageOf(12, [
                row("I.1.1", "1", 300000),
                row("I.1.2", "2", 100000),
                row("I.2.1", "1", 100000),
              ]),
              pageOf(13, [
                row("I.3.1", "1", 100000),
                row("I.4.1", "1", 100000),
                row("III.1.1", "1", GROSS - 700000),
              ]),
              // The same report by sector, five GPC rows, forestry V.2 included: the net.
              pageOf(30, [
                row("I.1.1", "1", 500000, { sector: "Stationary Energy" }),
              ]),
              pageOf(31, [
                row("II.1.1", "1", 150000, { sector: "Transportation" }),
              ]),
              pageOf(32, [row("V.1", "1", 100000, { sector: "Agriculture" })]),
              pageOf(33, [
                row("III.1.1", "1", GROSS - 750000, { sector: "Waste" }),
              ]),
              pageOf(34, [row("V.2.1", "1", REMOVALS, { sector: "Forestry" })]),
            ],
            2021,
          );
          // The gross run has more GPC rows; without the net preference it would win.
          expect(result.summary.selectedPages).toEqual([30, 31, 32, 33, 34]);
          expect(result.summary.importedSum).toBe(NET);
          expect(
            extractionReviewNotes(result.summary).removalsWarning,
          ).toBeNull();
        },
      "7. a run with GPC rows still ranks before a run without them that reaches the net":
        () => {
          const result = selectReconciledPages(
            [
              netSummary(),
              pageOf(12, [row("I.1.1", "1", 500000)]),
              pageOf(13, [row("I.1.2", "2", GROSS - 500000)]),
              pageOf(30, [
                sectorRow("Stationary Energy", "Electricity", 500000),
              ]),
              pageOf(31, [sectorRow("Transportation", "Diesel", 150000)]),
              pageOf(32, [sectorRow("Agriculture", "Enteric", 100000)]),
              pageOf(33, [sectorRow("Waste", "Landfill", GROSS - 750000)]),
              pageOf(34, [sectorRow("Forestry", "Removals", REMOVALS)]),
            ],
            2021,
          );
          expect(result.summary.selectedPages).toEqual([12, 13]);
          expect(result.summary.importedSum).toBe(GROSS);
          // The gross-only import is not silent.
          expect(extractionReviewNotes(result.summary).removalsWarning).toEqual(
            {
              kind: "gross-only",
              net: NET,
            },
          );
        },
    }));
});

describe("CC-1161 reconciliation targets", () => {
  const reported = (
    value: number,
    label: string,
    extra: Partial<ReportedTotal> = {},
  ): ReportedTotal => ({
    label,
    value,
    year: 2021,
    scope: null,
    sector: null,
    subsector: null,
    level: "total",
    ...extra,
  });

  it("reconciliationTargets and removalsTotals classify totals by their labels", () =>
    cases({
      "keeps a removals total out of the grand totals and out of the largest":
        () => {
          const targets = reconciliationTargets(
            [
              reported(GROSS, "Total Emissions (gross)"),
              reported(NET, "Total Net Emissions (including Forestry)"),
              reported(REMOVALS, "Forestry removals", { sector: "Forestry" }),
            ],
            2021,
          );
          expect(targets.grand).toEqual([GROSS]);
          // The net label names forestry too; "net" wins, it is not a removals total.
          expect(targets.net).toEqual([NET]);
          expect(targets.removals).toEqual([REMOVALS]);
        },
      "takes 'net' beside a removals word for removals, not for the city net total":
        () => {
          const targets = reconciliationTargets(
            [
              reported(GROSS, "Total Emissions (gross)"),
              reported(NET, "Total Net Emissions (including Forestry)"),
              reported(REMOVALS, "Net forestry"),
              reported(REMOVALS - 1, "Forestry (net)"),
            ],
            2021,
          );
          expect(targets.grand).toEqual([GROSS]);
          expect(targets.net).toEqual([NET]);
          expect(targets.removals).toEqual([REMOVALS, REMOVALS - 1]);
        },
      "takes 'Total Net Forestry Emissions' for removals: 'total' does not make it the city net":
        () => {
          expect(isNetTotalLabel("Total Net Forestry Emissions")).toBe(false);
          expect(
            isNetTotalLabel("Total Net Emissions (including Forestry)"),
          ).toBe(true);
          expect(isNetTotalLabel("Total net emissions")).toBe(true);
          const targets = reconciliationTargets(
            [
              reported(GROSS, "Total Gross Emissions"),
              reported(NET, "Total net emissions"),
              reported(REMOVALS, "Total Net Forestry Emissions"),
            ],
            2021,
          );
          // Left as a net total it would be the largest and a grand target again.
          expect(targets.grand).toEqual([GROSS]);
          expect(targets.net).toEqual([NET]);
          expect(targets.removals).toEqual([REMOVALS]);
        },
      "does not take the AFOLU sector for removals": () => {
        const targets = reconciliationTargets(
          [
            reported(GROSS, "Total Emissions"),
            reported(100000, "Total", { sector: AFOLU }),
            reported(90000, "AFOLU total"),
          ],
          2021,
        );
        expect(targets.removals).toEqual([]);
      },
      "does not take a gross total 'excluding forestry' for removals": () => {
        const totals = [
          reported(GROSS, "Total Gross Emissions (excluding Forestry)", {
            sector: AFOLU,
          }),
          reported(NET, "Total Net Emissions (including Forestry)"),
        ];
        const targets = reconciliationTargets(totals, 2021);
        expect(targets.grand).toEqual([GROSS]);
        expect(targets.removals).toEqual([]);
        expect(removalsTotals(totals, 2021)).toEqual([]);
      },
      "counts removals subtotals as removals totals (Masterton labels)": () => {
        expect(
          removalsTotals(
            [
              reported(GROSS, "Total Gross Emissions"),
              reported(NET, "Total Net Emissions"),
              reported(REMOVALS, "Net Forestry Emissions", {
                sector: AFOLU,
                level: "subtotal",
              }),
              reported(REMOVALS, "Total Forestry emissions", {
                level: "subtotal",
              }),
              reported(635774, "Subtotal", {
                sector: AFOLU,
                level: "subtotal",
              }),
              reported(-5000, "Forestry", { scope: "1", level: "subtotal" }),
            ],
            2021,
          ),
        ).toEqual([REMOVALS]);
      },
      "does not take a negative total for removals by its sign": () => {
        const targets = reconciliationTargets(
          [
            reported(GROSS, "Total Emissions"),
            reported(NET, "Overall balance"),
          ],
          2021,
        );
        expect(targets.removals).toEqual([]);
      },
    }));
});

describe("CC-1161 removals by arithmetic (removals = net - gross)", () => {
  const reported = (
    value: number,
    label: string,
    extra: Partial<ReportedTotal> = {},
  ): ReportedTotal => ({
    label,
    value,
    year: 2021,
    scope: null,
    sector: null,
    subsector: null,
    level: "total",
    ...extra,
  });

  it("finds removals by arithmetic whatever the label language", () =>
    cases({
      "takes a removals total with a generic label for removals, not for a grand total":
        () => {
          const totals = [
            reported(GROSS, "Total Gross Emissions"),
            reported(NET, "Total net emissions"),
            reported(REMOVALS, "Total"),
          ];
          const targets = reconciliationTargets(totals, 2021);
          expect(targets.grand).toEqual([GROSS]);
          expect(targets.net).toEqual([NET]);
          expect(targets.removals).toEqual([REMOVALS]);
          expect(removalsTotals(totals, 2021)).toEqual([REMOVALS]);
        },
      "classifies Portuguese labels: removals and net by their values": () => {
        const targets = reconciliationTargets(
          [
            reported(GROSS, "Emissões brutas"),
            reported(NET, "Emissões líquidas"),
            reported(REMOVALS, "Remoções florestais"),
          ],
          2021,
        );
        expect(targets.grand).toEqual([GROSS]);
        expect(targets.net).toEqual([NET]);
        expect(targets.removals).toEqual([REMOVALS]);
      },
      "counts a removals subtotal with a non-English label": () => {
        expect(
          removalsTotals(
            [
              reported(GROSS, "Emisiones brutas"),
              reported(NET, "Emisiones netas"),
              reported(REMOVALS, "Absorciones", { level: "subtotal" }),
            ],
            2021,
          ),
        ).toEqual([REMOVALS]);
      },
      "accepts removals within the 1% tolerance and rejects them outside it":
        () => {
          const near = Math.round(REMOVALS * 1.005);
          const far = Math.round(REMOVALS * 1.05);
          expect(
            removalsTotals(
              [
                reported(GROSS, "Total"),
                reported(NET, "Total"),
                reported(near, "Total", { level: "subtotal" }),
              ],
              2021,
            ),
          ).toEqual([near]);
          expect(
            removalsTotals(
              [
                reported(GROSS, "Total"),
                reported(NET, "Total"),
                reported(far, "Total", { level: "subtotal" }),
              ],
              2021,
            ),
          ).toEqual([]);
        },
      "finds no removals without a net total, whatever the label says": () => {
        // Seattle: "Sequestration subtotal" -139,000 and no net total in the document.
        const totals = [
          reported(5674100, "Total"),
          reported(-139000, "Sequestration subtotal", { level: "subtotal" }),
          reported(REMOVALS, "Forestry removals"),
        ];
        const targets = reconciliationTargets(totals, 2021);
        expect(targets.removals).toEqual([]);
        expect(removalsTotals(totals, 2021)).toEqual([]);
        // A negative total does not become a grand total beside a positive one.
        expect(targets.grand).toEqual([5674100]);
        expect(
          extractionReviewNotes({
            reportedTotals: totals,
            droppedRows: {},
            importedSum: 5674100,
            yearAssumed: false,
            targetYear: 2021,
            orphanRemovals: removalsTotals(totals, 2021),
          }).removalsWarning,
        ).toBeNull();
      },
      "finds no removals among positive sector subtotals": () => {
        const totals = [
          reported(1000000, "Total"),
          reported(600000, "Energy", { level: "subtotal" }),
          reported(400000, "Transport", { level: "subtotal" }),
          reported(300000, "Waste", { level: "subtotal" }),
          reported(100000, "Agriculture", { level: "subtotal" }),
        ];
        const targets = reconciliationTargets(totals, 2021);
        expect(targets.grand).toEqual([1000000]);
        expect(targets.net).toEqual([]);
        expect(targets.removals).toEqual([]);
      },
      "ignores totals of another year or with a scope": () => {
        expect(
          removalsTotals(
            [
              reported(GROSS, "Total"),
              reported(NET, "Total"),
              reported(REMOVALS, "Total", { year: 2016 }),
              reported(REMOVALS, "Total", { scope: "1", level: "subtotal" }),
            ],
            2021,
          ),
        ).toEqual([]);
      },
      "warns gross-only on a Portuguese document whose import reaches only the gross":
        () => {
          const notes = extractionReviewNotes({
            reportedTotals: [
              reported(GROSS, "Emissões brutas"),
              reported(NET, "Emissões líquidas"),
              reported(REMOVALS, "Remoções florestais"),
            ],
            droppedRows: {},
            importedSum: GROSS,
            yearAssumed: false,
            targetYear: 2021,
          });
          expect(notes.removalsWarning).toEqual({
            kind: "gross-only",
            net: NET,
          });
        },
    }));
});

describe("CC-1161 PR review 2026-11-07 (Piotr)", () => {
  const reported = (
    value: number,
    label: string,
    extra: Partial<ReportedTotal> = {},
  ): ReportedTotal => ({
    label,
    value,
    year: 2021,
    scope: null,
    sector: null,
    subsector: null,
    level: "total",
    ...extra,
  });
  const summaryOf = (
    reportedTotals: ReportedTotal[],
    importedSum: number,
    orphanRemovals?: number[],
  ) => ({
    reportedTotals,
    droppedRows: {},
    importedSum,
    yearAssumed: false,
    targetYear: 2021,
    pageSelection: "reconciled" as const,
    selectedPages: [1],
    ...(orphanRemovals ? { orphanRemovals } : {}),
  });

  it("keeps labelled net totals and removals apart", () =>
    cases([
      ...([800, 500, 499] as const).map(
        (net) =>
          [
            `keeps a labelled net total of ${net} out of the grand totals and warns gross-only`,
            () => {
              const totals = [
                reported(1000, "Total gross emissions"),
                reported(net, "Total net emissions"),
              ];
              const targets = reconciliationTargets(totals, 2021);
              expect(targets.grand).toEqual([1000]);
              expect(targets.net).toEqual([net]);
              const notes = extractionReviewNotes(summaryOf(totals, 1000));
              expect(notes.removalsWarning).toEqual({
                kind: "gross-only",
                net,
              });
              expect(notes.reconciledPages).toEqual([]);
            },
          ] as const,
      ),
      [
        "keeps a labelled net total of zero and compares against it",
        () => {
          const totals = [
            reported(1000, "Total gross emissions"),
            reported(0, "Net emissions"),
          ];
          expect(reconciliationTargets(totals, 2021).net).toEqual([0]);
          expect(
            extractionReviewNotes(summaryOf(totals, 1000)).removalsWarning,
          ).toEqual({ kind: "gross-only", net: 0 });
          // A sum at the net zero reaches it: no warning, and no NaN deviation.
          const atNet = extractionReviewNotes(summaryOf(totals, 3));
          expect(atNet.removalsWarning).toBeNull();
          expect(Number.isFinite(atNet.reconciliation?.deviation)).toBe(true);
        },
      ],
      [
        "does not take a labelled net total for the gross in the arithmetic",
        () => {
          const targets = reconciliationTargets(
            [
              reported(1000, "Total gross emissions"),
              reported(800, "Total net emissions"),
              reported(-200, "Total", { level: "subtotal" }),
            ],
            2021,
          );
          expect(targets.grand).toEqual([1000]);
          expect(targets.net).toEqual([800]);
          expect(targets.removals).toEqual([-200]);
        },
      ],
      [
        "still warns orphan when the only forestry row is a notation key",
        () => {
          const pages = (withNotation: boolean) => [
            pageOf(5, [
              total(1000, "Total gross emissions"),
              total(800, "Total net emissions"),
              row(null, null, -200, {
                ...CITY,
                rowType: "subtotal",
                category: "Forestry",
              }),
            ]),
            pageOf(12, [sectorRow("Stationary Energy", "Electricity", 500)]),
            pageOf(13, [sectorRow("Transportation", "Diesel", 300)]),
            pageOf(14, [
              sectorRow("Waste", "Landfill", 185),
              ...(withNotation
                ? [
                    row("V.2.1", "1", null, {
                      sector: AFOLU,
                      subsector: "Land",
                      category: "Forest land",
                      notationKey: "NE",
                    }),
                  ]
                : []),
            ]),
          ];
          for (const withNotation of [false, true]) {
            const result = selectReconciledPages(pages(withNotation), 2021);
            expect(result.summary.orphanRemovals).toEqual([-200]);
            expect(
              extractionReviewNotes(result.summary).removalsWarning,
            ).toEqual({
              kind: "orphan",
              removals: -200,
              net: 800,
            });
          }
        },
      ],
      [
        "shows one removals figure, not the sum of alternative estimates",
        () => {
          const totals = [
            reported(1000, "Total gross emissions"),
            reported(800, "Total net emissions"),
            reported(-200, "Forestry", { level: "subtotal" }),
            reported(-201, "Forestry (rounded)", { level: "subtotal" }),
          ];
          expect(removalsTotals(totals, 2021)).toEqual([-200, -201]);
          expect(
            extractionReviewNotes(summaryOf(totals, 1000, [-200, -201]))
              .removalsWarning,
          ).toEqual({ kind: "orphan", removals: -200, net: 800 });
        },
      ],
    ]));
});
