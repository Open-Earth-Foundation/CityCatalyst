import { describe, expect, it } from "@jest/globals";
import {
  extractionState,
  fieldCoverage,
} from "@/backend/pdf-extraction/coverage";
import type {
  CoverageState,
  ExtractionState,
} from "@/backend/pdf-extraction/contracts";

const FIELD = "population";
const pages = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("fieldCoverage", () => {
  it("is unknown when the method reports nothing for the field", () => {
    expect(
      fieldCoverage({ fieldId: FIELD, report: null, documentPages: 100 }),
    ).toEqual({ fieldId: FIELD, coverage: "unknown", pagesReported: [] });
  });

  it("is not_searched when the method reports no page for the field", () => {
    expect(
      fieldCoverage({ fieldId: FIELD, report: [], documentPages: 100 }),
    ).toEqual({ fieldId: FIELD, coverage: "not_searched", pagesReported: [] });
  });

  it("is partial when the method searched pages 1-20 of 100", () => {
    expect(
      fieldCoverage({
        fieldId: FIELD,
        report: pages(1, 20),
        documentPages: 100,
      }),
    ).toEqual({
      fieldId: FIELD,
      coverage: "partial",
      pagesReported: pages(1, 20),
    });
  });

  it("is complete when the method searched every page, and sorts its pages once each", () => {
    expect(
      fieldCoverage({
        fieldId: FIELD,
        report: [3, 1, 2, 1, 3],
        documentPages: 3,
      }),
    ).toEqual({
      fieldId: FIELD,
      coverage: "complete",
      pagesReported: [1, 2, 3],
    });
  });

  it("is unknown when the page count of the document is unknown", () => {
    expect(
      fieldCoverage({ fieldId: FIELD, report: [2, 1, 2], documentPages: null }),
    ).toEqual({ fieldId: FIELD, coverage: "unknown", pagesReported: [1, 2] });
  });

  it("is not_searched for an empty report whatever the page count", () => {
    expect(
      fieldCoverage({ fieldId: FIELD, report: [], documentPages: null }),
    ).toEqual({ fieldId: FIELD, coverage: "not_searched", pagesReported: [] });
  });

  it("drops pages outside the document", () => {
    expect(
      fieldCoverage({
        fieldId: FIELD,
        report: [-1, 0, 2, 4, 1],
        documentPages: 3,
      }),
    ).toEqual({ fieldId: FIELD, coverage: "partial", pagesReported: [1, 2] });
  });

  it.each([
    ["a page past the end", [1, 2, 4]],
    ["page 0", [0, 1, 2]],
    ["a page that is not a whole number", [1, 1.5, 2]],
  ])("does not count %s toward complete", (_case, report) => {
    expect(fieldCoverage({ fieldId: FIELD, report, documentPages: 3 })).toEqual(
      { fieldId: FIELD, coverage: "partial", pagesReported: [1, 2] },
    );
  });

  it("is complete when every page is reported beside pages outside the document", () => {
    expect(
      fieldCoverage({
        fieldId: FIELD,
        report: [0, 1, 2, 3, 4],
        documentPages: 3,
      }),
    ).toEqual({
      fieldId: FIELD,
      coverage: "complete",
      pagesReported: [1, 2, 3],
    });
  });

  it("is unknown when every reported page is outside the document", () => {
    expect(
      fieldCoverage({ fieldId: FIELD, report: [0, 4, 17], documentPages: 3 }),
    ).toEqual({ fieldId: FIELD, coverage: "unknown", pagesReported: [] });
  });
});

describe("extractionState", () => {
  const coverage = (state: CoverageState) => ({
    fieldId: FIELD,
    coverage: state,
    pagesReported: [],
  });

  it.each<[CoverageState, number, ExtractionState]>([
    // One or more observations: found, whatever was searched.
    ["complete", 1, "found"],
    ["partial", 3, "found"],
    ["not_searched", 1, "found"],
    ["unknown", 2, "found"],
    // None, in pages that were searched: not found there.
    ["partial", 0, "not_found_in_scope"],
    ["complete", 0, "not_found_in_scope"],
    // None, and nothing establishes what was searched.
    ["not_searched", 0, "undetermined"],
    ["unknown", 0, "undetermined"],
  ])(
    "with coverage %s and %i observations is %s",
    (state, observationCount, expected) => {
      expect(extractionState(coverage(state), observationCount)).toBe(expected);
    },
  );
});
