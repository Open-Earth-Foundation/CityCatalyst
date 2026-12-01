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
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";
import { caseVerdict } from "@/backend/ingestion-benchmark/metrics";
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

export type AttemptSummary = {
  attempt: number;
  failureMode: string | null;
  /** Row recall, a failed attempt as 0; null when the case is scored on the total only. */
  recall: number | null;
  precision: number | null;
  valueAcc: number | null;
  totalWithinTolerance: boolean | null;
  /** Row recall of the "parent refs" variant score; a failed attempt as 0. */
  variantRecall: number | null;
  /** Rows lost in approve, by import issue code. */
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
  meanRecall: number | null;
  meanPrecision: number | null;
  meanValueAcc: number | null;
  recallMin: number | null;
  recallMax: number | null;
  variantRecall: number | null;
  /** Null when the case has no expected total to compare with. */
  totalWithinToleranceAll: boolean | null;
  /** Attempts whose total is 10x or more off, by the benchmark's own flag. */
  tenXAttempts: number;
  meanCostUsd: number | null;
  meanWallSeconds: number | null;
};

export type Measures = {
  cases: number;
  meanRecall: number | null;
  meanPrecision: number | null;
  meanValueAcc: number | null;
  meanVariantRecall: number | null;
  casesWithinTolerance: number;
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
  tokens: { input: number; cached: number; output: number };
  costUsd: number | null;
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

/** A count a score publishes, or the length of the list an unredacted score has. */
const countOf = (count: unknown, list: unknown): number | null =>
  num(count) ?? (Array.isArray(list) ? list.length : null);

const lostCodes = (lostRows: Record<string, number> | undefined) => {
  const out: Record<string, number> = {};
  for (const [code, rows] of Object.entries(lostRows ?? {})) {
    const n = num(rows);
    if (ISSUE_CODE.test(code) && n !== null) out[code] = n;
  }
  return out;
};

const wallSeconds = (entry: LedgerEntry | undefined): number | null => {
  if (!entry?.submittedAt || !entry.finishedAt) return null;
  const ms = Date.parse(entry.finishedAt) - Date.parse(entry.submittedAt);
  return Number.isFinite(ms) ? ms / 1000 : null;
};

function summarizeCase(result: CaseResult, ledger: LedgerEntry[]): CaseSummary {
  // The verdict reads the key only for "has value rows"; the run's own
  // totalOnly flag says the same, so no key is loaded.
  const key = { keyValueRows: result.totalOnly ? 0 : 1 } as KeyFile;
  const verdict = caseVerdict(result, key);
  const hasRows = !result.totalOnly;
  const variantOf = (run: RunEntry): number | null =>
    run.failureMode === "scored"
      ? (run.pipeline?.variantScore?.rowRecall ?? null)
      : 0;
  const variants = result.runs.map(variantOf);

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
      failureMode: run.failureMode,
      recall: verdict.attemptRecalls?.[i] ?? null,
      precision: run.ok ? num(s?.rowPrecision) : null,
      valueAcc: run.ok ? num(s?.valueAccuracy) : null,
      totalWithinTolerance:
        typeof s?.totalWithinTolerance === "boolean"
          ? s.totalWithinTolerance
          : null,
      variantRecall: hasRows ? variantOf(run) : null,
      lostByIssueCode: lostCodes(run.pipeline?.lostRows),
      missingRowCount: countOf(s?.missingRowCount, s?.missingRows),
      unexpectedCount: countOf(s?.unexpectedStoredCount, s?.unexpectedStored),
      distractorCount: countOf(s?.distractorsStoredCount, s?.distractorsStored),
      costUsd: num(entry?.costUsd),
      wallSeconds: wallSeconds(entry),
    };
  });

  const recalls = (verdict.attemptRecalls ?? []).filter(
    (r): r is number => typeof r === "number",
  );
  return {
    caseId: result.id,
    attempts,
    meanRecall: verdict.recallFailedAsZero,
    meanPrecision: verdict.rowPrecision,
    meanValueAcc: verdict.valueAccuracy,
    recallMin: recalls.length ? Math.min(...recalls) : null,
    recallMax: recalls.length ? Math.max(...recalls) : null,
    // A scored attempt without a variant score leaves the variant unknown.
    variantRecall:
      hasRows && variants.every((v) => v !== null) ? mean(variants) : null,
    totalWithinToleranceAll: verdict.totalWithinToleranceAll,
    tenXAttempts: verdict.tenXAttempts,
    meanCostUsd: mean(attempts.map((a) => a.costUsd)),
    meanWallSeconds: mean(attempts.map((a) => a.wallSeconds)),
  };
}

/** Macro mean over cases: every case counts once, whatever its attempts. */
function measuresOf(cases: CaseSummary[]): Measures {
  return {
    cases: cases.length,
    meanRecall: mean(cases.map((c) => c.meanRecall)),
    meanPrecision: mean(cases.map((c) => c.meanPrecision)),
    meanValueAcc: mean(cases.map((c) => c.meanValueAcc)),
    meanVariantRecall: mean(cases.map((c) => c.variantRecall)),
    casesWithinTolerance: cases.filter((c) => c.totalWithinToleranceAll).length,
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
  const run = JSON.parse(readFileSync(resultsPath, "utf8")) as RunSummary;
  const ledger = (
    JSON.parse(readFileSync(ledgerPath, "utf8")) as { entries: LedgerEntry[] }
  ).entries;
  const cases = run.results.map((result) => summarizeCase(result, ledger));

  const lostByIssueCode: Record<string, number> = {};
  for (const c of cases)
    for (const a of c.attempts)
      for (const [code, rows] of Object.entries(a.lostByIssueCode))
        lostByIssueCode[code] = (lostByIssueCode[code] ?? 0) + rows;

  const usage = run.results.flatMap((r) =>
    r.runs.map((x) => x.pipeline?.usage ?? {}),
  );
  const sumUsage = (field: string) =>
    usage.reduce((sum, u) => sum + (num(u[field]) ?? 0), 0);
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
          failureMode: a.failureMode ?? "unknown",
        })),
    ),
    lostByIssueCode,
    tokens: {
      input: sumUsage("input_tokens"),
      cached: sumUsage("input_tokens_details.cached_tokens"),
      output: sumUsage("output_tokens"),
    },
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
    pct(m.meanRecall),
    pct(m.meanPrecision),
    pct(m.meanValueAcc),
    pct(m.meanVariantRecall),
    `${m.casesWithinTolerance}/${m.cases}`,
    String(m.tenXAttempts),
    String(m.failedAttempts),
    usd(m.meanCostUsd),
    minutes(m.meanWallSeconds),
  ];
  const overall = table(
    [
      "Set",
      "Cases",
      "Mean recall",
      "Mean precision",
      "Value accuracy",
      "Variant recall",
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

  const perCase = table(
    [
      "Case",
      "Mean recall",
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
    ? table(
        ["Issue code", "Rows lost in approve"],
        lostCodes.map(([code, rows]) => [code, String(rows)]),
      )
    : "No rows lost in approve.";

  const { input, cached, output } = summary.tokens;
  return [
    "## Overall",
    overall,
    "## Per case",
    perCase,
    "## Failed attempts",
    failed,
    "## Rows lost in approve, by issue code",
    lost,
    `Tokens (pipeline usage in results.json): input ${input.toLocaleString("en-US")} (cached ${cached.toLocaleString("en-US")}), output ${output.toLocaleString("en-US")}. Cost ${usd(summary.costUsd)} (ledger).`,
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
  } catch {
    console.error("Could not read the results or the ledger.");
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
