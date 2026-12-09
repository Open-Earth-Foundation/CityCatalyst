/**
 * CC-1008 Re-review 2: regression tests for the page selection, year, progress,
 * failed-page, total-label, hidden-total and reference-scope findings, plus the
 * Re-review 3 warnings (scope totals, year on totals only, I.4.4, no target year).
 * The LLM is mocked; these tests prove the code around the model.
 */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { cases } from "../helpers/cases";

const complete = jest.fn<(args: unknown) => Promise<{ content: string }>>();

jest.unstable_mockModule("@/modules/shared/llm", () => ({
  createLLMClient: () => ({ complete }),
  LLMError: class LLMError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
  LLMErrorCode: { BAD_REQUEST: "BAD_REQUEST" },
}));

const {
  canonicalGpcRefNo,
  extractInventoryFromDocument,
  finalizeExtractedRows,
  selectReconciledPages,
} = await import("@/backend/InventoryExtractionService");
const { extractionReviewNotes, reconciliationTargets } =
  await import("@/util/GHGI/extraction-summary");
type ExtractedRow = import("@/backend/InventoryExtractionService").ExtractedRow;
type ExtractionSummary =
  import("@/util/GHGI/extraction-summary").ExtractionSummary;

const SE = "Stationary Energy";
const TR = "Transportation";
const TOTAL = 9559215;

const row = (
  gpcRefNo: string | null,
  scope: string | null,
  totalCO2e: number | null,
  extra: Partial<ExtractedRow> = {},
): ExtractedRow => ({
  year: 2021,
  sector: SE,
  subsector: "Residential Buildings",
  category: null,
  totalCO2e,
  scope,
  gpcRefNo,
  ...extra,
});

/** A city-wide total row has no sector or sub-sector. */
const CITY = { sector: null, subsector: null };

const grandTotal = (value = TOTAL, year: number | null = 2021): ExtractedRow =>
  row(null, null, value, {
    ...CITY,
    rowType: "total",
    category: "BASIC+",
    year,
  });

/** Finalize one page the way the page path does. */
const pageOf = (page: number, rows: ExtractedRow[]) => ({
  page,
  result: finalizeExtractedRows(rows, 2021, { deferYearAssumption: true }),
});

/** Rows of an exact GPC table: two scoped rows that add up to TOTAL. */
const exactTable = (): ExtractedRow[] => [
  row("I.1.1", "1", 9000000),
  row("I.1.2", "2", TOTAL - 9000000),
];

const resetLLM = () => {
  complete.mockReset();
};

beforeEach(resetLLM);

describe("1. ranking: an exact page beats a wider run", () => {
  it("selectReconciledPages ranks an exact page before a wider run", () =>
    cases({
      "selects page 46 alone when page 47 adds a small scoped table": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal()]),
            pageOf(46, exactTable()),
            pageOf(47, [
              row("II.1.1", "1", 400000, { sector: TR, subsector: "On Road" }),
              row("II.1.2", "2", 250000, { sector: TR, subsector: "On Road" }),
            ]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([46]);
        expect(result.summary.importedSum).toBe(TOTAL);
      },
      "still joins two halves of one table": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal()]),
            pageOf(46, [row("I.1.1", "1", 9000000)]),
            pageOf(47, [row("I.1.2", "2", TOTAL - 9000000)]),
          ],
          2021,
        );
        expect(result.summary.selectedPages).toEqual([46, 47]);
      },
      "keeps a GPC table 6% short ahead of a page without GPC rows": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal(), grandTotal(10757000)]),
            pageOf(17, [
              row(null, null, 10757000, { sector: "Energy", subsector: null }),
            ]),
            pageOf(46, [row("I.1.1", "1", TOTAL * 0.94)]),
          ],
          2021,
        );
        expect(result.summary.selectedPages).toEqual([46]);
      },
    }));
});

