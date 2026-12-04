import { describe, expect, it } from "@jest/globals";
import {
  checkClassification,
  type Classification,
} from "../../scripts/gpc-classify/check";
import type { NullRefRow } from "../../scripts/gpc-classify/rows";

const refs = new Set(["I.1.1", "I.1.2", "II.1.1"]);

const row: NullRefRow = {
  rowIndex: 2,
  sourceLabel: "Residential natural gas",
  valueT: 1200,
  scope: 1,
  notationKey: null,
  evidence: [
    { pdfPage: 4, quote: "Residential natural gas 1,200" },
    { pdfPage: 5, quote: "Residential natural gas 1,200" },
    { pdfPage: 7, quote: "Homes burn gas for heating" },
  ],
};

const answer = (overrides: Partial<Classification>): Classification => ({
  ref: "I.1.1",
  level: "full",
  evidenceQuote: "Homes burn gas for heating",
  evidencePage: 7,
  reason: "residential fuel combustion",
  ...overrides,
});

describe("checkClassification", () => {
  it("accepts a reference in the table cited with a saved quote on its page", () => {
    expect(checkClassification(row, answer({}), refs)).toEqual({
      acceptedRef: "I.1.1",
      code: "ok",
    });
  });

  it("accepts a partial .x reference", () => {
    expect(
      checkClassification(
        row,
        answer({ ref: "I.1.x", level: "partial" }),
        refs,
      ),
    ).toEqual({ acceptedRef: "I.1.x", code: "ok" });
  });

  it.each([[answer({ level: "none" })], [answer({ ref: null })]])(
    "passes a model none through as model_none",
    (c) => {
      expect(checkClassification(row, c, refs)).toEqual({
        acceptedRef: null,
        code: "model_none",
      });
    },
  );

  it.each(["I.9.9", "Scope 1", "II", "I.1"])(
    "rejects %s as ref_not_in_taxonomy",
    (ref) => {
      expect(checkClassification(row, answer({ ref }), refs)).toEqual({
        acceptedRef: null,
        code: "ref_not_in_taxonomy",
      });
    },
  );

  it("rejects a partial level with a full reference, and the reverse", () => {
    expect(
      checkClassification(row, answer({ level: "partial" }), refs).code,
    ).toBe("level_mismatch");
    expect(
      checkClassification(row, answer({ ref: "I.1.x", level: "full" }), refs)
        .code,
    ).toBe("level_mismatch");
  });

  it("accepts a quote that differs only in surrounding spaces", () => {
    expect(
      checkClassification(
        row,
        answer({ evidenceQuote: "  Homes burn gas for heating " }),
        refs,
      ).code,
    ).toBe("ok");
  });

  it("rejects a quote with one changed digit as quote_not_saved", () => {
    expect(
      checkClassification(
        row,
        answer({
          evidenceQuote: "Residential natural gas 1,300",
          evidencePage: 4,
        }),
        refs,
      ),
    ).toEqual({ acceptedRef: null, code: "quote_not_saved" });
  });

  it("rejects a missing quote as quote_not_saved", () => {
    expect(
      checkClassification(row, answer({ evidenceQuote: null }), refs).code,
    ).toBe("quote_not_saved");
  });

  it("rejects a saved quote cited on another page as page_mismatch", () => {
    expect(checkClassification(row, answer({ evidencePage: 8 }), refs)).toEqual(
      { acceptedRef: null, code: "page_mismatch" },
    );
  });

  it("accepts a quote saved on pages 4 and 5 when cited as 5", () => {
    expect(
      checkClassification(
        row,
        answer({
          evidenceQuote: "Residential natural gas 1,200",
          evidencePage: 5,
        }),
        refs,
      ).code,
    ).toBe("ok");
  });
});
