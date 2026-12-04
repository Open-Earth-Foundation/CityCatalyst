import { describe, expect, it } from "@jest/globals";
import type {
  KeyFile,
  KeyRow,
} from "@/backend/ingestion-benchmark/answer-keys";
import type { StoredValue } from "@/backend/ingestion-benchmark/score";
import type { NullRefRow } from "../../scripts/gpc-classify/rows";
import { upperBoundMatches } from "../../scripts/gpc-classify/upper-bound";

const keyRow = (gpc: string, scope: string, value: number): KeyRow => ({
  row: null,
  description: `${gpc} ${scope}`,
  year: 2021,
  value,
  gpc,
  scope,
  ambiguous: false,
  rowType: "Value",
  notation: "",
  scored: true,
  note: "",
});

const key = (rows: KeyRow[]): KeyFile => ({
  id: "K",
  city: "Testville",
  country: "X",
  year: 2021,
  fileName: "k.pdf",
  expectedTotal: null,
  toleranceText: "",
  tolerance: 0.5,
  totalTolerance: 0.5,
  keyValueRows: rows.length,
  rows,
  distractors: [],
});

const stored = (gpc: string, scope: string, valueT: number): StoredValue => ({
  gpc,
  scope,
  valueT,
  omit: false,
  notation: null,
});

const nullRow = (
  valueT: number | null,
  scope: 1 | 2 | 3 | null = 1,
): NullRefRow => ({
  rowIndex: 0,
  sourceLabel: "x",
  valueT,
  scope,
  notationKey: null,
  evidence: [],
});

describe("upperBoundMatches", () => {
  it("counts a null-reference row matching an unmatched key row by value", () => {
    const k = key([keyRow("I.1.1", "1", 100), keyRow("I.2.1", "1", 250)]);
    expect(
      upperBoundMatches(k, [stored("I.1.1", "1", 100)], [nullRow(250)]),
    ).toBe(1);
  });

  it("does not count a key row the standard score already matched", () => {
    const k = key([keyRow("I.1.1", "1", 100)]);
    expect(
      upperBoundMatches(k, [stored("I.1.1", "1", 100)], [nullRow(100)]),
    ).toBe(0);
  });

  it("matches each key row once even when two null-reference rows share its value", () => {
    const k = key([keyRow("I.2.1", "1", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(250), nullRow(250)])).toBe(1);
  });

  it("matches each null-reference row once", () => {
    const k = key([keyRow("I.2.1", "1", 250), keyRow("I.3.1", "1", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(250)])).toBe(1);
  });

  it("does not match when both scopes are given and differ", () => {
    const k = key([keyRow("I.2.2", "2", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(250, 1)])).toBe(0);
  });

  it("matches when the null-reference row has no scope", () => {
    const k = key([keyRow("I.2.2", "2", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(250, null)])).toBe(1);
  });

  it("ignores a null-reference row with no value", () => {
    const k = key([keyRow("I.2.1", "1", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(null)])).toBe(0);
  });

  it("matches within the row tolerance", () => {
    const k = key([keyRow("I.2.1", "1", 250)]);
    expect(upperBoundMatches(k, [], [nullRow(250.4)])).toBe(1);
    expect(upperBoundMatches(k, [], [nullRow(251)])).toBe(0);
  });
});
