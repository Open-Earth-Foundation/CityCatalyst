/** Review of earlier imports with separate gross, net and removals totals. */
import { describe, expect, it } from "@jest/globals";
import {
  extractionReviewNotes,
  isNetTotalLabel,
  reconciliationTargets,
  removalsTotals,
  type ReportedTotal,
} from "@/util/GHGI/extraction-summary";

const GROSS = 785873;
const REMOVALS = -811512;
const NET = GROSS + REMOVALS; // -25639
const AFOLU = "Agriculture, Forestry And Other Land Use";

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

  it("keeps a removals total out of the grand totals and out of the largest", () => {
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
  });

  it("takes 'net' beside a removals word for removals, not for the city net total", () => {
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
  });

  it("takes 'Total Net Forestry Emissions' for removals: 'total' does not make it the city net", () => {
    expect(isNetTotalLabel("Total Net Forestry Emissions")).toBe(false);
    expect(isNetTotalLabel("Total Net Emissions (including Forestry)")).toBe(
      true,
    );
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
  });

  it("does not take the AFOLU sector for removals", () => {
    const targets = reconciliationTargets(
      [
        reported(GROSS, "Total Emissions"),
        reported(100000, "Total", { sector: AFOLU }),
        reported(90000, "AFOLU total"),
      ],
      2021,
    );
    expect(targets.removals).toEqual([]);
  });

  it("does not take a gross total 'excluding forestry' for removals", () => {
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
  });

  it("counts removals subtotals as removals totals (Masterton labels)", () => {
    expect(
      removalsTotals(
        [
          reported(GROSS, "Total Gross Emissions"),
          reported(NET, "Total Net Emissions"),
          reported(REMOVALS, "Net Forestry Emissions", {
            sector: AFOLU,
            level: "subtotal",
          }),
          reported(REMOVALS, "Total Forestry emissions", { level: "subtotal" }),
          reported(635774, "Subtotal", { sector: AFOLU, level: "subtotal" }),
          reported(-5000, "Forestry", { scope: "1", level: "subtotal" }),
        ],
        2021,
      ),
    ).toEqual([REMOVALS]);
  });

  it("does not take a negative total for removals by its sign", () => {
    const targets = reconciliationTargets(
      [reported(GROSS, "Total Emissions"), reported(NET, "Overall balance")],
      2021,
    );
    expect(targets.removals).toEqual([]);
  });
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

  it("takes a removals total with a generic label for removals, not for a grand total", () => {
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
  });

  it("classifies Portuguese labels: removals and net by their values", () => {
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
  });

  it("counts a removals subtotal with a non-English label", () => {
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
  });

  it("accepts removals within the 1% tolerance and rejects them outside it", () => {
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
  });

  it("finds no removals without a net total, whatever the label says", () => {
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
  });

  it("finds no removals among positive sector subtotals", () => {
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
  });

  it("ignores totals of another year or with a scope", () => {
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
  });

  it("warns gross-only on a Portuguese document whose import reaches only the gross", () => {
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
    expect(notes.removalsWarning).toEqual({ kind: "gross-only", net: NET });
  });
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

  it.each([800, 500, 499])(
    "keeps a labelled net total of %d out of the grand totals and warns gross-only",
    (net) => {
      const totals = [
        reported(1000, "Total gross emissions"),
        reported(net, "Total net emissions"),
      ];
      const targets = reconciliationTargets(totals, 2021);
      expect(targets.grand).toEqual([1000]);
      expect(targets.net).toEqual([net]);
      const notes = extractionReviewNotes(summaryOf(totals, 1000));
      expect(notes.removalsWarning).toEqual({ kind: "gross-only", net });
      expect(notes.reconciledPages).toEqual([]);
    },
  );

  it("keeps a labelled net total of zero and compares against it", () => {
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
  });

  it("does not take a labelled net total for the gross in the arithmetic", () => {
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
  });

  it("shows one removals figure, not the sum of alternative estimates", () => {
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
  });
});
