/**
 * Removes answer-key content from benchmark output before it goes to git or
 * MLflow. Scoring, gates and the report use the full scores in memory; only
 * the copy that leaves the process is redacted.
 *
 * Answer-key content in a score: the text, ref and value of the key rows that
 * were not matched (`missingRows`), the expected total and the diff against it
 * (the stored total plus `totalDiffPct` gives the expected total back), the
 * distractor text and numbers (`distractorsStored`), and the stored groups
 * that matched no key row (`unexpectedStored`, whose complement marks the
 * stored values that equal a key value). Each list is kept as a count.
 *
 * A verdict (and the baseline verdict a gate carries) loses
 * `attemptTotalFactors`: each factor is the stored total over the expected
 * total or its inverse, so the factor times the stored total, which stays in
 * the score, gives the expected total back. The gate reason that prints those
 * factors loses them too. `tenXAttempts` and the within-tolerance flags stay.
 */
import type { FileScore } from "@/backend/ingestion-benchmark/score";

const KEY_CONTENT = [
  "missingRows",
  "expectedTotal",
  "totalDiffPct",
  "distractorsStored",
  "unexpectedStored",
] as const;
type KeyContent = (typeof KEY_CONTENT)[number];

export type PublishedScore = Omit<FileScore, KeyContent> & {
  missingRowCount?: number;
  distractorsStoredCount?: number;
  unexpectedStoredCount?: number;
};

/** Verdict fields that give the expected total back with the stored total. */
const VERDICT_KEY_CONTENT = ["attemptTotalFactors"] as const;

/**
 * The factors of the gate's total-error reason. gate.ts builds the fragment
 * with `totalFactorsText`, and `withholdTotalFactors` removes exactly that
 * shape (a factor may read Infinity when every attempt has none), so the
 * two cannot drift apart.
 */
export const totalFactorsText = (best: number, worst: number): string =>
  `(best now ${best.toFixed(2)}x vs ${worst.toFixed(2)}x)`;

const TOTAL_FACTORS_TEXT = /\(best now [^()]*x vs [^()]*x\)/g;

/** Text (a gate reason, or a whole report.md) without the total factors. */
export const withholdTotalFactors = (text: string): string =>
  text.replace(TOTAL_FACTORS_TEXT, "(factors withheld)");

/** Case and run fields of the earlier harness (PR #3317) that held key values. */
const LEGACY_CASE_FIELDS = ["reference"];
const LEGACY_RUN_FIELDS = ["totalDiffPct"];

type Json = Record<string, unknown>;

const count = (list: unknown, earlier: unknown): number | undefined =>
  Array.isArray(list)
    ? list.length
    : typeof earlier === "number"
      ? earlier
      : undefined;

/**
 * What a run entry may keep of a precomputed pipeline's attempt: the mapped
 * counts and totals the report shows, the parent-reference rows approve
 * dropped (pipeline output) and the variant score, redacted like any score.
 * An envelope's own `benchmark` and `repair` blocks (they can carry expected
 * values) are never part of it, so a field outside this list is dropped.
 */
const PIPELINE_ATTEMPT_FIELDS = [
  "executionStatus",
  "rowsInEnvelope",
  "unknownRowRoles",
  "droppedRows",
  "rowRoles",
  "scopeBasis",
  "totalInclusion",
  "reported",
  "costUsd",
  "costSource",
  "usage",
  "lostRows",
  "sourcePdf",
  "parentRefRows",
  "parentRefOverlap",
  "variantScore",
] as const;

const onlyPipelineFields = (pipeline: Json): Json =>
  Object.fromEntries(
    Object.entries(pipeline)
      .filter(([field]) =>
        (PIPELINE_ATTEMPT_FIELDS as readonly string[]).includes(field),
      )
      .map(([field, value]) =>
        field === "variantScore" && value
          ? [field, redactScore(value as FileScore)]
          : [field, value],
      ),
  );

const without = (record: Json, fields: readonly string[]): Json =>
  Object.fromEntries(
    Object.entries(record).filter(([field]) => !fields.includes(field)),
  );

export function redactScore(score: FileScore | PublishedScore): PublishedScore {
  const s = score as Json;
  return {
    ...without(s, KEY_CONTENT),
    missingRowCount: count(s.missingRows, s.missingRowCount),
    distractorsStoredCount: count(
      s.distractorsStored,
      s.distractorsStoredCount,
    ),
    unexpectedStoredCount: count(s.unexpectedStored, s.unexpectedStoredCount),
  } as PublishedScore;
}

const publishedVerdict = (verdict: Json): Json =>
  without(verdict, VERDICT_KEY_CONTENT);

const publishedGate = (gate: Json): Json => ({
  ...gate,
  ...(Array.isArray(gate.reasons)
    ? {
        reasons: gate.reasons.map((reason) =>
          typeof reason === "string" ? withholdTotalFactors(reason) : reason,
        ),
      }
    : {}),
  ...(gate.baseline && typeof gate.baseline === "object"
    ? { baseline: publishedVerdict(gate.baseline as Json) }
    : {}),
});

/** Gates as they are published (results.json, report.md): no total factors. */
export const publishableGates = <T extends object>(gates: T[]): T[] =>
  gates.map((gate) => publishedGate(gate as Json) as T);

/**
 * Copy of a run summary (or a whole results.json, or an older one) with every
 * score redacted. Fields it does not know are kept; the input is not changed.
 */
export function publishableSummary<T extends object>(summary: T): T {
  const source = summary as Json;
  if (!Array.isArray(source.results)) return summary;
  return {
    ...source,
    ...(Array.isArray(source.verdicts)
      ? { verdicts: (source.verdicts as Json[]).map(publishedVerdict) }
      : {}),
    ...(Array.isArray(source.gates)
      ? { gates: publishableGates(source.gates as Json[]) }
      : {}),
    results: (source.results as Json[]).map((result) => ({
      ...without(result, LEGACY_CASE_FIELDS),
      ...(Array.isArray(result.runs)
        ? {
            runs: (result.runs as Json[]).map((run) => {
              const rest = without(run, LEGACY_RUN_FIELDS);
              const safe = rest.pipeline
                ? {
                    ...rest,
                    pipeline: onlyPipelineFields(rest.pipeline as Json),
                  }
                : rest;
              return run.score
                ? { ...safe, score: redactScore(run.score as FileScore) }
                : safe;
            }),
          }
        : {}),
    })),
  } as T;
}
