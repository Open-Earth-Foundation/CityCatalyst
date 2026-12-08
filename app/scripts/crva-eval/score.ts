import { createHash } from "node:crypto";
import {
  CRVA_FIELD_IDS,
  type CrvaDraftBundle,
  type CrvaDraftValue,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import {
  ADAPTER_TO_GOLD_FIELD,
  MISSING_JUDGE_VALUE,
  goldFieldId,
  type GoldRow,
  type GoldWorkbook,
  type Judgment,
  type ScoredRow,
  type Verdict,
} from "./types";
import type { RunStats } from "./run-adapter";
import { hasUsableJudgeVerdict } from "./judge";

export const SCORE_INPUT_FILE = "score-input.sha256";

/** Identifies the bundle and participation that a saved score describes. */
export function scoreInputFingerprint(
  bundle: CrvaDraftBundle | null,
  stats: RunStats,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ bundle, extractionJobs: stats.extractionJobs }))
    .digest("hex");
}

type Source = CrvaDraftValue["source"];

// Gold ids count as v0 too, so aliased rows (A2.4) are scored as v0.
const V0_FIELDS = new Set([
  ...CRVA_FIELD_IDS,
  ...Object.values(ADAPTER_TO_GOLD_FIELD),
]);

/** A figure row is only worth a human look when the gold itself describes a figure. */
const FIGURE_WORDS =
  /\b(?:figuras?|fig|mapas?|gr[aá]ficos?|figures?|maps?|charts?)\b/i;

/** Eval note of a value the judge never covered. */
export const NOT_JUDGED = "not judged";

/** Detects an unjudged value in both current and historical score files. */
export function isUnjudgedRow(row: ScoredRow): boolean {
  return (
    row.kind === "extra" &&
    (row.notes === NOT_JUDGED ||
      row.notes.startsWith(`${NOT_JUDGED}; adapter field `) ||
      row.reason === MISSING_JUDGE_VALUE)
  );
}

/** Eval note of a value the gold missed. */
export const GOLD_GAP = "GOLD GAP";

/** Best first; a better verdict wins when several values hit one gold row. */
const VERDICT_RANK: Verdict[] = [
  "Correct",
  "Normalisation",
  "Partial",
  "Unsupported inference",
  "Wrong content",
  "Hallucination",
];

function rank(verdict: Verdict | null): number {
  const i = verdict === null ? -1 : VERDICT_RANK.indexOf(verdict);
  return i === -1 ? VERDICT_RANK.length : i;
}

export function formatModelValue(value: CrvaDraftValue): string {
  const v: unknown = value.value;
  if (typeof v === "string") return v;
  return Object.values(v as Record<string, unknown>)
    .filter((part) => part !== null && part !== undefined)
    .map((part) => (Array.isArray(part) ? part.join(", ") : String(part)))
    .join(" — ");
}

export function formatEvidence(source: Source): string {
  return `p. ${source.page} — "${source.quote}"`;
}

/** The page a scored row's model value cites, read back from formatEvidence. */
export function citedPage(row: ScoredRow): number | null {
  const match = /^p\. (\d+) — /.exec(row.modelEvidence);
  return match ? Number(match[1]) : null;
}

/** Names the adapter's own field id on rows filed under an aliased gold id. */
function withAdapterField(notes: string, adapterFieldId: string): string {
  if (goldFieldId(adapterFieldId) === adapterFieldId) return notes;
  return [notes, `adapter field ${adapterFieldId}`].filter(Boolean).join("; ");
}

/** Judgments cached before partial reasons and causes existed lack both; they stay undefined so the report can say "not recorded". */
function explanationOf(judgment: Judgment) {
  return {
    partialReason: judgment.partialReason,
    cause: judgment.cause,
  };
}

const NO_EXPLANATION = { partialReason: null, cause: null };

/** Rows scored by rule or not judged: the judge said nothing about them. */
const NO_JUDGMENT = { ...NO_EXPLANATION, judgeVerdict: null };

function goldOf(row: GoldRow | undefined) {
  return {
    goldValue: row?.goldValue ?? "",
    goldEvidence: row?.evidence ?? "",
    goldPages: row ? [...row.pages] : [],
  };
}

interface Match {
  value: CrvaDraftValue;
  judgment: Judgment;
  index: number;
}

