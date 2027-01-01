import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import env from "@next/env";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Op } from "sequelize";
import {
  assertCanAccessIngestDocument,
  assertCanAccessIngestItem,
} from "@/backend/ingest/access";
import { SequelizeIngestDocumentPool } from "@/backend/ingest/IngestDocumentPoolService";
import { SequelizeIngestStore } from "@/backend/ingest/IngestStoreService";
import type { ExtractionRequest } from "@/backend/pdf-extraction/contracts";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import {
  DEFAULT_METHOD,
  submitExtraction,
} from "@/backend/pdf-extraction/host/service";
import { fingerprintRequest } from "@/backend/pdf-extraction/host/store";
import { NORMALIZE_RULE_VERSION } from "@/backend/pdf-extraction/normalize";
import { loadAdapterPrompt } from "@/backend/pdf-extraction/registry";
import { VERIFY_RULE_VERSION } from "@/backend/pdf-extraction/verify-evidence";
import { type AppSession, Auth } from "@/lib/auth";
import { db } from "@/models";
import { FeatureFlags, getServerFeatureFlags, logger } from "@/modules/shared";
import { apiHandler } from "@/util/api";
import { Roles } from "@/util/types";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";

const SAMPLE_PDF = readFileSync(
  path.join(process.cwd(), "tests/fixtures/path-c-sample-inventory.pdf"),
);
const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/**
 * The server flags are read once and cached, and hasServerFeatureFlag reads
 * the cached list, so a test switches the flag by editing that list.
 */
function setExtractorFlag(on: boolean): void {
  const flags = getServerFeatureFlags();
  const index = flags.indexOf(FeatureFlags.PDF_EXTRACTOR_SERVICE);
  if (on && index === -1) flags.push(FeatureFlags.PDF_EXTRACTOR_SERVICE);
  if (!on && index !== -1) flags.splice(index, 1);
}

function sessionFor(userId: string): AppSession {
  return {
    user: { id: userId, role: Roles.User },
    expires: "1h",
  } as AppSession;
}

type ThrownHttpError = { status: number; code?: string; data?: unknown };

/** The error a call rejects with; fails the test when it resolves. */
async function rejectionOf(
  promise: Promise<unknown>,
): Promise<ThrownHttpError> {
  try {
    await promise;
  } catch (error) {
    return error as ThrownHttpError;
  }
  throw new Error("Expected the call to reject");
}

/** Runs `work` with APP_VERSION set to `version` (unset for undefined). */
async function withAppVersion<T>(
  version: string | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const previous = process.env.APP_VERSION;
  if (version === undefined) delete process.env.APP_VERSION;
  else process.env.APP_VERSION = version;
  try {
    return await work();
  } finally {
    if (previous === undefined) delete process.env.APP_VERSION;
    else process.env.APP_VERSION = previous;
  }
}

