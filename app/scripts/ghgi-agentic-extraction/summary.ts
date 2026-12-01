/**
 * Score summary of a precomputed-pipeline benchmark run (CC-1370) that carries
 * no answer-key or row content. The held-out cases may only be read as scores,
 * so this is the one place numbers are read from their `results.json`.
 *
 * Every output field is built from a named source field (an allow-list): no
 * source object is spread or copied, and the only free-text keys that pass
 * through are import issue codes that match ISSUE_CODE. Cost and wall time
 * come from the runner's ledger (`jobs.json`); the pipeline's envelopes carry
 * no cost. Token counts come from the pipeline usage in `results.json`.
 *
 * Usage: npx tsx scripts/ghgi-agentic-extraction/summary.ts
 *          --results <results.json> --ledger <jobs.json> [--json]
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  blockSummaries,
  type CaseVerdict,
} from "@/backend/ingestion-benchmark/metrics";
import type {
  CaseResult,
  RunEntry,
  RunSummary,
} from "@/backend/ingestion-benchmark/report";
import type { FileScore } from "@/backend/ingestion-benchmark/score";
import type { LedgerEntry } from "./run";

/** The cases the report treats apart from the rest of the held-out set. */
const APART_IDS = ["C-028", "C-031"];

/** Issue codes are lower-case words joined by dashes; a row label never matches. */
const ISSUE_CODE = /^[a-z0-9-]+$/;
/** The two mismatch counters the benchmark writes beside the issue codes (report.ts "Pipeline notes"). */
const MISMATCH_KEYS = ["notSkipped", "unexplained"];

/** The benchmark's FailureMode values; anything else is shown as "unknown". */
const FAILURE_MODES = [
  "scored",
  "ocr_error",
  "extraction_error",
  "truncated",
  "zero_rows",
  "needs_review",
  "approve_error",
  "readback_error",
  "setup_error",
];

/** A message safe to print: it names at most a case id, never file content. */
export class NoVerdictsError extends Error {
  constructor(caseId?: string) {
    super(
      caseId === undefined
        ? "results.json has no verdicts"
        : `results.json has no verdict for ${caseId}`,
    );
  }
}

export type AttemptSummary = {
  attempt: number;
  failureMode: string;
  /** Row recall, a failed attempt as 0; null when the case is scored on the total only. */
  recall: number | null;
  precision: number | null;
  valueAcc: number | null;
  totalWithinTolerance: boolean | null;
  /**
   * Row recall of the "parent refs" variant score, a failed attempt as 0;
   * null when the attempt has no variant score.
   */
  variantRecall: number | null;
  /** Rows lost in approve, by import issue code, plus the notSkipped and unexplained counters. */
  lostByIssueCode: Record<string, number>;
  /** Counts the redacted score publishes; never the rows themselves. */
  missingRowCount: number | null;
  unexpectedCount: number | null;
  distractorCount: number | null;
  costUsd: number | null;
  wallSeconds: number | null;
};

export type CaseSummary = {
  caseId: string;
  attempts: AttemptSummary[];
  /** The case has value rows to score (a recall), not only a total. */
  rowCase: boolean;
  /** The benchmark's own flag: counts toward its headline recall. */
  eligible: boolean | null;
  meanRecall: number | null;
  meanPrecision: number | null;
  meanValueAcc: number | null;
  recallMin: number | null;
  recallMax: number | null;
  /** Null for a case without row recall, or when a scored attempt has no variant score. */
  variantRecall: number | null;
  /** From the stored verdict; null when the case has no expected total. */
  totalWithinToleranceAll: boolean | null;
  /** Attempts whose total is 10x or more off, from the stored verdict. */
  tenXAttempts: number;
  meanCostUsd: number | null;
  meanWallSeconds: number | null;
};

