/**
 * Runs Mirco's agentic extraction pipeline on the held-out GHGI cases and writes
 * a rows folder that `pdf-benchmark.ts --pipeline precomputed --rows-dir` scores.
 * Paid: every attempt is an OpenAI job. A job is never submitted twice: the
 * ledger (`jobs.json`) records each attempt before the client starts, and a
 * second start resumes known jobs by ID. See README.md.
 *
 *   npx tsx scripts/ghgi-agentic-extraction/run.ts --final-test --mirco-dir <pdf-extraction> \
 *     --out reports/ghgi-agentic-extraction/<run> [--cases C-027,C-028] [--attempts 3] \
 *     [--cap-usd 25] [--dry-run]
 *
 * From an envelope the runner reads only `execution_status`, `usage`, `cost_usd`
 * and `version`, and prints only ids, attempts, states, tokens, cost and times.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { flattenUsage } from "@/backend/ingestion-benchmark/pipelines/rows-dir";
import {
  pipelineCostUsd,
  type ModelPrice,
} from "@/backend/ingestion-benchmark/report";
import {
  HELD_OUT,
  buildUserPrompt,
  cityLabel,
  loadCases,
  type HarnessCase,
} from "./inputs";

const APP_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const MODEL = "gpt-6.1-sol";
const EFFORT = "medium";
const BASE_URL = "http://127.0.0.1:8080";
/** The client cancels the job at its deadline; its 1800 s default can cut a long report. */
const CLIENT_TIMEOUT_S = 7200;
const MAX_REPAIRS = 3;
const PARALLEL = 3;
const STUDY = "ghgi-heldout-baseline";
const POLL_MS = 30_000;
/** Job states after which `/result` is final (Mirco's `extractor/jobs.py` TERMINAL). */
const TERMINAL = new Set([
  "completed",
  "failed",
  "cancelled",
  "needs_input",
  "repair_error",
]);
/** Usage model of one attempt from the CC-1370 plan: fixed input, input per page, output. */
const INPUT_TOKENS_FIXED = 889389;
const INPUT_TOKENS_PER_PAGE = 30460;
const OUTPUT_TOKENS = 16457;
const CACHED_INPUT_SHARE = 0.94;

export type LedgerStatus =
  "pending" | "submission_uncertain" | "running" | "completed" | "failed";

export type LedgerEntry = {
  caseId: string;
  attempt: number;
  status: LedgerStatus;
  jobId: string | null;
  submittedAt: string | null;
  finishedAt: string | null;
  costUsd: number | null;
  /** Set when the service rejected the submit (`rejected_<status>`): failed, no job, no envelope. */
  reason?: string;
};

export function selectCases(
  ids: string[] | null,
  finalTest: boolean,
): string[] {
  if (!finalTest) throw new Error("the held-out set needs --final-test");
  if (ids === null) return [...HELD_OUT];
  // A repeated id would plan the same attempt twice: two paid jobs, one result file.
  const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
  if (repeated) throw new Error(`duplicate case id: ${repeated}`);
  const outside = ids.filter((id) => !HELD_OUT.includes(id));
  if (outside.length)
    throw new Error(
      outside.map((id) => `${id} is not a held-out case`).join("; "),
    );
  return ids;
}

/** Path of each case's PDF, from the first folder that has it; one error lists every missing file. */
export function resolvePdfs(
  cases: HarnessCase[],
  pdfDirs: string[],
): Record<string, string> {
  const found: Record<string, string> = {};
  const missing: string[] = [];
  for (const c of cases) {
    const pdf = pdfDirs
      .map((dir) => path.join(dir, c.fileName))
      .find((file) => existsSync(file));
    if (pdf) found[c.id] = pdf;
    else missing.push(`PDF not found for ${c.id}: ${c.fileName}`);
  }
  if (missing.length) throw new Error(missing.join("\n"));
  return found;
}

export function clientArgs(input: {
  city: string;
  pdf: string;
  schema: string;
  prompt: string;
  out: string;
}): string[] {
  return [
    "-m",
    "examples.extract",
    "--city",
    input.city,
    "--city-pdf",
    input.pdf,
    "--schema",
    input.schema,
    "--user-prompt-file",
    input.prompt,
    "--auto-repair",
    "--max-repairs",
    String(MAX_REPAIRS),
    "--base-url",
    BASE_URL,
    "--timeout",
    String(CLIENT_TIMEOUT_S),
    "--output",
    input.out,
  ];
}

/** Only a pending attempt is submitted; a known job is resumed; an unknown one stops the run. */
export function nextAction(
  entry: LedgerEntry,
): "submit" | "resume" | "stop" | "skip" {
  switch (entry.status) {
    case "pending":
      return "submit";
    case "submission_uncertain":
    case "running":
      return entry.jobId ? "resume" : "stop";
    default:
      return "skip";
  }
}

export function ledgerStatusFor(executionStatus: string): LedgerStatus {
  return executionStatus === "completed" ? "completed" : "failed";
}

/** Known costs only; an attempt still running counts as 0. */
export function overCap(entries: LedgerEntry[], capUsd: number): boolean {
  return entries.reduce((sum, e) => sum + (e.costUsd ?? 0), 0) > capUsd;
}

const sha256 = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

