import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";
import {
  blockSummaries,
  caseVerdict,
} from "@/backend/ingestion-benchmark/metrics";
import { publishableSummary } from "@/backend/ingestion-benchmark/redact";
import type {
  CaseResult,
  PipelineAttempt,
  RunEntry,
  RunSummary,
} from "@/backend/ingestion-benchmark/report";
import type { FileScore } from "@/backend/ingestion-benchmark/score";
import type { LedgerEntry } from "../../scripts/ghgi-agentic-extraction/run";
import {
  renderMarkdown,
  summarize,
} from "../../scripts/ghgi-agentic-extraction/summary";

// Invented content: labels and numbers below stand for answer-key and row
// content, which the summary must never carry.
const score = (over: Partial<FileScore> = {}): FileScore => ({
  keyValueRows: 10,
  storedGroups: 9,
  matchedRows: 8,
  rowRecall: 0.8,
  rowPrecision: 0.9,
  subsectorRecall: null,
  valueAccuracy: 1,
  classificationAccuracy: 1,
  expectedTotal: 123456,
  storedTotal: 123400,
  totalDiffPct: 0.05,
  totalWithinTolerance: true,
  toleranceSource: "rule",
  notationScored: 0,
  notationRecovered: 0,
  distractorsStored: [
    {
      valueT: 70707,
      gpc: "I.9.9",
      what: "Invented distractor",
      failureMode: "x",
    },
  ],
  unexpectedStored: [{ gpc: "II.9.9", scope: "1", valueT: 55515 }],
  missingRows: [
    { description: "Invented missing row", gpc: "I.1.1", value: 4242 },
  ],
  ...over,
});

const pipeline = (over: Partial<PipelineAttempt> = {}): PipelineAttempt => ({
  executionStatus: "completed",
  rowsInEnvelope: 10,
  unknownRowRoles: {},
  droppedRows: {},
  rowRoles: {},
  scopeBasis: {},
  totalInclusion: {},
  reported: {
    totalT: 1,
    grossT: null,
    netT: null,
    removalsT: null,
    totalBasis: "Invented basis text",
    totalKind: null,
  },
  costUsd: null,
  costSource: "none",
  usage: {
    input_tokens: 1000,
    "input_tokens_details.cached_tokens": 600,
    output_tokens: 50,
  },
  lostRows: {},
  variantScore: score({ rowRecall: 0.9 }),
  ...over,
});

const run = (n: number, over: Partial<RunEntry> = {}): RunEntry => ({
  run: n,
  failureMode: "scored",
  warnings: [],
  stageMs: { ocr: null, extraction: null, import: null, total: 1000 },
  ok: true,
  ms: 1000,
  stored: [
    { gpc: "I.1.1", scope: "1", valueT: 31337, omit: false, notation: null },
  ],
  score: score(),
  pipeline: pipeline(),
  ...over,
});

const caseResult = (
  id: string,
  runs: RunEntry[],
  eligible = true,
): CaseResult => ({
  id,
  file: "invented.pdf",
  kind: "city",
  targetYear: 2020,
  keyId: id,
  ocr: null,
  productFlowFailsAtOcr: false,
  runs,
  stableTotal: true,
  block: "held-out",
  eligible,
  totalOnly: false,
});

// The file the benchmark writes: the full summary plus its verdicts and
// blocks, every score redacted (no expected total survives).
const results = (cases: CaseResult[]): Partial<RunSummary> => {
  const summary = { runsPerFile: 3, results: cases };
  const verdicts = cases.map((c) =>
    caseVerdict(c, { keyValueRows: 10 } as KeyFile),
  );
  const blocks = blockSummaries(verdicts, {
    validated: 0,
    "held-out": cases.length,
    dev: 0,
  });
  return publishableSummary({ ...summary, verdicts, blocks, gates: [] });
};