export type Measures = {
  cases: number;
  /** Cases with a row recall: the set of "Mean recall, row cases". */
  rowCases: number;
  meanRecall: number | null;
  /** The benchmark's headline: mean recall over eligible row cases. */
  headlineRecall: number | null;
  eligibleCases: number;
  meanPrecision: number | null;
  meanValueAcc: number | null;
  /** Mean over the row cases that have a variant figure. */
  meanVariantRecall: number | null;
  variantCases: number;
  casesWithinTolerance: number;
  /** Cases with an expected total, the denominator of casesWithinTolerance. */
  casesWithTotal: number;
  tenXAttempts: number;
  failedAttempts: number;
  meanCostUsd: number | null;
  meanWallSeconds: number | null;
};

export type Summary = {
  cases: CaseSummary[];
  overall: Measures;
  apart: { apart: Measures; rest: Measures };
  failedAttempts: { caseId: string; attempt: number; failureMode: string }[];
  lostByIssueCode: Record<string, number>;
  /** Null where no attempt has usage in results.json. */
  tokens: {
    input: number | null;
    cached: number | null;
    output: number | null;
  };
  tokenAttempts: { withUsage: number; total: number };
  costUsd: number | null;
};

/** The fields of a stored `CaseVerdict` this summary reads; see the report. */
type Verdict = {
  eligible: boolean | null;
  totalWithinToleranceAll: boolean | null;
  tenXAttempts: number;
  recallFailedAsZero: number | null;
  attemptRecalls: (number | null)[];
  rowPrecision: number | null;
  valueAccuracy: number | null;
};

const mean = (values: (number | null | undefined)[]): number | null => {
  const present = values.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  return present.length
    ? present.reduce((a, b) => a + b, 0) / present.length
    : null;
};

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;

/** A count a score publishes, or the length of the list an unredacted score has. */
const countOf = (count: unknown, list: unknown): number | null =>
  num(count) ?? (Array.isArray(list) ? list.length : null);

const lostCodes = (lostRows: Record<string, number> | undefined) => {
  const out: Record<string, number> = {};
  for (const [code, rows] of Object.entries(lostRows ?? {})) {
    const n = num(rows);
    if ((ISSUE_CODE.test(code) || MISMATCH_KEYS.includes(code)) && n !== null)
      out[code] = n;
  }
  return out;
};

const wallSeconds = (entry: LedgerEntry | undefined): number | null => {
  if (!entry?.submittedAt || !entry.finishedAt) return null;
  const ms = Date.parse(entry.finishedAt) - Date.parse(entry.submittedAt);
  return Number.isFinite(ms) ? ms / 1000 : null;
};

/**
 * The verdict the benchmark stored with the run, field by field. The redacted
 * scores cannot reproduce the total checks (the expected total is gone), so
 * these come from the verdict computed with the full scores.
 */
function pickVerdict(raw: Record<string, unknown>): Verdict {
  return {
    eligible: bool(raw.eligible),
    totalWithinToleranceAll: bool(raw.totalWithinToleranceAll),
    tenXAttempts: num(raw.tenXAttempts) ?? 0,
    recallFailedAsZero: num(raw.recallFailedAsZero),
    attemptRecalls: Array.isArray(raw.attemptRecalls)
      ? (raw.attemptRecalls as unknown[]).map(num)
      : [],
    rowPrecision: num(raw.rowPrecision),
    valueAccuracy: num(raw.valueAccuracy),
  };
}

