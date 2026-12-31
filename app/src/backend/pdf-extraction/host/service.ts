/**
 * The service functions of the PDF extractor. The API routes call them, and a
 * CityCatalyst module (GHGI first, CC-1345) can call them directly.
 *
 * Errors are http-errors with a `code`. errorHandler in src/util/api.ts sends
 * one as `{ error: { message, code, data } }`, so Zod issues travel in
 * `data.issues`. A ZodError would not do: the core's schemas are zod/v4,
 * whose ZodError is not the zod (v3) class errorHandler recognizes, and it
 * would answer 500.
 */
import { randomUUID } from "node:crypto";
import createHttpError from "http-errors";
import * as z from "zod/v4";
import {
  assertCanAccessIngestDocument,
  assertCanAccessIngestItem,
} from "@/backend/ingest/access";
import { detectCoarseFileKind } from "@/backend/ingest/coarse-kind";
import type { IngestDocumentRecord } from "@/backend/ingest/document-pool";
import { SequelizeIngestDocumentPool } from "@/backend/ingest/IngestDocumentPoolService";
import { SequelizeIngestStore } from "@/backend/ingest/IngestStoreService";
import type { AppSession } from "@/lib/auth";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import { logger } from "@/modules/shared";
import {
  type AcceptedResponse,
  type ArtifactStore,
  type ExtractionAdapter,
  type ExtractionRequest,
  ExtractionStageError,
  extractionRequestSchema,
  type ResultView,
  type RunRecord,
  type RunStatus,
  type StoredResult,
  toSourceRef,
} from "../contracts";
import { NORMALIZE_RULE_VERSION } from "../normalize";
import { loadAdapterPrompt } from "../registry";
import { runStatusFrom, toResultView } from "../result-view";
import { VERIFY_RULE_VERSION } from "../verify-evidence";
import { registry } from "./citycatalyst";
import { assertPdfExtractorEnabled } from "./flag";
import { createS3ArtifactStore } from "./s3-artifact-store";
import {
  createSubmissionWithJobs,
  findJob,
  fingerprintRequest,
  type NewJob,
  scopeKeyForDocument,
} from "./store";

/** The method every job is pinned to until a request can name one. */
export const DEFAULT_METHOD = { id: "replay", version: "1" } as const;

/** The only document version a request may name. */
const DOCUMENT_VERSION = 1;

function parseRequest(request: unknown): ExtractionRequest {
  const parsed = extractionRequestSchema.safeParse(request);
  if (!parsed.success) {
    throw createHttpError(400, "Invalid request", {
      code: "invalid_request",
      data: { issues: parsed.error.issues },
    });
  }
  return parsed.data;
}

/**
 * Active (neither withdrawn nor superseded), with its bytes, no concept-note
 * attachment (`visibility: "run"`, which the ingest pool does not reuse either
 * until it is marked as a city document), and a PDF by the app's own file
 * kind: the extension, else the first bytes.
 */
function isAvailablePdf(document: IngestDocumentRecord): boolean {
  return (
    (document.availability ?? "active") === "active" &&
    !document.withdrawnAt &&
    !document.bytesPurgedAt &&
    document.visibility !== "run" &&
    detectCoarseFileKind(document.originalFileName, document.buffer) === "pdf"
  );
}

/** The destination exists and the caller may access it. */
async function assertCanAccessDestination(
  session: AppSession | null,
  ingestItemId: string,
): Promise<void> {
  const store = new SequelizeIngestStore();
  // An item ID is a UUID; any other text names no item instead of failing the query.
  const item = z.guid().safeParse(ingestItemId).success
    ? await store.getItem(ingestItemId)
    : null;
  const job = item ? await store.getJob(item.jobId) : null;
  if (!item || !job) {
    throw createHttpError(400, "Unknown destination", {
      code: "unknown_destination",
    });
  }
  await assertCanAccessIngestItem(session, job, item);
}

/**
 * The categories each adapter takes, in the order the request names them.
 * Throws 400 `no_adapter_for_category` for a category with no adapter or with
 * several.
 */
function categoriesByAdapter(
  request: ExtractionRequest,
): Map<ExtractionAdapter, string[]> {
  const groups = new Map<ExtractionAdapter, string[]>();
  for (const category of request.requestedCategories) {
    const adapter = registry.resolveAdapter(request.requestingModule, category);
    const categories = groups.get(adapter) ?? [];
    if (!categories.includes(category)) categories.push(category);
    groups.set(adapter, categories);
  }
  return groups;
}

function assertValidContext(
  adapter: ExtractionAdapter,
  context: unknown,
): void {
  const parsed = adapter.contextSchema.safeParse(context);
  if (!parsed.success) {
    throw createHttpError(400, `Invalid context for adapter ${adapter.id}`, {
      code: "invalid_context",
      data: { issues: parsed.error.issues },
    });
  }
}