const ledger = (
  caseId: string,
  attempt: number,
  seconds: number | null,
  costUsd: number | null,
): LedgerEntry => ({
  caseId,
  attempt,
  status: "completed",
  jobId: `job-${caseId}-${attempt}`,
  submittedAt: seconds === null ? null : "2026-01-01T10:00:00.000Z",
  finishedAt:
    seconds === null
      ? null
      : new Date(
          Date.parse("2026-01-01T10:00:00.000Z") + seconds * 1000,
        ).toISOString(),
  costUsd,
});

const dirs: string[] = [];
function files(summary: Partial<RunSummary>, entries: LedgerEntry[]) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ghgi-summary-"));
  dirs.push(dir);
  const resultsPath = path.join(dir, "results.json");
  const ledgerPath = path.join(dir, "jobs.json");
  writeFileSync(resultsPath, JSON.stringify(summary));
  writeFileSync(ledgerPath, JSON.stringify({ entries }));
  return { resultsPath, ledgerPath };
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const fixture = () =>
  files(
    results([
      caseResult("X-001", [
        run(1, {
          pipeline: pipeline({
            lostRows: {
              "gpc-reference-unknown": 2,
              notSkipped: 3,
              unexplained: 1,
              "Invented Row Label": 5,
            },
          }),
        }),
        run(2, {
          score: score({ rowRecall: 0.6, rowPrecision: 0.7 }),
          pipeline: pipeline({ variantScore: score({ rowRecall: 0.7 }) }),
        }),
        run(3, {
          failureMode: "extraction_error",
          ok: false,
          score: null,
          message: "LEAK-MESSAGE-91",
          zeroRowsReason: "LEAK-ZEROREASON-92",
          warnings: ["LEAK-WARNING-93"],
          pipeline: pipeline({ executionStatus: "failed", variantScore: null }),
        }),
      ]),
      caseResult(
        "X-002",
        [
          run(1, {
            score: score({
              rowRecall: 1,
              rowPrecision: 1,
              storedTotal: 1234560,
              totalWithinTolerance: false,
            }),
          }),
          run(2, { score: score({ rowRecall: 1, rowPrecision: 1 }) }),
          run(3, { score: score({ rowRecall: 1, rowPrecision: 1 }) }),
        ],
        false,
      ),
      caseResult("X-003", [
        run(1, { score: score({ rowRecall: 0.5, rowPrecision: 0.5 }) }),
        run(2, { score: score({ rowRecall: 0.5, rowPrecision: 0.5 }) }),
        run(3, {
          score: score({ rowRecall: 0.5, rowPrecision: 0.5 }),
          pipeline: pipeline({ usage: {} }),
        }),
      ]),
    ]),
    [
      ledger("X-001", 1, 600, 1.5),
      ledger("X-001", 2, 300, 1.0),
      ledger("X-001", 3, null, null),
      ledger("X-002", 1, 60, 0.5),
      ledger("X-002", 2, 60, 0.5),
      ledger("X-002", 3, 60, 0.5),
      ledger("X-003", 1, 30, 0.25),
      ledger("X-003", 2, 30, 0.25),
      ledger("X-003", 3, 30, 0.25),
    ],
  );

const X1 = (0.8 + 0.6 + 0) / 3;

