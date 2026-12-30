/**
 * Runs one job of the replay path in one call, and saves its output through
 * run-output.ts. The page text is given (a saved OCR file read by
 * `pageTextFromOcrResult`) and so is the method, so nothing is downloaded, no
 * OCR runs and no lease is taken. PR 3's runner adds claim, lease, retry, the
 * download and OCR. Used by scripts/pdf-extraction/run-replay.ts and the tests.
 *
 * A stage that fails (a failed method step, an ExtractionStageError, candidates
 * that do not match the adapter's schema) records its row as failed and fails
 * the run with a fixed message. Any other error, such as a failed upload or
 * database call, is thrown and leaves the job running, for a retry.
 */
import { col, fn, literal, Op } from "sequelize";
import { db } from "@/models";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import {
  ExtractionStageError,
  type ExtractionMethodInput,
  type FailureCode,
  type PdfDataExtractionMethod,
  type SourceArtifact,
  type Stage,
} from "../contracts";
import type { PageTextResult } from "../page-text";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "../pipeline";
import { estimateCost } from "../pricing";
import { defaultTextMatch } from "../text-match";
import { verifyObservations } from "../verify-evidence";
import { registry } from "./citycatalyst";
import {
  completeRun,
  failRun,
  type RunOutputDeps,
  saveSourceArtifacts,
  saveStageArtifact,
} from "./run-output";

export interface ReplayRunDeps extends RunOutputDeps {
  /** The text of each page, with one source artifact per page. */
  pageText: PageTextResult;
  /** The method the job is pinned to. */
  method: PdfDataExtractionMethod;
}

/**
 * What a failed run says, by code. Fixed, so no exception text and no
 * document content reach the job.
 */
const FAILURE_MESSAGES: Record<FailureCode, string> = {
  no_saved_response: "No saved response exists for this document and adapter",
  invalid_model_output:
    "The model output is not valid or does not match the adapter's output schema",
  source_unavailable: "The source document is unavailable",
  source_changed: "The source document changed since it was submitted",
  page_text_failed: "The text of the document's pages could not be read",
  attempts_exhausted: "The run used all its attempts",
  result_unavailable: "A stored object of the run is unavailable",
  internal_error: "The run failed with an internal error",
};
const PENDING_MESSAGE = "The replay path does not resume a pending method step";

type StageOutcome<T> =
  { ok: true; value: T } | { ok: false; code: FailureCode };

/** Runs a stage's work: an ExtractionStageError is its failure, any other error is thrown. */
async function runStage<T>(
  work: () => T | Promise<T>,
): Promise<StageOutcome<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof ExtractionStageError) {
      return { ok: false, code: error.code };
    }
    throw error;
  }
}

/**
 * Sets the job running for its next attempt and returns it as saved. A job
 * that completed or failed does not start. The first attempt's start is kept,
 * as `claimPdfOcrJobs` keeps it.
 */
async function startAttempt(
  job: PdfExtractionJob,
  now: Date,
): Promise<PdfExtractionJob> {
  const [updated, rows] = await db.models.PdfExtractionJob.update(
    {
      status: "running",
      attemptCount: literal("attempt_count + 1"),
      startedAt: fn("COALESCE", col("started_at"), now),
    },
    {
      where: {
        id: job.id,
        resultKey: null,
        status: { [Op.in]: ["queued", "running"] },
      },
      returning: true,
    },
  );
  if (updated === 0)
    throw new Error(`The run ${job.id} is completed or failed`);
  return rows[0];
}

/** The page's text that the artifact's content hash is of. */
function pageContent(pageText: PageTextResult, artifact: SourceArtifact) {
  const page = pageText.pages.get(artifact.page);
  if (!page) throw new Error(`No page text for ${artifact.id}`);
  return { page: page.page, text: page.text };
}

/**
 * Runs the job from its request to its result and saves each stage. Returns
 * how the run ended. Throws, changing nothing, when the job is pinned to
 * another method or has already ended.
 */
