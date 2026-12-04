import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAnswerKeys } from "@/backend/ingestion-benchmark/answer-keys";
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";
import {
  mergeAnswerKeys,
  mergeFiles,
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

describe("mergeFiles", () => {
  const SECRET = "SECRET_TOKEN_42";
  let folder: string;
  const write = (name: string, content: string | object) => {
    const path = join(folder, name);
    writeFileSync(
      path,
      typeof content === "string" ? content : JSON.stringify(content),
    );
    return path;
  };
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "merge-files-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("merges in place and leaves no temp file", () => {
    const basePath = write("base.json", base);
    const extraPath = write("extra.json", extra);
    const result = mergeFiles(basePath, extraPath, basePath);
    expect(result).toEqual({ added: ["X-002"], questions: 1 });
    expect(Object.keys(loadAnswerKeys(basePath))).toEqual(["X-001", "X-002"]);
    expect(existsSync(`${basePath}.tmp`)).toBe(false);
  });

  it.each(["base", "extra"])(
    "reports a malformed %s file without quoting its text",
    (which) => {
      const bad = write("bad.json", `{"files": ${SECRET} oops`);
      const good = write("good.json", which === "base" ? extra : base);
      const args = which === "base" ? [bad, good] : [good, bad];
      const run = () => mergeFiles(args[0], args[1], join(folder, "out.json"));
      expect(run).toThrow(`${bad} is not valid JSON`);
      try {
        run();
      } catch (error) {
        expect((error as Error).message).not.toContain(SECRET);
      }
      expect(existsSync(join(folder, "out.json"))).toBe(false);
    },
  );

  it("rejects a file that is not an answer-keys file", () => {
    const wrong = write("wrong.json", { files: [], note: SECRET });
    const extraPath = write("extra.json", extra);
    expect(() =>
      mergeFiles(wrong, extraPath, join(folder, "out.json")),
    ).toThrow(`${wrong} is not an answer-keys file`);
    const noQuestions = write("nq.json", { files: {} });
    expect(() =>
      mergeFiles(noQuestions, extraPath, join(folder, "out.json")),
    ).toThrow(`${noQuestions} is not an answer-keys file`);
  });

  it("refuses to write over the extra file", () => {
    const basePath = write("base.json", base);
    const extraPath = write("extra.json", extra);
    expect(() => mergeFiles(basePath, extraPath, extraPath)).toThrow(
      "<out.json> must not be <extra.json>",
    );
    expect(JSON.parse(readFileSync(extraPath, "utf8"))).toEqual(extra);
  });

  it("leaves the base untouched on an id clash", () => {
    const basePath = write("base.json", base);
    const clashPath = write("clash.json", base);
    expect(() => mergeFiles(basePath, clashPath, basePath)).toThrow(
      "X-001 is already in the base file",
    );
    expect(JSON.parse(readFileSync(basePath, "utf8"))).toEqual(base);
    expect(existsSync(`${basePath}.tmp`)).toBe(false);
  });
});