describe("2. year: decided after selection, not per page", () => {
  it("decides the year after page selection", () =>
    cases({
      "does not reconcile a year-less page 4.8% off a 2021 total": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal()]),
            pageOf(60, [row("I.3.1", "1", 9100000, { year: null })]),
          ],
          2021,
        );
        // Only the total names a year, so the year is assumed and 1% applies.
        expect(result.summary.pageSelection).toBe("fallback");
        expect(result.summary.yearAssumed).toBe(true);
      },
      "drops a year-less page when a line item on another page names 2021":
        () => {
          const result = selectReconciledPages(
            [
              pageOf(15, [grandTotal(), row("I.2.1", "1", 1)]),
              pageOf(60, [row("I.3.1", "1", 9100000, { year: null })]),
            ],
            2021,
          );
          expect(result.summary.yearAssumed).toBe(false);
          expect(result.summary.droppedRows.missing_year).toBe(1);
        },
      "selects a year-less GPC page when only the total names the year": () => {
        const yearless = exactTable().map((r) => ({ ...r, year: null }));
        const result = selectReconciledPages(
          [pageOf(15, [grandTotal()]), pageOf(46, yearless)],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([46]);
        expect(result.summary.yearAssumed).toBe(true);
        expect(result.rows.every((r) => r.year === 2021)).toBe(true);
      },
      "runs no year logic without a target year": () => {
        const yearless = exactTable().map((r) => ({ ...r, year: null }));
        const result = selectReconciledPages([
          {
            page: 15,
            result: finalizeExtractedRows([grandTotal(TOTAL, null)]),
          },
          {
            page: 46,
            result: finalizeExtractedRows(yearless, undefined, {
              deferYearAssumption: true,
            }),
          },
        ]);
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.rows).toHaveLength(2);
        expect(result.rows.every((r) => r.year == null)).toBe(true);
        expect(result.summary.yearAssumed).toBe(false);
        expect(result.summary.droppedRows.missing_year).toBeUndefined();
      },
      "assumes the year when no page names one, but only within 1%": () => {
        const noYear = (value: number) => [
          grandTotal(TOTAL, null),
          row("I.1.1", "1", value, { year: null }),
        ];
        const exact = selectReconciledPages([pageOf(46, noYear(TOTAL))], 2021);
        expect(exact.summary.pageSelection).toBe("reconciled");
        expect(exact.summary.yearAssumed).toBe(true);
        expect(exact.rows.every((r) => r.year === 2021)).toBe(true);

        const off = selectReconciledPages(
          [pageOf(46, noYear(TOTAL * 0.952))],
          2021,
        );
        expect(off.summary.pageSelection).toBe("fallback");
      },
      "keeps the year rule of the chunk path unchanged": () => {
        const { rows, summary } = finalizeExtractedRows(
          [row("I.1.1", "1", 5, { year: null })],
          2021,
        );
        expect(rows[0].year).toBe(2021);
        expect(summary.yearAssumed).toBe(true);
      },
    }));
});

describe("3. review notes", () => {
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

  it("extractionReviewNotes names pages, failed pages and drop reasons", () =>
    cases({
      "names the page only when the sum matches the document total": () => {
        expect(extractionReviewNotes(summary(TOTAL)).reconciledPages).toEqual([
          46,
        ]);
        const off = extractionReviewNotes(summary(TOTAL * 1.05));
        expect(off.reconciliation?.mismatch).toBe(true);
        expect(off.reconciledPages).toEqual([]);
      },
      "lists failed pages and the drop reasons to show": () => {
        const notes = extractionReviewNotes(summary(TOTAL));
        expect(notes.failedPages).toEqual([17]);
        expect(notes.droppedReasons).toEqual(["other_page"]);
      },
      "works with summaries stored before these fields": () => {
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
      },
    }));
});

/** Mock answering by page title; a title mapped to "throw" returns invalid JSON. */
function mockPages(
  byTitle: Record<string, ExtractedRow[] | "throw">,
): string[] {
  const seen: string[] = [];
  complete.mockImplementation(async (args) => {
    const user = (
      args as { messages: { role: string; content: string }[] }
    ).messages.find((m) => m.role === "user")!.content;
    seen.push(user);
    const title = Object.keys(byTitle).find((t) => user.includes(t));
    const answer = title ? byTitle[title] : [];
    if (answer === "throw") return { content: "not json at all" };
    return { content: JSON.stringify({ rows: answer }) };
  });
  return seen;
}

const numbers = Array.from(
  { length: 10 },
  (_, i) => `${100 + i},${100 + i}`,
).join(" ");
const page = (n: number, title: string) =>
  `<!-- page: ${n} -->\n${title}\n${numbers}\n`;

