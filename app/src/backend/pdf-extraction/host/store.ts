/**
 * The database side of the PDF extractor: a submission and its jobs. Only
 * host/ uses these tables. The objects a run stores are JSON in S3
 * (s3-artifact-store.ts); the rows hold their keys and decide what exists.
 */
import { createHash } from "node:crypto";
import { type Transaction, UniqueConstraintError } from "sequelize";
import * as z from "zod/v4";
import { db } from "@/models";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import type { PdfExtractionSubmission } from "@/models/PdfExtractionSubmission";
import type { ExtractionRequest } from "../contracts";

/** A job to queue: one adapter on one document version, pinned to its method. */
export interface NewJob {
  documentId: string;
  documentVersion: number;
  contentHash: string;
  categories: string[];
  adapterId: string;
  adapterVersion: string;
  methodId: string;
  methodVersion: string;
  /** Resource hashes, rule versions and code revision the run is pinned to. */
  pinnedConfig: Record<string, unknown>;
}

export interface NewSubmission {
  scopeKey: string;
  requestingModule: string;
  idempotencyKey: string;
  inputFingerprint: string;
  request: ExtractionRequest;
  traceId: string;
  createdByUserId: string | null;
  jobs: NewJob[];
}

/** Whether JSON.stringify leaves the value out of an object. */
const hasNoJson = (value: unknown) =>
  value === undefined ||
  typeof value === "function" ||
  typeof value === "symbol";

/**
 * JSON with the keys of every object sorted and arrays kept in order, so a
 * value gives the same text whatever order its keys were built in. Like
 * JSON.stringify it uses `toJSON`, leaves out a property with no JSON value
 * (undefined, a function) and writes such an array item as null.
 */
function canonicalJson(value: unknown): string {
  if (hasNoJson(value)) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const { toJSON } = value as { toJSON?: unknown };
  if (typeof toJSON === "function") return canonicalJson(toJSON.call(value));
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const members = Object.keys(record)
    .sort()
    .filter((key) => !hasNoJson(record[key]))
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${members.join(",")}}`;
}

/**
 * The SHA-256 (hex) of the request without its idempotency key: what a retry
 * with the same key must repeat. The submission service compares it with the
 * stored one. Changing how the text is built changes every fingerprint, so a
 * retry across that deploy would be refused as a reused key.
 */
export function fingerprintRequest(request: ExtractionRequest): string {
  const { idempotencyKey: _idempotencyKey, ...inputs } = request;
  return createHash("sha256")
    .update(canonicalJson(inputs), "utf8")
    .digest("hex");
}

/**
 * The access scope an idempotency key is unique in: the document's city, else
 * its project, else its organization.
 */
export function scopeKeyForDocument(document: {
  cityId?: string | null;
  projectId?: string | null;
  organizationId?: string | null;
}): string {
  if (document.cityId) return `city:${document.cityId}`;
  if (document.projectId) return `project:${document.projectId}`;
  if (document.organizationId) {
    return `organization:${document.organizationId}`;
  }
  throw new Error("The document has no city, project or organization");
}

/** A submission's jobs, one per adapter, ordered by adapter. */
function jobsOf(
  submissionId: string,
  transaction?: Transaction,
): Promise<PdfExtractionJob[]> {
  return db.models.PdfExtractionJob.findAll({
    where: { submissionId },
    order: [
      ["adapterId", "ASC"],
      ["id", "ASC"],
    ],
    transaction,
  });
}

/**
 * Saves a submission and its queued jobs in one transaction. When the scope,
 * module and key already have a submission, the insert violates the unique
 * constraint and the transaction rolls back; the submission that holds the key
 * is read with its jobs and returned with `created: false`. A simultaneous
 * call's insert waits for the first to commit, so it reads complete jobs. The
 * fingerprints are not compared here: the submission service does that.
 */
export async function createSubmissionWithJobs(input: NewSubmission): Promise<{
  created: boolean;
  submission: PdfExtractionSubmission;
  jobs: PdfExtractionJob[];
}> {
  const sequelize = db.sequelize;
  if (!sequelize) throw new Error("Database not initialized");
  const { jobs, ...submission } = input;
  try {
    return await sequelize.transaction(async (transaction) => {
      const saved = await db.models.PdfExtractionSubmission.create(submission, {
        transaction,
      });
      await db.models.PdfExtractionJob.bulkCreate(
        jobs.map((job) => ({ ...job, submissionId: saved.id })),
        { transaction },
      );
      return {
        created: true,
        submission: saved,
        jobs: await jobsOf(saved.id, transaction),
      };
    });
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error;
    const existing = await db.models.PdfExtractionSubmission.findOne({
      where: {
        scopeKey: input.scopeKey,
        requestingModule: input.requestingModule,
        idempotencyKey: input.idempotencyKey,
      },
    });
    if (!existing) throw error;
    return {
      created: false,
      submission: existing,
      jobs: await jobsOf(existing.id),
    };
  }
}

/**
 * The job of a run, or null. A run ID is a UUID; any other text finds nothing
 * instead of failing the query.
 */
export async function findJob(runId: string): Promise<PdfExtractionJob | null> {
  if (!z.guid().safeParse(runId).success) return null;
  return db.models.PdfExtractionJob.findByPk(runId);
}