interface Ordered {
  index: number;
  row: ScoredRow;
}

function sortOrdered(items: Ordered[]): ScoredRow[] {
  return items
    .sort(
      (a, b) => a.row.fieldId.localeCompare(b.row.fieldId) || a.index - b.index,
    )
    .map((item) => item.row);
}

export function scoreRun(input: {
  gold: GoldWorkbook;
  bundle: CrvaDraftBundle;
  judgments: Record<string, Judgment[]>;
}): ScoredRow[] {
  const { gold, bundle, judgments } = input;
  const trapPages = new Set<number>();
  // Entries for "all" pages would flag every row, so they are ignored here.
  for (const trap of gold.traps) {
    if (trap.pages !== "all") trap.pages.forEach((p) => trapPages.add(p));
  }
  const figurePages = new Set(
    bundle.figures.filter((f) => f.caption?.trim()).map((f) => f.page),
  );
  const goldRows = [...gold.rows].sort((a, b) => a.rowNumber - b.rowNumber);

  // Values and gold rows are grouped under the gold field id.
  const fieldIds = new Set<string>([
    ...goldRows.map((r) => r.fieldId),
    ...bundle.values.map((v) => goldFieldId(v.fieldId)),
  ]);

  const goldScored: ScoredRow[] = [];
  // Extras and duplicates carry their value index so the output order is stable.
  const extras: Ordered[] = [];
  const duplicates: Ordered[] = [];

  for (const fieldId of fieldIds) {
    const isV0Field = V0_FIELDS.has(fieldId);
    const values = bundle.values.filter(
      (v) => goldFieldId(v.fieldId) === fieldId,
    );
    // Judgments are stored under the adapter's own field id.
    const adapterId =
      Object.keys(ADAPTER_TO_GOLD_FIELD).find(
        (k) => ADAPTER_TO_GOLD_FIELD[k] === fieldId,
      ) ?? fieldId;
    const fieldJudgments = judgments[adapterId] ?? [];
    const rows = goldRows.filter((r) => r.fieldId === fieldId);
    // N/A rows take no value; a judgment naming one becomes an extra.
    const fillable = new Map<string, GoldRow[]>();
    for (const row of rows) {
      if (row.status === "N/A") continue;
      fillable.set(row.itemKey, [...(fillable.get(row.itemKey) ?? []), row]);
    }

    const byKey = new Map<string, Match[]>();
    const seen = new Set<number>();
    for (const judgment of fieldJudgments) {
      const value = values[judgment.valueIndex];
      const key = judgment.itemKey;
      const goldStatus =
        key === null ? undefined : fillable.get(key)?.at(-1)?.status;
      // Missing or invalid judgments leave the value visible as "not judged".
      if (
        !value ||
        judgment.reason === MISSING_JUDGE_VALUE ||
        !hasUsableJudgeVerdict(judgment, goldStatus) ||
        seen.has(judgment.valueIndex)
      )
        continue;
      seen.add(judgment.valueIndex);
      if (!judgment.goldGap && key !== null && fillable.has(key)) {
        byKey.set(key, [
          ...(byKey.get(key) ?? []),
          { value, judgment, index: judgment.valueIndex },
        ]);
        continue;
      }
      extras.push({
        index: judgment.valueIndex,
        row: extraRow(fieldId, value, judgment, trapPages),
      });
    }
    // Every bundle value must reach the output, judged or not.
    values.forEach((value, index) => {
      if (seen.has(index)) return;
      extras.push({ index, row: unjudgedRow(fieldId, value, trapPages) });
    });
    const notJudged = isV0Field && seen.size < values.length;

    const filled = new Map<number, Match>();
    for (const [key, matches] of byKey) {
      matches.sort(
        (a, b) =>
          rank(a.judgment.verdict) - rank(b.judgment.verdict) ||
          a.judgment.valueIndex - b.judgment.valueIndex,
      );
      const free = fillable.get(key)!;
      matches.forEach((match, i) => {
        if (i < free.length) {
          filled.set(free[i].rowNumber, match);
          return;
        }
        const { value, judgment } = match;
        duplicates.push({
          index: match.index,
          row: {
            kind: "duplicate",
            rowNumber: null,
            fieldId,
            isV0Field,
            itemKey: key,
            goldStatus: null,
            // The row it duplicates, so a reviewer can compare both values.
            ...goldOf(free[0]),
            trap: trapPages.has(value.source.page),
            modelValue: formatModelValue(value),
            modelEvidence: formatEvidence(value.source),
            modelStatus: judgment.modelStatus,
            verdict: null,
            notes: withAdapterField(`duplicate of ${key}`, value.fieldId),
            reason: judgment.reason,
            uncertain: judgment.uncertain,
            // Published without a verdict, but calibration compares the judge's own.
            ...explanationOf(judgment),
            judgeVerdict: judgment.verdict,
          },
        });
      });
    }

    for (const row of rows) {
      const common = {
        kind: "gold" as const,
        rowNumber: row.rowNumber,
        fieldId,
        isV0Field,
        itemKey: row.itemKey,
        goldStatus: row.status,
        ...goldOf(row),
        trap: row.trapNote || row.pages.some((page) => trapPages.has(page)),
      };
      const match = filled.get(row.rowNumber);
      if (match) {
        goldScored.push({
          ...common,
          modelValue: formatModelValue(match.value),
          modelEvidence: formatEvidence(match.value.source),
          modelStatus: match.judgment.modelStatus,
          verdict: match.judgment.verdict,
          notes: match.judgment.reason,
          reason: match.judgment.reason,
          uncertain: match.judgment.uncertain,
          ...explanationOf(match.judgment),
          judgeVerdict: match.judgment.verdict,
        });
        continue;
      }
      const empty = {
        ...common,
        modelValue: "",
        modelEvidence: "",
        notes: "",
        reason: "",
        uncertain: false,
        ...NO_JUDGMENT,
      };
      if (row.status === "N/A") {
        goldScored.push({ ...empty, modelStatus: "NOT_FOUND", verdict: null });
        continue;
      }
      const unjudged = notJudged
        ? { uncertain: true, reason: "field not judged" }
        : {};
      if (row.status === "NOT_FOUND") {
        goldScored.push({
          ...empty,
          modelStatus: "NOT_FOUND",
          verdict: "Correct (NOT_FOUND)",
          ...unjudged,
        });
        continue;
      }
      // A captioned figure on the row's pages is queued for human review, but
      // only when the gold row itself points at a figure; scanned PDFs have
      // captioned figures on most pages.
      const figurePage = FIGURE_WORDS.test(`${row.evidence} ${row.goldValue}`)
        ? row.pages.find((page) => figurePages.has(page))
        : undefined;
      goldScored.push({
        ...empty,
        modelStatus: figurePage === undefined ? "NOT_FOUND" : "PARTIAL",
        verdict: "Omission",
        // A field the adapter never extracts is missed by design.
        cause: isV0Field ? null : "field_outside_v0",
        notes:
          figurePage === undefined
            ? ""
            : `figure listed on p. ${figurePage} for review`,
        ...unjudged,
      });
    }
  }

  goldScored.sort((a, b) => a.rowNumber! - b.rowNumber!);
  return [...goldScored, ...sortOrdered(extras), ...sortOrdered(duplicates)];
}

