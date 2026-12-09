import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import { cases } from "./helpers/cases";
import { coverage, precision, summarize } from "../scripts/crva-eval/report";
import { compareRows } from "../scripts/crva-eval/compare";
import type { RunStats } from "../scripts/crva-eval/run-adapter";
import type { ScoredRow } from "../scripts/crva-eval/types";

function row(partial: Partial<ScoredRow>): ScoredRow {
  return {
    kind: "gold",
    rowNumber: 2,
    fieldId: "A1.2a",
    itemKey: "k",
    goldStatus: "FOUND",
    goldValue: "",
    goldEvidence: "",
    goldPages: [],
    isV0Field: true,
    trap: false,
    modelValue: "x",
    modelEvidence: "",
    modelStatus: "FOUND",
    verdict: "Correct",
    notes: "",
    reason: "",
    uncertain: false,
    partialReason: null,
    cause: null,
    judgeVerdict: null,
    ...partial,
  };
}

function stats(run: number, partial: Partial<RunStats> = {}): RunStats {
  return {
    run,
    status: "ok",
    minutes: 10,
    parts: 1,
    retries: 0,
    ocrPages: 0,
    promptTokens: 1000,
    completionTokens: 200,
    llmCalls: 5,
    nonStopFinishes: 0,
    valuesKept: 9,
    valuesDropped: 1,
    droppedByReason: {},
    fieldsWithValue: 5,
    figures: 0,
    warnings: 0,
    ...partial,
  };
}

// Two v0 rows: one Correct, one Wrong content -> 50% share.
const half = [
  row({ rowNumber: 2 }),
  row({ rowNumber: 3, verdict: "Wrong content" }),
];
const all = [row({ rowNumber: 2 }), row({ rowNumber: 3 })];

