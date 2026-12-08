/**
 * Scores one adapter run against the gold workbook.
 *
 *   npx tsx scripts/crva-eval/score-run.ts --gold <xlsx> --run <run-n.json> --city <slug> [--rejudge] [--seed 1285] [--pdf <pdf> [--max-part-mib 15]] [--out <dir name>]
 *
 * Needs JUDGE_MODEL. Refuses a gold file whose page count differs from the
 * run's. Output goes to score-run-<n>/ (or the plain directory name given by --out, e.g. score-run-1-b for a second judging) next to the run file: scored.csv,
 * scored.json, judge.jsonl, review.csv and report.md. Verdicts for unchanged
 * judge inputs are reused; --rejudge renames the log to judge.<timestamp>.jsonl.
 */
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  truncate,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import env from "@next/env";
import { getLlmChunkConcurrency, mapPool } from "@/backend/asyncPool";
import {
  CRVA_FIELD_IDS,
  type CrvaDraftBundle,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import { createLLMClient, loadLLMConfig } from "@/modules/shared/llm";
import { readGoldWorkbook } from "./gold";
import {
  hasUsableJudgeVerdict,
  JudgeCallError,
  judgeClientConfig,
  judgeField,
  prepareJudgeRequest,
} from "./judge";
import { buildReport } from "./report";
import type { RunStats } from "./run-adapter";
import { splitPdf } from "./split-pdf";
import {
  isUnjudgedRow,
  reviewCsv,
  reviewSample,
  SCORE_INPUT_FILE,
  scoreInputFingerprint,
  scoreRun,
  sheetCsv,
} from "./score";
import {
  goldFieldId,
  MISSING_JUDGE_VALUE,
  type GoldRow,
  type GoldWorkbook,
  type Judgment,
  type PartRange,
} from "./types";

/** One line of judge.jsonl: a single judge call, successful or not. */
export interface JudgeLogLine {
  fieldId: string;
  /** The judge model of this call, so a cached run reports the right one. */
  model: string;
  attempt: number;
  ok: boolean;
  inputSha256?: string;
  /** Legacy logs only. A complete request can verify an old judgment locally. */
  request?: unknown;
  response?: unknown;
  judgments?: Judgment[];
  error?: string;
}

/**
 * Judges one adapter field. The gold answer key may use another id for the
 * same requirement, so the judge sees the gold id while the values stay the
 * adapter's; the caller stores the result under the adapter id.
 */
export function judgeAdapterField(
  input: Omit<Parameters<typeof judgeField>[0], "fieldId"> & {
    adapterFieldId: string;
  },
) {
  const { adapterFieldId, ...rest } = input;
  return judgeField({ ...rest, fieldId: goldFieldId(adapterFieldId) });
}

interface JudgeLogInputs {
  bundle: Pick<CrvaDraftBundle, "values" | "figures">;
  goldRows: GoldRow[];
}

function judgeInputSha256(
  request: ReturnType<typeof prepareJudgeRequest>["request"],
): string {
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}

function hasUnusableJudgments(
  judgments: Judgment[],
  goldRows: GoldRow[],
): boolean {
  const statuses = new Map(goldRows.map((row) => [row.itemKey, row.status]));
  return judgments.some(
    (judgment) =>
      judgment.reason === MISSING_JUDGE_VALUE ||
      !hasUsableJudgeVerdict(
        judgment,
        judgment.itemKey === null ? undefined : statuses.get(judgment.itemKey),
      ),
  );
}

/** Selects only requests whose original judgment inputs can be verified. */
function matchingJudgeLines(
  lines: JudgeLogLine[],
  inputs?: JudgeLogInputs,
): JudgeLogLine[] {
  const requests = new Map<
    string,
    ReturnType<typeof prepareJudgeRequest> | null
  >();
  return lines.filter((line) => {
    if (
      !line.ok ||
      !line.judgments ||
      line.judgments.some((judgment) => judgment.reason === MISSING_JUDGE_VALUE)
    )
      return false;
    if (!inputs) return true;
    if ((!line.request && !line.inputSha256) || !line.model) return false;
    if (!requests.has(line.fieldId)) {
      const values = inputs.bundle.values.filter(
        (v) => v.fieldId === line.fieldId,
      );
      requests.set(
        line.fieldId,
        values.length === 0
          ? null
          : prepareJudgeRequest({
              model: line.model,
              fieldId: goldFieldId(line.fieldId),
              goldRows: inputs.goldRows,
              values,
              figures: inputs.bundle.figures,
            }),
      );
    }
    const prepared = requests.get(line.fieldId);
    // Preserve the recorded model when resuming. --rejudge requests a new model run.
    if (!prepared || hasUnusableJudgments(line.judgments, prepared.goldRows)) {
      return false;
    }
    const reconstructed = { ...prepared.request, model: line.model };
    return line.inputSha256 === undefined
      ? isDeepStrictEqual(line.request, reconstructed)
      : line.inputSha256 === judgeInputSha256(reconstructed);
  });
}

/** Rebuilds judgments from the last matching ok line of each field. */
export function judgmentsFromLog(
  lines: JudgeLogLine[],
  inputs?: JudgeLogInputs,
): Record<string, Judgment[]> {
  const result: Record<string, Judgment[]> = {};
  for (const line of matchingJudgeLines(lines, inputs)) {
    if (line.ok && line.judgments) result[line.fieldId] = line.judgments;
  }
  return result;
}

/** Models of the lines that produced the used judgments (last ok line per field). */
export function modelsFromLog(
  lines: JudgeLogLine[],
  inputs?: JudgeLogInputs,
): string[] {
  const last = new Map<string, string>();
  for (const line of matchingJudgeLines(lines, inputs)) {
    if (line.ok && line.judgments) {
      last.set(line.fieldId, line.model ?? "unknown");
    }
  }
  return [...new Set(last.values())];
}

function parseLogContents(text: string): {
  lines: JudgeLogLine[];
  truncatedTail: boolean;
} {
  const raw = text.split("\n").filter((line) => line.trim());
  const lines: JudgeLogLine[] = [];
  for (const [i, line] of raw.entries()) {
    try {
      lines.push(JSON.parse(line) as JudgeLogLine);
    } catch (err) {
      if (i < raw.length - 1) throw err;
      console.warn("judge.jsonl: skipping unparsable last line");
      return { lines, truncatedTail: true };
    }
  }
  return { lines, truncatedTail: false };
}

/** A half-written last line (interrupted run) is skipped; an earlier bad line is an error. */
export function parseLog(text: string): JudgeLogLine[] {
  return parseLogContents(text).lines;
}

/** The scanned copy of a PDF carries an `_escaneado` suffix; same document. */
function pdfName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.pdf$/, "")
    .replace(/_escaneado$/, "");
}