function summarizeCase(
  result: CaseResult,
  verdict: Verdict,
  ledger: LedgerEntry[],
): CaseSummary {
  // A case has row recall exactly when its key has value rows (metrics.ts).
  const rowCase = verdict.recallFailedAsZero !== null;
  // Like the benchmark: a scored attempt without a variant score leaves the
  // variant unknown; a variant score without row recall counts 0.
  const variantOf = (run: RunEntry): number | null =>
    run.failureMode !== "scored"
      ? 0
      : run.pipeline?.variantScore
        ? (num(run.pipeline.variantScore.rowRecall) ?? 0)
        : null;

  const attempts = result.runs.map((run, i): AttemptSummary => {
    const entry = ledger.find(
      (e) => e.caseId === result.id && e.attempt === run.run,
    );
    const s = run.score as
      | (Partial<FileScore> & {
          missingRowCount?: number;
          unexpectedStoredCount?: number;
          distractorsStoredCount?: number;
        })
      | null
      | undefined;
    return {
      attempt: run.run,
      failureMode: FAILURE_MODES.includes(run.failureMode)
        ? run.failureMode
        : "unknown",
      recall: verdict.attemptRecalls[i] ?? null,
      precision: run.ok ? num(s?.rowPrecision) : null,
      valueAcc: run.ok ? num(s?.valueAccuracy) : null,
      totalWithinTolerance: bool(s?.totalWithinTolerance),
      variantRecall: rowCase ? variantOf(run) : null,
      lostByIssueCode: lostCodes(run.pipeline?.lostRows),
      missingRowCount: countOf(s?.missingRowCount, s?.missingRows),
      unexpectedCount: countOf(s?.unexpectedStoredCount, s?.unexpectedStored),
      distractorCount: countOf(s?.distractorsStoredCount, s?.distractorsStored),
      costUsd: num(entry?.costUsd),
      wallSeconds: wallSeconds(entry),
    };
  });

  const recalls = verdict.attemptRecalls.filter((r): r is number => r !== null);
  const variants = attempts.map((a) => a.variantRecall);
  return {
    caseId: result.id,
    attempts,
    rowCase,
    eligible: verdict.eligible,
    meanRecall: verdict.recallFailedAsZero,
    meanPrecision: verdict.rowPrecision,
    meanValueAcc: verdict.valueAccuracy,
    recallMin: recalls.length ? Math.min(...recalls) : null,
    recallMax: recalls.length ? Math.max(...recalls) : null,
    variantRecall:
      rowCase && variants.length && variants.every((v) => v !== null)
        ? mean(variants)
        : null,
    totalWithinToleranceAll: verdict.totalWithinToleranceAll,
    tenXAttempts: verdict.tenXAttempts,
    meanCostUsd: mean(attempts.map((a) => a.costUsd)),
    meanWallSeconds: mean(attempts.map((a) => a.wallSeconds)),
  };
}

/** Macro mean over cases: every case counts once, whatever its attempts. */
function measuresOf(cases: CaseSummary[]): Measures {
  const rowCases = cases.filter((c) => c.rowCase);
  const withTotal = cases.filter((c) => c.totalWithinToleranceAll !== null);
  // The benchmark's own headline rule (blockSummaries): mean recall over the
  // eligible row cases. Called, not copied: only the case figures are given.
  const headline = blockSummaries(
    rowCases
      .filter((c) => c.eligible !== null)
      .map(
        (c) =>
          ({
            block: "held-out",
            eligible: c.eligible,
            recallFailedAsZero: c.meanRecall,
            recallScoredOnly: null,
            textTables: true,
            totalWithinToleranceAll: null,
            attempts: 0,
            attemptsPassed: 0,
            tenXAttempts: 0,
            wrongTotalAttempts: 0,
            warnedWrongTotalAttempts: 0,
          }) as unknown as CaseVerdict,
      ),
    { validated: 0, "held-out": 0, dev: 0 },
  )[0];
  const variantCases = rowCases.filter((c) => c.variantRecall !== null);
  return {
    cases: cases.length,
    rowCases: rowCases.length,
    meanRecall: mean(rowCases.map((c) => c.meanRecall)),
    headlineRecall: headline?.headlineRecall ?? null,
    eligibleCases: headline?.headlineRecallCases ?? 0,
    meanPrecision: mean(cases.map((c) => c.meanPrecision)),
    meanValueAcc: mean(cases.map((c) => c.meanValueAcc)),
    meanVariantRecall: mean(variantCases.map((c) => c.variantRecall)),
    variantCases: variantCases.length,
    casesWithinTolerance: withTotal.filter((c) => c.totalWithinToleranceAll)
      .length,
    casesWithTotal: withTotal.length,
    tenXAttempts: cases.reduce((sum, c) => sum + c.tenXAttempts, 0),
    failedAttempts: cases.reduce(
      (sum, c) =>
        sum + c.attempts.filter((a) => a.failureMode !== "scored").length,
      0,
    ),
    meanCostUsd: mean(cases.map((c) => c.meanCostUsd)),
    meanWallSeconds: mean(cases.map((c) => c.meanWallSeconds)),
  };
}

