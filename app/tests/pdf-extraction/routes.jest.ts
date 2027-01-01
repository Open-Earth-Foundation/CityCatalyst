import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import env from "@next/env";
import { NextRequest } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import { SequelizeIngestDocumentPool } from "@/backend/ingest/IngestDocumentPoolService";
import type {
  ArtifactStore,
  ExtractionRequest,
} from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { runReplayJob } from "@/backend/pdf-extraction/host/replay-run";
import {
  createReplayMethod,
  savedResponseName,
} from "@/backend/pdf-extraction/methods/replay";
import { type AppSession, Auth } from "@/lib/auth";
import { db } from "@/models";
import type { PdfExtractionJob } from "@/models/PdfExtractionJob";
import { FeatureFlags, getServerFeatureFlags } from "@/modules/shared";
import { Roles } from "@/util/types";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";
import { MemoryArtifactStore } from "./fixtures/memory-artifact-store";

// The routes read results through the S3 store; here it is one in memory.
const store = new MemoryArtifactStore();
const createS3ArtifactStore = jest.fn<() => ArtifactStore>();
const s3StoreModule = () => ({ createS3ArtifactStore });
jest.unstable_mockModule(
  "@/backend/pdf-extraction/host/s3-artifact-store",
  s3StoreModule,
);
jest.mock("@/backend/pdf-extraction/host/s3-artifact-store", () =>
  s3StoreModule(),
);

type Route = (
  req: NextRequest,
  props: { params: Promise<Record<string, string>> },
) => Promise<Response>;
let POST: Route;
let GET_RUN: Route;
let GET_RESULT: Route;

beforeAll(async () => {
  ({ POST } = await import("@/app/api/v1/pdf-extraction/runs/route"));
  ({ GET: GET_RUN } =
    await import("@/app/api/v1/pdf-extraction/runs/[runId]/route"));
  ({ GET: GET_RESULT } =
    await import("@/app/api/v1/pdf-extraction/runs/[runId]/result/route"));
});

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

const RUNS_URL = "http://localhost:3000/api/v1/pdf-extraction/runs";

const post = (body: string) =>
  POST(new NextRequest(new URL(RUNS_URL), { method: "POST", body }), {
    params: Promise.resolve({}),
  });
const getRun = (runId: string) =>
  GET_RUN(new NextRequest(new URL(`${RUNS_URL}/${runId}`)), {
    params: Promise.resolve({ runId }),
  });
const getResult = (runId: string) =>
  GET_RESULT(new NextRequest(new URL(`${RUNS_URL}/${runId}/result`)), {
    params: Promise.resolve({ runId }),
  });

/** The status and the error body of a response. */
async function errorOf(response: Response) {
  return { status: response.status, body: await response.json() };
}

const errorBody = (code: string) => ({
  error: { message: expect.any(String), code },
});

