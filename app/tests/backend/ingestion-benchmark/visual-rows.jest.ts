import { describe, expect, it } from "@jest/globals";
import { visualRowsOf } from "../../../scripts/pdf-benchmark/run-case";

describe("visualRowsOf", () => {
  it("keeps the rows and the visual notes of a visual extraction", () => {
    const rows = [{ page: 7, printedValue: "15,804,670", unit: "MT CO2e" }];
    const visual = { uncertainties: [], pageUncertainties: [] };
    expect(visualRowsOf({ rows, extractionSummary: { visual } })).toEqual({
      rows,
      visual,
    });
  });

  it("returns null when there is nothing visual to keep", () => {
    expect(visualRowsOf(null)).toBeNull();
    expect(visualRowsOf(undefined)).toBeNull();
    expect(visualRowsOf({})).toBeNull();
    // A legacy or failed attempt: rows without a visual summary.
    expect(visualRowsOf({ rows: [] })).toBeNull();
    expect(
      visualRowsOf({ rows: [{ page: 1 }], extractionSummary: {} }),
    ).toBeNull();
  });
});
