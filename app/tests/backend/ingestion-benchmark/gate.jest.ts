import { describe, expect, it } from "@jest/globals";
import type { Comparison } from "@/backend/ingestion-benchmark/baseline";
import {
  BUDGET_FACTOR,
  RECALL_DROP,
  exitCode,
  forecastUsd,
  gateAgainstBaseline,
  type Verdict,
} from "@/backend/ingestion-benchmark/gate";
import type { CaseVerdict } from "@/backend/ingestion-benchmark/metrics";
import {
  caseUsage,
  costUsd,
  type CaseResult,
  type Prices,
  type RunEntry,
} from "@/backend/ingestion-benchmark/report";
import { cases } from "../../helpers/cases";

const verdict = (partial: Partial<CaseVerdict> = {}): CaseVerdict => ({
  id: "C-001",
  block: "validated",
  eligible: true,
  attempts: 3,
  attemptsPassed: 3,
  casePasses: true,
  exploratory: false,
  recallFailedAsZero: 0.9,
  recallScoredOnly: 0.9,
  rowPrecision: 1,
  valueAccuracy: 1,
  classificationAccuracy: 1,
  notationScored: 0,
  notationRecovered: 0,
  distractorsStored: 0,
  totalWithinToleranceAll: true,
  tenXAttempts: 0,
  wrongTotalAttempts: 0,
  warnedWrongTotalAttempts: 0,
  failureModes: {
    scored: 3,
    ocr_error: 0,
    extraction_error: 0,
    truncated: 0,
    zero_rows: 0,
    approve_error: 0,
    readback_error: 0,
  },
  costUsd: null,
  seconds: 3,
  ...partial,
});

const compared = (baseline: CaseVerdict): Comparison => ({
  id: "C-001",
  status: "compared",
  baseline,
  rescored: false,
});