/** `fieldId` is the gold id; the value keeps the adapter's own. */
function extraRow(
  fieldId: string,
  value: CrvaDraftValue,
  judgment: Judgment,
  trapPages: Set<number>,
): ScoredRow {
  let notes = judgment.reason;
  let verdict = judgment.verdict;
  let uncertain = judgment.uncertain;
  if (judgment.goldGap) {
    notes = GOLD_GAP;
    verdict = null;
  } else if (judgment.itemKey !== null) {
    // The judge named a row that is not fillable now (the gold was edited
    // after the judgment was cached, an N/A row, or a key it made up).
    notes = `gold row "${judgment.itemKey}" not found (stale judgment?)`;
    verdict = null;
    uncertain = true;
  } else if (
    judgment.verdict === "Misattribution" &&
    judgment.misattributedTo
  ) {
    notes = `belongs in ${judgment.misattributedTo}`;
  }
  return {
    kind: "extra",
    rowNumber: null,
    fieldId,
    isV0Field: V0_FIELDS.has(fieldId),
    itemKey: "",
    goldStatus: null,
    ...goldOf(undefined),
    trap: trapPages.has(value.source.page),
    modelValue: formatModelValue(value),
    modelEvidence: formatEvidence(value.source),
    modelStatus: judgment.modelStatus,
    verdict,
    notes: withAdapterField(notes, value.fieldId),
    reason: judgment.reason,
    uncertain,
    ...(verdict === null ? NO_EXPLANATION : explanationOf(judgment)),
    judgeVerdict: judgment.verdict,
  };
}

