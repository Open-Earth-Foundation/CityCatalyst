import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import env from "@next/env";
import { createHash, randomUUID } from "node:crypto";
import { Op } from "sequelize";
import type { ExtractionRequest } from "@/backend/pdf-extraction/contracts";
import {
  createSubmissionWithJobs,
  findJob,
  fingerprintRequest,
  type NewJob,
  scopeKeyForDocument,
} from "@/backend/pdf-extraction/host/store";
import { db } from "@/models";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";

const sha256 = (text: string | Buffer) =>
  createHash("sha256").update(text).digest("hex");

function requestFor(documentId: string): ExtractionRequest {
  return {
    contractVersion: "1",
    requestingModule: "ghgi",
    ingestItemId: "item_41",
    idempotencyKey: randomUUID(),
    source: { documentId, version: 1 },
    requestedCategories: ["inventory_emissions"],
    documentType: "inventory_report",
    scope: { mode: "full_document" },
    context: { reportingYear: 2024, inventoryBoundary: "citywide" },
  };
}

describe("fingerprintRequest", () => {
  const request: ExtractionRequest = {
    contractVersion: "1",
    requestingModule: "ghgi",
    idempotencyKey: "02df9383-aeed-4523-86b8-33c085e01851",
    source: { documentId: "9b2f6c1e-7d4a-4f0b-8a55-0c1d2e3f4a5b", version: 1 },
    requestedCategories: ["inventory_emissions"],
    documentType: "inventory_report",
    scope: { mode: "full_document" },
    context: { reportingYear: 2024, inventoryBoundary: "citywide" },
  };

  it("is the SHA-256 of the request's JSON with sorted keys and without the idempotency key", () => {
    // Pinned: a change of this text changes every stored fingerprint, and a
    // retry after a deploy would then be refused as a reused key.
    const canonical =
      '{"context":{"inventoryBoundary":"citywide","reportingYear":2024},' +
      '"contractVersion":"1","documentType":"inventory_report",' +
      '"requestedCategories":["inventory_emissions"],"requestingModule":"ghgi",' +
      '"scope":{"mode":"full_document"},' +
      '"source":{"documentId":"9b2f6c1e-7d4a-4f0b-8a55-0c1d2e3f4a5b","version":1}}';
    expect(fingerprintRequest(request)).toBe(sha256(canonical));
  });

  it("ignores the order of keys at every level", () => {
    const reordered: ExtractionRequest = {
      context: { inventoryBoundary: "citywide", reportingYear: 2024 },
      scope: { mode: "full_document" },
      source: {
        version: 1,
        documentId: "9b2f6c1e-7d4a-4f0b-8a55-0c1d2e3f4a5b",
      },
      documentType: "inventory_report",
      requestedCategories: ["inventory_emissions"],
      idempotencyKey: "02df9383-aeed-4523-86b8-33c085e01851",
      requestingModule: "ghgi",
      contractVersion: "1",
    };
    expect(fingerprintRequest(reordered)).toBe(fingerprintRequest(request));
  });

  it("ignores the idempotency key and an optional field left undefined", () => {
    expect(
      fingerprintRequest({
        ...request,
        idempotencyKey: randomUUID(),
        ingestItemId: undefined,
      }),
    ).toBe(fingerprintRequest(request));
  });

  it("changes with the reporting year", () => {
    expect(
      fingerprintRequest({
        ...request,
        context: { reportingYear: 2023, inventoryBoundary: "citywide" },
      }),
    ).not.toBe(fingerprintRequest(request));
  });

  it("keeps arrays in order", () => {
    const ab = { ...request, requestedCategories: ["a", "b"] };
    const ba = { ...request, requestedCategories: ["b", "a"] };
    expect(fingerprintRequest(ab)).not.toBe(fingerprintRequest(ba));
  });
});