/** A gold file for another PDF would score every row wrong, so catch it early. */
export function checkGoldMatchesRun(
  gold: Pick<GoldWorkbook, "pdfFileName" | "pageCount">,
  bundle: Pick<CrvaDraftBundle, "file" | "pageCount">,
): { error?: string; warning?: string } {
  if (gold.pageCount !== bundle.pageCount) {
    return {
      error: `gold has ${gold.pageCount} pages, run has ${bundle.pageCount}: wrong gold file?`,
    };
  }
  if (pdfName(gold.pdfFileName) !== pdfName(bundle.file)) {
    return {
      warning: `gold is for "${gold.pdfFileName}", run is for "${bundle.file}"`,
    };
  }
  return {};
}

/**
 * Part pages for a run recorded before partRanges existed. The split is
 * deterministic, so it is only trusted when the PDF has the run's page count
 * and splitting gives the run's part count; otherwise nothing is recorded.
 */
export async function recoverPartRanges(input: {
  pdf: Buffer;
  maxPartBytes: number;
  parts: number;
  pageCount: number;
}): Promise<{ ranges?: PartRange[]; warning?: string }> {
  const pages = (await PDFDocument.load(input.pdf)).getPageCount();
  if (pages !== input.pageCount) {
    return {
      warning: `the PDF has ${pages} pages, the run has ${input.pageCount}: part pages not recomputed`,
    };
  }
  const parts = await splitPdf(input.pdf, input.maxPartBytes);
  if (parts.length !== input.parts) {
    return {
      warning: `splitting the PDF gives ${parts.length} part(s), the run used ${input.parts}: part pages not recomputed (check --max-part-mib)`,
    };
  }
  return {
    ranges: parts.map((p) => ({
      startPage: p.startPage,
      pageCount: p.pageCount,
      bytes: p.buffer.length,
    })),
  };
}