/** A value the judge never covered: kept visible and flagged for review. */
function unjudgedRow(
  fieldId: string,
  value: CrvaDraftValue,
  trapPages: Set<number>,
): ScoredRow {
  return {
    kind: "extra",
    rowNumber: null,
    fieldId,
    isV0Field: V0_FIELDS.has(fieldId),
    itemKey: "",
    goldStatus: null,
    ...goldOf(undefined),
    trap: trapPages.has(value.source.page),
    modelValue: formatModelValue(value),
    modelEvidence: formatEvidence(value.source),
    modelStatus: "NOT_FOUND",
    verdict: null,
    notes: withAdapterField(NOT_JUDGED, value.fieldId),
    reason: "",
    uncertain: true,
    ...NO_JUDGMENT,
  };
}

const CSV_HEADER = [
  "gold_row",
  "field_id",
  "item_key",
  "model value",
  "model evidence",
  "model status",
  "verdict",
  "eval notes",
];

function csvCell(raw: string): string {
  // A leading apostrophe stops Sheets from evaluating the cell as a formula.
  const text = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The judge's reason follows the label when the label does not already say it. */
function evalNotes(row: ScoredRow): string {
  if (!row.reason || row.notes === row.reason) return row.notes;
  return row.notes ? `${row.notes} — ${row.reason}` : row.reason;
}

/**
 * Columns David pastes next to the Gold tab. Gold notes are never written, so
 * pasting cannot overwrite the annotator's `notes` column.
 */
export function sheetCsv(rows: ScoredRow[]): string {
  const lines = rows.map((row) =>
    [
      row.rowNumber === null ? "" : String(row.rowNumber),
      row.fieldId,
      row.itemKey,
      row.modelValue,
      row.modelEvidence,
      row.goldStatus === "N/A" ? "" : row.modelStatus,
      row.verdict ?? "",
      evalNotes(row),
    ]
      .map(csvCell)
      .join(","),
  );
  return [CSV_HEADER.join(","), ...lines].join("\n") + "\n";
}

const REVIEW_HEADER = [
  "gold_row",
  "field_id",
  "item_key",
  "gold status",
  "gold value",
  "gold evidence",
  "model value",
  "model evidence",
  "model status",
  "verdict",
  "partial reason",
  "cause",
  "uncertain",
  "eval notes",
];

/** Gold and model side by side, so a reviewer can check a verdict without the Sheet. */
export function reviewCsv(rows: ScoredRow[]): string {
  const lines = rows.map((row) =>
    [
      row.rowNumber === null ? "" : String(row.rowNumber),
      row.fieldId,
      row.itemKey,
      row.goldStatus ?? "",
      row.goldValue,
      row.goldEvidence,
      row.modelValue,
      row.modelEvidence,
      row.goldStatus === "N/A" ? "" : row.modelStatus,
      row.verdict ?? "",
      row.partialReason ?? "",
      row.cause ?? "",
      row.uncertain ? "yes" : "no",
      evalNotes(row),
    ]
      .map(csvCell)
      .join(","),
  );
  return [REVIEW_HEADER.join(","), ...lines].join("\n") + "\n";
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uncertain rows first, then a seeded sample of the confident verdicts. */
export function reviewSample(rows: ScoredRow[], seed: number): ScoredRow[] {
  const uncertain = rows.filter((r) => r.uncertain);
  const population = rows.filter(
    (r) => r.verdict !== null && r.verdict !== "Omission" && !r.uncertain,
  );
  const size = Math.min(
    population.length,
    Math.max(30, Math.ceil(population.length * 0.1)),
  );
  const random = mulberry32(seed);
  const order = population.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const picked = order.slice(0, size).sort((a, b) => a - b);
  return [...uncertain, ...picked.map((i) => population[i])];
}
