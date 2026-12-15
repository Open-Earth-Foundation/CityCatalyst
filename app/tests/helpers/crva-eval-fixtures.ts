import type { RunStats } from "../../scripts/crva-eval/run-adapter";
import type { Judgment, ScoredRow } from "../../scripts/crva-eval/types";

export function scoredRow(partial: Partial<ScoredRow>): ScoredRow {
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
    modelValue: "",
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

export function runStats(
  run: number,
  partial: Partial<RunStats> = {},
): RunStats {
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

export function judgment(overrides: Record<string, unknown>): Judgment {
  return {
    valueIndex: 0,
    itemKey: "Balay (1961)",
    verdict: "Correct",
    modelStatus: "FOUND",
    reason: "Same reference.",
    uncertain: false,
    goldGap: false,
    misattributedTo: null,
    partialReason: null,
    cause: null,
    ...overrides,
  } as Judgment;
}