export function summarize(
  resultsPath: string,
  ledgerPath: string,
  apartIds: string[] = APART_IDS,
): Summary {
  const run = JSON.parse(readFileSync(resultsPath, "utf8")) as RunSummary & {
    verdicts?: unknown;
  };
  if (!Array.isArray(run.verdicts)) throw new NoVerdictsError();
  const verdicts = new Map(
    (run.verdicts as Record<string, unknown>[]).map((v) => [v.id, v]),
  );
  const ledger = (
    JSON.parse(readFileSync(ledgerPath, "utf8")) as { entries: LedgerEntry[] }
  ).entries;
  // A case without a verdict would count as a case with no recall and no
  // total and change n, the 10x count and "x of y" silently: refuse instead.
  const cases = run.results.map((result) => {
    const verdict = verdicts.get(result.id);
    if (!verdict) throw new NoVerdictsError(result.id);
    return summarizeCase(result, pickVerdict(verdict), ledger);
  });

  const lostByIssueCode: Record<string, number> = {};
  for (const c of cases)
    for (const a of c.attempts)
      for (const [code, rows] of Object.entries(a.lostByIssueCode))
        lostByIssueCode[code] = (lostByIssueCode[code] ?? 0) + rows;

  const usage = run.results.flatMap((r) =>
    r.runs.map((x) => x.pipeline?.usage ?? {}),
  );
  const withUsage = usage.filter((u) => num(u.input_tokens) !== null);
  const sumUsage = (field: string) =>
    withUsage.length
      ? withUsage.reduce((sum, u) => sum + (num(u[field]) ?? 0), 0)
      : null;
  const costs = ledger.map((e) => num(e.costUsd));

  return {
    cases,
    overall: measuresOf(cases),
    apart: {
      apart: measuresOf(cases.filter((c) => apartIds.includes(c.caseId))),
      rest: measuresOf(cases.filter((c) => !apartIds.includes(c.caseId))),
    },
    failedAttempts: cases.flatMap((c) =>
      c.attempts
        .filter((a) => a.failureMode !== "scored")
        .map((a) => ({
          caseId: c.caseId,
          attempt: a.attempt,
          failureMode: a.failureMode,
        })),
    ),
    lostByIssueCode,
    tokens: {
      input: sumUsage("input_tokens"),
      cached: sumUsage("input_tokens_details.cached_tokens"),
      output: sumUsage("output_tokens"),
    },
    tokenAttempts: { withUsage: withUsage.length, total: usage.length },
    costUsd: costs.some((c) => c !== null)
      ? costs.reduce<number>((sum, c) => sum + (c ?? 0), 0)
      : null,
  };
}

const pct = (v: number | null) =>
  v === null ? "n/a" : `${Math.round(v * 100)}%`;
const usd = (v: number | null) => (v === null ? "n/a" : `US$ ${v.toFixed(2)}`);
const minutes = (s: number | null) =>
  s === null ? "n/a" : `${(s / 60).toFixed(1)} min`;
const yesNo = (v: boolean | null) => (v === null ? "n/a" : v ? "yes" : "no");
const tokenText = (v: number | null) =>
  v === null ? "n/a" : v.toLocaleString("en-US");

