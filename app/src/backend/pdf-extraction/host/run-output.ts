/**
 * Saves what a run produces. Every object goes to the artifact store first,
 * then the database records its key, SHA-256 and size. The database decides
 * what exists: an object whose row was never written does not exist for
 * readers. Every key names the attempt that wrote it (artifact-keys.ts), so a
 * retry of a stage overwrites only its own attempt's object, and another
 * attempt never replaces an object a row records. PR 3's runner calls these
 * functions; in PR 2 the replay path does (replay-run.ts). Nothing here logs,
 * and the database holds no document content.
 */
import { db } from "@/models";
import type { PdfExtractionArtifact } from "@/models/PdfExtractionArtifact";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import { resultKey, sourceKey, stageKey } from "../artifact-keys";
import type {
  ArtifactStore,
  FailureCode,
  SourceArtifact,
  Stage,
  StoredResult,
  UsageRecord,
} from "../contracts";

export interface RunOutputDeps {
  store: ArtifactStore;
  now: () => Date;
}

const elapsedMs = (from: Date, to: Date) =>
  Math.max(0, to.getTime() - from.getTime());

/** An ended job holds no lease. */
const NO_LEASE = {
  leaseOwner: null,
  leaseExpiresAt: null,
  heartbeatAt: null,
} as const;

const hasResult = (runId: string) =>
  new Error(`The run ${runId} does not exist or already has a result`);

/**
 * Stores the content of each source artifact of an attempt, such as a page's
 * text, under the attempt's keys, then records one `source` row per artifact.
 * Returns the artifacts with `storageRef`, the key of their stored content.
 */
export async function saveSourceArtifacts(
  job: PdfExtractionJob,
  attempt: number,
  artifacts: Array<{ artifact: SourceArtifact; content: unknown }>,
  deps: RunOutputDeps,
): Promise<SourceArtifact[]> {
  // Within an attempt an ID is the object's key: two artifacts with one ID
  // would overwrite each other's content and leave a row whose hash is not of
  // its object.
  const ids = artifacts.map(({ artifact }) => artifact.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error("Each source artifact of a run needs its own ID");
  }
  const startedAt = deps.now();
  const stored = await Promise.all(
    artifacts.map(({ artifact, content }) =>
      deps.store.putJson(sourceKey(job.id, attempt, artifact.id), content),
    ),
  );
  const durationMs = elapsedMs(startedAt, deps.now());
  await db.models.PdfExtractionArtifact.bulkCreate(
    artifacts.map(({ artifact }, index) => ({
      jobId: job.id,
      attempt,
      stage: "source" as const,
      sourceArtifactId: artifact.id,
      storageKey: stored[index].key,
      contentSha256: stored[index].sha256,
      byteSize: stored[index].bytes,
      inputArtifactIds: [],
      outcome: "ok" as const,
      startedAt,
      durationMs,
    })),
  );
  return artifacts.map(({ artifact }, index) => ({
    ...artifact,
    storageRef: stored[index].key,
  }));
}

/**
 * Stores the content of one stage of an attempt, then records its row. A
 * stage with no content (a failure with nothing worth keeping) stores no
 * object, and its row has no key. `inputArtifactIds` are the rows whose
 * content the stage read. `durationMs` runs from `startedAt` to the call.
 */
export async function saveStageArtifact(
  job: PdfExtractionJob,
  input: {
    attempt: number;
    stage: Stage;
    content: unknown | null;
    outcome: "ok" | "failed";
    errorCode?: string;
    inputArtifactIds: string[];
    startedAt: Date;
  },
  deps: RunOutputDeps,
): Promise<PdfExtractionArtifact> {
  // A page's text and the checked result have keys of their own.
  if (
    input.content !== null &&
    (input.stage === "source" || input.stage === "result")
  ) {
    throw new Error(
      `The ${input.stage} stage stores its content through ${
        input.stage === "source" ? "saveSourceArtifacts" : "completeRun"
      }`,
    );
  }
  const durationMs = elapsedMs(input.startedAt, deps.now());
  const stored =
    input.content === null
      ? null
      : await deps.store.putJson(
          stageKey(job.id, input.attempt, input.stage),
          input.content,
        );
  return db.models.PdfExtractionArtifact.create({
    jobId: job.id,
    attempt: input.attempt,
    stage: input.stage,
    sourceArtifactId: null,
    storageKey: stored?.key ?? null,
    contentSha256: stored?.sha256 ?? null,
    byteSize: stored?.bytes ?? null,
    inputArtifactIds: input.inputArtifactIds,
    outcome: input.outcome,
    errorCode: input.errorCode ?? null,
    startedAt: input.startedAt,
    durationMs,
  });
}