describe("summarize", () => {
  it("counts a failed attempt as 0 recall and averages precision over scored attempts", () => {
    const { resultsPath, ledgerPath } = fixture();
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    const x1 = summary.cases.find((c) => c.caseId === "X-001")!;
    expect(x1.meanRecall).toBeCloseTo(X1);
    expect(x1.meanPrecision).toBeCloseTo((0.9 + 0.7) / 2);
    expect(x1.attempts[2].failureMode).toBe("extraction_error");
    expect(x1.attempts[0].failureMode).toBe("scored");
    expect(x1.attempts[0].missingRowCount).toBe(1);
    expect(x1.variantRecall).toBeCloseTo((0.9 + 0.7 + 0) / 3);
    expect(x1.recallMin).toBeCloseTo(0);
    expect(x1.recallMax).toBeCloseTo(0.8);
    expect(summary.failedAttempts).toEqual([
      { caseId: "X-001", attempt: 3, failureMode: "extraction_error" },
    ]);
  });

  it("reads totals within tolerance and 10x attempts from the stored verdicts of the redacted file", () => {
    const { resultsPath, ledgerPath } = fixture();
    expect(readFileSync(resultsPath, "utf8")).not.toContain("expectedTotal");
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    const byId = Object.fromEntries(summary.cases.map((c) => [c.caseId, c]));
    expect(byId["X-003"].totalWithinToleranceAll).toBe(true);
    expect(byId["X-001"].totalWithinToleranceAll).toBe(false);
    expect(byId["X-002"].tenXAttempts).toBe(1);
    expect(byId["X-001"].tenXAttempts).toBe(0);
    expect(summary.overall.casesWithinTolerance).toBe(1);
    expect(summary.overall.casesWithTotal).toBe(3);
    expect(summary.overall.tenXAttempts).toBe(1);
  });

  it("refuses a results.json without verdicts", () => {
    const { resultsPath, ledgerPath } = fixture();
    const old = JSON.parse(readFileSync(resultsPath, "utf8"));
    delete old.verdicts;
    writeFileSync(resultsPath, JSON.stringify(old));
    expect(() => summarize(resultsPath, ledgerPath)).toThrow(
      "results.json has no verdicts",
    );
  });

  it("refuses a case that has no verdict", () => {
    const { resultsPath, ledgerPath } = fixture();
    const old = JSON.parse(readFileSync(resultsPath, "utf8"));
    old.verdicts = old.verdicts.filter((v: { id: string }) => v.id !== "X-002");
    writeFileSync(resultsPath, JSON.stringify(old));
    expect(() => summarize(resultsPath, ledgerPath)).toThrow(
      "results.json has no verdict for X-002",
    );
  });

  it("takes wall time and cost from the ledger and tokens from the results", () => {
    const { resultsPath, ledgerPath } = fixture();
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    const x1 = summary.cases.find((c) => c.caseId === "X-001")!;
    expect(x1.attempts[0].wallSeconds).toBe(600);
    expect(x1.attempts[2].wallSeconds).toBeNull();
    expect(x1.attempts[0].costUsd).toBe(1.5);
    expect(x1.meanCostUsd).toBeCloseTo(1.25);
    expect(summary.costUsd).toBeCloseTo(4.75);
    expect(summary.tokens).toEqual({ input: 8000, cached: 4800, output: 400 });
    expect(summary.tokenAttempts).toEqual({ withUsage: 8, total: 9 });
  });

  it("shows absent token usage as n/a", () => {
    const { resultsPath, ledgerPath } = fixture();
    const old = JSON.parse(readFileSync(resultsPath, "utf8"));
    for (const r of old.results) for (const x of r.runs) x.pipeline.usage = {};
    writeFileSync(resultsPath, JSON.stringify(old));
    const summary = summarize(resultsPath, ledgerPath);
    expect(summary.tokens).toEqual({ input: null, cached: null, output: null });
    expect(renderMarkdown(summary)).toContain("input n/a");
  });

  it("takes the overall measures as a macro mean and splits the apart group", () => {
    const { resultsPath, ledgerPath } = fixture();
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    expect(summary.overall.cases).toBe(3);
    expect(summary.overall.rowCases).toBe(3);
    expect(summary.overall.meanRecall).toBeCloseTo((X1 + 1 + 0.5) / 3);
    // Headline: eligible cases only (X-001 and X-003).
    expect(summary.overall.headlineRecall).toBeCloseTo((X1 + 0.5) / 2);
    expect(summary.overall.eligibleCases).toBe(2);
    expect(summary.apart.apart.cases).toBe(1);
    expect(summary.apart.apart.meanRecall).toBeCloseTo(1);
    expect(summary.apart.apart.headlineRecall).toBeNull();
    expect(summary.apart.apart.eligibleCases).toBe(0);
    expect(summary.apart.rest.cases).toBe(2);
    expect(summary.apart.rest.meanRecall).toBeCloseTo((X1 + 0.5) / 2);
  });

  it("averages the variant over row cases that have one, a null variant row recall as 0", () => {
    const { resultsPath, ledgerPath } = fixture();
    const old = JSON.parse(readFileSync(resultsPath, "utf8"));
    // X-003: variant score present with null row recall counts 0.
    for (const x of old.results[2].runs)
      x.pipeline.variantScore.rowRecall = null;
    // X-002: a scored attempt without a variant score leaves the case out.
    delete old.results[1].runs[0].pipeline.variantScore;
    writeFileSync(resultsPath, JSON.stringify(old));
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    expect(summary.overall.variantCases).toBe(2);
    expect(summary.overall.meanVariantRecall).toBeCloseTo(
      ((0.9 + 0.7 + 0) / 3 + 0) / 2,
    );
  });

  it("keeps issue codes and the notSkipped and unexplained counters, drops other keys", () => {
    const { resultsPath, ledgerPath } = fixture();
    const summary = summarize(resultsPath, ledgerPath);
    expect(summary.lostByIssueCode).toEqual({
      "gpc-reference-unknown": 2,
      notSkipped: 3,
      unexplained: 1,
    });
    const md = renderMarkdown(summary);
    expect(md).toContain("`notSkipped`");
    expect(md).toContain("`unexplained`");
  });

  it("maps an unknown failure mode to unknown", () => {
    const { resultsPath, ledgerPath } = fixture();
    const old = JSON.parse(readFileSync(resultsPath, "utf8"));
    old.results[0].runs[2].failureMode = "Invented Mode Text";
    writeFileSync(resultsPath, JSON.stringify(old));
    const summary = summarize(resultsPath, ledgerPath);
    expect(summary.failedAttempts[0].failureMode).toBe("unknown");
  });

  it("carries no key, row or free-text content, even when the input has it", () => {
    const { resultsPath, ledgerPath } = fixture();
    const summary = summarize(resultsPath, ledgerPath, ["X-002"]);
    const json = JSON.stringify(summary);
    const md = renderMarkdown(summary);
    for (const key of [
      "source_label",
      "description",
      "missingRows",
      "expectedTotal",
      "totalDiffPct",
      "distractorsStored",
      "unexpectedStored",
      "attemptTotalFactors",
    ]) {
      expect(json).not.toContain(key);
    }
    // Short words are checked as whole keys and strings: issue codes such as
    // gpc-reference-unknown and counts such as valueAcc are allowed.
    for (const word of ["gpc", "value", "stored"]) {
      expect(json).not.toContain(`"${word}"`);
    }
    for (const content of [
      "Invented",
      "31337",
      "123456",
      "4242",
      "70707",
      "55515",
      "I.1.1",
      "Row Label",
      "LEAK-MESSAGE-91",
      "LEAK-ZEROREASON-92",
      "LEAK-WARNING-93",
    ]) {
      expect(json).not.toContain(content);
      expect(md).not.toContain(content);
    }
  });
});

describe("renderMarkdown", () => {
  it("renders the labelled figures and the rule from the summary alone", () => {
    const { resultsPath, ledgerPath } = fixture();
    const md = renderMarkdown(summarize(resultsPath, ledgerPath, ["X-002"]));
    expect(md).toContain("X-001");
    expect(md).toContain("extraction_error");
    expect(md).toContain("gpc-reference-unknown");
    expect(md).toContain("Value accuracy");
    expect(md).toContain("Mean recall, row cases (failed attempts as 0)");
    expect(md).toContain("Benchmark headline recall (eligible cases only)");
    expect(md).toContain("Parent-refs variant recall (upper bound)");
    expect(md).toContain("66% (n = 3)");
    expect(md).toContain("n/a (0 eligible cases)");
    expect(md).toContain("1 of 3");
    expect(md).toContain("2 of 2 cases");
    expect(md).toContain("8 of 9 attempts had usage");
    expect(md).toContain("US$ 4.75");
    expect(md).toContain("macro mean over row cases");
  });
});
