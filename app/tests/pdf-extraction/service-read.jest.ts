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
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Op } from "sequelize";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import { assertCanAccessIngestDocument } from "@/backend/ingest/access";
import { SequelizeIngestDocumentPool } from "@/backend/ingest/IngestDocumentPoolService";
import type {
  ExtractionRequest,
  PdfDataExtractionMethod,
  StoredResult,
} from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { runReplayJob } from "@/backend/pdf-extraction/host/replay-run";
import {
  getRun,
  getRunResult,
  submitExtraction,
} from "@/backend/pdf-extraction/host/service";
import {
  createReplayMethod,
  savedResponseName,
} from "@/backend/pdf-extraction/methods/replay";
import { toResultView } from "@/backend/pdf-extraction/result-view";
import type { AppSession } from "@/lib/auth";
import { db } from "@/models";
import type { IngestDocument } from "@/models/IngestDocument";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import { FeatureFlags, getServerFeatureFlags, logger } from "@/modules/shared";
import { Roles } from "@/util/types";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";
import { MemoryArtifactStore } from "./fixtures/memory-artifact-store";

// The sample PDF's content hash, which names its saved replay response.
const SAMPLE_HASH =
  "1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366";
const pageText = pageTextFromOcrResult(
  JSON.parse(
    readFileSync(
      path.join(process.cwd(), "tests/pdf-extraction/fixtures/sample-ocr.json"),
      "utf8",
    ),
  ) as MistralOcrResult,
);
const SAVED_RESPONSE = readFileSync(
  path.join(
    process.cwd(),
    "src/backend/pdf-extraction/methods/replay/responses",
    savedResponseName(SAMPLE_HASH, ghgiAdapter.id, ghgiAdapter.version),
  ),
  "utf8",
);
/** Replays the sample PDF's response whatever document a run is on. */
const replay = createReplayMethod(async () => SAVED_RESPONSE);
const noSavedResponse = createReplayMethod(async () => null);

const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/** A clock that moves one second at every reading, from now. */
function steppingClock(): () => Date {
  let time = Date.now();
  return () => new Date((time += 1000));
}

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