describe("scopeKeyForDocument", () => {
  const cityId = randomUUID();
  const projectId = randomUUID();
  const organizationId = randomUUID();

  it("prefers the city, then the project, then the organization", () => {
    expect(scopeKeyForDocument({ cityId, projectId, organizationId })).toBe(
      `city:${cityId}`,
    );
    expect(
      scopeKeyForDocument({ cityId: null, projectId, organizationId }),
    ).toBe(`project:${projectId}`);
    expect(scopeKeyForDocument({ organizationId })).toBe(
      `organization:${organizationId}`,
    );
  });

  it("throws for a document with no scope", () => {
    expect(() =>
      scopeKeyForDocument({
        cityId: null,
        projectId: null,
        organizationId: null,
      }),
    ).toThrow(Error);
  });
});

describe("the extraction submission store", () => {
  let data: TestData;
  let documentId: string;
  let contentHash: string;
  let scopeKey: string;
  let projectScopeKey: string;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    data = await createTestData({ cityName: "PDF extraction store city" });
    const bytes = Buffer.from(`%PDF-1.7 store test ${randomUUID()}`);
    const document = await db.models.IngestDocument.create({
      contentHash: sha256(bytes),
      originalFileName: "inventory.pdf",
      cityId: data.cityId,
      uploadedByUserId: data.userId,
      visibility: "city",
      markdownReady: false,
      data: bytes,
    });
    documentId = document.id;
    contentHash = document.contentHash;
    scopeKey = scopeKeyForDocument(document);
    projectScopeKey = `project:${data.projectId}`;
  });

  afterAll(async () => {
    // A submission's jobs go with it (ON DELETE CASCADE); the document can be
    // deleted only once no job points at it.
    await db.models.PdfExtractionSubmission.destroy({
      where: { scopeKey: { [Op.in]: [scopeKey, projectScopeKey] } },
    });
    await db.models.IngestDocument.destroy({ where: { id: documentId } });
    await cleanupTestData(data);
    if (db.sequelize) await db.sequelize.close();
  });

  function newJob(overrides: Partial<NewJob> = {}): NewJob {
    return {
      documentId,
      documentVersion: 1,
      contentHash,
      categories: ["inventory_emissions"],
      adapterId: "ghgi.report_rows",
      adapterVersion: "1.0.0",
      methodId: "replay",
      methodVersion: "1",
      pinnedConfig: { promptSha256: "ab".repeat(32), codeRevision: "test" },
      ...overrides,
    };
  }

  function submissionFor(
    request: ExtractionRequest,
    jobs: NewJob[] = [newJob()],
  ) {
    return {
      scopeKey,
      requestingModule: request.requestingModule,
      idempotencyKey: request.idempotencyKey,
      inputFingerprint: fingerprintRequest(request),
      request,
      traceId: randomUUID(),
      createdByUserId: data.userId,
      jobs,
    };
  }

  const jobIds = (jobs: Array<{ id: string }>) => jobs.map((job) => job.id);

  it("saves the submission and one queued job per adapter", async () => {
    const request = requestFor(documentId);
    const input = submissionFor(request, [
      newJob(),
      newJob({ adapterId: "test.other", categories: ["other_category"] }),
    ]);

    const { created, submission, jobs } = await createSubmissionWithJobs(input);

    expect(created).toBe(true);
    const saved = await db.models.PdfExtractionSubmission.findByPk(
      submission.id,
    );
    expect(saved).toMatchObject({
      scopeKey,
      requestingModule: "ghgi",
      idempotencyKey: request.idempotencyKey,
      inputFingerprint: input.inputFingerprint,
      request,
      traceId: input.traceId,
      createdByUserId: data.userId,
    });
    expect(jobs).toHaveLength(2);
    const rows = await db.models.PdfExtractionJob.findAll({
      where: { submissionId: submission.id },
    });
    expect(rows.map((row) => row.id).sort()).toEqual(jobIds(jobs).sort());
    const job = rows.find((row) => row.adapterId === "ghgi.report_rows")!;
    expect(job).toMatchObject({
      submissionId: submission.id,
      documentId,
      documentVersion: 1,
      contentHash,
      categories: ["inventory_emissions"],
      adapterVersion: "1.0.0",
      methodId: "replay",
      methodVersion: "1",
      pinnedConfig: { promptSha256: "ab".repeat(32), codeRevision: "test" },
      status: "queued",
      attemptCount: 0,
      resultKey: null,
      resultSha256: null,
      usage: null,
      notificationStatus: null,
      contentPurgedAt: null,
    });
    expect(job.queuedAt).toBeInstanceOf(Date);
  });

  it("returns the first submission and the same jobs for a repeat", async () => {
    const request = requestFor(documentId);
    const first = await createSubmissionWithJobs(submissionFor(request));

    // A retry carries a new trace ID; the stored submission keeps the first.
    const repeat = await createSubmissionWithJobs(submissionFor(request));

    expect(repeat.created).toBe(false);
    expect(repeat.submission.id).toBe(first.submission.id);
    expect(repeat.submission.traceId).toBe(first.submission.traceId);
    expect(jobIds(repeat.jobs)).toEqual(jobIds(first.jobs));
    expect(
      await db.models.PdfExtractionJob.count({
        where: { submissionId: first.submission.id },
      }),
    ).toBe(1);
  });

  it("gives simultaneous identical submissions one submission and one set of jobs", async () => {
    const request = requestFor(documentId);
    const input = submissionFor(request, [
      newJob(),
      newJob({ adapterId: "test.other", categories: ["other_category"] }),
    ]);

    const results = await Promise.all(
      [1, 2, 3, 4].map(() => createSubmissionWithJobs(input)),
    );

    expect(results.filter((result) => result.created)).toHaveLength(1);
    const winner = results.find((result) => result.created)!;
    for (const result of results) {
      expect(result.submission.id).toBe(winner.submission.id);
      expect(jobIds(result.jobs)).toEqual(jobIds(winner.jobs));
    }
    expect(
      await db.models.PdfExtractionSubmission.count({
        where: { idempotencyKey: request.idempotencyKey },
      }),
    ).toBe(1);
    expect(
      await db.models.PdfExtractionJob.count({
        where: { submissionId: winner.submission.id },
      }),
    ).toBe(2);
  });

  it("returns the existing submission for its key without comparing fingerprints", async () => {
    // The submission service compares them and answers 409.
    const request = requestFor(documentId);
    const first = await createSubmissionWithJobs(submissionFor(request));
    const otherYear = {
      ...request,
      context: { reportingYear: 2023, inventoryBoundary: "citywide" },
    };

    const repeat = await createSubmissionWithJobs(submissionFor(otherYear));

    expect(repeat.created).toBe(false);
    expect(repeat.submission.id).toBe(first.submission.id);
    expect(repeat.submission.inputFingerprint).toBe(
      fingerprintRequest(request),
    );
    expect(repeat.submission.inputFingerprint).not.toBe(
      fingerprintRequest(otherYear),
    );
  });

  it("keeps a key apart per scope and per requesting module", async () => {
    const request = requestFor(documentId);
    const first = await createSubmissionWithJobs(submissionFor(request));

    const otherScope = await createSubmissionWithJobs({
      ...submissionFor(request),
      scopeKey: projectScopeKey,
    });
    const otherModule = await createSubmissionWithJobs({
      ...submissionFor(request),
      requestingModule: "other_module",
    });

    expect(otherScope.created).toBe(true);
    expect(otherModule.created).toBe(true);
    expect(
      new Set([
        first.submission.id,
        otherScope.submission.id,
        otherModule.submission.id,
      ]).size,
    ).toBe(3);
  });

  it("saves nothing when a job cannot be saved", async () => {
    const request = requestFor(documentId);
    // No document has this ID, so the job's foreign key fails.
    const broken = submissionFor(request, [
      newJob(),
      newJob({ documentId: randomUUID(), adapterId: "test.other" }),
    ]);

    await expect(createSubmissionWithJobs(broken)).rejects.toThrow();

    expect(
      await db.models.PdfExtractionSubmission.count({
        where: { idempotencyKey: request.idempotencyKey },
      }),
    ).toBe(0);
    const retry = await createSubmissionWithJobs(submissionFor(request));
    expect(retry.created).toBe(true);
    expect(retry.jobs).toHaveLength(1);
  });

  it("finds a job by its run ID, and nothing for an unknown or malformed one", async () => {
    const { jobs } = await createSubmissionWithJobs(
      submissionFor(requestFor(documentId)),
    );

    expect((await findJob(jobs[0].id))?.id).toBe(jobs[0].id);
    expect(await findJob(randomUUID())).toBeNull();
    expect(await findJob("not-a-run-id")).toBeNull();
  });

  it("has exactly the columns and indexes of the spec", async () => {
    const queryInterface = db.sequelize!.getQueryInterface();
    const columns = async (table: string) =>
      Object.keys(await queryInterface.describeTable(table)).sort();
    const indexes = async (table: string) =>
      (
        (await queryInterface.showIndex(table)) as unknown as Array<{
          name: string;
          unique: boolean;
          primary: boolean;
          fields: Array<{ attribute: string }>;
        }>
      )
        .filter((index) => !index.primary)
        .map((index) => ({
          name: index.name,
          unique: index.unique,
          fields: index.fields.map((field) => field.attribute),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

    expect(await columns("PdfExtractionSubmission")).toEqual(
      [
        "id",
        "scope_key",
        "requesting_module",
        "idempotency_key",
        "input_fingerprint",
        "request",
        "trace_id",
        "created_by_user_id",
        "created",
        "last_updated",
      ].sort(),
    );
    expect(await columns("PdfExtractionJob")).toEqual(
      [
        "id",
        "submission_id",
        "document_id",
        "document_version",
        "content_hash",
        "categories",
        "adapter_id",
        "adapter_version",
        "method_id",
        "method_version",
        "pinned_config",
        "status",
        "attempt_count",
        "run_after",
        "lease_owner",
        "lease_expires_at",
        "heartbeat_at",
        "checkpoint",
        "queued_at",
        "started_at",
        "completed_at",
        "error_code",
        "error_message",
        "result_key",
        "result_sha256",
        "usage",
        "notification_status",
        "notification_payload",
        "content_purged_at",
        "created",
        "last_updated",
      ].sort(),
    );
    expect(await columns("PdfExtractionArtifact")).toEqual(
      [
        "id",
        "job_id",
        "attempt",
        "stage",
        "source_artifact_id",
        "storage_key",
        "content_sha256",
        "byte_size",
        "input_artifact_ids",
        "outcome",
        "error_code",
        "started_at",
        "duration_ms",
        "created",
        "last_updated",
      ].sort(),
    );

    expect(await indexes("PdfExtractionSubmission")).toEqual([
      {
        name: "PdfExtractionSubmission_idempotency_key",
        unique: true,
        fields: ["scope_key", "requesting_module", "idempotency_key"],
      },
    ]);
    expect(await indexes("PdfExtractionJob")).toEqual([
      {
        name: "idx_pdf_extraction_job_document",
        unique: false,
        fields: ["document_id"],
      },
      {
        name: "idx_pdf_extraction_job_due",
        unique: false,
        fields: ["status", "run_after"],
      },
      {
        name: "idx_pdf_extraction_job_submission",
        unique: false,
        fields: ["submission_id"],
      },
    ]);
    expect(await indexes("PdfExtractionArtifact")).toEqual([
      {
        name: "idx_pdf_extraction_artifact_job_stage",
        unique: false,
        fields: ["job_id", "stage"],
      },
    ]);
  });
});