describe("4. progress over page phase and chunk fallback", () => {
  it("reports progress that never moves back and ends at the total", () =>
    cases(
      {
        "never moves back and ends at the total on fallback": async () => {
          mockPages({ "Chapter A": [row("I.1.1", "1", 5)], "Chapter B": [] });
          const progress: [number, number][] = [];
          const { summary } = await extractInventoryFromDocument(
            page(17, "Chapter A") + page(18, "Chapter B"),
            {
              targetYear: 2021,
              onChunkProgress: (current, total) => {
                progress.push([current, total]);
              },
            },
          );
          expect(summary.pageSelection).toBe("fallback");
          // 2 pages + 1 whole-document call.
          expect(progress.map(([, total]) => total)).toEqual([3, 3, 3]);
          expect(progress.map(([current]) => current)).toEqual([1, 2, 3]);
        },
        "ends at the total when a page run reconciles": async () => {
          mockPages({ "Table 3-1": [grandTotal()], "Table A-1": exactTable() });
          const progress: [number, number][] = [];
          const { summary } = await extractInventoryFromDocument(
            page(15, "Table 3-1") + page(46, "Table A-1"),
            {
              targetYear: 2021,
              onChunkProgress: (current, total) => {
                progress.push([current, total]);
              },
            },
          );
          expect(summary.pageSelection).toBe("reconciled");
          expect(progress.at(-1)).toEqual([3, 3]);
          const currents = progress.map(([current]) => current);
          expect(currents).toEqual([...currents].sort((a, b) => a - b));
        },
      },
      { reset: resetLLM },
    ));
});

describe("5. failed pages", () => {
  it("retries a failed page once and records it when it fails again", () =>
    cases(
      {
        "rethrows when every page fails": async () => {
          mockPages({ "Chapter A": "throw", "Chapter B": "throw" });
          await expect(
            extractInventoryFromDocument(
              page(1, "Chapter A") + page(2, "Chapter B"),
              {
                targetYear: 2021,
              },
            ),
          ).rejects.toThrow("not valid JSON");
        },
        "records a page that fails twice and keeps the others": async () => {
          const seen = mockPages({
            "Table 3-1": [grandTotal()],
            "Chapter 4": "throw",
            "Table A-1": exactTable(),
          });
          const { summary } = await extractInventoryFromDocument(
            page(15, "Table 3-1") +
              page(17, "Chapter 4") +
              page(46, "Table A-1"),
            { targetYear: 2021 },
          );
          expect(summary.failedPages).toEqual([17]);
          expect(summary.selectedPages).toEqual([46]);
          expect(seen.filter((u) => u.includes("Chapter 4"))).toHaveLength(2);
        },
        "retries a page once and does not record it when the retry works":
          async () => {
            let chapterCalls = 0;
            complete.mockImplementation(async (args) => {
              const user = (
                args as { messages: { role: string; content: string }[] }
              ).messages.find((m) => m.role === "user")!.content;
              if (user.includes("Table 3-1")) {
                return { content: JSON.stringify({ rows: [grandTotal()] }) };
              }
              chapterCalls += 1;
              if (chapterCalls === 1) return { content: "not json" };
              return { content: JSON.stringify({ rows: exactTable() }) };
            });
            const { summary } = await extractInventoryFromDocument(
              page(15, "Table 3-1") + page(46, "Table A-1"),
              { targetYear: 2021 },
            );
            expect(chapterCalls).toBe(2);
            expect(summary.failedPages).toBeUndefined();
            expect(summary.selectedPages).toEqual([46]);
          },
      },
      { reset: resetLLM },
    ));
});

