/**
 * Wave 3 item 9: combines the converted v0 values of several runs of one report,
 * per field, by majority vote or union, and writes one harness run file that
 * scripts/crva-eval/score-run.ts scores unchanged. Offline: no agent calls.
 *
 *   npx tsx scripts/crva-agentic-extraction/combine.ts --mode vote|union [--min <votes>] \
 *     --out <dir>/run-<n>.json <run-a.json> <run-b.json> [<run-c.json>...]
 *
 * Matching: a field's key (A1.2a name and year; name; hazard × group or sector;
 * factor; title; or the text itself), word tokens without accents, stopwords
 * and plural "s". Two values match when key overlap (Jaccard) is at least 0.6, or
 * at least 0.4 with whole-value overlap at least 0.5. A1.2a also needs the same
 * year. For C1, hazard and group or sector must each match on their own: the
 * hazard at 0.6; the group or sector at 0.6 or when one side's words are all in
 * the other ("Salud" and "Salud pública").
 * A cluster keeps the value with the longest quote.
 */
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  CRVA_FIELD_IDS,
  type CrvaDraftBundle,
  type CrvaDraftValue,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import type { RunStats } from "../crva-eval/run-adapter";

const KEY_MATCH = 0.6;
const KEY_NEAR = 0.4;
const VALUE_MATCH = 0.5;