export async function runReplayJob(
  job: PdfExtractionJob,
  deps: ReplayRunDeps,
): Promise<"completed" | "failed"> {
  const { method, pageText } = deps;
  if (job.methodId !== method.id || job.methodVersion !== method.version) {
    throw new Error(
      `The run ${job.id} is pinned to the method ${job.methodId}@${job.methodVersion}, not ${method.id}@${method.version}`,
    );
  }
  const submission = await db.models.PdfExtractionSubmission.findByPk(
    job.submissionId,
  );
  if (!submission) throw new Error(`The run ${job.id} has no submission`);
  const run = await startAttempt(job, deps.now());
  const attempt = run.attemptCount;

  const saveOk = (
    stage: Stage,
    content: unknown,
    inputArtifactIds: string[],
    startedAt: Date,
  ) =>
    saveStageArtifact(
      run,
      { attempt, stage, content, outcome: "ok", inputArtifactIds, startedAt },
      deps,
    );
  /** Records the stage as failed, with its partial content if any, and fails the run. */
  const fail = async (failure: {
    stage: Stage;
    code: FailureCode;
    inputArtifactIds: string[];
    startedAt: Date;
    content?: unknown;
    message?: string;
  }) => {
    await saveStageArtifact(
      run,
      {
        attempt,
        stage: failure.stage,
        content: failure.content ?? null,
        outcome: "failed",
        errorCode: failure.code,
        inputArtifactIds: failure.inputArtifactIds,
        startedAt: failure.startedAt,
      },
      deps,
    );
    await failRun(
      run,
      {
        code: failure.code,
        message: failure.message ?? FAILURE_MESSAGES[failure.code],
      },
      deps,
    );
    return "failed" as const;
  };

  // request: what the run was asked and what it is pinned to.
  let startedAt = deps.now();
  const resolved = await runStage(() =>
    registry.getAdapter(job.adapterId, job.adapterVersion),
  );
  if (!resolved.ok) {
    return fail({
      stage: "request",
      code: resolved.code,
      inputArtifactIds: [],
      startedAt,
    });
  }
  const adapter = resolved.value;
  const request = await saveOk(
    "request",
    {
      request: submission.request,
      contentHash: job.contentHash,
      adapter: { id: adapter.id, version: adapter.version },
      method: { id: method.id, version: method.version },
      pinnedConfig: job.pinnedConfig,
    },
    [],
    startedAt,
  );

  // source: the text of each page, which the model reads and code checks.
  const sourceArtifacts = await saveSourceArtifacts(
    run,
    attempt,
    pageText.sourceArtifacts.map((artifact) => ({
      artifact,
      content: pageContent(pageText, artifact),
    })),
    deps,
  );
  const sourceRows = await db.models.PdfExtractionArtifact.findAll({
    where: { jobId: run.id, attempt, stage: "source" },
    attributes: ["id", "sourceArtifactId"],
  });
  /** The rows of the artifacts' stored content. */
  const sourceRowIds = (artifacts: SourceArtifact[]) =>
    artifacts.flatMap((artifact) =>
      sourceRows
        .filter((row) => row.sourceArtifactId === artifact.id)
        .map((row) => row.id),
    );

  // extraction: the method's output.
  startedAt = deps.now();
  const extractionInputs = [request.id, ...sourceRowIds(sourceArtifacts)];
  const input: ExtractionMethodInput = {
    source: { documentId: job.documentId, version: job.documentVersion },
    contentHash: job.contentHash,
    adapter: { id: adapter.id, version: adapter.version },
    scope: submission.request.scope,
    context: submission.request.context,
    sourceArtifacts,
  };
  const started = await runStage(() => method.start(input, job.id));
  if (!started.ok) {
    return fail({
      stage: "extraction",
      code: started.code,
      inputArtifactIds: extractionInputs,
      startedAt,
    });
  }
  const step = started.value;
  if (step.state === "pending") {
    return fail({
      stage: "extraction",
      code: "internal_error",
      message: PENDING_MESSAGE,
      inputArtifactIds: extractionInputs,
      startedAt,
    });
  }
  if (step.state === "failed") {
    return fail({
      stage: "extraction",
      code: step.issue.code,
      inputArtifactIds: extractionInputs,
      startedAt,
      content:
        step.rawOutput === undefined ? null : { rawOutput: step.rawOutput },
    });
  }
  const extraction = await saveOk(
    "extraction",
    {
      rawOutput: step.rawOutput,
      candidates: step.candidates,
      sourceArtifacts: step.sourceArtifacts,
      usage: step.usage,
    },
    extractionInputs,
    startedAt,
  );
  // What the model was given: its quotes are checked against these.
  const given = step.sourceArtifacts;

  // parsing
  startedAt = deps.now();
  const parsing = await runStage(() =>
    parseCandidates(adapter, step.candidates),
  );
  if (!parsing.ok) {
    return fail({
      stage: "parsing",
      code: parsing.code,
      inputArtifactIds: [extraction.id],
      startedAt,
    });
  }
  const parsed = parsing.value;
  const parsingRow = await saveOk(
    "parsing",
    parsed,
    [extraction.id],
    startedAt,
  );

  // verification
  startedAt = deps.now();
  const verificationInputs = [parsingRow.id, ...sourceRowIds(given)];
  const verifying = await runStage(() =>
    verifyObservations(
      parsed.output,
      pageText.pages,
      defaultTextMatch,
      adapter,
      given,
      pageText.documentPages,
    ),
  );
  if (!verifying.ok) {
    return fail({
      stage: "verification",
      code: verifying.code,
      inputArtifactIds: verificationInputs,
      startedAt,
    });
  }
  const verification = verifying.value;
  const verificationRow = await saveOk(
    "verification",
    verification,
    verificationInputs,
    startedAt,
  );

  // conversion
  startedAt = deps.now();
  const conversionInputs = [parsingRow.id, verificationRow.id];
  const converting = await runStage(() =>
    convertObservations(parsed, verification, adapter),
  );
  if (!converting.ok) {
    return fail({
      stage: "conversion",
      code: converting.code,
      inputArtifactIds: conversionInputs,
      startedAt,
    });
  }
  const conversion = converting.value;
  const conversionRow = await saveOk(
    "conversion",
    conversion,
    conversionInputs,
    startedAt,
  );

  // result
  startedAt = deps.now();
  const lineage = {
    rawOutputRef: extraction.id,
    verificationRef: verificationRow.id,
    conversionRef: conversionRow.id,
  };
  const building = await runStage(() =>
    buildCheckedResult({
      runId: run.id,
      source: input.source,
      adapter,
      parsed,
      verification,
      conversion,
      pageText,
      sourceArtifacts: given,
      lineage,
    }),
  );
  if (!building.ok) {
    return fail({
      stage: "result",
      code: building.code,
      inputArtifactIds: Object.values(lineage),
      startedAt,
    });
  }
  await completeRun(
    run,
    { result: building.value, usage: estimateCost(step.usage) },
    deps,
  );
  return "completed";
}