export function writeManifest(
  dir: string,
  stage: string,
  entries: { caseId: string; attempt: number; file: string; pdf: string }[],
): void {
  const manifest = {
    study: STUDY,
    stage,
    entries: entries.map((e) => ({
      case_id: e.caseId,
      attempt: e.attempt,
      file: e.file,
      sha256: sha256(path.join(dir, e.file)),
      source_pdf_sha256: sha256(e.pdf),
    })),
  };
  writeFileSync(
    path.join(dir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

const resultFile = (e: Pick<LedgerEntry, "caseId" | "attempt">) =>
  `results/${e.caseId}-attempt-${e.attempt}.json`;
const logFile = (e: Pick<LedgerEntry, "caseId" | "attempt">) =>
  `logs/${e.caseId}-attempt-${e.attempt}.log`;

const isRejected = (e: LedgerEntry) => e.reason?.startsWith("rejected_");

/**
 * Every saved envelope, failed ones too: the scorer counts a failed attempt as
 * 0. A rejected submit has no envelope and no entry.
 */
export function manifestEntries(
  ledger: LedgerEntry[],
  pdfs: Record<string, string>,
) {
  return ledger
    .filter(
      (e) =>
        (e.status === "completed" || e.status === "failed") && !isRejected(e),
    )
    .map((e) => ({
      caseId: e.caseId,
      attempt: e.attempt,
      file: resultFile(e),
      pdf: pdfs[e.caseId],
    }));
}

let price: ModelPrice | null = null;
function modelPrice(): ModelPrice {
  price ??= (
    JSON.parse(
      readFileSync(path.join(APP_DIR, "benchmarks/pdf/prices.json"), "utf8"),
    ) as { models: Record<string, ModelPrice> }
  ).models[MODEL];
  if (!price) throw new Error(`prices.json has no models["${MODEL}"]`);
  return price;
}

/** Cost of one envelope, by the benchmark's own rule (report.ts). */
function priced(input: {
  costUsd: number | null;
  usage: Record<string, number>;
  version: string | null;
}): number | null {
  return pipelineCostUsd(
    {
      costUsd: input.costUsd,
      usage: input.usage,
      info: {
        id: "precomputed",
        study: null,
        stage: null,
        mode: null,
        version: input.version,
      },
    },
    { models: { [MODEL]: modelPrice() } },
  ).costUsd;
}

export function estimate(
  pages: number[],
  attempts: number,
): { inputTokens: number; outputTokens: number; costUsd: number } {
  const inputTokens =
    attempts *
    pages.reduce(
      (sum, p) => sum + INPUT_TOKENS_FIXED + INPUT_TOKENS_PER_PAGE * p,
      0,
    );
  const outputTokens = attempts * pages.length * OUTPUT_TOKENS;
  const costUsd = priced({
    costUsd: null,
    usage: {
      input_tokens: inputTokens,
      "input_tokens_details.cached_tokens": inputTokens * CACHED_INPUT_SHARE,
      output_tokens: outputTokens,
    },
    version: MODEL,
  });
  return { inputTokens, outputTokens, costUsd: costUsd ?? 0 };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Status, cost and token counts of an envelope. Reads only `execution_status`,
 * `usage`, `cost_usd` and `version`. Mirco's envelopes carry no `version`; the
 * service config was checked to be MODEL, so their tokens are priced at it.
 */
export function envelopeOutcome(envelope: unknown): {
  status: LedgerStatus;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
} {
  const env = isObj(envelope) ? envelope : {};
  const status =
    typeof env.execution_status === "string" ? env.execution_status : "";
  const usage = flattenUsage(env.usage);
  const costUsd = priced({
    costUsd:
      typeof env.cost_usd === "number" && Number.isFinite(env.cost_usd)
        ? env.cost_usd
        : null,
    usage,
    version: typeof env.version === "string" ? env.version : MODEL,
  });
  return {
    status: ledgerStatusFor(status),
    costUsd,
    inputTokens: usage.input_tokens ?? null,
    outputTokens: usage.output_tokens ?? null,
  };
}

/**
 * The entry after the client ended or a result was fetched. Without an
 * envelope, a known job stays `running` (resumed by ID on the next start) and
 * an unknown one stays `submission_uncertain` (stops the next start).
 */
export function settleAttempt(
  entry: LedgerEntry,
  outcome: { jobId: string | null; envelope: unknown; now?: string },
): LedgerEntry {
  if (outcome.envelope != null) {
    const { status, costUsd } = envelopeOutcome(outcome.envelope);
    return {
      ...entry,
      jobId: outcome.jobId,
      status,
      costUsd,
      finishedAt: outcome.now ?? new Date().toISOString(),
    };
  }
  return outcome.jobId
    ? { ...entry, jobId: outcome.jobId, status: "running" }
    : { ...entry, jobId: null, status: "submission_uncertain" };
}

/** A new ledger, or the saved one when it plans the same cases and attempts. */
export function startLedger(
  saved: LedgerEntry[] | null,
  caseIds: string[],
  attempts: number,
): LedgerEntry[] {
  const planned = caseIds.flatMap((caseId) =>
    Array.from({ length: attempts }, (_, i) => ({ caseId, attempt: i + 1 })),
  );
  if (!saved)
    return planned.map((p) => ({
      ...p,
      status: "pending",
      jobId: null,
      submittedAt: null,
      finishedAt: null,
      costUsd: null,
    }));
  const key = (e: { caseId: string; attempt: number }) =>
    `${e.caseId}/${e.attempt}`;
  if (saved.map(key).join() !== planned.map(key).join())
    throw new Error(
      "jobs.json in --out was started with other cases or attempts; use the same --cases and --attempts, or a new --out",
    );
  return saved;
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * Runs up to `parallel` attempts at once: known jobs are resumed first, then
 * pending ones submitted. An uncertain submission, found at start or left by a
 * submit during the run, stops every new submit; so does passing the cap,
 * checked before each submit, and so does a submit refused by the service
 * (`SubmitRefused`: credentials or rate limit). In-flight attempts finish. An
 * attempt that throws keeps the state its runner saved.
 */
export async function schedule(input: {
  ledger: LedgerEntry[];
  capUsd: number;
  parallel: number;
  submit: (e: LedgerEntry) => Promise<void>;
  resume: (e: LedgerEntry) => Promise<void>;
  log?: (line: string) => void;
}): Promise<{
  stopReason: "cap" | "uncertain" | "refused" | null;
  notRun: LedgerEntry[];
  refusedStatus?: number;
}> {
  const { ledger, capUsd, parallel, submit, resume } = input;
  const log = input.log ?? console.error;
  const withAction = (action: ReturnType<typeof nextAction>) =>
    ledger.filter((e) => nextAction(e) === action);
  const notRun = withAction("stop");
  let stopReason: "cap" | "uncertain" | "refused" | null = notRun.length
    ? "uncertain"
    : null;
  let refusedStatus: number | undefined;
  const queue = [...withAction("resume"), ...withAction("submit")];

  const worker = async () => {
    for (let e = queue.shift(); e; e = queue.shift()) {
      const action = nextAction(e);
      if (action === "submit") {
        if (stopReason === null && overCap(ledger, capUsd)) stopReason = "cap";
        if (stopReason !== null) {
          notRun.push(e);
          continue;
        }
      } else if (action !== "resume") continue;
      try {
        await (action === "submit" ? submit(e) : resume(e));
      } catch (err) {
        log(
          `${e.caseId} attempt ${e.attempt}: ${message(err)} (left ${e.status})`,
        );
        if (err instanceof SubmitRefused) {
          stopReason = "refused";
          refusedStatus = err.status;
          notRun.push(e);
        }
      }
      if (nextAction(e) === "stop") {
        stopReason = "uncertain";
        notRun.push(e);
      }
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  notRun.sort((a, b) => ledger.indexOf(a) - ledger.indexOf(b));
  return refusedStatus === undefined
    ? { stopReason, notRun }
    : { stopReason, notRun, refusedStatus };
}

export function parseJobId(log: string): string | null {
  return log.match(/Accepted job (\S+?);/)?.[1] ?? null;
}

const UNCERTAIN_NOTE =
  "no job ID is known, so the submission is uncertain and is never resubmitted. Find the job in the service log (and check it with GET /v1/extractions/<id>), then set jobId in jobs.json to resume it, or set the entry back to pending only if it was never accepted (README, Recovery).";

function failureNote(jobId: string | null): string {
  return jobId
    ? `Job ${jobId} was accepted: do not resubmit; start again with the same --out to resume it by job ID.`
    : `The client log has no job ID: ${UNCERTAIN_NOTE}`;
}

/**
 * Answers to the submit that say this request's payload is not acceptable, so
 * the service created no job and this attempt can never succeed: a definite
 * rejection, recorded as failed. Other 4xx answers are about the service or
 * the credentials, not this PDF (see `submitOutcome`).
 */
const REJECTED_STATUSES = new Set([
  400, // malformed form fields
  413, // upload too large
  415, // not a PDF upload
  422, // unreadable or encrypted PDF, invalid schema or prompt (api.py)
]);

/** The submit was refused for a reason every later attempt would share. */
export class SubmitRefused extends Error {
  constructor(readonly status: number) {
    super(
      `the service refused the submit with HTTP ${status}: ${refusalHint(status)}`,
    );
  }
}

export function refusalHint(status: number): string {
  if (status === 401 || status === 403) return "check EXTRACTION_API_KEY";
  if (status === 429) return "rate limit, start again later";
  return `HTTP ${status}, check the service`;
}

/** The client's httpx log line for one request. */
const HTTP_LINE =
  /^INFO HTTP Request: (\S+) (\S+) "HTTP\/[\d.]+ (\d{3})(?: [^"]*)?"$/;

/**
 * What the client log says about the submit. A job ID means accepted, whatever
 * else the log shows. Without one, a single 4xx answer to the POST to
 * `/v1/extractions` means the service created no job: `rejected` for a
 * payload status (REJECTED_STATUSES), `refused` for any other 4xx (credentials,
 * rate limit, wrong service). Anything else (5xx, no POST line, several,
 * unreadable) is uncertain.
 */
export function submitOutcome(
  log: string,
):
  | { kind: "accepted"; jobId: string }
  | { kind: "rejected"; status: number }
  | { kind: "refused"; status: number }
  | { kind: "uncertain" } {
  const jobId = parseJobId(log);
  if (jobId) return { kind: "accepted", jobId };
  const posts = log
    .split(/\r?\n/)
    .map((line) => line.trim().match(HTTP_LINE))
    .filter((m): m is RegExpMatchArray => m !== null && m[1] === "POST")
    .filter((m) => {
      try {
        return new URL(m[2]).pathname === "/v1/extractions";
      } catch {
        return false;
      }
    });
  if (posts.length !== 1) return { kind: "uncertain" };
  const status = Number(posts[0][3]);
  if (REJECTED_STATUSES.has(status)) return { kind: "rejected", status };
  if (status >= 400 && status <= 499) return { kind: "refused", status };
  return { kind: "uncertain" };
}

/** A rejected submit: failed for good, nothing paid, no envelope. */
export function rejectAttempt(
  entry: LedgerEntry,
  status: number,
  now = new Date().toISOString(),
): LedgerEntry {
  return {
    ...entry,
    status: "failed",
    jobId: null,
    costUsd: 0,
    finishedAt: now,
    reason: `rejected_${status}`,
  };
}

/** A refused submit: nothing that could be accepted was sent; back to pending. */
export function requeueAttempt(entry: LedgerEntry): LedgerEntry {
  return {
    ...entry,
    status: "pending",
    jobId: null,
    submittedAt: null,
    finishedAt: null,
    costUsd: null,
  };
}

/**
 * Uncertain entries without a job ID, read again from their client log: a job
 * ID makes them `running` (a client left running by an interrupted start can
 * be accepted after it ended); a definite rejection makes them `failed`; a
 * refused submit makes them `pending` again.
 */
export function recoverUncertain(
  ledger: LedgerEntry[],
  readLog: (e: LedgerEntry) => string | null,
): {
  resumed: LedgerEntry[];
  rejected: LedgerEntry[];
  requeued: LedgerEntry[];
} {
  const resumed: LedgerEntry[] = [];
  const rejected: LedgerEntry[] = [];
  const requeued: LedgerEntry[] = [];
  for (const e of ledger) {
    if (e.status !== "submission_uncertain" || e.jobId) continue;
    const outcome = submitOutcome(readLog(e) ?? "");
    if (outcome.kind === "accepted") {
      Object.assign(e, { status: "running", jobId: outcome.jobId });
      resumed.push(e);
    } else if (outcome.kind === "rejected") {
      Object.assign(e, rejectAttempt(e, outcome.status));
      rejected.push(e);
    } else if (outcome.kind === "refused") {
      Object.assign(e, requeueAttempt(e));
      requeued.push(e);
    }
  }
  return { resumed, rejected, requeued };
}

/** An unreadable lock younger than this may be one being written: refuse it. */
const LOCK_GRACE_MS = 10_000;

/**
 * What a start does with `jobs.lock`: a live runner keeps it; a dead one's is
 * taken over. `pid` is null when the lock cannot be parsed: a young one may be
 * in the middle of being written, an old one was left by a crash.
 */
export function lockAction(
  held: { pid: number | null; alive: boolean; ageMs: number } | null,
): "acquire" | "take over" | "refuse" {
  if (!held) return "acquire";
  if (held.pid === null)
    return held.ageMs < LOCK_GRACE_MS ? "refuse" : "take over";
  return held.alive ? "refuse" : "take over";
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Spawns the Python client detached, with its output in the log file, so an
 * operator interrupt (Ctrl+C) of the runner does not reach it: the client keeps
 * polling its job instead of cancelling it. Reports the job ID as soon as the
 * log shows it.
 */
function runClient(input: {
  python: string;
  args: string[];
  cwd: string;
  logPath: string;
  onJobId: (jobId: string) => void;
}): Promise<number | null> {
  const fd = openSync(input.logPath, "w");
  let found = false;
  const watchLog = () => {
    if (found) return;
    let text: string;
    try {
      text = readFileSync(input.logPath, "utf8");
    } catch {
      return; // a read error skips this tick; the next one, or the exit, reads again
    }
    const jobId = parseJobId(text);
    if (jobId) {
      found = true;
      input.onJobId(jobId);
    }
  };
  return new Promise((resolve, reject) => {
    const child = spawn(input.python, input.args, {
      cwd: input.cwd,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", fd, fd],
    });
    closeSync(fd);
    const timer = setInterval(watchLog, 1000);
    // Only emitted here when the process could not be started.
    child.on("error", (err) => {
      clearInterval(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearInterval(timer);
      watchLog();
      resolve(code);
    });
  });
}

export type Args = {
  finalTest: boolean;
  cases: string[] | null;
  attempts: number;
  mircoDir: string;
  out: string;
  capUsd: number;
  dryRun: boolean;
};

function parseArgs(argv: string[]): Args {
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (!v || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  const required = (flag: string) => {
    const v = value(flag);
    if (!v) throw new Error(`Missing ${flag}`);
    return v;
  };
  const attempts = Number(value("--attempts") ?? "3");
  const capUsd = Number(value("--cap-usd") ?? "25");
  if (!Number.isInteger(attempts) || attempts < 1)
    throw new Error("--attempts must be a positive integer");
  if (!Number.isFinite(capUsd) || capUsd <= 0)
    throw new Error("--cap-usd must be a positive number");
  const cases = value("--cases");
  return {
    finalTest: argv.includes("--final-test"),
    cases: cases ? cases.split(",").map((id) => id.trim()) : null,
    attempts,
    mircoDir: path.resolve(required("--mirco-dir")),
    out: path.resolve(required("--out")),
    capUsd,
    dryRun: argv.includes("--dry-run"),
  };
}

const git = (args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

/**
 * Page count for the estimate only, or null when pdf-lib cannot read the PDF
 * (some encrypted ones). It never stops a run: the PDF is submitted as it is.
 */
export async function pageCount(pdf: string): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(readFileSync(pdf), {
      ignoreEncryption: true,
      // pdf-lib's lenient default prints two warnings per unreadable object (an
      // encrypted 15 MB PDF printed hundreds) and the count still failed:
      // give up at the first one instead.
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

/** Pages used when no case has a known page count. */
const DEFAULT_PAGES = 40;
export const UNKNOWN_PAGES_NOTE =
  "pages unknown (encrypted or unreadable PDF); estimated with the mean of the others";

/** Unknown page counts replaced by the mean of the known ones (40 when none is known). */
export function fillUnknownPages(pages: (number | null)[]): {
  pages: number[];
  unknown: number;
} {
  const known = pages.filter((p): p is number => p !== null);
  const mean = known.length
    ? known.reduce((sum, p) => sum + p, 0) / known.length
    : DEFAULT_PAGES;
  return {
    pages: pages.map((p) => p ?? mean),
    unknown: pages.length - known.length,
  };
}

export function pagesLine(
  caseId: string,
  attempts: number,
  pages: number | null,
): string {
  return `${caseId}: ${attempts} attempts, ${pages === null ? UNKNOWN_PAGES_NOTE : `${pages} pages`}`;
}

const usd = (v: number | null) => (v === null ? "n/a" : `$${v.toFixed(2)}`);
const tag = (e: LedgerEntry) => `${e.caseId} attempt ${e.attempt}`;
const now = () => new Date().toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A dry run writes `inputs/` and `run.json` only into a folder no run has started in. */
export function dryRunMayWrite(jobsJsonExists: boolean): boolean {
  return !jobsJsonExists;
}

function freshRunRecord(input: {
  args: Args;
  ids: string[];
  cases: HarnessCase[];
  pages: Record<string, number | null>;
  hashes: Record<string, string>;
  harnessCommit: string;
}): Record<string, unknown> {
  const { args, ids, cases, pages, hashes, harnessCommit } = input;
  return {
    study: STUDY,
    cases: ids,
    attempts: args.attempts,
    capUsd: args.capUsd,
    settings: {
      model: MODEL,
      reasoningEffort: EFFORT,
      mistralOcr: false,
      autoRepair: true,
      maxRepairs: MAX_REPAIRS,
      timeoutS: CLIENT_TIMEOUT_S,
      baseUrl: BASE_URL,
      parallel: PARALLEL,
    },
    mircoCommit: git(["-C", args.mircoDir, "rev-parse", "HEAD"]),
    harnessCommit,
    pdfFiles: Object.fromEntries(cases.map((c) => [c.id, c.fileName])),
    pages,
    sha256: hashes,
  };
}

const writeJson = (file: string, value: unknown) =>
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function writeInputs(out: string, inputs: Record<string, string>) {
  for (const dir of ["inputs", "results", "logs"])
    mkdirSync(path.join(out, dir), { recursive: true });
  for (const [file, text] of Object.entries(inputs))
    writeFileSync(path.join(out, file), text);
}

async function main(): Promise<number> {
  // Setup: checks and reads only, nothing written to --out (exit 2 on error).
  let args: Args;
  let ids: string[];
  let cases: HarnessCase[];
  let pdfs: Record<string, string>;
  let inputs: Record<string, string>;
  let hashes: Record<string, string>;
  const pages: Record<string, number | null> = {};
  // pythonw on Windows: a detached python.exe gets its own visible console
  // window (windowsHide does not hide it); pythonw has none.
  const python = (mirco: string) =>
    process.platform === "win32"
      ? path.join(mirco, ".venv", "Scripts", "pythonw.exe")
      : path.join(mirco, ".venv", "bin", "python");
  try {
    args = parseArgs(process.argv.slice(2));
    ids = selectCases(args.cases, args.finalTest);
    cases = loadCases(path.join(APP_DIR, "benchmarks/pdf/cases.json"), ids);
    const config = JSON.parse(
      readFileSync(
        path.join(APP_DIR, "benchmarks/pdf/config.local.json"),
        "utf8",
      ),
    ) as { pdfDir?: string | string[] };
    if (!config.pdfDir)
      throw new Error('benchmarks/pdf/config.local.json needs "pdfDir"');
    pdfs = resolvePdfs(
      cases,
      Array.isArray(config.pdfDir) ? config.pdfDir : [config.pdfDir],
    );
    for (const file of [
      python(args.mircoDir),
      path.join(args.mircoDir, "benchmarks/prompts/ghgi.md"),
      path.join(args.mircoDir, "benchmarks/schemas/ghgi.schema.json"),
    ])
      if (!existsSync(file)) throw new Error(`Not found: ${file}`);
    const basePrompt = readFileSync(
      path.join(args.mircoDir, "benchmarks/prompts/ghgi.md"),
      "utf8",
    );
    inputs = {
      "inputs/schema.json": readFileSync(
        path.join(args.mircoDir, "benchmarks/schemas/ghgi.schema.json"),
        "utf8",
      ),
      ...Object.fromEntries(
        cases.map((c) => [
          `inputs/user-prompt-${c.id}.md`,
          buildUserPrompt(basePrompt, c),
        ]),
      ),
    };
    hashes = {
      ...Object.fromEntries(
        Object.entries(inputs).map(([file, text]) => [
          file,
          createHash("sha256").update(text).digest("hex"),
        ]),
      ),
      ...Object.fromEntries(
        cases.map((c) => [`pdf:${c.id}`, sha256(pdfs[c.id])]),
      ),
    };
    for (const c of cases) pages[c.id] = await pageCount(pdfs[c.id]);
  } catch (err) {
    console.error(message(err));
    return 2;
  }
  const harnessCommit = git(["-C", APP_DIR, "rev-parse", "HEAD"]);

  if (args.dryRun) {
    // No lock: a dry run never writes into a folder a run has started in.
    for (const c of cases)
      console.log(pagesLine(c.id, args.attempts, pages[c.id]));
    const filled = fillUnknownPages(cases.map((c) => pages[c.id]));
    if (filled.unknown)
      console.log(
        `${filled.unknown} of ${cases.length} cases estimated with the mean page count of the others`,
      );
    const e = estimate(filled.pages, args.attempts);
    console.log(
      `${cases.length * args.attempts} attempts; estimate ${e.inputTokens} input tokens (${CACHED_INPUT_SHARE * 100}% cached), ${e.outputTokens} output tokens, ${usd(e.costUsd)}; cap ${usd(args.capUsd)}`,
    );
    if (dryRunMayWrite(existsSync(path.join(args.out, "jobs.json")))) {
      writeInputs(args.out, inputs);
      writeJson(
        path.join(args.out, "run.json"),
        freshRunRecord({ args, ids, cases, pages, hashes, harnessCommit }),
      );
    } else console.log("existing run folder left untouched");
    return 0;
  }

  const headers: Record<string, string> = process.env.EXTRACTION_API_KEY
    ? { Authorization: `Bearer ${process.env.EXTRACTION_API_KEY}` }
    : {};
  const api = async (route: string, method = "GET") => {
    const response = await fetch(`${BASE_URL}${route}`, { method, headers });
    if (!response.ok)
      throw new Error(`${method} ${route}: HTTP ${response.status}`);
    return response;
  };
  return startRun({
    args,
    ids,
    cases,
    pdfs,
    inputs,
    hashes,
    pages,
    harnessCommit,
    api,
    python,
    authorized: Boolean(headers.Authorization),
  });
}

/**
 * A paid start, in this order: take the lock; read the ledger and recover
 * uncertain entries; refuse changed inputs; write `inputs/`; check the
 * service; write `run.json`; run. Nothing in `--out` is read or written before
 * the lock (a second start could otherwise overwrite the ledger with a stale
 * copy), and a refused start writes neither `jobs.json` nor `run.json`.
 */
export async function startRun(input: {
  args: Args;
  ids: string[];
  cases: HarnessCase[];
  pdfs: Record<string, string>;
  inputs: Record<string, string>;
  hashes: Record<string, string>;
  pages: Record<string, number | null>;
  harnessCommit: string;
  api: (route: string, method?: string) => Promise<Response>;
  python: (mirco: string) => string;
  authorized: boolean;
}): Promise<number> {
  const { args, ids, cases, inputs, hashes, harnessCommit, api } = input;
  const out = args.out;
  mkdirSync(out, { recursive: true });
  // Two runners on one ledger could submit the same pending attempt twice.
  const lock = path.join(out, "jobs.lock");
  const refused = takeLock(lock);
  if (refused) {
    console.error(refused);
    return 2;
  }
  // Ctrl+C: the detached clients keep polling their jobs; the ledger is saved
  // after every change, so the next start resumes them by job ID.
  const onInterrupt = () => {
    console.error(
      "Interrupted. Jobs already submitted keep running on the service; start again with the same --out to resume them by job ID.",
    );
    rmSync(lock, { force: true });
    process.exit(130);
  };
  process.once("SIGINT", onInterrupt);
  try {
    let ledger: LedgerEntry[];
    const runFile = path.join(out, "run.json");
    let previousRun: Record<string, unknown> | null = null;
    try {
      const jobsFile = path.join(out, "jobs.json");
      ledger = startLedger(
        existsSync(jobsFile)
          ? (
              JSON.parse(readFileSync(jobsFile, "utf8")) as {
                entries: LedgerEntry[];
              }
            ).entries
          : null,
        ids,
        args.attempts,
      );
      const recovered = recoverUncertain(ledger, (entry) => {
        const log = path.join(out, logFile(entry));
        return existsSync(log) ? readFileSync(log, "utf8") : null;
      });
      for (const e of recovered.resumed)
        console.log(`${tag(e)}: job ${e.jobId} found in its client log`);
      for (const e of recovered.rejected)
        console.log(
          `${tag(e)}: rejected by the service (${e.reason?.slice("rejected_".length)}) per its client log; recorded as failed`,
        );
      for (const e of recovered.requeued)
        console.log(
          `${tag(e)}: the service refused its submit (no job) per its client log; pending again`,
        );
      // Attempts already submitted must not be mixed with other inputs.
      if (ledger.some((e) => e.status !== "pending") && existsSync(runFile)) {
        previousRun = JSON.parse(readFileSync(runFile, "utf8")) as Record<
          string,
          unknown
        >;
        const previous = previousRun.sha256 as
          Record<string, string> | undefined;
        const changed = Object.keys(hashes).filter(
          (k) => previous?.[k] !== hashes[k],
        );
        if (changed.length)
          throw new Error(
            `inputs changed since attempts were submitted (${changed.join(", ")}); use a new --out`,
          );
      }
    } catch (err) {
      console.error(message(err));
      return 2;
    }
    writeInputs(out, inputs);

    // Service check: stops before any paid call.
    try {
      const config = (await (await api("/v1/config")).json()) as {
        ready?: boolean;
        authentication_required?: boolean;
        model?: string;
        reasoning_effort?: string;
      };
      const problems = [
        !config.ready && "OPENAI_API_KEY is not set",
        config.authentication_required &&
          !input.authorized &&
          "the service needs EXTRACTION_API_KEY",
        config.model !== MODEL && `model is ${config.model}, expected ${MODEL}`,
        config.reasoning_effort !== EFFORT &&
          `effort is ${config.reasoning_effort}, expected ${EFFORT}`,
      ].filter(Boolean);
      if (problems.length) throw new Error(`Service: ${problems.join("; ")}`);
    } catch (err) {
      console.error(
        `${message(err)} (is the pdf-extraction service running at ${BASE_URL}? see README)`,
      );
      return 2;
    }

    // A resume keeps the first start's record and adds its own commit.
    writeJson(
      runFile,
      previousRun
        ? {
            ...previousRun,
            harnessCommits: [
              ...((previousRun.harnessCommits as string[] | undefined) ?? [
                previousRun.harnessCommit as string,
              ]),
              harnessCommit,
            ],
          }
        : freshRunRecord({
            args,
            ids,
            cases,
            pages: input.pages,
            hashes,
            harnessCommit,
          }),
    );
    return await runLedger({
      args,
      cases,
      pdfs: input.pdfs,
      ledger,
      api,
      python: input.python,
    });
  } finally {
    process.removeListener("SIGINT", onInterrupt);
    rmSync(lock, { force: true });
  }
}

/** Lock text, or null when absent. */
function readLock(lock: string): { text: string; ageMs: number } | null {
  try {
    return {
      text: readFileSync(lock, "utf8"),
      ageMs: Date.now() - statSync(lock).mtimeMs,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Takes `jobs.lock`; returns why not, or null when taken. Creation is
 * create-only-if-absent with the content already in place (a hard link of a
 * written temp file), so no reader sees an empty lock. A stale lock is first
 * renamed away: of several starts only one rename gets that lock, and a start
 * that renamed a lock other than the one it judged stale puts it back.
 */
export function takeLock(lock: string): string | null {
  const snapshot = readLock(lock);
  let held: { pid: number | null; startedAt?: string } | null = null;
  if (snapshot) {
    try {
      const parsed = JSON.parse(snapshot.text) as {
        pid?: unknown;
        startedAt?: string;
      };
      held = {
        pid: typeof parsed.pid === "number" ? parsed.pid : null,
        startedAt: parsed.startedAt,
      };
    } catch {
      held = { pid: null };
    }
  }
  const action = lockAction(
    held &&
      snapshot && {
        pid: held.pid,
        alive: held.pid !== null && isAlive(held.pid),
        ageMs: snapshot.ageMs,
      },
  );
  const busy = `${lock}: held by PID ${held?.pid ?? "unknown"} (started ${held?.startedAt ?? "unknown"}). If no runner with that PID is active, delete jobs.lock and start again.`;
  if (action === "refuse") return busy;
  if (action === "take over" && snapshot) {
    const stale = `${lock}.stale-${process.pid}-${Date.now()}`;
    try {
      renameSync(lock, stale);
    } catch {
      return busy; // another start took it over first
    }
    if (readFileSync(stale, "utf8") !== snapshot.text) {
      // Renamed a newer lock than the stale one: put it back.
      try {
        linkSync(stale, lock);
        rmSync(stale);
      } catch {
        // left as the .stale file for the operator
      }
      return busy;
    }
    console.error(
      `Took over ${lock}: its run (PID ${held?.pid ?? "unknown"}) is not running; kept as ${path.basename(stale)}.`,
    );
  }
  const tmp = `${lock}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify({ pid: process.pid, startedAt: now() }));
  try {
    linkSync(tmp, lock);
  } catch {
    return `${lock}: another run took the lock just now.`;
  } finally {
    rmSync(tmp, { force: true });
  }
  return null;
}

async function runLedger(input: {
  args: Args;
  cases: HarnessCase[];
  pdfs: Record<string, string>;
  ledger: LedgerEntry[];
  api: (route: string, method?: string) => Promise<Response>;
  python: (mirco: string) => string;
}): Promise<number> {
  const { args, cases, pdfs, api, python } = input;
  const { out, mircoDir, capUsd } = args;
  const entries = input.ledger;
  const jobsFile = path.join(out, "jobs.json");
  const save = () => {
    const tmp = `${jobsFile}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ entries }, null, 2)}\n`);
    renameSync(tmp, jobsFile);
  };
  save();
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));

  /** Saves the envelope's state, prints its summary, then deletes the stopped job. */
  const finish = async (e: LedgerEntry, jobId: string | null, text: string) => {
    let envelope: unknown;
    try {
      envelope = JSON.parse(text);
    } catch {
      Object.assign(e, settleAttempt(e, { jobId, envelope: null }));
      save();
      throw new Error(`the result is not valid JSON. ${failureNote(jobId)}`);
    }
    Object.assign(e, settleAttempt(e, { jobId, envelope }));
    save();
    const { inputTokens, outputTokens } = envelopeOutcome(envelope);
    const minutes = e.submittedAt
      ? (
          (Date.parse(e.finishedAt ?? now()) - Date.parse(e.submittedAt)) /
          60_000
        ).toFixed(1)
      : "n/a";
    console.log(
      `${tag(e)}: ${e.status}; ${inputTokens ?? "n/a"} input / ${outputTokens ?? "n/a"} output tokens; ${usd(e.costUsd)}; ${minutes} min`,
    );
    if (jobId)
      await api(`/v1/extractions/${jobId}`, "DELETE").catch((err) =>
        console.error(
          `${tag(e)}: could not delete job ${jobId}: ${message(err)}`,
        ),
      );
  };

  const submit = async (e: LedgerEntry) => {
    const c = byId[e.caseId];
    // The client writes beside its log; only the runner writes results/, so a
    // client left running by an interrupted start can never overwrite a result.
    const outFile = path.join(
      out,
      logFile(e).replace(/\.log$/, ".result.json"),
    );
    const logPath = path.join(out, logFile(e));
    rmSync(outFile, { force: true });
    // Recorded before the client starts: from here on the job may exist.
    Object.assign(e, {
      status: "submission_uncertain",
      jobId: null,
      submittedAt: now(),
      finishedAt: null,
      costUsd: null,
    });
    save();
    console.log(`${tag(e)}: submitting`);
    let exitCode: number | null;
    try {
      exitCode = await runClient({
        python: python(mircoDir),
        args: clientArgs({
          city: cityLabel(c),
          pdf: pdfs[c.id],
          schema: path.join(out, "inputs/schema.json"),
          prompt: path.join(out, `inputs/user-prompt-${c.id}.md`),
          out: outFile,
        }),
        cwd: mircoDir,
        logPath,
        onJobId: (jobId) => {
          Object.assign(e, { status: "running", jobId });
          save();
          console.log(`${tag(e)}: running, job ${jobId}`);
        },
      });
    } catch (err) {
      // The client never started, so nothing was submitted.
      if (e.jobId === null) {
        Object.assign(e, { status: "pending", submittedAt: null });
        save();
      }
      throw err;
    }
    const outcome = submitOutcome(readFileSync(logPath, "utf8"));
    const jobId =
      e.jobId ?? (outcome.kind === "accepted" ? outcome.jobId : null);
    if (jobId === null && outcome.kind === "rejected") {
      Object.assign(e, rejectAttempt(e, outcome.status));
      save();
      console.log(
        `${tag(e)}: rejected by the service (${outcome.status}); recorded as failed, no job was created`,
      );
      return;
    }
    if (jobId === null && outcome.kind === "refused") {
      Object.assign(e, requeueAttempt(e));
      save();
      throw new SubmitRefused(outcome.status);
    }
    if (existsSync(outFile)) {
      const text = readFileSync(outFile, "utf8");
      writeFileSync(path.join(out, resultFile(e)), text);
      return finish(e, jobId, text);
    }
    Object.assign(e, settleAttempt(e, { jobId, envelope: null }));
    save();
    throw new Error(
      `client exited with ${exitCode} and saved no result. ${failureNote(jobId)}`,
    );
  };

  const resume = async (e: LedgerEntry) => {
    const jobId = e.jobId as string;
    console.log(`${tag(e)}: resuming job ${jobId}`);
    const deadline = Date.now() + CLIENT_TIMEOUT_S * 1000;
    for (;;) {
      // Read-only polling of the existing job; transient errors are retried.
      const state = await api(`/v1/extractions/${jobId}`)
        .then(async (r) => ((await r.json()) as { status?: string }).status)
        .catch((err) => {
          console.error(`${tag(e)}: polling job ${jobId}: ${message(err)}`);
          return undefined;
        });
      if (state && TERMINAL.has(state)) break;
      if (Date.now() > deadline)
        throw new Error(
          `job ${jobId} is still ${state ?? "unknown"} after ${CLIENT_TIMEOUT_S} s; start again to keep waiting`,
        );
      await sleep(POLL_MS);
    }
    const text = await (await api(`/v1/extractions/${jobId}/result`)).text();
    writeFileSync(path.join(out, resultFile(e)), text);
    await finish(e, jobId, text);
  };

  const { stopReason, notRun, refusedStatus } = await schedule({
    ledger: entries,
    capUsd,
    parallel: PARALLEL,
    submit,
    resume,
  });

  writeManifest(out, path.basename(out), manifestEntries(entries, pdfs));
  const spent = entries.reduce((sum, e) => sum + (e.costUsd ?? 0), 0);
  const count = (s: LedgerStatus) =>
    entries.filter((e) => e.status === s).length;
  const rejected = entries.filter(isRejected);
  console.log(
    `completed ${count("completed")}, failed ${count("failed") - rejected.length}, rejected ${rejected.length}, unsaved ${entries.length - count("completed") - count("failed")}; spent ${usd(spent)} of the ${usd(capUsd)} cap`,
  );
  const names = (list: LedgerEntry[]) => list.map(tag).join(", ");
  if (rejected.length)
    console.log(
      `Rejected by the service: ${rejected.map((e) => `${tag(e)} (${e.reason?.slice("rejected_".length)})`).join(", ")}.`,
    );
  const left = (action: ReturnType<typeof nextAction>) =>
    entries.filter((e) => nextAction(e) === action);
  if (stopReason === "cap")
    console.error(
      `Stopped: cost passed the ${usd(capUsd)} cap. Not run: ${names(notRun.filter((e) => e.status === "pending"))}.`,
    );
  if (left("stop").length)
    console.error(
      `Stopped on an uncertain submission (${names(left("stop"))}): ${UNCERTAIN_NOTE} The next start submits nothing until this is resolved.`,
    );
  if (left("resume").length)
    console.error(
      `Running on the service: ${names(left("resume"))}. Start again with the same --out to resume them by job ID.`,
    );
  if (left("submit").length)
    console.error(`Not submitted: ${names(left("submit"))}.`);
  if (refusedStatus !== undefined) {
    console.error(
      `Stopped: the service refused a submit with HTTP ${refusedStatus} (${refusalHint(refusedStatus)}); no job was created. Fix it, then start again: the pending attempts are submitted then.`,
    );
    // An uncertain submit still needs the manual recovery of exit 3.
    if (!left("stop").length) return 2;
  }
  return stopReason || entries.some((e) => nextAction(e) !== "skip") ? 3 : 0;
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      // Unexpected errors: one line, no stack trace, exit 2 like setup errors.
      console.error(message(err));
      process.exitCode = 2;
    });
}