describe("PDF extraction routes", () => {
  let data: TestData;
  let session: AppSession;
  let documentId: string;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    data = await createTestData({ cityName: "PDF extraction routes city" });
    await (await db.models.City.findByPk(data.cityId))!.addUser(data.userId);
    session = {
      user: { id: data.userId, role: Roles.User },
      expires: "1h",
    } as AppSession;
    documentId = await pdfInCity();
    setExtractorFlag(true);
  });

  beforeEach(() => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    createS3ArtifactStore.mockReset().mockReturnValue(store);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    setExtractorFlag(false);
    // Jobs go with their submission and artifact rows with their job (ON
    // DELETE CASCADE); a document goes once no job points at it, and a
    // catalog row once no document does.
    await db.models.PdfExtractionSubmission.destroy({
      where: { scopeKey: `city:${data.cityId}` },
    });
    await db.models.IngestDocument.destroy({
      where: { cityId: data.cityId },
    });
    await db.models.NativeInputCatalog.destroy({
      where: { cityId: data.cityId },
    });
    await cleanupTestData(data);
    if (db.sequelize) await db.sequelize.close();
  });

  /** A PDF with bytes of its own in the city. */
  async function pdfInCity(): Promise<string> {
    const bytes = Buffer.from(`%PDF-1.7 routes test ${randomUUID()}`);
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

  /** Submits through the route; the run stays queued. */
  async function queuedRun(id: string = documentId): Promise<string> {
    const response = await post(JSON.stringify(requestFor(id)));
    expect(response.status).toBe(202);
    return (await response.json()).data.jobs[0].runId;
  }

  /** Submits through the route and runs it with the replay path. */
  async function completedRun(
    id: string = documentId,
  ): Promise<PdfExtractionJob> {
    const runId = await queuedRun(id);
    const job = await db.models.PdfExtractionJob.findByPk(runId);
    expect(
      await runReplayJob(job!, {
        store,
        now: () => new Date(),
        pageText,
        method: replay,
      }),
    ).toBe("completed");
    return (await db.models.PdfExtractionJob.findByPk(runId))!;
  }

  /** The routes with S3 not configured: creating the store throws. */
  function withoutS3(): void {
    createS3ArtifactStore.mockImplementation(() => {
      throw new Error("The PDF extraction artifact store needs S3");
    });
  }

  it("POST queues the runs and answers 202 with { data: accepted }", async () => {
    const response = await post(JSON.stringify(requestFor()));

    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toEqual({
      data: {
        source: { documentId, version: 1 },
        jobs: [
          {
            runId: expect.any(String),
            categories: ["inventory_emissions"],
            adapter: { id: ghgiAdapter.id, version: ghgiAdapter.version },
            status: "queued",
          },
        ],
      },
    });
    expect(
      await db.models.PdfExtractionJob.findByPk(body.data.jobs[0].runId),
    ).toMatchObject({ documentId, status: "queued" });
  });

  it.each([
    ["a body that is not JSON", () => "{ not json"],
    ["an empty body", () => ""],
    [
      "a request with no category",
      () => JSON.stringify(requestFor(documentId, { requestedCategories: [] })),
    ],
  ])("POST answers 400 invalid_request for %s", async (_case, body) => {
    const { status, body: answer } = await errorOf(await post(body()));

    expect(status).toBe(400);
    expect(answer).toEqual({
      error: {
        message: expect.any(String),
        code: "invalid_request",
        data: { issues: expect.any(Array) },
      },
    });
  });

  it("POST answers 401 without a session and 404 with the flag off, even for a body that is not JSON", async () => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
    const anonymous = await post("{ not json");

    setExtractorFlag(false);
    const off = await post("{ not json").finally(() => setExtractorFlag(true));

    expect(anonymous.status).toBe(401);
    expect(off.status).toBe(404);
  });

  it("POST answers 409 idempotency_key_reused for a key reused with other inputs", async () => {
    const request = requestFor();
    expect((await post(JSON.stringify(request))).status).toBe(202);

    const { status, body } = await errorOf(
      await post(
        JSON.stringify({
          ...request,
          context: { reportingYear: 2023, inventoryBoundary: "citywide" },
        }),
      ),
    );

    expect(status).toBe(409);
    expect(body).toEqual(errorBody("idempotency_key_reused"));
  });

  it("GET status answers 200 with { data } for a queued run, without S3", async () => {
    const runId = await queuedRun();
    withoutS3();

    const response = await getRun(runId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: expect.objectContaining({
        runId,
        status: "queued",
        resultRef: null,
        summary: null,
        timings: expect.objectContaining({ startedAt: null }),
      }),
    });
    expect(createS3ArtifactStore).not.toHaveBeenCalled();
  });

  it("GET result answers 409 run_not_completed for a queued run, without S3", async () => {
    const runId = await queuedRun();
    withoutS3();

    const { status, body } = await errorOf(await getResult(runId));

    expect(status).toBe(409);
    expect(body).toEqual(errorBody("run_not_completed"));
    expect(createS3ArtifactStore).not.toHaveBeenCalled();
  });

  it("GET status and result answer 200 with { data } for a completed run, reading through the S3 store", async () => {
    const job = await completedRun();

    const status = await getRun(job.id);
    const result = await getResult(job.id);

    expect(status.status).toBe(200);
    expect((await status.json()).data).toMatchObject({
      runId: job.id,
      status: "completed",
      resultRef: `extraction-result:${job.id}`,
    });
    expect(result.status).toBe(200);
    expect((await result.json()).data).toMatchObject({
      contractVersion: "1",
      runId: job.id,
    });
    expect(createS3ArtifactStore).toHaveBeenCalledTimes(2);
  });

  it("GET status and result answer 503 result_unavailable for a stored result whose bytes changed", async () => {
    const job = await completedRun();
    store.replaceBytes(job.resultKey!, Buffer.from("{}"));

    const answers = [
      await errorOf(await getRun(job.id)),
      await errorOf(await getResult(job.id)),
    ];

    expect(answers).toEqual([
      { status: 503, body: errorBody("result_unavailable") },
      { status: 503, body: errorBody("result_unavailable") },
    ]);
  });

  it("GET result answers 410 result_purged for a purged run", async () => {
    const job = await completedRun();
    await db.models.PdfExtractionJob.update(
      { contentPurgedAt: new Date() },
      { where: { id: job.id } },
    );

    const { status, body } = await errorOf(await getResult(job.id));

    expect(status).toBe(410);
    expect(body).toEqual(errorBody("result_purged"));
  });

  it("GET status and result answer 403 document_unavailable once the document is withdrawn", async () => {
    const id = await pdfInCity();
    const job = await completedRun(id);
    await new SequelizeIngestDocumentPool().withdraw(id);

    const answers = [
      await errorOf(await getRun(job.id)),
      await errorOf(await getResult(job.id)),
    ];

    expect(answers).toEqual([
      { status: 403, body: errorBody("document_unavailable") },
      { status: 403, body: errorBody("document_unavailable") },
    ]);
  });

  it("GET status and result answer 404 run_not_found for an unknown run", async () => {
    const runId = randomUUID();

    const answers = [
      await errorOf(await getRun(runId)),
      await errorOf(await getResult(runId)),
    ];

    expect(answers).toEqual([
      { status: 404, body: errorBody("run_not_found") },
      { status: 404, body: errorBody("run_not_found") },
    ]);
  });

  it("GET status and result answer 401 without a session and 404 with the flag off", async () => {
    const runId = await queuedRun();

    jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
    const anonymous = [await getRun(runId), await getResult(runId)];
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    setExtractorFlag(false);
    const off = await Promise.all([getRun(runId), getResult(runId)]).finally(
      () => setExtractorFlag(true),
    );

    expect(anonymous.map((response) => response.status)).toEqual([401, 401]);
    expect(off.map((response) => response.status)).toEqual([404, 404]);
  });
});