describe("gateAgainstBaseline", () => {
  it("pipeline run: an approve_error is the pipeline's failure, not the runner's", () => {
    const failed = verdict({
      attemptsPassed: 2,
      casePasses: false,
      failureModes: { ...verdict().failureModes, scored: 2, approve_error: 1 },
    });
    const noBaseline: Comparison = {
      id: "C-001",
      status: "no baseline",
      baseline: null,
      rescored: false,
    };
    const g = gateAgainstBaseline(failed, noBaseline, null, 3, true);
    expect(g.verdict).toBe("error");
    expect(g.reasons.join(" ")).not.toContain("in the runner");
    // The built-in path still calls it a runner failure.
    const builtIn = gateAgainstBaseline(failed, noBaseline, null, 3);
    expect(builtIn.reasons.join(" ")).toContain("failed in the runner");
    // Readback errors stay the runner's even for a pipeline run.
    const readback = gateAgainstBaseline(
      verdict({
        failureModes: { ...verdict().failureModes, readback_error: 1 },
      }),
      noBaseline,
      null,
      3,
      true,
    );
    expect(readback.reasons.join(" ")).toContain("failed in the runner");
  });

  it("is ok or a regression from pass state, recall, 10x attempts and totals against the baseline", () =>
    cases({
      "is ok when nothing changed": () => {
        const g = gateAgainstBaseline(verdict(), compared(verdict()), null);
        expect(g.verdict).toBe("ok");
        expect(g.reasons).toEqual([]);
      },

      "regression: passed before and fails now": () => {
        const g = gateAgainstBaseline(
          verdict({ casePasses: false, attemptsPassed: 2 }),
          compared(verdict()),
          null,
        );
        expect(g.verdict).toBe("regression");
        expect(g.reasons).toHaveLength(1);
      },

      "regression: recall drops more than the threshold": () => {
        expect(RECALL_DROP).toBe(0.05);
        const drop = gateAgainstBaseline(
          verdict({ recallFailedAsZero: 0.8 }),
          compared(verdict({ recallFailedAsZero: 0.9 })),
          null,
        );
        expect(drop.verdict).toBe("regression");
        const small = gateAgainstBaseline(
          verdict({ recallFailedAsZero: 0.86 }),
          compared(verdict({ recallFailedAsZero: 0.9 })),
          null,
        );
        expect(small.verdict).toBe("ok");
      },

      "regression: at least 2 more 10x attempts than the baseline": () => {
        const g = gateAgainstBaseline(
          verdict({ tenXAttempts: 2 }),
          compared(verdict({ tenXAttempts: 0 })),
          null,
        );
        expect(g.verdict).toBe("regression");
        const oneMore = gateAgainstBaseline(
          verdict({ tenXAttempts: 1 }),
          compared(verdict({ tenXAttempts: 0 })),
          null,
        );
        expect(oneMore.verdict).toBe("ok");
      },

      "ok: a recall drop within the baseline's own attempt spread": () => {
        // C-029 baseline 100% / 53% / 100%; a rerun at 53% / 53% / 100% (mean 68%).
        const base = verdict({
          recallFailedAsZero: (1 + 0.53 + 1) / 3,
          attemptRecalls: [1, 0.53, 1],
        });
        const g = gateAgainstBaseline(
          verdict({ recallFailedAsZero: (0.53 + 0.53 + 1) / 3 }),
          compared(base),
          null,
        );
        expect(g.verdict).toBe("ok");
        // C-031 baseline 44% / 44% / 33%; a rerun at 33% on every attempt.
        const c031 = gateAgainstBaseline(
          verdict({ recallFailedAsZero: 0.33 }),
          compared(
            verdict({
              recallFailedAsZero: (0.44 + 0.44 + 0.33) / 3,
              attemptRecalls: [0.44, 0.44, 0.33],
            }),
          ),
          null,
        );
        expect(c031.verdict).toBe("ok");
      },

      "regression: a total-only case loses its only passing attempt": () => {
        // Expected total 100: baseline totals 100 / 200 / 200, candidate 200 / 200 / 200.
        const g = gateAgainstBaseline(
          verdict({
            recallFailedAsZero: null,
            casePasses: false,
            attemptsPassed: 0,
            attemptTotalFactors: [2, 2, 2],
          }),
          compared(
            verdict({
              recallFailedAsZero: null,
              casePasses: false,
              attemptsPassed: 1,
              attemptTotalFactors: [1, 2, 2],
            }),
          ),
          null,
        );
        expect(g.verdict).toBe("regression");
        expect(g.reasons.join(" ")).toContain("no attempt passes");
      },

      "totals: regression only when every attempt is worse than the worst baseline attempt":
        () => {
          const base = verdict({ attemptTotalFactors: [1, 1.5, 1.2] });
          const within = gateAgainstBaseline(
            verdict({ attemptTotalFactors: [1.5, 1.4, 1.6] }),
            compared(base),
            null,
          );
          expect(within.verdict).toBe("ok");
          const worse = gateAgainstBaseline(
            verdict({ attemptTotalFactors: [1.8, 2, 1.7] }),
            compared(base),
            null,
          );
          expect(worse.verdict).toBe("regression");
        },

      "regression: recall below the worst baseline attempt": () => {
        const g = gateAgainstBaseline(
          verdict({ recallFailedAsZero: 0.5 }),
          compared(
            verdict({
              recallFailedAsZero: (1 + 0.53 + 1) / 3,
              attemptRecalls: [1, 0.53, 1],
            }),
          ),
          null,
        );
        expect(g.verdict).toBe("regression");
        expect(g.reasons.join(" ")).toContain("worst baseline attempt 53%");
      },
    }));

  it("is an error when an attempt did not score, unless the baseline failed the same way", () =>
    cases({
      "error: a non-scored failure appears where the baseline had none": () => {
        const failing = verdict({
          failureModes: { ...verdict().failureModes, scored: 2, truncated: 1 },
        });
        expect(
          gateAgainstBaseline(failing, compared(verdict()), null).verdict,
        ).toBe("error");
        const baselineAlsoFailed = verdict({
          failureModes: { ...verdict().failureModes, scored: 2, truncated: 1 },
        });
        expect(
          gateAgainstBaseline(failing, compared(baselineAlsoFailed), null)
            .verdict,
        ).toBe("ok");
      },

      "error: a runner failure is not hidden by a baseline model failure": () =>
        cases(
          (
            [
              ["zero_rows", "approve_error"],
              ["truncated", "readback_error"],
            ] as const
          ).map(
            ([baselineMode, currentMode]) =>
              [
                `error: a runner failure is not hidden by a baseline ${baselineMode} failure (${currentMode})`,
                () => {
                  const modes = verdict().failureModes;
                  const base = verdict({
                    attemptsPassed: 0,
                    casePasses: false,
                    recallFailedAsZero: 0,
                    failureModes: { ...modes, scored: 0, [baselineMode]: 3 },
                  });
                  const current = verdict({
                    attemptsPassed: 0,
                    casePasses: false,
                    recallFailedAsZero: 0,
                    failureModes: { ...modes, scored: 0, [currentMode]: 3 },
                  });
                  const g = gateAgainstBaseline(current, compared(base), null);
                  expect(g.verdict).toBe("error");
                  expect(g.reasons.join(" ")).toContain("failed in the runner");
                  expect(exitCode([g])).toBe(1);
                },
              ] as const,
          ),
        ),

      "error: needs_review fails the attempt as the rows' own failure, not the runner's":
        () =>
          cases(
            [false, true].map(
              (pipelineRun) =>
                [
                  `error: needs_review fails the attempt as the rows' own failure, not the runner's (pipeline run ${pipelineRun})`,
                  () => {
                    const current = verdict({
                      failureModes: {
                        ...verdict().failureModes,
                        scored: 2,
                        needs_review: 1,
                      },
                    });
                    const g = gateAgainstBaseline(
                      current,
                      compared(verdict()),
                      null,
                      undefined,
                      pipelineRun,
                    );
                    expect(g.verdict).toBe("error");
                    expect(g.reasons.join(" ")).toContain(
                      "1 attempt(s) failed",
                    );
                    expect(g.reasons.join(" ")).not.toContain("in the runner");
                  },
                ] as const,
            ),
          ),

      "ok: the same model failure as in the baseline": () => {
        const modes = verdict().failureModes;
        const zeroRows = verdict({
          attemptsPassed: 0,
          casePasses: false,
          recallFailedAsZero: 0,
          failureModes: { ...modes, scored: 0, zero_rows: 3 },
        });
        const g = gateAgainstBaseline(zeroRows, compared(zeroRows), null);
        expect(g.verdict).toBe("ok");
        expect(exitCode([g])).toBe(0);
      },

      "error without a baseline when an attempt did not score": () => {
        const failing = verdict({
          failureModes: { ...verdict().failureModes, scored: 2, ocr_error: 1 },
        });
        const g = gateAgainstBaseline(
          failing,
          {
            id: "C-001",
            status: "no baseline",
            baseline: null,
            rescored: false,
          },
          null,
        );
        expect(g.verdict).toBe("error");
      },
    }));

  it("flags over budget and reports the most severe verdict", () =>
    cases({
      "over budget when cost exceeds the factor times the forecast": () => {
        expect(BUDGET_FACTOR).toBe(3);
        const g = gateAgainstBaseline(
          verdict({ costUsd: 0.31 }),
          compared(verdict()),
          0.1,
        );
        expect(g.verdict).toBe("over budget");
        expect(g.forecastUsd).toBe(0.1);
        expect(
          gateAgainstBaseline(
            verdict({ costUsd: 0.3 }),
            compared(verdict()),
            0.1,
          ).verdict,
        ).toBe("ok");
      },

      "reports the most severe verdict and lists every reason": () => {
        const g = gateAgainstBaseline(
          verdict({
            casePasses: false,
            costUsd: 1,
            failureModes: {
              ...verdict().failureModes,
              scored: 2,
              truncated: 1,
            },
          }),
          compared(verdict()),
          0.1,
        );
        expect(g.verdict).toBe("error");
        expect(g.reasons).toHaveLength(3);
      },
    }));

  it("handles a stale baseline, an incomplete run and no baseline", () =>
    cases({
      "stale baseline is ok with a reason": () => {
        const g = gateAgainstBaseline(
          verdict(),
          {
            id: "C-001",
            status: "baseline stale",
            baseline: null,
            rescored: false,
          },
          null,
        );
        expect(g.verdict).toBe("ok");
        expect(g.reasons).toEqual(["baseline stale"]);
      },

      "stale baseline carries its cause into the reason": () => {
        const g = gateAgainstBaseline(
          verdict(),
          {
            id: "C-001",
            status: "baseline stale",
            reason: "baseline stale: results.json is not valid JSON",
            baseline: null,
            rescored: false,
          },
          null,
        );
        expect(g.reasons).toEqual([
          "baseline stale: results.json is not valid JSON",
        ]);
      },

      "error when the baseline is stale and an attempt did not score": () => {
        // A runner failure is a real problem with or without a usable baseline.
        const failing = verdict({
          failureModes: { ...verdict().failureModes, scored: 2, ocr_error: 1 },
        });
        const g = gateAgainstBaseline(
          failing,
          {
            id: "C-001",
            status: "baseline stale",
            baseline: null,
            rescored: false,
          },
          null,
        );
        expect(g.verdict).toBe("error");
        expect(exitCode([g])).toBe(1);
      },

      "incomplete instead of regression when attempts did not all finish":
        () => {
          const partial = verdict({
            attempts: 1,
            attemptsPassed: 1,
            casePasses: false,
            failureModes: { ...verdict().failureModes, scored: 1 },
            costUsd: 10,
          });
          const g = gateAgainstBaseline(partial, compared(verdict()), 1, 3);
          expect(g.verdict).toBe("incomplete");
          expect(g.reasons).toEqual(["incomplete: 1 of 3 attempts finished"]);
          expect(exitCode([g])).toBe(0);
        },

      "incomplete keeps an error from a failed attempt": () => {
        const partial = verdict({
          attempts: 1,
          attemptsPassed: 0,
          casePasses: false,
          failureModes: { ...verdict().failureModes, scored: 0, ocr_error: 1 },
        });
        const g = gateAgainstBaseline(partial, compared(verdict()), null, 3);
        expect(g.verdict).toBe("error");
        expect(g.reasons).toContain("incomplete: 1 of 3 attempts finished");
      },

      "no baseline is ok with a reason": () => {
        const g = gateAgainstBaseline(
          verdict(),
          {
            id: "C-001",
            status: "no baseline",
            baseline: null,
            rescored: false,
          },
          null,
        );
        expect(g.verdict).toBe("ok");
        expect(g.reasons).toEqual(["no baseline"]);
      },
    }));
});