describe("getRun and getRunResult", () => {
  let own: TestData;
  let other: TestData;
  /** A member of the own city. */
  let session: AppSession;
  /** A member of the other city only. */
  let otherSession: AppSession;
  /** A PDF in the own city. */
  let documentId: string;
  /** A PDF in the other city. */
  let otherDocumentId: string;
  const store = new MemoryArtifactStore();

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    own = await createTestData({ cityName: "PDF extraction read city" });
    other = await createTestData({
      cityName: "PDF extraction read other city",
    });
    await (await db.models.City.findByPk(own.cityId))!.addUser(own.userId);
    await (await db.models.City.findByPk(other.cityId))!.addUser(other.userId);
    session = sessionFor(own.userId);
    otherSession = sessionFor(other.userId);
    documentId = await pdfIn(own);
    otherDocumentId = await pdfIn(other);
    setExtractorFlag(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    setExtractorFlag(false);
    const cityIds = [own.cityId, other.cityId];
    // Jobs go with their submission and artifact rows with their job (ON
    // DELETE CASCADE); a document goes once no job points at it, and a
    // catalog row once no document does.
    await db.models.PdfExtractionSubmission.destroy({
      where: { scopeKey: { [Op.in]: cityIds.map((id) => `city:${id}`) } },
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

  /** A PDF with bytes of its own in a city. */
  async function pdfIn(data: TestData): Promise<string> {
    const bytes = Buffer.from(`%PDF-1.7 read test ${randomUUID()}`);
    const document = await db.models.IngestDocument.create({
      contentHash: sha256(bytes),
      originalFileName: "inventory.pdf",
      cityId: data.cityId,
      uploadedByUserId: data.userId,
      visibility: "city",
      markdownReady: false,
      data: bytes,
    });
    return document.id;
  }

  function requestFor(id: string): ExtractionRequest {
    return {
      contractVersion: "1",
      requestingModule: "ghgi",
      idempotencyKey: randomUUID(),
      source: { documentId: id, version: 1 },
      requestedCategories: ["inventory_emissions"],
      documentType: "inventory_report",
      scope: { mode: "full_document" },
      context: { reportingYear: 2024, inventoryBoundary: "citywide" },
    };
  }

  const jobRow = async (runId: string) =>
    (await db.models.PdfExtractionJob.findByPk(runId))!;

  /** Submits a run of the GHGI adapter on the document; it stays queued. */
  async function queuedRun(
    id: string = documentId,
    as: AppSession = session,
  ): Promise<string> {
    const accepted = await submitExtraction(requestFor(id), as);
    return accepted.jobs[0].runId;
  }

  /** Submits a run and runs it with the replay path, saving into the store. */
  async function endedRun(
    method: PdfDataExtractionMethod,
    id: string = documentId,
    as: AppSession = session,
  ): Promise<PdfExtractionJob> {
    const runId = await queuedRun(id, as);
    await runReplayJob(await jobRow(runId), {
      store,
      now: steppingClock(),
      pageText,
      method,
    });
    return jobRow(runId);
  }

  async function completedRun(
    id: string = documentId,
    as: AppSession = session,
  ): Promise<PdfExtractionJob> {
    const job = await endedRun(replay, id, as);
    expect(job.status).toBe("completed");
    return job;
  }

  /** The result the store holds for a completed run, read as its row records it. */
  const storedResultOf = async (job: PdfExtractionJob) =>
    (await store.getJson(job.resultKey!, job.resultSha256!)) as StoredResult;

  const timingsOf = (job: PdfExtractionJob) => ({
    queuedAt: job.queuedAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
    queueWaitMs: job.startedAt
      ? job.startedAt.getTime() - job.queuedAt.getTime()
      : null,
    activeMs:
      job.startedAt && job.completedAt
        ? job.completedAt.getTime() - job.startedAt.getTime()
        : null,
  });

  /** Both calls on a run, started together. */
  const bothCalls = (runId: string, as: AppSession | null = session) => [
    getRun(runId, as, { store }),
    getRunResult(runId, as, { store }),
  ];

  it("reports a queued run with its timings and nothing a result implies, without reading the store", async () => {
    const read = jest.spyOn(store, "getJson");
    const runId = await queuedRun();

    const status = await getRun(runId, session, { store });

    const job = await jobRow(runId);
    expect(status).toEqual({
      runId,
      source: { documentId, version: 1 },
      adapter: { id: ghgiAdapter.id, version: ghgiAdapter.version },
      status: "queued",
      resultRef: null,
      reviewRequired: null,
      processingRequired: null,
      summary: null,
      coverage: null,
      failure: null,
      timings: {
        queuedAt: job.queuedAt.toISOString(),
        startedAt: null,
        completedAt: null,
        queueWaitMs: null,
        activeMs: null,
      },
      usage: null,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("reports a completed run with what its stored result implies", async () => {
    const job = await completedRun();
    const view = toResultView(await storedResultOf(job));

    const status = await getRun(job.id, session, { store });

    expect(status).toEqual({
      runId: job.id,
      source: { documentId, version: 1 },
      adapter: { id: ghgiAdapter.id, version: ghgiAdapter.version },
      status: "completed",
      resultRef: `extraction-result:${job.id}`,
      reviewRequired: view.reviewRequired,
      processingRequired: view.processingRequired,
      summary: view.summary,
      coverage: view.coverage,
      failure: null,
      timings: timingsOf(job),
      usage: job.usage,
    });
    expect(status.summary!.observations).toBe(4);
    expect(status.timings.activeMs).toBeGreaterThan(0);
    expect(status.usage).toMatchObject({
      priceTableVersion: expect.any(String),
    });
  });

  it("reports a failed run with its failure code and message", async () => {
    const job = await endedRun(noSavedResponse);

    const status = await getRun(job.id, session, { store });

    expect(status).toMatchObject({
      status: "failed",
      resultRef: null,
      summary: null,
      reviewRequired: null,
      failure: {
        code: "no_saved_response",
        message: "No saved response exists for this document and adapter",
      },
      timings: timingsOf(job),
    });
  });

  it("returns the view of a completed run's stored result", async () => {
    const job = await completedRun();

    const view = await getRunResult(job.id, session, { store });

    expect(view).toEqual(toResultView(await storedResultOf(job)));
    expect(view.runId).toBe(job.id);
  });

  it.each([
    ["a queued run", () => queuedRun()],
    ["a failed run", async () => (await endedRun(noSavedResponse)).id],
  ])(
    "answers 409 run_not_completed for the result of %s",
    async (_case, createRun) => {
      const runId = await createRun();

      const error = await rejectionOf(getRunResult(runId, session, { store }));

      expect(error).toMatchObject({ status: 409, code: "run_not_completed" });
    },
  );

  it("answers 410 result_purged for a purged run's result, and reports its status without the derived parts or reading the store", async () => {
    const job = await completedRun();
    await db.models.PdfExtractionJob.update(
      { contentPurgedAt: new Date() },
      { where: { id: job.id } },
    );
    const read = jest.spyOn(store, "getJson");

    const error = await rejectionOf(getRunResult(job.id, session, { store }));
    const status = await getRun(job.id, session, { store });

    expect(error).toMatchObject({ status: 410, code: "result_purged" });
    expect(status).toMatchObject({
      status: "completed",
      resultRef: `extraction-result:${job.id}`,
      reviewRequired: null,
      processingRequired: null,
      summary: null,
      coverage: null,
      timings: timingsOf(job),
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("answers 503 result_unavailable on both calls for a stored result whose bytes changed, and logs only the run ID and the key", async () => {
    const job = await completedRun();
    store.replaceBytes(
      job.resultKey!,
      Buffer.from(JSON.stringify({ observations: [] })),
    );
    const error = jest.spyOn(logger, "error");

    const errors = await Promise.all(bothCalls(job.id).map(rejectionOf));

    for (const thrown of errors) {
      expect(thrown).toMatchObject({
        status: 503,
        code: "result_unavailable",
        expose: true,
      });
    }
    const lines = error.mock.calls.filter(
      ([, message]) => message === "PDF extraction result unavailable",
    );
    expect(lines.map(([fields]) => fields)).toEqual([
      { runId: job.id, key: job.resultKey },
      { runId: job.id, key: job.resultKey },
    ]);
  });

  // The hash says the bytes are the ones recorded. The version and the run ID
  // say they are a result this code reads, and of this run.
  it.each([
    [
      "another contract version",
      (stored: StoredResult) => ({ ...stored, contractVersion: "2" }),
    ],
    [
      "another run's ID",
      (stored: StoredResult) => ({ ...stored, runId: randomUUID() }),
    ],
    ["JSON null in place of a result", () => null],
  ])(
    "answers 503 result_unavailable on both calls when the stored object, whose hash is recorded, has %s, and logs only the run ID and the key",
    async (_case, change) => {
      const job = await completedRun();
      const bytes = Buffer.from(
        JSON.stringify(change(await storedResultOf(job))),
      );
      store.replaceBytes(job.resultKey!, bytes);
      await db.models.PdfExtractionJob.update(
        { resultSha256: sha256(bytes) },
        { where: { id: job.id } },
      );
      const error = jest.spyOn(logger, "error");

      const errors = await Promise.all(bothCalls(job.id).map(rejectionOf));

      for (const thrown of errors) {
        expect(thrown).toMatchObject({
          status: 503,
          code: "result_unavailable",
          expose: true,
        });
      }
      const lines = error.mock.calls.filter(
        ([, message]) => message === "PDF extraction result unavailable",
      );
      expect(lines.map(([fields]) => fields)).toEqual([
        { runId: job.id, key: job.resultKey },
        { runId: job.id, key: job.resultKey },
      ]);
    },
  );

  it("answers 503 result_unavailable on both calls when the store holds no object for the run", async () => {
    const job = await completedRun();
    const empty = new MemoryArtifactStore();

    const errors = await Promise.all([
      rejectionOf(getRun(job.id, session, { store: empty })),
      rejectionOf(getRunResult(job.id, session, { store: empty })),
    ]);

    for (const thrown of errors) {
      expect(thrown).toMatchObject({ status: 503, code: "result_unavailable" });
    }
  });

  // Callers poll the status until a run ends, and a PDF may be 20 MB: the
  // access and availability checks must not pull its bytes from Postgres.
  it("checks the run's document on both calls without loading the PDF's bytes", async () => {
    const job = await completedRun();
    const load = jest.spyOn(db.models.IngestDocument, "findByPk");

    await getRun(job.id, session, { store });
    await getRunResult(job.id, session, { store });

    const rows = await Promise.all(
      load.mock.results.map(
        (result) => result.value as Promise<IngestDocument | null>,
      ),
    );
    expect(rows.map((row) => row?.id)).toEqual([documentId, documentId]);
    for (const row of rows) {
      expect(row!.get("data")).toBeUndefined();
    }
    // The row has bytes: a full read returns them.
    load.mockRestore();
    const full = await db.models.IngestDocument.findByPk(documentId);
    expect(full!.data?.length).toBeGreaterThan(0);
  });

  it("denies another user's run on both calls as assertCanAccessIngestDocument does, before reading the store", async () => {
    const job = await completedRun(otherDocumentId, otherSession);
    const document = await new SequelizeIngestDocumentPool().get(
      otherDocumentId,
    );
    const expected = await rejectionOf(
      assertCanAccessIngestDocument(session, document!),
    );
    const read = jest.spyOn(store, "getJson");

    const errors = await Promise.all(bothCalls(job.id).map(rejectionOf));

    expect([403, 404]).toContain(expected.status);
    expect(errors.map((thrown) => thrown.status)).toEqual([
      expected.status,
      expected.status,
    ]);
    expect(read).not.toHaveBeenCalled();
    // Its own user still reads it.
    expect(await getRun(job.id, otherSession, { store })).toMatchObject({
      status: "completed",
    });
  });

  it("re-checks access on every call: a user who left the city loses both calls on a run they submitted", async () => {
    const city = (await db.models.City.findByPk(own.cityId))!;
    await city.addUser(other.userId);
    let job: PdfExtractionJob;
    try {
      job = await completedRun(documentId, otherSession);
      expect(await getRun(job.id, otherSession, { store })).toMatchObject({
        status: "completed",
      });
    } finally {
      await city.removeUser(other.userId);
    }
    const document = await new SequelizeIngestDocumentPool().get(documentId);
    const expected = await rejectionOf(
      assertCanAccessIngestDocument(otherSession, document!),
    );

    const errors = await Promise.all(
      bothCalls(job.id, otherSession).map(rejectionOf),
    );

    expect([403, 404]).toContain(expected.status);
    expect(errors.map((thrown) => thrown.status)).toEqual([
      expected.status,
      expected.status,
    ]);
  });

  it("answers 403 document_unavailable on both calls once the document is withdrawn, before reading the store", async () => {
    const id = await pdfIn(own);
    const job = await completedRun(id);
    await new SequelizeIngestDocumentPool().withdraw(id);
    const read = jest.spyOn(store, "getJson");

    const errors = await Promise.all(bothCalls(job.id).map(rejectionOf));

    for (const thrown of errors) {
      expect(thrown).toMatchObject({
        status: 403,
        code: "document_unavailable",
      });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the runs of a superseded document readable", async () => {
    const id = await pdfIn(own);
    const job = await completedRun(id);
    await new SequelizeIngestDocumentPool().supersede(id, await pdfIn(own));

    const status = await getRun(job.id, session, { store });
    const view = await getRunResult(job.id, session, { store });

    expect(status).toMatchObject({
      status: "completed",
      source: { documentId: id, version: 1 },
    });
    expect(view).toEqual(toResultView(await storedResultOf(job)));
  });

  it.each([
    ["an unknown run ID", () => randomUUID()],
    ["text that is no run ID", () => "run_41"],
  ])("answers 404 run_not_found on both calls for %s", async (_case, runId) => {
    const errors = await Promise.all(bothCalls(runId()).map(rejectionOf));

    for (const thrown of errors) {
      expect(thrown).toMatchObject({ status: 404, code: "run_not_found" });
    }
  });

  // An anonymous caller learns nothing about a run: the answer is 401 before
  // the service loads it.
  it.each([
    ["an existing run", () => queuedRun()],
    ["an unknown run", async () => randomUUID()],
  ])(
    "answers 401 on both calls without a session for %s, before loading the run",
    async (_case, createRun) => {
      const runId = await createRun();
      const load = jest.spyOn(db.models.PdfExtractionJob, "findByPk");

      const errors = await Promise.all(bothCalls(runId, null).map(rejectionOf));

      expect(errors.map((thrown) => thrown.status)).toEqual([401, 401]);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it("checks the flag before the session", async () => {
    const runId = await queuedRun();

    setExtractorFlag(false);
    const errors = await Promise.all(
      bothCalls(runId, null).map(rejectionOf),
    ).finally(() => setExtractorFlag(true));

    expect(errors.map((thrown) => thrown.status)).toEqual([404, 404]);
  });

  it("answers 404 on both calls when the flag is off", async () => {
    const job = await completedRun();

    setExtractorFlag(false);
    const errors = await Promise.all(
      bothCalls(job.id).map(rejectionOf),
    ).finally(() => setExtractorFlag(true));

    expect(errors.map((thrown) => thrown.status)).toEqual([404, 404]);
  });

  it("finds a run by its ID in upper case and reads it by the row's own key", async () => {
    const job = await completedRun();
    const read = jest.spyOn(store, "getJson");

    const status = await getRun(job.id.toUpperCase(), session, { store });
    const view = await getRunResult(job.id.toUpperCase(), session, { store });

    expect(status.runId).toBe(job.id);
    expect(status.resultRef).toBe(`extraction-result:${job.id}`);
    expect(view.runId).toBe(job.id);
    expect(read.mock.calls).toEqual([
      [job.resultKey, job.resultSha256],
      [job.resultKey, job.resultSha256],
    ]);
  });
});