const STOPWORDS = new Set(
  "de del la las el los y e en a al con por para un una o the of and in on to for".split(
    " ",
  ),
);

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function tokens(text: string): Set<string> {
  return new Set(
    fold(text)
      .split(" ")
      .filter((t) => t && !STOPWORDS.has(t))
      .map((t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t)),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function isSubset(a: Set<string>, b: Set<string>): boolean {
  for (const t of a) if (!b.has(t)) return false;
  return true;
}

type Parts = Record<string, unknown>;
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** The normalised identifying text of a value. */
export function valueKey(value: CrvaDraftValue): string {
  const v = value.value as unknown;
  if (typeof v === "string") return fold(v);
  const p = (v ?? {}) as Parts;
  switch (value.fieldId) {
    case "C1.1a":
      return fold(`${str(p.hazard)} ${str(p.group)}`);
    case "C1.2a":
      return fold(`${str(p.hazard)} ${str(p.sector)}`);
    case "D1.1a":
    case "D1.2a":
      return fold(str(p.factor));
    case "E1.1a":
      return fold(str(p.title));
    default:
      return fold(str(p.name));
  }
}

function wholeText(value: CrvaDraftValue): string {
  const v = value.value as unknown;
  if (typeof v === "string") return v;
  return Object.values((v ?? {}) as Parts)
    .flat()
    .filter((x) => typeof x === "string")
    .join(" ");
}

/** Whether two values of different runs state the same item. */
export function sameValue(a: CrvaDraftValue, b: CrvaDraftValue): boolean {
  if (a.fieldId !== b.fieldId) return false;
  if (a.fieldId === "C1.1a" || a.fieldId === "C1.2a") {
    const left = a.value as Parts;
    const right = b.value as Parts;
    const affected = a.fieldId === "C1.1a" ? "group" : "sector";
    return ["hazard", affected].every((part) => {
      const x = tokens(str(left[part]));
      const y = tokens(str(right[part]));
      if (x.size === 0 || y.size === 0) return false;
      if (jaccard(x, y) >= KEY_MATCH) return true;
      // A qualifier on a hazard can name another hazard; on a group or sector
      // ("Salud" vs "Salud pública") it is the same item.
      return part === affected && (isSubset(x, y) || isSubset(y, x));
    });
  }
  if (a.fieldId === "A1.2a") {
    const year = (x: CrvaDraftValue) =>
      ((x.value as Parts | null)?.year ?? null) as unknown;
    if (year(a) !== year(b)) return false;
  }
  const key = jaccard(tokens(valueKey(a)), tokens(valueKey(b)));
  if (key >= KEY_MATCH) return true;
  return (
    key >= KEY_NEAR &&
    jaccard(tokens(wholeText(a)), tokens(wholeText(b))) >= VALUE_MATCH
  );
}

export interface Cluster {
  values: CrvaDraftValue[];
  /** Index of the run each value came from. */
  runs: number[];
}

function sameContent(a: CrvaDraftValue, b: CrvaDraftValue): boolean {
  return a.fieldId === b.fieldId && isDeepStrictEqual(a.value, b.value);
}

/** Greedy clustering: prefer exact content before fuzzy matching across runs. */
export function clusterValues(runs: CrvaDraftValue[][]): Cluster[] {
  const clusters: Cluster[] = [];
  runs.forEach((values, run) => {
    for (const value of values) {
      const eligible = clusters.filter((c) => !c.runs.includes(run));
      const target =
        eligible.find((c) => c.values.some((x) => sameContent(x, value))) ??
        eligible.find((c) => c.values.some((x) => sameValue(x, value)));
      if (target) {
        target.values.push(value);
        target.runs.push(run);
      } else {
        clusters.push({ values: [value], runs: [run] });
      }
    }
  });
  return clusters;
}

const longestQuote = (values: CrvaDraftValue[]) =>
  values.reduce((best, v) =>
    v.source.quote.length > best.source.quote.length ? v : best,
  );

/** Values with direct support from at least `min` distinct runs. */
export function voteValues(
  runs: CrvaDraftValue[][],
  min: number,
): CrvaDraftValue[] {
  const available = runs.map((values) => [...values]);
  const hasExactQuorum = (value: CrvaDraftValue) =>
    available.filter((values) =>
      values.some((other) => sameContent(value, other)),
    ).length >= min;
  const candidates = runs.flatMap((values, run) =>
    values.map((value) => ({ run, value })),
  );
  candidates.sort(
    (a, b) => b.value.source.quote.length - a.value.source.quote.length,
  );

  const accepted: CrvaDraftValue[] = [];
  for (const { run, value } of candidates) {
    const ownIndex = available[run].indexOf(value);
    if (ownIndex < 0) continue;
    const votes = available.map((values, voterRun) => {
      if (voterRun === run) return ownIndex;
      const exact = values.findIndex((other) => sameContent(value, other));
      if (exact >= 0) return exact;
      // A different candidate can use this vote to reach an exact quorum.
      return values.findIndex(
        (other) => sameValue(value, other) && !hasExactQuorum(other),
      );
    });
    if (votes.filter((index) => index >= 0).length < min) continue;
    accepted.push(value);

    // Each extracted value can support only one accepted result.
    votes.forEach((index, voterRun) => {
      if (index >= 0) available[voterRun].splice(index, 1);
    });
  }
  return accepted;
}

/** Every value once, one per cluster. */
export function unionValues(runs: CrvaDraftValue[][]): CrvaDraftValue[] {
  return clusterValues(runs).map(({ values }) => longestQuote(values));
}

/** A bundle of the combined values; dropped values are not combined. */
export function combinedBundle(
  bundles: CrvaDraftBundle[],
  values: CrvaDraftValue[],
): CrvaDraftBundle {
  const covered = new Set(values.map((v) => v.fieldId as string));
  return {
    ...bundles[0],
    values,
    uncoveredFields: CRVA_FIELD_IDS.filter((id) => !covered.has(id)),
    dropped: [],
  };
}

/** Stats of a combined run: the tokens and calls of every run it used; wall time of the slowest. */
export function combinedStats(stats: RunStats[], values: number): RunStats {
  const sum = (k: keyof RunStats) =>
    stats.reduce((t, s) => t + ((s[k] as number) ?? 0), 0);
  const completed = stats.filter((s) => s.status === "ok");
  const droppedByReason: RunStats["droppedByReason"] = {};
  for (const job of completed) {
    for (const [reason, count] of Object.entries(job.droppedByReason)) {
      droppedByReason[reason] = (droppedByReason[reason] ?? 0) + count;
    }
  }
  return {
    ...stats[0],
    minutes: Math.max(...stats.map((s) => s.minutes)),
    promptTokens: sum("promptTokens"),
    completionTokens: sum("completionTokens"),
    cachedInputTokens: sum("cachedInputTokens"),
    llmCalls: sum("llmCalls"),
    modelTurns: sum("modelTurns"),
    valuesKept: values,
    valuesKeptBeforeCombining: completed.some(
      (s) => s.extractionJobs && s.valuesKeptBeforeCombining === undefined,
    )
      ? undefined
      : completed.reduce(
          (t, s) => t + (s.valuesKeptBeforeCombining ?? s.valuesKept),
          0,
        ),
    valuesDropped: completed.reduce((t, s) => t + s.valuesDropped, 0),
    droppedByReason,
  };
}

function majorityVotes(plannedRuns: number): number {
  return Math.floor(plannedRuns / 2) + 1;
}

/**
 * Combines whole runs of one report: vote keeps values found in at least `min`
 * runs (default a majority of the planned jobs), union keeps every value once.
 * The stats sum the runs' tokens.
 */
export function combineRuns(input: {
  bundles: CrvaDraftBundle[];
  stats: RunStats[];
  mode: "vote" | "union";
  min?: number;
}): { bundle: CrvaDraftBundle; stats: RunStats; valuesPerRun: number[] } {
  const valuesPerRun = input.bundles.map((b, i) =>
    input.stats[i].status === "ok" ? b.values : [],
  );
  const completed = input.stats.filter((s) => s.status === "ok").length;
  const expected = input.stats.length;
  const min =
    input.mode === "vote" ? (input.min ?? majorityVotes(expected)) : 1;
  const values =
    input.mode === "vote"
      ? voteValues(valuesPerRun, min)
      : unionValues(valuesPerRun);
  const bundle = combinedBundle(input.bundles, values);
  const stats = combinedStats(input.stats, values.length);
  return {
    bundle,
    stats: {
      ...stats,
      status: completed >= min ? "ok" : "failed",
      error:
        completed >= min
          ? undefined
          : `Only ${completed}/${expected} extraction jobs completed; ${input.mode} needs ${min}`,
      extractionJobs: { completed, expected },
      fieldsWithValue: CRVA_FIELD_IDS.length - bundle.uncoveredFields.length,
      figures: bundle.figures.length,
    },
    valuesPerRun: valuesPerRun.map((v) => v.length),
  };
}

async function main() {
  const arg = (flag: string, fallback?: string) => {
    const i = process.argv.indexOf(flag);
    const value = i >= 0 ? process.argv[i + 1] : fallback;
    if (!value) throw new Error(`Missing ${flag}`);
    return value;
  };
  const mode = arg("--mode");
  if (mode !== "vote" && mode !== "union")
    throw new Error("--mode must be vote or union");
  const minText = process.argv.includes("--min") ? arg("--min") : undefined;
  const out = path.resolve(arg("--out"));
  const flags = new Set(["--mode", "--min", "--out"]);
  const inputs = process.argv
    .slice(2)
    .filter((a, i, all) => !flags.has(a) && !flags.has(all[i - 1] ?? ""));
  if (inputs.length < 2) throw new Error("Give at least two run files");
  const inputPaths = await Promise.all(inputs.map((file) => realpath(file)));
  if (new Set(inputPaths).size !== inputPaths.length) {
    throw new Error("Pass distinct run files");
  }
  const runs = await Promise.all(
    inputPaths.map(
      async (file) =>
        JSON.parse(await readFile(file, "utf8")) as {
          stats: RunStats;
          bundle: CrvaDraftBundle | null;
          agentic?: {
            jobId?: string | null;
            jobs?: { jobId?: string | null }[];
            inputs?: { pdfSha256?: string };
          };
        },
    ),
  );
  const min =
    minText === undefined ? majorityVotes(runs.length) : Number(minText);
  const baseBundle = runs.find((r) => r.bundle)?.bundle;
  if (!baseBundle) throw new Error("None of the run files contains a bundle");
  const pdfHashes = new Set(
    runs.map(({ agentic }) => agentic?.inputs?.pdfSha256).filter(Boolean),
  );
  const mismatchedReport = runs.some(
    ({ bundle }) =>
      bundle &&
      (bundle.file !== baseBundle.file ||
        bundle.pageCount !== baseBundle.pageCount),
  );
  if (pdfHashes.size > 1 || mismatchedReport) {
    throw new Error("All run files must describe the same report");
  }
  const seenJobs = new Set<string>();
  for (const { agentic } of runs) {
    const jobIds = new Set([
      agentic?.jobId,
      ...(agentic?.jobs ?? []).map((job) => job.jobId),
    ]);
    for (const id of jobIds) {
      if (!id) continue;
      if (seenJobs.has(id)) {
        throw new Error(`Extraction job ${id} appears in multiple run files`);
      }
      seenJobs.add(id);
    }
  }
  const { bundle, stats, valuesPerRun } = combineRuns({
    bundles: runs.map((r) => r.bundle ?? { ...baseBundle, values: [] }),
    stats: runs.map((r) => r.stats),
    mode,
    min,
  });
  const run = Number(path.basename(out).match(/run-(\d+)\.json$/)?.[1] ?? 1);
  await writeFile(
    out,
    JSON.stringify(
      {
        stats: { ...stats, run },
        warnings: [],
        bundle: stats.status === "ok" ? bundle : null,
        combined: {
          mode,
          min: mode === "vote" ? min : null,
          inputs,
          valuesPerRun,
          kept: bundle.values.length,
        },
      },
      null,
      2,
    ),
  );
  console.log(
    `${mode}: ${valuesPerRun.join(" + ")} values -> ${bundle.values.length}; wrote ${out}`,
  );
  if (stats.status === "failed") process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exitCode = 1;
  });
}