describe("exitCode", () => {
  const gate = (verdict: Verdict) => ({
    id: "C-001",
    verdict,
    reasons: [],
    costUsd: null,
    forecastUsd: null,
    lines: [] as [string, string, string][],
  });

  it("is 1 on regression or error and 0 on ok and over budget", () => {
    expect(exitCode([gate("ok"), gate("regression")])).toBe(1);
    expect(exitCode([gate("error")])).toBe(1);
    expect(exitCode([gate("ok"), gate("over budget")])).toBe(0);
    expect(exitCode([gate("incomplete")])).toBe(0);
    expect(exitCode([])).toBe(0);
  });
});

describe("forecastUsd", () => {
  const PRICES: Prices = {
    llmInputPerMTok: 1,
    llmOutputPerMTok: 5,
    ocrPerPage: 0.002,
  };

  const run = (n: number): RunEntry =>
    ({
      run: n,
      ok: true,
      failureMode: "scored",
      warnings: [],
      ms: 1,
      stageMs: { ocr: 0, extraction: 0, import: 0, total: 1 },
      usage: {
        calls: 1,
        promptTokens: 1_000_000,
        completionTokens: 200_000,
        reasoningTokens: 0,
        lengthStops: 0,
        maxCompletionTokens: 0,
      },
    }) as unknown as RunEntry;
  // Two attempts; OCR runs in every attempt, so its pages are summed: 500 per attempt.
  const before = {
    runs: [run(1), run(2)],
    ocrUsage: { calls: 0, promptTokens: 0, completionTokens: 0, pages: 1000 },
  } as unknown as CaseResult;

  it("prices the attempts and compares like with like", () =>
    cases({
      "prices `attempts` attempts of LLM tokens and OCR pages": () => {
        // Per attempt: 1M in at $1 + 0.2M out at $5 + 500 pages at $0.002 = $3.
        expect(forecastUsd(before, PRICES, 1)).toBeCloseTo(3, 5);
        expect(forecastUsd(before, PRICES, 3)).toBeCloseTo(9, 5);
      },

      "compares like with like: the same usage over 3 attempts is not over budget":
        () => {
          const current = { ...before, runs: [run(1), run(2), run(3)] };
          current.ocrUsage = { ...before.ocrUsage!, pages: 1500 };
          const cost = costUsd(caseUsage(current as CaseResult), PRICES);
          expect(cost).toBeCloseTo(9, 5);
          const g = gateAgainstBaseline(
            verdict({ costUsd: cost }),
            compared(verdict()),
            forecastUsd(before, PRICES, 3),
          );
          expect(g.verdict).toBe("ok");
          expect(
            gateAgainstBaseline(
              verdict({ costUsd: cost! * 3.1 }),
              compared(verdict()),
              forecastUsd(before, PRICES, 3),
            ).verdict,
          ).toBe("over budget");
        },
    }));
});