/** What a job's result depends on besides its adapter and method versions. */
function pinnedConfigFor(adapter: ExtractionAdapter): Record<string, unknown> {
  return {
    resourceHashes: loadAdapterPrompt(adapter).resourceHashes,
    verifyRuleVersion: VERIFY_RULE_VERSION,
    normalizeRuleVersion: NORMALIZE_RULE_VERSION,
    // The app's release version, which next.config.mjs sets from package.json.
    // The environment has no commit SHA.
    codeRevision: process.env.APP_VERSION || null,
  };
}

/**
 * Queues an extraction of a stored PDF: one job per adapter the requested
 * categories resolve to, saved with the submission in one transaction.
 * Nothing executes a job yet, so a new job stays `queued`. A retry with the
 * same idempotency key and inputs gets the runs of the first call with their
 * current statuses; the same key with other inputs is a 409 and queues
 * nothing.
 *
 * No session is a 401 right after the flag check, before the body is parsed
 * or the document is read, so an anonymous caller cannot tell an existing
 * document from a missing one.
 */
export async function submitExtraction(
  request: unknown,
  session: AppSession | null,
): Promise<AcceptedResponse> {
  assertPdfExtractorEnabled();
  if (!session?.user) {
    throw new createHttpError.Unauthorized("Authentication required");
  }
  const parsed = parseRequest(request);
  const document = await new SequelizeIngestDocumentPool().get(
    parsed.source.documentId,
  );
  if (!document) {
    throw new createHttpError.NotFound("Ingest document not found");
  }
  await assertCanAccessIngestDocument(session, document);
  if (!isAvailablePdf(document)) {
    throw createHttpError(409, "The document is not an available PDF", {
      code: "document_unavailable",
    });
  }
  if (parsed.source.version !== DOCUMENT_VERSION) {
    throw createHttpError(400, "Unknown document version", {
      code: "unknown_document_version",
    });
  }
  if (parsed.ingestItemId !== undefined) {
    await assertCanAccessDestination(session, parsed.ingestItemId);
  }
  const groups = categoriesByAdapter(parsed);
  for (const adapter of groups.keys()) {
    assertValidContext(adapter, parsed.context);
  }

  const jobs: NewJob[] = [...groups].map(([adapter, categories]) => ({
    documentId: document.id,
    documentVersion: parsed.source.version,
    // The row's hash: the worker checks the bytes it downloads against it.
    contentHash: document.contentHash,
    categories,
    adapterId: adapter.id,
    adapterVersion: adapter.version,
    methodId: DEFAULT_METHOD.id,
    methodVersion: DEFAULT_METHOD.version,
    pinnedConfig: pinnedConfigFor(adapter),
  }));
  const inputFingerprint = fingerprintRequest(parsed);
  const saved = await createSubmissionWithJobs({
    scopeKey: scopeKeyForDocument(document),
    requestingModule: parsed.requestingModule,
    idempotencyKey: parsed.idempotencyKey,
    inputFingerprint,
    request: parsed,
    traceId: randomUUID(),
    createdByUserId: session.user.id,
    jobs,
  });
  if (
    !saved.created &&
    saved.submission.inputFingerprint !== inputFingerprint
  ) {
    throw createHttpError(
      409,
      "The idempotency key was already used with other inputs",
      { code: "idempotency_key_reused" },
    );
  }

  logger.info(
    {
      traceId: saved.submission.traceId,
      runIds: saved.jobs.map((job) => job.id),
      documentId: document.id,
      requestingModule: parsed.requestingModule,
      created: saved.created,
    },
    "PDF extraction submission accepted",
  );
  return {
    source: toSourceRef(parsed.source),
    jobs: saved.jobs.map((job) => ({
      runId: job.id,
      categories: job.categories,
      adapter: { id: job.adapterId, version: job.adapterVersion },
      status: job.status,
    })),
  };
}

/** A run that does not exist, or whose document does not. */
const runNotFound = () =>
  createHttpError(404, "Run not found", { code: "run_not_found" });

/** Withdrawn: by its catalog row, or by the stamp on the document row. */
function isWithdrawn(document: IngestDocumentRecord): boolean {
  return document.availability === "withdrawn" || !!document.withdrawnAt;
}

/**
 * The job of a run the session may read, checked on every call so that
 * access lost after the submission denies the read: the flag (404), a session
 * (401, before the run is loaded), the run (404 `run_not_found`), access to
 * its document as `assertCanAccessIngestDocument` decides, then a withdrawn
 * document (403 `document_unavailable`). A superseded document keeps its
 * identity, so its runs stay readable.
 */
