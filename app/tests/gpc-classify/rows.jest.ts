import { describe, expect, it } from "@jest/globals";
import { nullRefRows } from "../../scripts/gpc-classify/rows";

const row = (gpc_ref: string | null, label: string) => ({
  source_label: label,
  gpc_ref,
  scope: 1,
  emissions_tco2e: 10,
  notation_key: null,
  row_role: "emission",
  total_inclusion: "included",
  scope_basis: "single",
});

const field = (
  field_id: string,
  evidence: { pdf_page: number; printed_page: string | null; quote: string }[],
) => ({
  field_id,
  status: "found",
  observations: [{ value: "x", evidence }],
});

const envelope = (fields: unknown[]) => ({
  result: {
    data: {
      rows: [row("I.1.1", "a"), row(null, "b"), row("II.1.1", "c")],
    },
    fields,
  },
});

describe("nullRefRows", () => {
  it("returns only rows with gpc_ref null, with the evidence of that row's fields", () => {
    const rows = nullRefRows(
      envelope([
        field("/rows/0/source_label", [
          { pdf_page: 3, printed_page: "1", quote: "row zero" },
        ]),
        field("/rows/1/source_label", [
          { pdf_page: 4, printed_page: "2", quote: "Residential fuel" },
        ]),
        field("/rows/1/emissions_tco2e", [
          { pdf_page: 5, printed_page: "3", quote: "Residential 10" },
        ]),
        field("/rows/10/source_label", [
          { pdf_page: 9, printed_page: "7", quote: "row ten" },
        ]),
      ]),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].rowIndex).toBe(1);
    expect(rows[0].sourceLabel).toBe("b");
    expect(rows[0].valueT).toBe(10);
    expect(rows[0].scope).toBe(1);
    expect(rows[0].evidence).toEqual([
      { pdfPage: 4, quote: "Residential fuel" },
      { pdfPage: 5, quote: "Residential 10" },
    ]);
  });

  it("deduplicates evidence and leaves out empty quotes", () => {
    const rows = nullRefRows(
      envelope([
        field("/rows/1/source_label", [
          { pdf_page: 4, printed_page: null, quote: "Same" },
          { pdf_page: 4, printed_page: null, quote: "  " },
        ]),
        field("/rows/1/scope", [
          { pdf_page: 4, printed_page: null, quote: "Same" },
        ]),
      ]),
    );
    expect(rows[0].evidence).toEqual([{ pdfPage: 4, quote: "Same" }]);
  });

  it("returns a null-reference row with no evidence as evidence: []", () => {
    const rows = nullRefRows(envelope([]));
    expect(rows).toHaveLength(1);
    expect(rows[0].evidence).toEqual([]);
  });
});
