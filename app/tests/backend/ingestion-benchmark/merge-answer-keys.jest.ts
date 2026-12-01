import { describe, expect, it } from "@jest/globals";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAnswerKeys } from "@/backend/ingestion-benchmark/answer-keys";
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";
import {
  mergeAnswerKeys,
  type KeysJson,
} from "../../../scripts/pdf-benchmark/merge-answer-keys";

// Synthetic keys: invented ids, cities and numbers.
const keyFile = (id: string, city: string, total: number): KeyFile => ({
  id,
  city,
  country: "Testland",
  year: 2020,
  fileName: `${id}.pdf`,
  expectedTotal: total,
  toleranceText: "±1 t",
  tolerance: 1,
  totalTolerance: 1,
  keyValueRows: 1,
  rows: [
    {
      row: 1,
      description: "Stationary energy",
      year: 2020,
      value: total,
      gpc: "I.1.1",
      scope: "1",
      ambiguous: false,
      rowType: "Value",
      notation: "",
      scored: true,
      note: "",
    },
  ],
  distractors: [],
});

const base: KeysJson = {
  files: { "X-001": keyFile("X-001", "Alpha", 100) },
  questions: [{ ID: "Q1", Question: "base question" }],
};
const extra: KeysJson = {
  files: { "X-002": keyFile("X-002", "Beta", 200) },
  questions: [{ ID: "Q2", Question: "extra question" }],
};

describe("mergeAnswerKeys", () => {
  it("adds the new ids and keeps the base ones unchanged", () => {
    const merged = mergeAnswerKeys(base, extra);
    expect(Object.keys(merged.files)).toEqual(["X-001", "X-002"]);
    expect(merged.files["X-001"]).toEqual(base.files["X-001"]);
    expect(merged.files["X-002"]).toEqual(extra.files["X-002"]);
  });

  it("keeps the questions of both, base first", () => {
    expect(mergeAnswerKeys(base, extra).questions).toEqual([
      { ID: "Q1", Question: "base question" },
      { ID: "Q2", Question: "extra question" },
    ]);
  });

  it("throws on an id present in both and does not change the inputs", () => {
    const clash: KeysJson = {
      files: { "X-001": base.files["X-001"] },
      questions: [],
    };
    expect(() => mergeAnswerKeys(base, clash)).toThrow(
      "X-001 is already in the base file",
    );
    expect(Object.keys(base.files)).toEqual(["X-001"]);
    expect(base.questions).toHaveLength(1);
  });

  it("produces JSON that loadAnswerKeys reads", () => {
    const folder = mkdtempSync(join(tmpdir(), "merge-keys-"));
    try {
      const path = join(folder, "merged.json");
      writeFileSync(
        path,
        JSON.stringify(mergeAnswerKeys(base, extra), null, 1),
      );
      const loaded = loadAnswerKeys(path);
      expect(Object.keys(loaded)).toEqual(["X-001", "X-002"]);
      expect(loaded["X-002"].city).toBe("Beta");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
