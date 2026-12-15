/** Previously saved imports still show their original reconciliation and warning notes. */
import { describe, expect, it } from "@jest/globals";
import {
  extractionReviewNotes,
  reconcileExtraction,
  type ExtractionSummary,
} from "@/util/GHGI/extraction-summary";

const TOTAL = 9559215;

describe("reconcileExtraction", () => {
  it("flags the inflated Auckland import", () => {
    const reconciliation = reconcileExtraction({
      importedSum: 32981169,
      reportedTotals: [
        {
          label: "BASIC+",
          value: 9559215,
          year: 2021,
          scope: null,
          sector: null,
          subsector: null,
          level: "total",
        },
      ],
    });
    expect(reconciliation?.mismatch).toBe(true);
    expect(reconciliation?.deviation).toBeGreaterThan(2.4);
  });

  it("accepts a sum that matches any reported total within 1%", () => {
    const totalsList = [7453238, 9559215].map((value) => ({
      label: "t",
      value,
      year: 2021,
      scope: null,
      sector: null,
      subsector: null,
      level: "total" as const,
    }));
    expect(
      reconcileExtraction({ importedSum: 7453238, reportedTotals: totalsList })
        ?.mismatch,
    ).toBe(false);
    expect(
      reconcileExtraction({
        importedSum: 9559215 * 1.009,
        reportedTotals: totalsList,
      })?.mismatch,
    ).toBe(false);
    expect(
      reconcileExtraction({
        importedSum: 9559215 * 1.02,
        reportedTotals: totalsList,
      })?.mismatch,
    ).toBe(true);
  });

  it("ignores a grand total of another year", () => {
    const reconciliation = reconcileExtraction({
      importedSum: 12016000,
      targetYear: 2021,
      reportedTotals: [
        {
          label: "Gross emissions",
          value: 12016000,
          year: 2016,
          scope: null,
          sector: null,
          subsector: null,
          level: "total",
        },
        {
          label: "TOTAL",
          value: 9559215,
          year: 2021,
          scope: null,
          sector: null,
          subsector: null,
          level: "total",
        },
      ],
    });
    expect(reconciliation?.reportedTotal).toBe(9559215);
    expect(reconciliation?.mismatch).toBe(true);
  });

  it("gives no verdict without a reported grand total", () => {
    expect(
      reconcileExtraction({ importedSum: 100, reportedTotals: [] }),
    ).toBeNull();
    expect(
      reconcileExtraction({
        importedSum: 100,
        reportedTotals: [
          {
            label: "sub",
            value: 90,
            year: 2021,
            scope: null,
            sector: null,
            subsector: null,
            level: "subtotal",
          },
        ],
      }),
    ).toBeNull();
    expect(reconcileExtraction(null)).toBeNull();
  });
});

describe("review notes", () => {
  const summary = (importedSum: number): ExtractionSummary => ({
    reportedTotals: [
      {
        label: "TOTAL",
        value: TOTAL,
        year: 2021,
        scope: null,
        sector: null,
        subsector: null,
        level: "total",
      },
    ],
    droppedRows: { other_page: 3 },
    importedSum,
    yearAssumed: false,
    targetYear: 2021,
    pageSelection: "reconciled",
    selectedPages: [46],
    failedPages: [17],
  });

  it("names the page only when the sum matches the document total", () => {
    expect(extractionReviewNotes(summary(TOTAL)).reconciledPages).toEqual([46]);
    const off = extractionReviewNotes(summary(TOTAL * 1.05));
    expect(off.reconciliation?.mismatch).toBe(true);
    expect(off.reconciledPages).toEqual([]);
  });

  it("lists failed pages and the drop reasons to show", () => {
    const notes = extractionReviewNotes(summary(TOTAL));
    expect(notes.failedPages).toEqual([17]);
    expect(notes.droppedReasons).toEqual(["other_page"]);
  });

  it("works with summaries stored before these fields", () => {
    const notes = extractionReviewNotes({
      reportedTotals: [],
      droppedRows: {},
      importedSum: 0,
      yearAssumed: false,
    });
    expect(notes).toEqual({
      reconciliation: null,
      reconciledPages: [],
      failedPages: [],
      droppedReasons: [],
      removalsWarning: null,
    });
  });
});