describe("6. total labels", () => {
  it("tells grand totals from scope subtotals by label and scope", () =>
    cases({
      "turns a line item labeled Total or Grand total into a grand total":
        () => {
          const { rows, summary } = finalizeExtractedRows(
            [
              row(null, null, TOTAL, {
                ...CITY,
                category: "Total",
                rowType: "line_item",
              }),
              row(null, null, TOTAL, { ...CITY, category: "Grand total" }),
              row(null, null, 4424829, {
                category: "Sub-total",
                rowType: "line_item",
              }),
              row("I.1.1", "1", 5),
            ],
            2021,
          );
          expect(rows).toHaveLength(1);
          expect(summary.reportedTotals.map((t) => [t.label, t.level])).toEqual(
            [
              ["Total", "total"],
              ["Grand total", "total"],
              ["Sub-total", "subtotal"],
            ],
          );
        },
      "keeps a scoped Total row as a scope subtotal": () => {
        const { summary } = finalizeExtractedRows(
          [
            row(null, "1", 5200000, {
              category: "Total",
              rowType: "line_item",
            }),
            row(null, "2", 2000000, { category: "Total" }),
            row(null, null, TOTAL, { ...CITY, category: "Total" }),
          ],
          2021,
        );
        expect(summary.reportedTotals.map((t) => [t.scope, t.level])).toEqual([
          ["1", "subtotal"],
          ["2", "subtotal"],
          [null, "total"],
        ]);
      },
      "does not select a page that sums to the scope 1 total": () => {
        const result = selectReconciledPages(
          [
            pageOf(46, [
              row("I.1.1", "1", 5200000),
              row("I.1.2", "2", 2000000),
              row("I.1.3", "3", 2359215),
              row(null, "1", 5200000, { category: "Total" }),
              row(null, "2", 2000000, { category: "Total" }),
              // A total the model typed itself, with a scope.
              row(null, "1", 5200000, {
                category: "Scope 1",
                rowType: "total",
              }),
              row(null, null, TOTAL, { ...CITY, category: "Total" }),
            ]),
            pageOf(60, [
              row("I.2.1", "1", 1300000),
              row("I.3.1", "1", 1300000),
              row("I.5.1", "1", 1300000),
              row("I.6.1", "1", 1300000),
            ]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([46]);
        expect(result.summary.importedSum).toBe(TOTAL);
      },
      "warns when the imported sum matches only a scope total": () => {
        const notes = extractionReviewNotes({
          reportedTotals: [
            {
              label: "Scope 1",
              value: 5200000,
              year: 2021,
              scope: "1",
              sector: null,
              subsector: null,
              level: "total",
            },
            {
              label: "Total",
              value: TOTAL,
              year: 2021,
              scope: null,
              sector: null,
              subsector: null,
              level: "total",
            },
          ],
          droppedRows: {},
          importedSum: 5200000,
          yearAssumed: false,
          targetYear: 2021,
        });
        expect(notes.reconciliation?.reportedTotal).toBe(TOTAL);
        expect(notes.reconciliation?.mismatch).toBe(true);
      },
    }));
});

describe("7. hidden Total column with one scope", () => {
  it("hides an unscoped repeat of a single scoped row only", () =>
    cases({
      "keeps one row for I.8.1 when the Total column repeats scope 1": () => {
        const fugitive = {
          subsector: "Fugitive Emissions From Oil And Natural Gas",
        };
        const { rows, summary } = finalizeExtractedRows(
          [
            row("I.8.1", "1", 50718, fugitive),
            row("I.8.1", null, 50718, fugitive),
          ],
          2021,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].scope).toBe("1");
        expect(summary.importedSum).toBe(50718);
      },
      "keeps an unscoped row that only nearly matches a single scoped row":
        () => {
          const { rows } = finalizeExtractedRows(
            [row("I.8.1", "1", 50718), row("I.8.1", null, 50800)],
            2021,
          );
          expect(rows).toHaveLength(2);
        },
      "does not hide a row with a total of another year": () => {
        const { rows } = finalizeExtractedRows(
          [
            row("I.8.1", "1", 50718, { year: 2021 }),
            row("I.8.1", null, 50718, { year: 2016 }),
          ],
          2021,
        );
        // The 2016 row is dropped by the year filter, not counted as a total.
        expect(rows).toHaveLength(1);
      },
      "keeps an I.4.4 row equal to I.4.1": () => {
        const { rows, summary } = finalizeExtractedRows(
          [
            row("I.4.1", "1", 32, { subsector: "Energy Industries" }),
            row("I.4.4", null, 32, { subsector: "Energy Industries" }),
          ],
          2021,
        );
        expect(rows.map((r) => r.gpcRefNo)).toEqual(["I.4.1", "I.4.4"]);
        expect(summary.droppedRows.subtotal_or_total).toBeUndefined();
        // I.4.4 stays out of the sum.
        expect(summary.importedSum).toBe(32);
      },
    }));
});

describe("8. reference against the scope column", () => {
  it("checks a reference against the scope column", () =>
    cases(
      {
        "drops a reference whose taxonomy scope differs from the row scope":
          () => {
            expect(canonicalGpcRefNo("I.1.1", "2")).toBeNull();
            expect(canonicalGpcRefNo("I.1.2", "2")).toBe("I.1.2");
            // Waste scope 3 is III.1.2: the taxonomy scope, not the last digit.
            expect(canonicalGpcRefNo("III.1.2", "3")).toBe("III.1.2");
            expect(canonicalGpcRefNo("III.1.2", "1")).toBeNull();
            // I.4.4 has no scope in the taxonomy and stays.
            expect(canonicalGpcRefNo("I.4.4", "1")).toBe("I.4.4");
          },
        "preserves a conflicting extracted reference for human review":
          async () => {
            complete.mockResolvedValue({
              content: JSON.stringify({
                rows: [
                  {
                    year: 2021,
                    sector: SE,
                    subsector: "Residential Buildings",
                    category: "Residential Buildings",
                    scope: "2",
                    gpcRefNo: "I.1.1",
                    totalCO2e: 450523,
                    rowType: "line_item",
                  },
                ],
              }),
            });
            const { rows } = await extractInventoryFromDocument(
              "Table A-1 only",
              {
                targetYear: 2021,
              },
            );
            expect(rows[0].gpcRefNo).toBe("I.1.1");
            expect(rows[0].scope).toBe("2");
          },
      },
      { reset: resetLLM },
    ));
});

describe("9. PR review: sector totals and notation-only pages", () => {
  it("demotes sector totals and keeps notation-only continuation pages", () =>
    cases({
      "does not take a dominant sector's total as the city total": () => {
        const result = selectReconciledPages(
          [
            pageOf(1, [grandTotal(1000)]),
            pageOf(2, [
              row("I.1.1", "1", 400),
              row("I.2.1", "1", 300, { subsector: "Commercial Buildings" }),
              // Sector total: unscoped "Total" on a Stationary Energy row.
              row(null, null, 700, { category: "Total", subsector: null }),
            ]),
            pageOf(4, [
              row("II.1.1", "1", 300, { sector: TR, subsector: "On Road" }),
            ]),
          ],
          2021,
        );
        expect(
          result.summary.reportedTotals
            .filter((t) => t.value === 700)
            .map((t) => t.level),
        ).toEqual(["subtotal"]);
        expect(result.summary.pageSelection).toBe("fallback");
        expect(result.summary.importedSum).toBe(1000);
      },
      "stores a sector total typed as total as a subtotal": () => {
        const { summary } = finalizeExtractedRows(
          [
            grandTotal(1000),
            row("I.1.1", "1", 400),
            row("I.2.1", "1", 300, { subsector: "Commercial Buildings" }),
            row(null, null, 700, {
              category: "Stationary Energy",
              subsector: null,
              rowType: "total",
            }),
          ],
          2021,
        );
        expect(summary.reportedTotals.map((t) => [t.value, t.level])).toEqual([
          [1000, "total"],
          [700, "subtotal"],
        ]);
        // The review screen then warns for a sum that matches only the sector.
        const notes = extractionReviewNotes({ ...summary, importedSum: 700 });
        expect(notes.reconciliation?.reportedTotal).toBe(1000);
        expect(notes.reconciliation?.mismatch).toBe(true);
      },
      "keeps a city total that names a sector but has no matching rows": () => {
        // Seen live with Mistral OCR: the TOTAL row came back with sector "Other".
        const { summary } = finalizeExtractedRows(
          [
            row(null, null, TOTAL, {
              sector: "Other",
              subsector: "Non Specified Sources",
              category: "Subsector total",
              rowType: "total",
            }),
            ...exactTable(),
          ],
          2021,
        );
        expect(summary.reportedTotals.map((t) => t.level)).toEqual(["total"]);
      },
      "keeps a continuation page that holds only notation keys": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal()]),
            pageOf(46, exactTable()),
            pageOf(47, [
              row("II.4.1", "1", null, {
                sector: TR,
                subsector: "Aviation",
                notationKey: "NO",
              }),
            ]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([46, 47]);
        expect(result.rows.map((r) => r.notationKey ?? null)).toContain("NO");
        expect(result.summary.droppedRows.other_page).toBeUndefined();
        expect(result.summary.importedSum).toBe(TOTAL);
      },
      "still stops at a page that adds values without improving the sum":
        () => {
          const result = selectReconciledPages(
            [
              pageOf(15, [grandTotal()]),
              pageOf(46, exactTable()),
              pageOf(47, [
                row("II.4.1", "1", 0, { sector: TR, subsector: "Aviation" }),
              ]),
            ],
            2021,
          );
          expect(result.summary.selectedPages).toEqual([46]);
        },
    }));
});

