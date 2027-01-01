import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import env from "@next/env";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import {
  resultKey,
  sourceKey,
  stageKey,
} from "@/backend/pdf-extraction/artifact-keys";
import {
  type ArtifactStore,
  type ExtractionRequest,
  type PdfDataExtractionMethod,
  STAGES,
  type StoredResult,
} from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { runReplayJob } from "@/backend/pdf-extraction/host/replay-run";
import {
  completeRun,
  failRun,
  type RunOutputDeps,
} from "@/backend/pdf-extraction/host/run-output";
import {
  createSubmissionWithJobs,
  fingerprintRequest,
  scopeKeyForDocument,
} from "@/backend/pdf-extraction/host/store";
import {
  createReplayMethod,
  savedResponseName,
  type SavedResponse,
} from "@/backend/pdf-extraction/methods/replay";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { estimateCost } from "@/backend/pdf-extraction/pricing";
import { toResultView } from "@/backend/pdf-extraction/result-view";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { db } from "@/models";
import type { PdfExtractionArtifact } from "@/models/PdfExtractionArtifact";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";
import { MemoryArtifactStore } from "./fixtures/memory-artifact-store";

// The sample PDF's content hash: its saved replay response is keyed by it.
const HASH = "1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366";
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const pageText = pageTextFromOcrResult(
  read(
    path.join(process.cwd(), "tests/pdf-extraction/fixtures/sample-ocr.json"),
  ) as MistralOcrResult,
);
const savedResponse = read(
  path.join(
    process.cwd(),
    "src/backend/pdf-extraction/methods/replay/responses",
    savedResponseName(HASH, ghgiAdapter.id, ghgiAdapter.version),
  ),
) as SavedResponse;

const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const CLOCK_START = Date.parse("2026-12-30T12:00:00.000Z");

/** A clock that moves one second at every reading, from `start`. */
function steppingClock(start = CLOCK_START): () => Date {
  let time = start;
  return () => new Date((time += 1000));
}

/** A replay method whose saved response is `text`; null is none. */
const replayOf = (text: string | null) => createReplayMethod(async () => text);

const pendingMethod: PdfDataExtractionMethod = {
  id: "replay",
  version: "1",
  start: async () => ({ state: "pending", checkpoint: { batch: "b-1" } }),
  resume: async () => ({ state: "pending", checkpoint: { batch: "b-1" } }),
};

