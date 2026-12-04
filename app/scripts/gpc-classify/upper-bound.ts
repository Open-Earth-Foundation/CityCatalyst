/**
 * Value-only upper bound for agent rows with no GPC reference (CC-1378): how
 * many key rows the standard score missed could be matched by a null-reference
 * row's value and scope alone. No model call. A coincidental value can match,
 * so this is an upper bound, never a headline score.
 *
 * Run from app/, after a benchmark run on the original rows-dir:
 *   npx tsx scripts/gpc-classify/upper-bound.ts --results <run>/results.json \
 *     --rows-dir <envelopes> --cases C-015,C-016 [--config benchmarks/pdf/config.local.json]
 *
 * Reads the run's stored values, the envelopes' null-reference rows and the
 * answer keys named by the local config. Prints per case only the mean row
 * recall (standard and upper bound, failed attempts as 0) and the number of
 * extra key rows matched: never labels, values or references.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadAnswerKeys,
  type KeyFile,
} from "@/backend/ingestion-benchmark/answer-keys";
import { PDF_PROFILE } from "@/backend/ingestion-benchmark/profiles";
import {
  scoreFile,
  type StoredValue,
} from "@/backend/ingestion-benchmark/score";
import { nullRefRows, type NullRefRow } from "./rows";

const scopeOf = (scope: string | number | null | undefined) =>
  scope === null || scope === undefined ? "" : String(scope).trim();

/**
 * Key value rows the standard score did not match whose value equals a
 * null-reference row's value within the row tolerance, and whose scope equals
 * it when both give one. Each key row and each null-reference row is used at
 * most once.
 */
export function upperBoundMatches(
  key: KeyFile,
  stored: StoredValue[],
  rows: NullRefRow[],
): number {
  const missing = [...scoreFile(key, stored, PDF_PROFILE).missingRows];
  // The scorer reports missing rows without their scope: find each key row.
  const unmatched = key.rows.filter((row) => {
    const i = missing.findIndex(
      (m) =>
        m.description === row.description &&
        m.gpc === row.gpc &&
        m.value === row.value,
    );
    if (i < 0) return false;
    missing.splice(i, 1);
    return true;
  });
  const free = rows.filter((row) => row.valueT !== null);
  let matches = 0;
  for (const keyRow of unmatched) {
    const tolerance = PDF_PROFILE.valueTolerance(key, keyRow.value ?? 0);
    const i = free.findIndex(
      (row) =>
        Math.abs((row.valueT ?? 0) - (keyRow.value ?? 0)) <= tolerance &&
        (scopeOf(row.scope) === "" ||
          scopeOf(keyRow.scope) === "" ||
          scopeOf(row.scope) === scopeOf(keyRow.scope)),
    );
    if (i < 0) continue;
    free.splice(i, 1);
    matches += 1;
  }
  return matches;
}

type RunsFile = {
  results: {
    id: string;
    runs: { run: number; stored?: StoredValue[] }[];
  }[];
};

function arg(argv: string[], name: string, fallback?: string): string {
  const i = argv.indexOf(name);
  const value = i >= 0 ? argv[i + 1] : fallback;
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

function main() {
  const argv = process.argv.slice(2);
  const results = JSON.parse(
    fs.readFileSync(path.resolve(arg(argv, "--results")), "utf8"),
  ) as RunsFile;
  const rowsDir = path.resolve(arg(argv, "--rows-dir"));
  const cases = arg(argv, "--cases")
    .split(",")
    .map((c) => c.trim());
  const config = JSON.parse(
    fs.readFileSync(
      path.resolve(arg(argv, "--config", "benchmarks/pdf/config.local.json")),
      "utf8",
    ),
  ) as { answerKeys: string };
  const keys = loadAnswerKeys(config.answerKeys);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(rowsDir, "manifest.json"), "utf8"),
  ) as { entries: { case_id: string; attempt: number; file: string }[] };

  for (const caseId of cases) {
    const key = keys[caseId];
    const result = results.results.find((r) => r.id === caseId);
    if (!key || !result) {
      console.log(`${caseId}: no key or no result`);
      continue;
    }
    const recalls: { standard: number; upper: number; extra: number }[] = [];
    for (const entry of manifest.entries.filter((e) => e.case_id === caseId)) {
      const run = result.runs.find((r) => r.run === entry.attempt);
      if (!run?.stored) {
        recalls.push({ standard: 0, upper: 0, extra: 0 });
        continue;
      }
      const score = scoreFile(key, run.stored, PDF_PROFILE);
      if (score.rowRecall === null || score.keyValueRows === 0) continue;
      const envelope = JSON.parse(
        fs.readFileSync(path.join(rowsDir, entry.file), "utf8"),
      );
      const extra = upperBoundMatches(key, run.stored, nullRefRows(envelope));
      recalls.push({
        standard: score.matchedRows / score.keyValueRows,
        upper: (score.matchedRows + extra) / score.keyValueRows,
        extra,
      });
    }
    if (recalls.length === 0) {
      console.log(`${caseId}: not scored on rows`);
      continue;
    }
    const mean = (pick: (r: (typeof recalls)[number]) => number) =>
      recalls.reduce((sum, r) => sum + pick(r), 0) / recalls.length;
    console.log(
      `${caseId}: ${recalls.length} attempts, recall ${(100 * mean((r) => r.standard)).toFixed(1)}%, upper bound ${(100 * mean((r) => r.upper)).toFixed(1)}%, extra key rows ${recalls.reduce((s, r) => s + r.extra, 0)}`,
    );
  }
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