const table = (header: string[], rows: string[][]) =>
  [
    `| ${header.join(" | ")} |`,
    `|${header.map(() => " --- ").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");

export function renderMarkdown(summary: Summary): string {
  const measuresRow = (label: string, m: Measures) => [
    label,
    String(m.cases),
    `${pct(m.meanRecall)} (n = ${m.rowCases})`,
    m.eligibleCases
      ? `${pct(m.headlineRecall)} (n = ${m.eligibleCases})`
      : "n/a (0 eligible cases)",
    pct(m.meanPrecision),
    pct(m.meanValueAcc),
    `${pct(m.meanVariantRecall)} (${m.variantCases} of ${m.rowCases} cases)`,
    `${m.casesWithinTolerance} of ${m.casesWithTotal}`,
    String(m.tenXAttempts),
    String(m.failedAttempts),
    usd(m.meanCostUsd),
    minutes(m.meanWallSeconds),
  ];
  const overall = table(
    [
      "Set",
      "Cases",
      "Mean recall, row cases (failed attempts as 0)",
      "Benchmark headline recall (eligible cases only)",
      "Mean precision",
      "Value accuracy",
      "Parent-refs variant recall (upper bound)",
      "Totals within tolerance",
      "10x attempts",
      "Failed attempts",
      "Mean cost per document",
      "Mean time per document",
    ],
    [
      measuresRow("All cases", summary.overall),
      measuresRow(
        "Fully held-out (without the apart cases)",
        summary.apart.rest,
      ),
      measuresRow("Apart cases", summary.apart.apart),
    ],
  );
  const rule =
    "Recall is the macro mean over row cases (cases with value rows to score), failed attempts counted as 0, with no eligibility filter; precision and value accuracy are means over scored attempts. The benchmark headline averages only the cases it marks eligible. The variant recall also scores unsplit subsector rows approve dropped, so it is an upper bound.";

  const perCase = table(
    [
      "Case",
      "Mean recall (failed as 0)",
      "Mean precision",
      "Value accuracy",
      "Total within tolerance (all attempts)",
      "Variant recall",
      "Attempt recall range",
      "Mean cost",
      "Mean time",
    ],
    summary.cases.map((c) => [
      c.caseId,
      pct(c.meanRecall),
      pct(c.meanPrecision),
      pct(c.meanValueAcc),
      yesNo(c.totalWithinToleranceAll),
      pct(c.variantRecall),
      `${pct(c.recallMin)}–${pct(c.recallMax)}`,
      usd(c.meanCostUsd),
      minutes(c.meanWallSeconds),
    ]),
  );

  const failed = summary.failedAttempts.length
    ? summary.failedAttempts
        .map((f) => `- ${f.caseId}, attempt ${f.attempt}: ${f.failureMode}`)
        .join("\n")
    : "None.";

  const lostCodes = Object.entries(summary.lostByIssueCode).sort(
    (a, b) => b[1] - a[1],
  );
  const lost = lostCodes.length
    ? [
        table(
          ["Issue code or counter", "Rows"],
          lostCodes.map(([code, rows]) => [
            MISMATCH_KEYS.includes(code)
              ? `\`${code}\` (mismatch counter)`
              : code,
            String(rows),
          ]),
        ),
        "Rows lost are the rows approve skipped, by import issue code; `unexplained` and `notSkipped` mark a mismatch between the rows approve skipped and the issues it reported.",
      ].join("\n\n")
    : "No rows lost in approve.";

  const { input, cached, output } = summary.tokens;
  const { withUsage, total } = summary.tokenAttempts;
  return [
    "## Overall",
    overall,
    rule,
    "## Per case",
    perCase,
    "## Failed attempts",
    failed,
    "## Rows lost in approve, by issue code",
    lost,
    `Tokens (pipeline usage in results.json, ${withUsage} of ${total} attempts had usage): input ${tokenText(input)} (cached ${tokenText(cached)}), output ${tokenText(output)}. Cost ${usd(summary.costUsd)} (ledger).`,
    "",
  ].join("\n\n");
}

/** One-line message for any failure: never a file's content. */
function main(argv: string[]): number {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const results = arg("--results");
  const ledger = arg("--ledger");
  if (!results || !ledger) {
    console.error(
      "usage: summary.ts --results <results.json> --ledger <jobs.json> [--json]",
    );
    return 2;
  }
  for (const file of [results, ledger])
    if (!existsSync(file)) {
      console.error(`File not found: ${file}`);
      return 2;
    }
  let summary: Summary;
  try {
    summary = summarize(results, ledger);
  } catch (error) {
    // Only this fixed message is printed; anything else could echo file content.
    console.error(
      error instanceof NoVerdictsError
        ? error.message
        : "Could not read the results or the ledger.",
    );
    return 2;
  }
  console.log(
    argv.includes("--json")
      ? JSON.stringify(summary, null, 2)
      : renderMarkdown(summary),
  );
  return 0;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  process.exitCode = main(process.argv.slice(2));
}