describe("10. PR review: Masterton sector total, repeated rows, overflow", () => {
  const AFOLU = "Agriculture, Forestry And Other Land Use";
  const ag = (
    ref: string,
    subsector: string,
    value: number,
    category: string,
  ): ExtractedRow =>
    row(ref, "1", value, { sector: AFOLU, subsector, category });

  it("handles a mis-tagged sector total, repeated rows and overflow", () =>
    cases({
      "demotes a sector total tagged with one of its sub-sectors": () => {
        const result = selectReconciledPages(
          [
            pageOf(5, [grandTotal(785873)]),
            pageOf(23, [
              ag("V.1.1", "Livestock", 400000, "Enteric fermentation"),
              ag("V.1.2", "Livestock", 100000, "Manure management"),
              ag(
                "V.3.1",
                "Aggregate Sources And Non-CO2 Emission Sources On Land",
                135774,
                "Agricultural soils",
              ),
              // Agriculture total, tagged with the Livestock sub-sector only.
              row(null, null, 635774, {
                sector: AFOLU,
                subsector: "Livestock",
                category: "Agriculture",
                rowType: "total",
              }),
            ]),
          ],
          2021,
        );
        expect(
          result.summary.reportedTotals
            .filter((t) => t.value === 635774)
            .map((t) => t.level),
        ).toEqual(["subtotal"]);
        expect(result.summary.pageSelection).toBe("fallback");
        const notes = extractionReviewNotes(result.summary);
        expect(notes.reconciliation?.reportedTotal).toBe(785873);
        expect(notes.reconciliation?.mismatch).toBe(true);
      },
      "counts a row repeated on the next page once": () => {
        const result = selectReconciledPages(
          [
            pageOf(1, [grandTotal(1000)]),
            pageOf(2, [
              row("I.1.1", "1", 400),
              row("I.2.1", "1", 300, { subsector: "Commercial Buildings" }),
            ]),
            pageOf(3, [
              row("I.2.1", "1", 300, { subsector: "Commercial Buildings" }),
            ]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("fallback");
        expect(result.summary.importedSum).toBe(700);
        expect(result.rows).toHaveLength(2);
      },
      "drops a value that overflows when converted to tonnes": () => {
        const { rows, summary } = finalizeExtractedRows(
          [row("I.1.1", "1", 1e308, { unit: "Mt" }), row("I.1.2", "2", 5)],
          2021,
        );
        expect(rows.map((r) => r.gpcRefNo)).toEqual(["I.1.2"]);
        expect(summary.droppedRows.unsupported_unit).toBe(1);
        expect(Number.isFinite(summary.importedSum)).toBe(true);
      },
    }));
});

describe("11. per-sector tables: a rough run loses to a whole document that reconciles", () => {
  // One table per sector, no scope or reference: the Masterton report layout.
  const sectorRow = (
    sector: string,
    category: string,
    value: number,
  ): ExtractedRow =>
    row(null, null, value, { sector, subsector: sector, category });
  const gross = (value: number): ExtractedRow =>
    row(null, null, value, { ...CITY, rowType: "total", category: "Gross" });
  const net = (value: number): ExtractedRow =>
    row(null, null, value, { ...CITY, rowType: "total", category: "Net" });

  it("prefers the whole document only when it reconciles and the run does not", () =>
    cases({
      "takes every page when the sum of all pages matches the net total":
        () => {
          const result = selectReconciledPages(
            [
              pageOf(5, [gross(1000), net(400)]),
              pageOf(12, [sectorRow("Agriculture", "Enteric", 500)]),
              pageOf(13, [sectorRow("Transportation", "Diesel", 300)]),
              pageOf(14, [sectorRow("Waste", "Landfill", 185)]),
              // Forestry removals sit far from the other tables.
              pageOf(30, [sectorRow("Forestry", "Sequestration", -585)]),
            ],
            2021,
          );
          // Pages 12-14 add up to 985, 1.5% under the gross total: a rough run.
          expect(result.summary.pageSelection).toBe("fallback");
          expect(result.summary.importedSum).toBe(400);
          expect(result.rows).toHaveLength(4);
        },
      "keeps the run when the whole document does not reconcile either": () => {
        const result = selectReconciledPages(
          [
            pageOf(5, [gross(1000)]),
            pageOf(12, [sectorRow("Agriculture", "Enteric", 500)]),
            pageOf(13, [sectorRow("Transportation", "Diesel", 300)]),
            pageOf(14, [sectorRow("Waste", "Landfill", 185)]),
            pageOf(30, [sectorRow("Forestry", "Sequestration", 600)]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([12, 13, 14]);
        expect(result.summary.importedSum).toBe(985);
      },
      "keeps an exact single page over the whole document": () => {
        const result = selectReconciledPages(
          [
            pageOf(15, [grandTotal()]),
            pageOf(46, exactTable()),
            pageOf(60, [row("I.9.1", "1", 5000, { subsector: "Other" })]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("reconciled");
        expect(result.summary.selectedPages).toEqual([46]);
      },
    }));
});

describe("12. per-sector pages that reach a net total", () => {
  const sectorRow = (
    sector: string,
    category: string,
    value: number,
  ): ExtractedRow =>
    row(null, null, value, { sector, subsector: sector, category });
  const total = (value: number, category: string): ExtractedRow =>
    row(null, null, value, { ...CITY, rowType: "total", category });
  const sectorPages = () => [
    pageOf(12, [sectorRow("Agriculture", "Enteric", 500)]),
    pageOf(13, [sectorRow("Transportation", "Diesel", 300)]),
    pageOf(14, [sectorRow("Waste", "Landfill", 185)]),
    pageOf(15, [sectorRow("IPPU", "Refrigerants", 15)]),
  ];

  it("selects per-sector pages that reach a reported total", () =>
    cases({
      "selects a five-page run that reaches the net total, forestry included":
        () => {
          const result = selectReconciledPages(
            [
              pageOf(5, [total(1000, "Gross"), total(400, "Net")]),
              ...sectorPages(),
              pageOf(16, [sectorRow("Forestry", "Sequestration", -600)]),
            ],
            2021,
          );
          expect(result.summary.pageSelection).toBe("reconciled");
          expect(result.summary.selectedPages).toEqual([12, 13, 14, 15, 16]);
          expect(result.summary.importedSum).toBe(400);
          expect(result.rows).toHaveLength(5);
          expect(result.summary.droppedRows.other_page).toBeUndefined();
        },
      "does not select one sector because it equals the net total": () => {
        const result = selectReconciledPages(
          [
            pageOf(5, [total(1000, "Gross"), total(400, "Net")]),
            pageOf(20, [sectorRow("Transportation", "Diesel", 400)]),
          ],
          2021,
        );
        expect(result.summary.pageSelection).toBe("fallback");
      },
      "takes the sector tables over a table split by greenhouse gas": () => {
        const gas = (name: string, value: number): ExtractedRow =>
          row(null, null, value, {
            sector: null,
            subsector: null,
            category: name,
          });
        const result = selectReconciledPages(
          [
            pageOf(5, [total(1000, "Gross")]),
            ...sectorPages(),
            pageOf(21, [gas("CO2", 600), gas("CH4", 300), gas("N2O", 100)]),
          ],
          2021,
        );
        expect(result.summary.selectedPages).toEqual([12, 13, 14, 15]);
        expect(result.summary.importedSum).toBe(1000);
      },
    }));
});

describe("13. PR review 2026-10-22: units, repeated rows, small totals", () => {
  const AFOLU = "Agriculture, Forestry And Other Land Use";
  const livestock = (
    category: string,
    activityType: string,
    value: number,
  ): ExtractedRow =>
    row("V.1", "1", value, {
      sector: AFOLU,
      subsector: "Livestock",
      category,
      activityType,
    });

  it("normalizes units, repeats and labelled net totals", () =>
    cases({
      "keeps rows in tCO2-eq and similar units": () => {
        const { rows, summary } = finalizeExtractedRows(
          [
            row("I.1.1", "1", 1, { unit: "tCO2eq" }),
            row("I.1.2", "2", 2, { unit: "tCO2-eq" }),
            row("I.1.3", "3", 3, { unit: "t CO2 eq." }),
            row("I.2.1", "1", 4, { unit: "ktCO2eq" }),
          ],
          2021,
        );
        expect(rows.map((r) => r.totalCO2e)).toEqual([1, 2, 3, 4000]);
        expect(summary.droppedRows.unsupported_unit).toBeUndefined();
      },
      "does not take rows of different categories for repeats": () => {
        const { rows, summary } = finalizeExtractedRows(
          [
            livestock("Enteric fermentation", "Dairy cattle", 300),
            livestock("Manure management", "Dairy cattle", 100),
            livestock("Enteric fermentation", "Sheep", 250),
            livestock("Manure management", "Sheep", 170),
          ],
          2021,
        );
        expect(rows).toHaveLength(4);
        expect(summary.importedSum).toBe(820);
        expect(summary.droppedRows.duplicate).toBeUndefined();
      },
      "still drops the same row seen twice": () => {
        const { rows, summary } = finalizeExtractedRows(
          [
            livestock("Enteric fermentation", "Dairy cattle", 300),
            livestock("Enteric fermentation", "Dairy cattle", 300),
          ],
          2021,
        );
        expect(rows).toHaveLength(1);
        expect(summary.droppedRows.duplicate).toBe(1);
      },
      "accepts a net total below the share when its label says net": () => {
        const targets = reconciliationTargets(
          [
            { label: "Gross", value: 785873, level: "total" },
            {
              label: "Total Net Emissions (including Forestry)",
              value: -25639,
              level: "total",
            },
            { label: "Total", value: 28289, level: "total" },
          ].map((t) => ({
            ...t,
            level: "total" as const,
            year: 2022,
            scope: null,
            sector: null,
            subsector: null,
          })),
          2022,
        );
        expect(targets.grand).toEqual([785873]);
        expect(targets.net).toEqual([-25639]);
      },
    }));

  describe("a small table with a total of its own", () => {
    const small = (): ExtractedRow[] => [
      row("I.6.1", "1", 20000, {
        sector: "Council",
        subsector: "Fleet",
        category: "Council fleet",
      }),
      row("II.5.1", "1", 20000, {
        sector: "Waste",
        subsector: "Council waste",
        category: "Council waste",
      }),
      row("III.2.1", "1", 10000, {
        sector: "Energy",
        subsector: "Offices",
        category: "Council offices",
      }),
      row(null, null, 50000, {
        ...CITY,
        rowType: "total",
        category: "Total",
      }),
    ];
    const city = (): ExtractedRow[] => [
      row("I.1.1", "1", 600000),
      row("I.2.1", "1", 370000, { subsector: "Commercial Buildings" }),
      grandTotal(1000000),
    ];

    it("is not a reconciliation target", () =>
      cases({
        "is not a target: the city table is selected and the review warns":
          () => {
            const result = selectReconciledPages(
              [pageOf(5, city()), pageOf(60, small())],
              2021,
            );
            expect(result.summary.selectedPages).toEqual([5]);
            expect(result.summary.importedSum).toBe(970000);
            const notes = extractionReviewNotes(result.summary);
            expect(notes.reconciliation?.reportedTotal).toBe(1000000);
            expect(notes.reconciliation?.mismatch).toBe(true);
          },
        "is not a target in the review when the sum matches only it": () => {
          const result = selectReconciledPages(
            [pageOf(5, [grandTotal(1000000)]), pageOf(60, small())],
            2021,
          );
          const notes = extractionReviewNotes({
            ...result.summary,
            importedSum: 50000,
          });
          expect(notes.reconciliation?.reportedTotal).toBe(1000000);
          expect(notes.reconciliation?.mismatch).toBe(true);
        },
      }));
  });
});