async function readableJob(
  runId: string,
  session: AppSession | null,
): Promise<PdfExtractionJob> {
  assertPdfExtractorEnabled();
  if (!session?.user) {
    throw new createHttpError.Unauthorized("Authentication required");
  }
  const job = await findJob(runId);
  if (!job) throw runNotFound();
  // The job's foreign key keeps its document from being deleted. Without the
  // document there is no access to check, so nobody reads the run. The checks
  // need the scope and availability only, so the PDF's bytes stay unread.
  const document = await new SequelizeIngestDocumentPool().getMetadata(
    job.documentId,
  );
  if (!document) throw runNotFound();
  await assertCanAccessIngestDocument(session, document);
  if (isWithdrawn(document)) {
    throw createHttpError(403, "The run's document was withdrawn", {
      code: "document_unavailable",
    });
  }
  return job;
}

/**
 * A 503 `result_unavailable`, logged with the run ID and the key only, never
 * the object's content. http-errors marks a 5xx error as not exposed, which
 * errorHandler would answer with a 500, so this one is exposed to reach the
 * caller as a 503 with its code.
 */
function resultUnavailable(job: PdfExtractionJob) {
  logger.error(
    { runId: job.id, key: job.resultKey ?? null },
    "PDF extraction result unavailable",
  );
  return createHttpError(503, "The run's result is unavailable", {
    code: "result_unavailable",
    expose: true,
  });
}

/**
 * Whether a value read from the store is a result this code reads, and of
 * this run. The hash says only that the bytes are the ones recorded.
 */
function isStoredResultOf(
  job: PdfExtractionJob,
  value: unknown,
): value is StoredResult {
  if (typeof value !== "object" || value === null) return false;
  const { contractVersion, runId } = value as Partial<StoredResult>;
  return contractVersion === "1" && runId === job.id;
}

/**
 * The stored result of a completed run, read with the key and SHA-256 its
 * row records, never with a key built from the caller's run ID, and only
 * when it is of contract version "1" and of this run. The S3 store is created
 * only here, so a call that reads no result works without S3.
 */
async function readStoredResult(
  job: PdfExtractionJob,
  deps?: { store: ArtifactStore },
): Promise<StoredResult> {
  if (!job.resultKey || !job.resultSha256) throw resultUnavailable(job);
  const store = deps?.store ?? createS3ArtifactStore();
  let value: unknown;
  try {
    value = await store.getJson(job.resultKey, job.resultSha256);
  } catch (error) {
    if (
      error instanceof ExtractionStageError &&
      error.code === "result_unavailable"
    ) {
      throw resultUnavailable(job);
    }
    throw error;
  }
  if (!isStoredResultOf(job, value)) throw resultUnavailable(job);
  return value;
}

function runRecordOf(job: PdfExtractionJob): RunRecord {
  return {
    runId: job.id,
    source: { documentId: job.documentId, version: job.documentVersion },
    adapter: { id: job.adapterId, version: job.adapterVersion },
    status: job.status,
    queuedAt: job.queuedAt,
    startedAt: job.startedAt ?? null,
    completedAt: job.completedAt ?? null,
    errorCode: job.errorCode ?? null,
    errorMessage: job.errorMessage ?? null,
    usage: job.usage ?? null,
  };
}

/**
 * The status of a run, with its timings and usage. Only a completed run's
 * stored result is read, for what it implies (`summary`, `reviewRequired`,
 * `processingRequired`, `coverage`); a purged run reports its status with
 * those null. Errors: those of `readableJob`, and 503 `result_unavailable`
 * when the stored result cannot be read as recorded.
 */
export async function getRun(
  runId: string,
  session: AppSession | null,
  deps?: { store: ArtifactStore },
): Promise<RunStatus> {
  const job = await readableJob(runId, session);
  const stored =
    job.status === "completed" && !job.contentPurgedAt
      ? await readStoredResult(job, deps)
      : null;
  return runStatusFrom(runRecordOf(job), stored);
}

/**
 * The checked result of a completed run as the API returns it: the stored
 * result with what it implies. Errors: those of `readableJob`; 409
 * `run_not_completed` before the run completed (a failed run never does), 410
 * `result_purged` once its content was purged, 503 `result_unavailable` when
 * the stored result cannot be read as recorded.
 */
export async function getRunResult(
  runId: string,
  session: AppSession | null,
  deps?: { store: ArtifactStore },
): Promise<ResultView> {
  const job = await readableJob(runId, session);
  if (job.status !== "completed") {
    throw createHttpError(409, "The run has not completed", {
      code: "run_not_completed",
    });
  }
  if (job.contentPurgedAt) {
    throw createHttpError(410, "The run's result was purged", {
      code: "result_purged",
    });
  }
  return toResultView(await readStoredResult(job, deps));
}