describe("saving a run's output", () => {
  let data: TestData;
  let documentId: string;
  let scopeKey: string;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    data = await createTestData({ cityName: "PDF extraction run output city" });
    const bytes = Buffer.from(`%PDF-1.7 run output test ${randomUUID()}`);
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
    scopeKey = scopeKeyForDocument(document);
  });

  afterAll(async () => {
    // Jobs go with their submission and artifact rows with their job (ON
    // DELETE CASCADE); the document goes once no job points at it.
    await db.models.PdfExtractionSubmission.destroy({ where: { scopeKey } });
    await db.models.IngestDocument.destroy({ where: { id: documentId } });
    await cleanupTestData(data);
    if (db.sequelize) await db.sequelize.close();
  });

  function requestFor(): ExtractionRequest {
    return {
      contractVersion: "1",
      requestingModule: "ghgi",
      idempotencyKey: randomUUID(),
      source: { documentId, version: 1 },
      requestedCategories: ["inventory_emissions"],
      documentType: "inventory_report",
      scope: { mode: "full_document" },
      context: { reportingYear: 2024, inventoryBoundary: "citywide" },
    };
  }

  const PINNED_CONFIG = { promptSha256: "ab".repeat(32), codeRevision: "test" };

  /** A queued job of the GHGI adapter on the sample PDF, pinned to replay. */
  async function queuedJob(
    overrides: { methodId?: string } = {},
  ): Promise<PdfExtractionJob> {
    const request = requestFor();
    const { jobs } = await createSubmissionWithJobs({
      scopeKey,
      requestingModule: request.requestingModule,
      idempotencyKey: request.idempotencyKey,
      inputFingerprint: fingerprintRequest(request),
      request,
      traceId: randomUUID(),
      createdByUserId: data.userId,
      jobs: [
        {
          documentId,
          documentVersion: 1,
          contentHash: HASH,
          categories: ["inventory_emissions"],
          adapterId: ghgiAdapter.id,
          adapterVersion: ghgiAdapter.version,
          methodId: overrides.methodId ?? "replay",
          methodVersion: "1",
          pinnedConfig: PINNED_CONFIG,
        },
      ],
    });
    return jobs[0];
  }

  function depsWith(
    store: ArtifactStore,
    method: PdfDataExtractionMethod = createReplayMethod(),
    now: () => Date = steppingClock(),
  ) {
    return { store, now, pageText, method };
  }

  const jobRow = async (id: string) =>
    (await db.models.PdfExtractionJob.findByPk(id))!;

  /** A job's artifact rows by attempt, then in the order of the stages. */
  async function rowsOf(jobId: string): Promise<PdfExtractionArtifact[]> {
    const rows = await db.models.PdfExtractionArtifact.findAll({
      where: { jobId },
    });
    return rows.sort(
      (a, b) =>
        a.attempt - b.attempt ||
        STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) ||
        (a.sourceArtifactId ?? "").localeCompare(b.sourceArtifactId ?? ""),
    );
  }

  const byStage = (rows: PdfExtractionArtifact[]) =>
    Object.fromEntries(rows.map((row) => [row.stage, row])) as Record<
      (typeof STAGES)[number],
      PdfExtractionArtifact
    >;

  /** The columns a completion sets, as they are before it. */
  async function expectNotCompleted(jobId: string) {
    expect(await jobRow(jobId)).toMatchObject({
      status: "running",
      attemptCount: 1,
      resultKey: null,
      resultSha256: null,
      usage: null,
      completedAt: null,
      notificationStatus: null,
      notificationPayload: null,
    });
    expect(
      (await rowsOf(jobId)).filter((row) => row.stage === "result"),
    ).toEqual([]);
  }

  it("stores one object and one row per stage and per page, each with the hash and size of its object", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();

    expect(await runReplayJob(job, depsWith(store))).toBe("completed");

    const rows = await rowsOf(job.id);
    expect(
      rows.map((row) => [
        row.attempt,
        row.stage,
        row.sourceArtifactId,
        row.outcome,
      ]),
    ).toEqual([
      [1, "request", null, "ok"],
      [1, "source", "p1-ocr", "ok"],
      [1, "extraction", null, "ok"],
      [1, "parsing", null, "ok"],
      [1, "verification", null, "ok"],
      [1, "conversion", null, "ok"],
      [1, "result", null, "ok"],
    ]);
    const keys = [
      stageKey(job.id, 1, "request"),
      sourceKey(job.id, 1, "p1-ocr"),
      stageKey(job.id, 1, "extraction"),
      stageKey(job.id, 1, "parsing"),
      stageKey(job.id, 1, "verification"),
      stageKey(job.id, 1, "conversion"),
      resultKey(job.id, 1),
    ];
    expect(rows.map((row) => row.storageKey)).toEqual(keys);
    expect([...store.keys()].sort()).toEqual([...keys].sort());
    for (const row of rows) {
      const bytes = store.bytesOf(row.storageKey!)!;
      expect(row.contentSha256).toBe(sha256(bytes));
      expect(row.byteSize).toBe(bytes.length);
      expect(row.errorCode).toBeNull();
      expect(row.startedAt).toBeInstanceOf(Date);
      expect(row.durationMs).toBeGreaterThanOrEqual(0);
    }

    // Each row names the rows whose content its stage read.
    const stage = byStage(rows);
    expect(stage.request.inputArtifactIds).toEqual([]);
    expect(stage.source.inputArtifactIds).toEqual([]);
    expect(stage.extraction.inputArtifactIds).toEqual([
      stage.request.id,
      stage.source.id,
    ]);
    expect(stage.parsing.inputArtifactIds).toEqual([stage.extraction.id]);
    expect(stage.verification.inputArtifactIds).toEqual([
      stage.parsing.id,
      stage.source.id,
    ]);
    expect(stage.conversion.inputArtifactIds).toEqual([
      stage.parsing.id,
      stage.verification.id,
    ]);
    expect(stage.result.inputArtifactIds).toEqual([
      stage.extraction.id,
      stage.verification.id,
      stage.conversion.id,
    ]);

    // The page's text, which the source artifact's hash is of.
    const page = pageText.pages.get(1)!;
    expect(
      await store.getJson(
        stage.source.storageKey!,
        stage.source.contentSha256!,
      ),
    ).toEqual({ page: 1, text: page.text });
    expect(sha256(page.text)).toBe(pageText.sourceArtifacts[0].contentHash);

    const submission = await db.models.PdfExtractionSubmission.findByPk(
      job.submissionId,
    );
    expect(
      await store.getJson(
        stage.request.storageKey!,
        stage.request.contentSha256!,
      ),
    ).toEqual({
      request: submission!.request,
      contentHash: HASH,
      adapter: { id: ghgiAdapter.id, version: ghgiAdapter.version },
      method: { id: "replay", version: "1" },
      pinnedConfig: PINNED_CONFIG,
    });
    expect(
      await store.getJson(
        stage.extraction.storageKey!,
        stage.extraction.contentSha256!,
      ),
    ).toEqual({
      rawOutput: savedResponse.envelope,
      candidates: savedResponse.envelope.data,
      sourceArtifacts: [
        {
          ...pageText.sourceArtifacts[0],
          storageRef: sourceKey(job.id, 1, "p1-ocr"),
        },
      ],
      usage: { model: savedResponse.model, ...savedResponse.usage },
    });
  });

  it("completes the job with the result's key and hash, the usage and the pending notification together", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();

    await runReplayJob(job, depsWith(store));

    const saved = await jobRow(job.id);
    const result = byStage(await rowsOf(job.id)).result;
    expect(saved).toMatchObject({
      status: "completed",
      attemptCount: 1,
      resultKey: resultKey(job.id, 1),
      resultSha256: result.contentSha256,
      usage: estimateCost({
        model: savedResponse.model,
        ...savedResponse.usage,
      }),
      notificationStatus: "pending",
      notificationPayload: {
        runId: job.id,
        resultRef: `extraction-result:${job.id}`,
      },
      errorCode: null,
      errorMessage: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
    });
    expect(result.storageKey).toBe(saved.resultKey);
    // The clock's first reading: the run starts before anything is saved.
    expect(saved.startedAt).toEqual(new Date(CLOCK_START + 1000));
    expect(saved.startedAt!.getTime()).toBeLessThan(
      saved.completedAt!.getTime(),
    );
  });

  it("stores the result the pipeline builds, with the artifact rows as its lineage and the stored page text as its source", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();

    await runReplayJob(job, depsWith(store));

    const saved = await jobRow(job.id);
    const stage = byStage(await rowsOf(job.id));
    const stored = (await store.getJson(
      saved.resultKey!,
      saved.resultSha256!,
    )) as StoredResult;
    const sourceArtifacts = pageText.sourceArtifacts.map((artifact) => ({
      ...artifact,
      storageRef: sourceKey(job.id, 1, artifact.id),
    }));
    const parsed = parseCandidates(ghgiAdapter, savedResponse.envelope.data);
    const verification = verifyObservations(
      parsed.output,
      pageText.pages,
      defaultTextMatch,
      ghgiAdapter,
      sourceArtifacts,
      pageText.documentPages,
    );
    const expected = buildCheckedResult({
      runId: job.id,
      source: { documentId, version: 1 },
      adapter: ghgiAdapter,
      parsed,
      verification,
      conversion: convertObservations(parsed, verification, ghgiAdapter),
      pageText,
      sourceArtifacts,
      lineage: {
        rawOutputRef: stage.extraction.id,
        verificationRef: stage.verification.id,
        conversionRef: stage.conversion.id,
      },
    });
    expect(stored).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(toResultView(stored).summary.observations).toBe(4);
  });

  it("refuses to complete a completed run again and keeps its stored result as recorded", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();
    await runReplayJob(job, depsWith(store));
    const before = await jobRow(job.id);
    const bytes = store.bytesOf(before.resultKey!);
    const stored = (await store.getJson(
      before.resultKey!,
      before.resultSha256!,
    )) as StoredResult;
    const rowCount = (await rowsOf(job.id)).length;
    const deps: RunOutputDeps = { store, now: steppingClock() };
    const other = {
      result: {
        ...stored,
        lineage: { ...stored.lineage, rawOutputRef: randomUUID() },
      },
      usage: before.usage!,
    };

    await expect(completeRun(before, other, deps)).rejects.toThrow(
      "already has a result",
    );
    await expect(
      failRun(before, { code: "internal_error", message: "x" }, deps),
    ).rejects.toThrow(job.id);
    await expect(runReplayJob(before, depsWith(store))).rejects.toThrow(job.id);

    expect((await jobRow(job.id)).get()).toEqual(before.get());
    expect(store.bytesOf(before.resultKey!)).toEqual(bytes);
    expect(
      await store.getJson(before.resultKey!, before.resultSha256!),
    ).toEqual(stored);
    expect(await rowsOf(job.id)).toHaveLength(rowCount);
  });

  // Two runners of one job, each on its own attempt, can both pass the check
  // before the upload. The update inside the transaction is then what refuses
  // the second, and its upload goes to a key of its own attempt.
  it("refuses a second completion that passed the check before its upload, and keeps the first attempt's result object", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();
    await runReplayJob(job, depsWith(store));
    const before = await jobRow(job.id);
    const bytes = store.bytesOf(before.resultKey!);
    const keysBefore = store.keys();
    const stored = (await store.getJson(
      before.resultKey!,
      before.resultSha256!,
    )) as StoredResult;
    const resultRows = async () =>
      (await rowsOf(job.id))
        .filter((row) => row.stage === "result")
        .map((row) => [row.attempt, row.storageKey]);
    const resultsBefore = await resultRows();
    // The job as a runner of a second attempt holds it: started before the
    // first attempt completed.
    const second = db.models.PdfExtractionJob.build(
      { ...before.get(), attemptCount: 2, resultKey: null, resultSha256: null },
      { isNewRecord: false },
    );
    // Its check before the upload read the job before the first completion.
    const check = jest
      .spyOn(db.models.PdfExtractionJob, "findByPk")
      .mockResolvedValueOnce(second as never);
    const other = {
      result: {
        ...stored,
        lineage: { ...stored.lineage, rawOutputRef: randomUUID() },
      },
      usage: before.usage!,
    };

    try {
      await expect(
        completeRun(second, other, { store, now: steppingClock() }),
      ).rejects.toThrow("already has a result");
      expect(check).toHaveBeenCalledTimes(1);
    } finally {
      check.mockRestore();
    }

    expect((await jobRow(job.id)).get()).toEqual(before.get());
    expect(await resultRows()).toEqual(resultsBefore);
    expect(resultsBefore).toEqual([[1, resultKey(job.id, 1)]]);
    // The second upload went to its attempt's key, which no row points at.
    expect(store.keys()).toEqual([...keysBefore, resultKey(job.id, 2)]);
    expect(store.bytesOf(resultKey(job.id, 1))).toEqual(bytes);
    expect(
      await store.getJson(before.resultKey!, before.resultSha256!),
    ).toEqual(stored);
  });

  it.each([
    [
      "the job update",
      () => db.models.PdfExtractionJob,
      "update",
      (values: Record<string, unknown>) => values.status === "completed",
    ],
    [
      "the result row",
      () => db.models.PdfExtractionArtifact,
      "create",
      (values: Record<string, unknown>) => values.stage === "result",
    ],
  ] as const)(
    "leaves the job as it was when %s fails after the upload, and a retry completes it",
    async (_name, model, method, isCompletion) => {
      const job = await queuedJob();
      const store = new MemoryArtifactStore();
      const target = model() as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >;
      const original = target[method];
      let failed = false;
      const spy = jest.spyOn(target, method).mockImplementation(function (
        this: unknown,
        ...args: unknown[]
      ) {
        if (!failed && isCompletion(args[0] as Record<string, unknown>)) {
          failed = true;
          return Promise.reject(new Error("The database is unavailable"));
        }
        return original.apply(this, args);
      });
      try {
        await expect(runReplayJob(job, depsWith(store))).rejects.toThrow(
          "The database is unavailable",
        );
      } finally {
        spy.mockRestore();
      }
      expect(failed).toBe(true);

      // The object was uploaded; no row points at it, so it does not exist.
      expect(store.keys()).toContain(resultKey(job.id, 1));
      await expectNotCompleted(job.id);

      expect(
        await runReplayJob(
          job,
          depsWith(store, undefined, steppingClock(CLOCK_START + 3_600_000)),
        ),
      ).toBe("completed");

      const saved = await jobRow(job.id);
      expect(saved).toMatchObject({
        status: "completed",
        attemptCount: 2,
        resultKey: resultKey(job.id, 2),
      });
      // The run started with its first attempt.
      expect(saved.startedAt).toEqual(new Date(CLOCK_START + 1000));
      const rows = await rowsOf(job.id);
      const results = rows.filter((row) => row.stage === "result");
      expect(results.map((row) => row.attempt)).toEqual([2]);
      expect(results[0].contentSha256).toBe(saved.resultSha256);
      // Each attempt stored its page text under its own key.
      expect(
        rows
          .filter((row) => row.stage === "source")
          .map((row) => [row.attempt, row.storageKey]),
      ).toEqual([
        [1, sourceKey(job.id, 1, "p1-ocr")],
        [2, sourceKey(job.id, 2, "p1-ocr")],
      ]);
      const stored = (await store.getJson(
        saved.resultKey!,
        saved.resultSha256!,
      )) as StoredResult;
      const second = byStage(rows.filter((row) => row.attempt === 2));
      expect(stored.lineage).toEqual({
        rawOutputRef: second.extraction.id,
        verificationRef: second.verification.id,
        conversionRef: second.conversion.id,
      });
    },
  );

  it("leaves the job as it was when the result upload fails", async () => {
    const job = await queuedJob();
    const memory = new MemoryArtifactStore();
    const store: ArtifactStore = {
      putJson: (key, value) =>
        key === resultKey(job.id, 1)
          ? Promise.reject(new Error(`Could not store the object ${key}`))
          : memory.putJson(key, value),
      getJson: (key, expected) => memory.getJson(key, expected),
    };

    await expect(runReplayJob(job, depsWith(store))).rejects.toThrow(
      "Could not store the object",
    );

    await expectNotCompleted(job.id);
    expect(memory.keys()).not.toContain(resultKey(job.id, 1));
  });

  it("failRun records the failure with its message and writes no object", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();
    const now = new Date("2026-12-30T12:00:00.000Z");

    await failRun(
      job,
      {
        code: "source_unavailable",
        message: "The source document is unavailable",
      },
      { store, now: () => now },
    );

    expect(store.keys()).toEqual([]);
    expect(await jobRow(job.id)).toMatchObject({
      status: "failed",
      errorCode: "source_unavailable",
      errorMessage: "The source document is unavailable",
      completedAt: now,
      resultKey: null,
      resultSha256: null,
      notificationStatus: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      heartbeatAt: null,
    });
    expect(await rowsOf(job.id)).toEqual([]);
  });

  it("fails the run with no_saved_response and a fixed message, and keeps no extraction object", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();

    expect(await runReplayJob(job, depsWith(store, replayOf(null)))).toBe(
      "failed",
    );

    expect(await jobRow(job.id)).toMatchObject({
      status: "failed",
      attemptCount: 1,
      errorCode: "no_saved_response",
      errorMessage: "No saved response exists for this document and adapter",
      resultKey: null,
      notificationStatus: null,
    });
    const rows = await rowsOf(job.id);
    expect(
      rows.map((row) => [
        row.stage,
        row.outcome,
        row.errorCode,
        row.storageKey,
      ]),
    ).toEqual([
      ["request", "ok", null, stageKey(job.id, 1, "request")],
      ["source", "ok", null, sourceKey(job.id, 1, "p1-ocr")],
      ["extraction", "failed", "no_saved_response", null],
    ]);
    const failedRow = rows[2];
    expect([failedRow.contentSha256, failedRow.byteSize]).toEqual([null, null]);
    expect(failedRow.inputArtifactIds).toEqual([rows[0].id, rows[1].id]);
    expect([...store.keys()].sort()).toEqual(
      [stageKey(job.id, 1, "request"), sourceKey(job.id, 1, "p1-ocr")].sort(),
    );
  });

  it("keeps the raw output of a failed method step as the failed extraction's object", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();
    const broken = '{"envelope": {"data": ';

    expect(await runReplayJob(job, depsWith(store, replayOf(broken)))).toBe(
      "failed",
    );

    const saved = await jobRow(job.id);
    expect(saved.errorCode).toBe("invalid_model_output");
    expect(saved.errorMessage).not.toContain(HASH);
    const extraction = byStage(await rowsOf(job.id)).extraction;
    expect(extraction).toMatchObject({
      outcome: "failed",
      errorCode: "invalid_model_output",
      storageKey: stageKey(job.id, 1, "extraction"),
    });
    expect(
      await store.getJson(extraction.storageKey!, extraction.contentSha256!),
    ).toEqual({ rawOutput: broken });
  });

  it("fails the run with invalid_model_output when the candidates do not match the adapter's schema", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();
    const invalid: SavedResponse = {
      ...savedResponse,
      envelope: {
        data: { observations: [{ fieldId: "unknown" }], evidence: [] },
      },
    };

    expect(
      await runReplayJob(
        job,
        depsWith(store, replayOf(JSON.stringify(invalid))),
      ),
    ).toBe("failed");

    const saved = await jobRow(job.id);
    expect(saved).toMatchObject({
      status: "failed",
      errorCode: "invalid_model_output",
      errorMessage:
        "The model output is not valid or does not match the adapter's output schema",
    });
    const rows = await rowsOf(job.id);
    expect(rows.map((row) => [row.stage, row.outcome])).toEqual([
      ["request", "ok"],
      ["source", "ok"],
      ["extraction", "ok"],
      ["parsing", "failed"],
    ]);
    const stage = byStage(rows);
    expect(stage.parsing).toMatchObject({
      errorCode: "invalid_model_output",
      storageKey: null,
      inputArtifactIds: [stage.extraction.id],
    });
  });

  it("fails a pending method step with internal_error, since the replay path does not resume", async () => {
    const job = await queuedJob();
    const store = new MemoryArtifactStore();

    expect(await runReplayJob(job, depsWith(store, pendingMethod))).toBe(
      "failed",
    );

    expect(await jobRow(job.id)).toMatchObject({
      status: "failed",
      errorCode: "internal_error",
      errorMessage: "The replay path does not resume a pending method step",
    });
    expect(byStage(await rowsOf(job.id)).extraction).toMatchObject({
      outcome: "failed",
      errorCode: "internal_error",
      storageKey: null,
    });
  });

  it("refuses a method the job is not pinned to and changes nothing", async () => {
    const job = await queuedJob({ methodId: "openai_schema" });
    const store = new MemoryArtifactStore();

    await expect(runReplayJob(job, depsWith(store))).rejects.toThrow(
      "pinned to the method openai_schema@1",
    );

    expect(await jobRow(job.id)).toMatchObject({
      status: "queued",
      attemptCount: 0,
      startedAt: null,
    });
    expect(await rowsOf(job.id)).toEqual([]);
    expect(store.keys()).toEqual([]);
  });
});