/** Moves an existing judge log aside so --rejudge never loses the judgments it replaces. */
export async function backupJudgeLog(
  logPath: string,
  now = new Date(),
): Promise<string | null> {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const backup = path.join(path.dirname(logPath), `judge.${stamp}.jsonl`);
  try {
    await rename(logPath, backup);
    return backup;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function argValue(flag: string, fallback?: string): string {
  const i = process.argv.indexOf(flag);
  const value = i >= 0 ? process.argv[i + 1] : fallback;
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}

export async function readLog(
  file: string,
  { prepareForAppend = false } = {},
): Promise<JudgeLogLine[] | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const { lines, truncatedTail } = parseLogContents(text);
  if (prepareForAppend && truncatedTail) {
    const tailStart = text.trimEnd().lastIndexOf("\n") + 1;
    await truncate(file, Buffer.byteLength(text.slice(0, tailStart)));
  } else if (prepareForAppend && text && !text.endsWith("\n")) {
    await appendFile(file, "\n");
  }
  return lines;
}

/** --out names a directory next to the run file, so it must be a plain name. */
export function outDirName(
  flag: string | undefined,
  runNumber: string,
): string {
  if (flag === undefined) return `score-run-${runNumber}`;
  if (!flag || flag === "." || flag === ".." || /[\\/]/.test(flag)) {
    throw new Error(`--out must be a plain directory name, got "${flag}"`);
  }
  return flag;
}

async function main() {
  env.loadEnvConfig(process.cwd());
  const judgeModel = process.env.JUDGE_MODEL;
  if (!judgeModel) {
    console.error("JUDGE_MODEL is not set");
    process.exitCode = 1;
    return;
  }
  const seed = Number(argValue("--seed", "1285"));
  if (!Number.isInteger(seed)) {
    console.error("--seed must be an integer");
    process.exitCode = 1;
    return;
  }
  const goldPath = argValue("--gold");
  const runPath = argValue("--run");
  const city = argValue("--city");
  const rejudge = process.argv.includes("--rejudge");
  const outIndex = process.argv.indexOf("--out");
  const runNumber = path.basename(runPath).match(/run-(\d+)/)?.[1] ?? "1";
  let outName: string;
  try {
    outName = outDirName(
      outIndex >= 0 ? process.argv[outIndex + 1] : undefined,
      runNumber,
    );
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
    return;
  }

  const run = JSON.parse(await readFile(runPath, "utf8")) as {
    stats: RunStats;
    bundle: CrvaDraftBundle | null;
  };
  const { bundle, stats } = run;
  if (stats.status !== "ok" || !bundle) {
    console.error(
      `${runPath} is a failed run (${stats.error ?? "no bundle"}); nothing scored.`,
    );
    process.exitCode = 1;
    return;
  }

  const gold = await readGoldWorkbook(goldPath);
  const check = checkGoldMatchesRun(gold, bundle);
  if (check.error) {
    console.error(check.error);
    process.exitCode = 1;
    return;
  }
  if (check.warning) console.warn(`Warning: ${check.warning}`);
  // Older run files have no part pages; --pdf rebuilds them.
  let reportStats = stats;
  let partRangesRecomputed = false;
  const pdfIndex = process.argv.indexOf("--pdf");
  if (pdfIndex >= 0 && !stats.partRanges?.length) {
    const recovered = await recoverPartRanges({
      pdf: await readFile(argValue("--pdf")),
      maxPartBytes: Number(argValue("--max-part-mib", "15")) * 1024 * 1024,
      parts: stats.parts,
      pageCount: bundle.pageCount,
    });
    if (recovered.warning) console.warn(`Warning: ${recovered.warning}`);
    if (recovered.ranges) {
      reportStats = { ...stats, partRanges: recovered.ranges };
      partRangesRecomputed = true;
    }
  }
  const outDir = path.join(path.dirname(runPath), outName);
  await mkdir(outDir, { recursive: true });
  const logPath = path.join(outDir, "judge.jsonl");

  // Reuse verdicts only when the ordered values, evidence and gold inputs match.
  if (rejudge) {
    const backup = await backupJudgeLog(logPath);
    if (backup) console.log(`Previous judge log kept as ${backup}`);
  }
  const cached = rejudge
    ? null
    : await readLog(logPath, { prepareForAppend: true });
  const judgeInputs = { bundle, goldRows: gold.rows };
  const judgments = judgmentsFromLog(cached ?? [], judgeInputs);

  const toJudge = CRVA_FIELD_IDS.filter(
    (id) => !judgments[id] && bundle.values.some((v) => v.fieldId === id),
  );
  if (toJudge.length > 0) {
    const client = createLLMClient(
      judgeClientConfig(loadLLMConfig(), judgeModel),
    );
    await mapPool(toJudge, getLlmChunkConcurrency(), async (fieldId) => {
      const input = {
        model: judgeModel,
        goldRows: gold.rows,
        values: bundle.values.filter((v) => v.fieldId === fieldId),
        figures: bundle.figures,
      };
      const { request, goldRows } = prepareJudgeRequest({
        ...input,
        fieldId: goldFieldId(fieldId),
      });
      const inputSha256 = judgeInputSha256(request);
      for (let attempt = 1; attempt <= 2; attempt++) {
        const line: JudgeLogLine = {
          fieldId,
          model: judgeModel,
          attempt,
          ok: false,
          inputSha256,
        };
        try {
          const { judgments: result } = await judgeAdapterField({
            ...input,
            client,
            adapterFieldId: fieldId,
          });
          const incomplete = hasUnusableJudgments(result, goldRows);
          line.ok = !incomplete;
          judgments[fieldId] = result;
          if (incomplete) {
            line.error = "Judge returned an incomplete set of judgments";
          } else {
            // The reason stays in the cache: scored.json, review.csv and
            // report.md show it, and a rescore must not lose it.
            line.judgments = result;
          }
        } catch (err) {
          line.error =
            err instanceof JudgeCallError
              ? err.message
              : "Judge request failed";
          console.error(`judge ${fieldId} attempt ${attempt}: ${line.error}`);
        }
        await appendFile(logPath, JSON.stringify(line) + "\n");
        if (line.ok) return;
      }
    });
  }

  // Read the log back so freshly judged fields count too.
  const judgeModels = modelsFromLog(
    (await readLog(logPath)) ?? [],
    judgeInputs,
  );
  const rows = scoreRun({ gold, bundle, judgments });
  const failedFields = [
    ...new Set(rows.filter(isUnjudgedRow).map((row) => row.fieldId)),
  ];
  await writeFile(path.join(outDir, "scored.csv"), sheetCsv(rows));
  await writeFile(
    path.join(outDir, "scored.json"),
    JSON.stringify(rows, null, 2),
  );
  await writeFile(
    path.join(outDir, "review.csv"),
    reviewCsv(reviewSample(rows, seed)),
  );
  await writeFile(
    path.join(outDir, "report.md"),
    buildReport({
      city,
      rows,
      gold,
      stats: reportStats,
      partRangesRecomputed,
      judgeModel,
      judgeModels,
      extractionModel: bundle.extractionModel,
      failedFields,
    }),
  );
  console.log(`Wrote ${outDir}`);
  await writeFile(
    path.join(outDir, SCORE_INPUT_FILE),
    scoreInputFingerprint(bundle, stats),
  );
  if (failedFields.length > 0) {
    console.error(`Fields not judged: ${failedFields.join(", ")}`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