describe("submitExtraction", () => {
  let own: TestData;
  let other: TestData;
  let session: AppSession;
  /** The sample PDF in a city the session's user is a member of. */
  let documentId: string;
  /** The sample PDF in a city the user has no access to. */
  let otherDocumentId: string;
  const ingestJobIds: string[] = [];

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    own = await createTestData({ cityName: "PDF extraction submit city" });
    other = await createTestData({
      cityName: "PDF extraction submit other city",
    });
    const city = await db.models.City.findByPk(own.cityId);
    await city!.addUser(own.userId);
    session = sessionFor(own.userId);
    const samplePdfIn = async (data: TestData) =>
      db.models.IngestDocument.create({
        contentHash: sha256(SAMPLE_PDF),
        originalFileName: "path-c-sample-inventory.pdf",
        cityId: data.cityId,
        uploadedByUserId: data.userId,
        visibility: "city",
        markdownReady: false,
        data: SAMPLE_PDF,
      });
    documentId = (await samplePdfIn(own)).id;
    otherDocumentId = (await samplePdfIn(other)).id;
    setExtractorFlag(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    setExtractorFlag(false);
    const cityIds = [own.cityId, other.cityId];
    // Jobs go with their submission (ON DELETE CASCADE); a document goes once
    // no job points at it, and a catalog row once no document does.
    await db.models.PdfExtractionSubmission.destroy({
      where: { scopeKey: { [Op.in]: cityIds.map((id) => `city:${id}`) } },
    });
    await db.models.IngestItem.destroy({
      where: { jobId: { [Op.in]: ingestJobIds } },
    });
    await db.models.IngestJob.destroy({
      where: { id: { [Op.in]: ingestJobIds } },
    });
    await db.models.IngestDocument.destroy({
      where: { cityId: { [Op.in]: cityIds } },
    });
    await db.models.NativeInputCatalog.destroy({
      where: { cityId: { [Op.in]: cityIds } },
    });
    await cleanupTestData(own);
    await cleanupTestData(other);
    if (db.sequelize) await db.sequelize.close();
  });

  /** A valid request; `overrides` replace top-level fields, valid or not. */
  function requestFor(
    id: string = documentId,
    overrides: Record<string, unknown> = {},
  ): ExtractionRequest {
    return {
      contractVersion: "1",
      requestingModule: "ghgi",
      idempotencyKey: randomUUID(),
      source: { documentId: id, version: 1 },
      requestedCategories: ["inventory_emissions"],
      documentType: "inventory_report",
      scope: { mode: "full_document" },
      context: { reportingYear: 2024, inventoryBoundary: "citywide" },
      ...overrides,
    } as ExtractionRequest;
  }

  const submissionsWithKey = (idempotencyKey: string) =>
    db.models.PdfExtractionSubmission.count({ where: { idempotencyKey } });

  const submissionsInOwnCity = () =>
    db.models.PdfExtractionSubmission.count({
      where: { scopeKey: `city:${own.cityId}` },
    });

  /** How many jobs the submission of a run has. */
  async function jobsOfSubmissionOf(runId: string): Promise<number> {
    const job = await db.models.PdfExtractionJob.findByPk(runId);
    return db.models.PdfExtractionJob.count({
      where: { submissionId: job!.submissionId },
    });
  }

  /** Another PDF in the user's city, with bytes of its own. */
  async function pdfInOwnCity(
    attributes: Record<string, unknown> = {},
  ): Promise<string> {
    const bytes = Buffer.from(`%PDF-1.7 submit test ${randomUUID()}`);
    const document = await db.models.IngestDocument.create({
      contentHash: sha256(bytes),
      originalFileName: "inventory.pdf",
      cityId: own.cityId,
      uploadedByUserId: own.userId,
      visibility: "city",
      markdownReady: false,
      data: bytes,
      ...attributes,
    });
    return document.id;
  }

  /** An ingest item in a city: a module's destination for the values. */
  async function ingestItemIn(data: TestData): Promise<string> {
    const job = await db.models.IngestJob.create({
      moduleId: "ghgi",
      cityId: data.cityId,
    });
    ingestJobIds.push(job.id);
    const item = await db.models.IngestItem.create({
      jobId: job.id,
      originalFileName: "inventory.pdf",
      status: "pending",
    });
    return item.id;
  }

  it("queues one job per adapter, pinned to the adapter, the method and the configuration", async () => {
    const request = requestFor();

    const accepted = await withAppVersion(undefined, () =>
      submitExtraction(request, session),
    );

    expect(DEFAULT_METHOD).toEqual({ id: "replay", version: "1" });
    expect(accepted).toEqual({
      source: { documentId, version: 1 },
      jobs: [
        {
          runId: expect.any(String),
          categories: ["inventory_emissions"],
          adapter: { id: ghgiAdapter.id, version: ghgiAdapter.version },
          status: "queued",
        },
      ],
    });
    const job = await db.models.PdfExtractionJob.findByPk(
      accepted.jobs[0].runId,
    );
    expect(job).toMatchObject({
      documentId,
      documentVersion: 1,
      categories: ["inventory_emissions"],
      adapterId: ghgiAdapter.id,
      adapterVersion: ghgiAdapter.version,
      methodId: "replay",
      methodVersion: "1",
      status: "queued",
      attemptCount: 0,
      resultKey: null,
    });
    expect(job!.pinnedConfig).toEqual({
      resourceHashes: loadAdapterPrompt(ghgiAdapter).resourceHashes,
      verifyRuleVersion: VERIFY_RULE_VERSION,
      normalizeRuleVersion: NORMALIZE_RULE_VERSION,
      codeRevision: null,
    });
    const submission = await db.models.PdfExtractionSubmission.findByPk(
      job!.submissionId,
    );
    expect(submission).toMatchObject({
      scopeKey: `city:${own.cityId}`,
      requestingModule: "ghgi",
      idempotencyKey: request.idempotencyKey,
      inputFingerprint: fingerprintRequest(request),
      request,
      traceId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      createdByUserId: own.userId,
    });
  });

  it("pins the app's version as the code revision", async () => {
    const accepted = await withAppVersion("1.31.0-test", () =>
      submitExtraction(requestFor(), session),
    );

    const job = await db.models.PdfExtractionJob.findByPk(
      accepted.jobs[0].runId,
    );
    expect(job!.pinnedConfig.codeRevision).toBe("1.31.0-test");
  });

  it("takes the job's content hash from the document row, never from the request", async () => {
    const accepted = await submitExtraction(requestFor(), session);

    const row = await db.models.IngestDocument.findByPk(documentId);
    const job = await db.models.PdfExtractionJob.findByPk(
      accepted.jobs[0].runId,
    );
    expect(job!.contentHash).toBe(row!.contentHash);
    expect(job!.contentHash).toBe(sha256(SAMPLE_PDF));

    // The request has no field for a hash.
    const withHash = requestFor(documentId, {
      source: { documentId, version: 1, contentHash: "ff".repeat(32) },
    });
    expect(
      await rejectionOf(submitExtraction(withHash, session)),
    ).toMatchObject({ status: 400, code: "invalid_request" });
    expect(await submissionsWithKey(withHash.idempotencyKey)).toBe(0);
  });

  it("returns the same runs with their current statuses for the same key and inputs", async () => {
    const request = requestFor();
    const first = await submitExtraction(request, session);
    const runId = first.jobs[0].runId;
    await db.models.PdfExtractionJob.update(
      { status: "failed", errorCode: "internal_error" },
      { where: { id: runId } },
    );

    // The same inputs, with their keys in another order.
    const { context, ...rest } = request;
    const repeat = await submitExtraction({ context, ...rest }, session);

    expect(repeat).toEqual({
      ...first,
      jobs: [{ ...first.jobs[0], status: "failed" }],
    });
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(1);
    expect(await jobsOfSubmissionOf(runId)).toBe(1);
  });

  it("returns the same runs to simultaneous identical submissions", async () => {
    const request = requestFor();

    const results = await Promise.all(
      [1, 2, 3, 4].map(() => submitExtraction(request, session)),
    );

    const runIds = results.map((result) => result.jobs.map((job) => job.runId));
    for (const ids of runIds) expect(ids).toEqual(runIds[0]);
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(1);
    expect(await jobsOfSubmissionOf(runIds[0][0])).toBe(1);
  });

  it("refuses the same key with another reporting year and queues nothing", async () => {
    const request = requestFor();
    const first = await submitExtraction(request, session);

    const error = await rejectionOf(
      submitExtraction(
        {
          ...request,
          context: { reportingYear: 2023, inventoryBoundary: "citywide" },
        },
        session,
      ),
    );

    expect(error).toMatchObject({
      status: 409,
      code: "idempotency_key_reused",
    });
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(1);
    expect(await jobsOfSubmissionOf(first.jobs[0].runId)).toBe(1);
  });

  it("denies a document the user cannot access as assertCanAccessIngestDocument does, and saves nothing", async () => {
    const document = await new SequelizeIngestDocumentPool().get(
      otherDocumentId,
    );
    const expected = await rejectionOf(
      assertCanAccessIngestDocument(session, document!),
    );
    const request = requestFor(otherDocumentId);

    const error = await rejectionOf(submitExtraction(request, session));

    expect([403, 404]).toContain(expected.status);
    expect(error.status).toBe(expected.status);
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
    expect(
      await db.models.PdfExtractionJob.count({
        where: { documentId: otherDocumentId },
      }),
    ).toBe(0);
  });

  // An anonymous caller learns nothing about the body or the document: the
  // answer is 401 before the service parses or reads anything.
  it.each([
    [
      "a malformed body",
      () => requestFor(documentId, { requestedCategories: [] }),
    ],
    ["an unknown document ID", () => requestFor(randomUUID())],
    ["a document the user could access", () => requestFor(documentId)],
  ])(
    "answers 401 without a session for %s, before reading anything, and saves nothing",
    async (_case, makeRequest) => {
      const read = jest.spyOn(SequelizeIngestDocumentPool.prototype, "get");
      const request = makeRequest();
      const before = await submissionsInOwnCity();

      const error = await rejectionOf(submitExtraction(request, null));

      expect(error.status).toBe(401);
      expect(read).not.toHaveBeenCalled();
      expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
      expect(await submissionsInOwnCity()).toBe(before);
    },
  );

  it("checks the flag before the session", async () => {
    setExtractorFlag(false);
    const error = await rejectionOf(
      submitExtraction(requestFor(), null),
    ).finally(() => setExtractorFlag(true));

    expect(error.status).toBe(404);
  });

  it("answers 404 when the flag is off, and saves nothing", async () => {
    const request = requestFor();

    setExtractorFlag(false);
    const error = await rejectionOf(submitExtraction(request, session)).finally(
      () => setExtractorFlag(true),
    );

    expect(error.status).toBe(404);
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
  });

  it("answers 404 for an unknown document", async () => {
    const error = await rejectionOf(
      submitExtraction(requestFor(randomUUID()), session),
    );

    expect(error.status).toBe(404);
  });

  it.each([
    [
      "a requesting module of 256 characters",
      { requestingModule: "m".repeat(256) },
      ["requestingModule"],
    ],
    ["no idempotency key", { idempotencyKey: undefined }, ["idempotencyKey"]],
    ["no category", { requestedCategories: [] }, ["requestedCategories"]],
  ])(
    "answers 400 invalid_request with the issues for %s, and saves nothing",
    async (_case, overrides, issuePath) => {
      const before = await submissionsInOwnCity();

      const error = await rejectionOf(
        submitExtraction(requestFor(documentId, overrides), session),
      );

      expect(error).toMatchObject({
        status: 400,
        code: "invalid_request",
        data: { issues: [expect.objectContaining({ path: issuePath })] },
      });
      expect(await submissionsInOwnCity()).toBe(before);
    },
  );

  it("answers 400 unknown_document_version for version 2, and saves nothing", async () => {
    const request = requestFor(documentId, {
      source: { documentId, version: 2 },
    });

    const error = await rejectionOf(submitExtraction(request, session));

    expect(error).toMatchObject({
      status: 400,
      code: "unknown_document_version",
    });
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
  });

  it("answers 400 no_adapter_for_category for a category no adapter takes, and saves nothing", async () => {
    const request = requestFor(documentId, {
      requestedCategories: ["inventory_emissions", "unknown_category"],
    });

    const error = await rejectionOf(submitExtraction(request, session));

    expect(error).toMatchObject({
      status: 400,
      code: "no_adapter_for_category",
    });
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
  });

  it("answers 400 invalid_context with the adapter's issues for a context without a reporting year", async () => {
    const request = requestFor(documentId, {
      context: { inventoryBoundary: "citywide" },
    });

    const error = await rejectionOf(submitExtraction(request, session));

    expect(error).toMatchObject({
      status: 400,
      code: "invalid_context",
      data: {
        issues: [expect.objectContaining({ path: ["reportingYear"] })],
      },
    });
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
  });

  it.each([
    [
      "withdrawn",
      async () => {
        const id = await pdfInOwnCity();
        await new SequelizeIngestDocumentPool().withdraw(id);
        return id;
      },
    ],
    [
      "superseded",
      async () => {
        const id = await pdfInOwnCity();
        const replacement = await pdfInOwnCity();
        await new SequelizeIngestDocumentPool().supersede(id, replacement);
        return id;
      },
    ],
    [
      "whose bytes were purged",
      () => pdfInOwnCity({ data: null, bytesPurgedAt: new Date() }),
    ],
    [
      "that is no PDF",
      () =>
        pdfInOwnCity({
          originalFileName: "inventory.csv",
          data: Buffer.from(`year,total\n2024,${randomUUID()}\n`),
        }),
    ],
    // A concept-note attachment: the ingest pool does not reuse one either
    // until it is marked as a city document.
    [
      "that is a concept-note attachment",
      () => pdfInOwnCity({ visibility: "run" }),
    ],
  ])(
    "answers 409 document_unavailable for a document %s, and saves nothing",
    async (_case, createDocument) => {
      const id = await createDocument();

      const error = await rejectionOf(
        submitExtraction(requestFor(id), session),
      );

      expect(error).toMatchObject({
        status: 409,
        code: "document_unavailable",
      });
      expect(
        await db.models.PdfExtractionJob.count({ where: { documentId: id } }),
      ).toBe(0);
    },
  );

  it.each([
    ["an unknown item ID", () => randomUUID()],
    ["text that is no item ID", () => "item_41"],
  ])(
    "answers 400 unknown_destination for %s, and saves nothing",
    async (_case, itemId) => {
      const request = requestFor(documentId, { ingestItemId: itemId() });

      const error = await rejectionOf(submitExtraction(request, session));

      expect(error).toMatchObject({
        status: 400,
        code: "unknown_destination",
      });
      expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
    },
  );

  it("denies a destination the user cannot access as assertCanAccessIngestItem does, and saves nothing", async () => {
    const itemId = await ingestItemIn(other);
    const store = new SequelizeIngestStore();
    const item = await store.getItem(itemId);
    const ingestJob = await store.getJob(item!.jobId);
    const expected = await rejectionOf(
      assertCanAccessIngestItem(session, ingestJob!, item!),
    );
    const request = requestFor(documentId, { ingestItemId: itemId });

    const error = await rejectionOf(submitExtraction(request, session));

    expect([403, 404]).toContain(expected.status);
    expect(error.status).toBe(expected.status);
    expect(await submissionsWithKey(request.idempotencyKey)).toBe(0);
  });

  it("accepts a destination the user can access and keeps it in the request", async () => {
    const itemId = await ingestItemIn(own);

    const accepted = await submitExtraction(
      requestFor(documentId, { ingestItemId: itemId }),
      session,
    );

    const job = await db.models.PdfExtractionJob.findByPk(
      accepted.jobs[0].runId,
    );
    const submission = await db.models.PdfExtractionSubmission.findByPk(
      job!.submissionId,
    );
    expect(submission!.request.ingestItemId).toBe(itemId);
  });

  it("logs each accepted submission with IDs only", async () => {
    const info = jest.spyOn(logger, "info");
    const request = requestFor();

    const first = await submitExtraction(request, session);
    await submitExtraction(request, session);

    const lines = info.mock.calls.filter(
      ([, message]) => message === "PDF extraction submission accepted",
    );
    const job = await db.models.PdfExtractionJob.findByPk(first.jobs[0].runId);
    const submission = await db.models.PdfExtractionSubmission.findByPk(
      job!.submissionId,
    );
    const ids = {
      traceId: submission!.traceId,
      runIds: [first.jobs[0].runId],
      documentId,
      requestingModule: "ghgi",
    };
    expect(lines.map(([fields]) => fields)).toEqual([
      { ...ids, created: true },
      { ...ids, created: false },
    ]);
    expect(JSON.stringify(lines)).not.toMatch(
      /citywide|reportingYear|inventoryBoundary/,
    );
  });

  it("reaches an API caller as { error: { message, code, data } }", async () => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    const handler = apiHandler(async (req, context) =>
      NextResponse.json(
        await submitExtraction(await req.json(), context.session),
        { status: 202 },
      ),
    );
    const post = (body: unknown) =>
      handler(
        new NextRequest(new URL("http://localhost:3000/api/v1/test"), {
          method: "POST",
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({}) },
      );
    const reused = requestFor();
    await submitExtraction(reused, session);

    const invalidContext = await post(
      requestFor(documentId, { context: { inventoryBoundary: "citywide" } }),
    );
    const conflict = await post({
      ...reused,
      context: { reportingYear: 2023 },
    });

    expect(invalidContext.status).toBe(400);
    expect(await invalidContext.json()).toEqual({
      error: {
        message: expect.any(String),
        code: "invalid_context",
        data: {
          issues: [expect.objectContaining({ path: ["reportingYear"] })],
        },
      },
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      error: { message: expect.any(String), code: "idempotency_key_reused" },
    });
  });
});
