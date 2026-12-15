import type { CaseVerdict } from "@/backend/ingestion-benchmark/metrics";
import type {
  CaseResult,
  RunEntry,
} from "@/backend/ingestion-benchmark/report";

export const verdictOf = (partial: Partial<CaseVerdict> = {}): CaseVerdict => ({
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

export const caseResultOf = (
  runs: RunEntry[],
  partial: Partial<CaseResult> = {},
): CaseResult => ({
  id: "C-001",
  file: "a.pdf",
  kind: "pdf",
  targetYear: 2020,
  keyId: "C-001",
  ocr: { ok: true, code: null },
  productFlowFailsAtOcr: false,
  runs,
  stableTotal: true,
  block: "validated",
  eligible: true,
  totalOnly: false,
  ...partial,
});