/**
 * Stores the checked result under the key of the job's attempt, then, in one
 * transaction, sets the job's result key and hash, its usage, `completed` and
 * the pending notification, and records the `result` row of that attempt,
 * whose inputs are the result's lineage. `job` is the job as the runner's
 * attempt holds it: its `attemptCount` is the attempt being completed.
 *
 * The result key is set once. A run that has one is refused before anything
 * is uploaded. Two completions can still both pass that check; the update
 * touches only a job without a result key, so the second throws and records
 * nothing. Each attempt uploads to a key of its own, so the second upload
 * never replaces the object whose hash the first recorded. Two completions of
 * one attempt would share a key: PR 3's lease keeps one runner per attempt. A
 * failed upload or transaction leaves the job as it was.
 */
export async function completeRun(
  job: PdfExtractionJob,
  input: { result: StoredResult; usage: UsageRecord },
  deps: RunOutputDeps,
): Promise<void> {
  const sequelize = db.sequelize;
  if (!sequelize) throw new Error("Database not initialized");
  if (input.result.runId !== job.id) {
    throw new Error(`The result is not of the run ${job.id}`);
  }
  const attempt = job.attemptCount;
  const key = resultKey(job.id, attempt);
  const startedAt = deps.now();
  const current = await db.models.PdfExtractionJob.findByPk(job.id, {
    attributes: ["id", "resultKey"],
  });
  if (!current || current.resultKey != null) throw hasResult(job.id);

  const stored = await deps.store.putJson(key, input.result);
  const completedAt = deps.now();
  const { rawOutputRef, verificationRef, conversionRef } = input.result.lineage;
  await sequelize.transaction(async (transaction) => {
    const [updated] = await db.models.PdfExtractionJob.update(
      {
        status: "completed",
        resultKey: stored.key,
        resultSha256: stored.sha256,
        usage: input.usage,
        completedAt,
        notificationStatus: "pending",
        // The reference runStatusFrom reports for a completed run.
        notificationPayload: {
          runId: job.id,
          resultRef: `extraction-result:${job.id}`,
        },
        ...NO_LEASE,
      },
      { where: { id: job.id, resultKey: null }, transaction },
    );
    if (updated === 0) throw hasResult(job.id);
    await db.models.PdfExtractionArtifact.create(
      {
        jobId: job.id,
        attempt,
        stage: "result",
        sourceArtifactId: null,
        storageKey: stored.key,
        contentSha256: stored.sha256,
        byteSize: stored.bytes,
        inputArtifactIds: [rawOutputRef, verificationRef, conversionRef],
        outcome: "ok",
        startedAt,
        durationMs: elapsedMs(startedAt, completedAt),
      },
      { transaction },
    );
  });
}

/**
 * Ends a run without a result: `failed`, its error code and message, no
 * lease. Uploads nothing. The message is stored as given, so the caller
 * passes a fixed text, never an exception's message or document content. A
 * run with a result stays completed: failing it throws.
 */
export async function failRun(
  job: PdfExtractionJob,
  failure: { code: FailureCode; message: string },
  deps: RunOutputDeps,
): Promise<void> {
  const [updated] = await db.models.PdfExtractionJob.update(
    {
      status: "failed",
      errorCode: failure.code,
      errorMessage: failure.message,
      completedAt: deps.now(),
      ...NO_LEASE,
    },
    { where: { id: job.id, resultKey: null } },
  );
  if (updated === 0) throw hasResult(job.id);
}