describe("compareRows", () => {
  it("lays out one row per label, job count and run range", () =>
    cases({
      "compares two and three completed extraction jobs on separate rows":
        () => {
          const complete = Object.assign(stats(1), {
            extractionJobs: { completed: 3, expected: 3 },
          });
          const partial = Object.assign(stats(2), {
            extractionJobs: { completed: 2, expected: 3 },
          });
          const legacy = stats(3);
          const table = compareRows([
            {
              label: "vote",
              stats: [complete, partial, legacy],
              scored: [all, half, all],
            },
          ]);
          expect(table).toContain("| vote (3/3 jobs) | 1 | 100.0% |");
          expect(table).toContain("| vote (2/3 jobs) | 1 | 50.0% |");
          expect(table).toContain("| vote (jobs unknown) | 1 | 100.0% |");
        },
      "prints a header and one row per label": () => {
        const table = compareRows([
          { label: "v0", scored: [half], stats: [stats(1)] },
          {
            label: "A",
            scored: [all],
            stats: [stats(1, { modelTurns: 40, toolCalls: 90 })],
          },
        ]).split("\n");
        expect(table).toHaveLength(4);
        expect(table[0]).toMatch(/^\| Label \|/);
        expect(table[2]).toMatch(/^\| v0 \|/);
        expect(table[3]).toMatch(/^\| A \|/);
        // v0 has no model turns, the agent does.
        expect(table[2]).toMatch(/\| — \|$/);
        expect(table[3]).toMatch(/\| 40 \|$/);
      },
      "shows one value for 1 run and min–max for 2 runs": () => {
        const [, , one, two] = compareRows([
          { label: "one", scored: [half], stats: [stats(1)] },
          { label: "two", scored: [half, all], stats: [stats(1), stats(2)] },
        ]).split("\n");
        expect(one).toContain("| 50.0% |");
        expect(two).toContain("| 50.0%–100.0% |");
      },
      "counts a run without a score as failed": () => {
        const [, , line] = compareRows([
          {
            label: "A",
            scored: [all],
            stats: [stats(1), stats(2, { status: "failed" })],
          },
        ]).split("\n");
        expect(line).toContain("| 1 (1 failed) |");
      },
    }));

  it("computes scores and means from the scored runs only", () =>
    cases({
      "takes every mean over ok and scored runs only": () => {
        const [, , line] = compareRows([
          {
            label: "A",
            scored: [all, null, null],
            stats: [
              stats(1, { modelTurns: 40, minutes: 20 }),
              stats(2, { status: "failed", modelTurns: 150, minutes: 30 }),
              stats(3, { modelTurns: 90, minutes: 50 }),
            ],
          },
        ]).split("\n");
        expect(line).toContain("| 1 (1 failed, 1 unscored) |");
        expect(line).toContain("| 20.0 |");
        expect(line).toMatch(/\| 40 \|$/);
      },
      "excludes legacy partial scores while keeping recorded gold gaps": () => {
        const pending = row({
          kind: "extra",
          verdict: null,
          notes: "not judged; adapter field A2.4a",
        });
        const omittedIndex = row({
          kind: "extra",
          verdict: null,
          reason: "judge check: judge returned no judgment for this value",
        });
        const goldGap = row({
          kind: "extra",
          verdict: null,
          notes: "GOLD GAP",
        });
        const table = compareRows([
          {
            label: "A",
            scored: [
              [...all, pending],
              [...all, omittedIndex],
              [...half, goldGap],
            ],
            stats: [stats(1), stats(2), stats(3)],
          },
        ]);
        expect(table).toContain("| A | 1 (2 incomplete) | 50.0% |");
      },
      "gives the same numbers as report.ts on the v0 rows": () => {
        const rows = [
          row({ rowNumber: 2 }),
          row({
            rowNumber: 3,
            verdict: "Partial",
            partialReason: "trimmed_wording",
          }),
          row({ rowNumber: 4, verdict: "Wrong content" }),
          row({ rowNumber: 5, isV0Field: false, verdict: "Omission" }),
        ];
        const v0 = rows.filter((r) => r.isV0Field);
        const rate = (v: { hits: number; total: number }) => v.hits / v.total;
        const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
        const [, , line] = compareRows([
          { label: "v0", scored: [rows], stats: [stats(1)] },
        ]).split("\n");
        const cells = line.split(" | ");
        expect(cells[2]).toBe(pct(summarize(v0).shareCorrectAccepted));
        expect(cells[3]).toBe(pct(rate(coverage(v0).accepted)));
        expect(cells[4]).toBe(pct(rate(precision(v0).accepted)));
        // Not the all-rows share: the non-v0 row must stay out.
        expect(cells[2]).not.toBe(pct(summarize(rows).shareCorrectAccepted));
      },
      "shows the mean cached input tokens, and a dash when no run has them":
        () => {
          const lines = compareRows([
            {
              label: "a",
              scored: [all, all],
              stats: [
                stats(1, { cachedInputTokens: 100 }),
                stats(2, { cachedInputTokens: 300 }),
              ],
            },
            { label: "b", scored: [all], stats: [stats(1)] },
          ]).split("\n");
          const col = lines[0]
            .split(" | ")
            .indexOf("Cached input tokens (mean)");
          expect(col).toBeGreaterThan(0);
          expect(lines[2].split(" | ")[col]).toBe("200");
          expect(lines[3].split(" | ")[col]).toBe("\u2014");
        },
    }));
});

// Two CLI spawns of up to 30 s each, as in the run-refs CLI tests.
it("does not report the old score as a 3/3 result after recovering a third job", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "crva-compare-"));
  try {
    const scoreDir = path.join(dir, "score-run-1");
    await mkdir(scoreDir);
    await writeFile(path.join(dir, "run-plan.json"), "{}");
    await writeFile(path.join(scoreDir, "scored.json"), JSON.stringify(all));
    const bundle = { values: ["same extraction value"] };
    const expected = 3;
    const compare = () =>
      spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/crva-eval/compare.ts",
          "--label",
          "vote",
          "--dir",
          dir,
        ],
        { encoding: "utf8", timeout: 30_000 },
      );
    const writeRun = (completed: number) =>
      writeFile(
        path.join(dir, "run-1.json"),
        JSON.stringify({
          stats: { ...stats(1), extractionJobs: { completed, expected } },
          bundle,
        }),
      );
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          bundle,
          extractionJobs: { completed: 2, expected },
        }),
      )
      .digest("hex");
    await writeFile(path.join(scoreDir, "score-input.sha256"), fingerprint);
    await writeRun(2);
    expect(compare().stdout).toContain("| vote (2/3 jobs) | 1 | 100.0% |");
    await writeRun(3);
    expect(compare().stdout).toContain("| vote (3/3 jobs) | 0 (1 unscored) |");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 70_000);
