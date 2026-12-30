import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import env from "@next/env";
import { NextRequest } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type {
  ArtifactStore,
  ExtractionRequest,
  StoredResult,
} from "@/backend/pdf-extraction/contracts";
import { pageTextFromOcrResult } from "@/backend/pdf-extraction/host/citycatalyst";
import { runReplayJob } from "@/backend/pdf-extraction/host/replay-run";
import { createReplayMethod } from "@/backend/pdf-extraction/methods/replay";
import { toResultView } from "@/backend/pdf-extraction/result-view";
import { type AppSession, Auth } from "@/lib/auth";
import { db } from "@/models";
import { FeatureFlags, getServerFeatureFlags } from "@/modules/shared";
import { Roles } from "@/util/types";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";
import { MemoryArtifactStore } from "./fixtures/memory-artifact-store";

// The routes read results through the S3 store; here it is the memory store
// the run is saved into.
const store = new MemoryArtifactStore();
const s3StoreModule = () => ({
  createS3ArtifactStore: (): ArtifactStore => store,
});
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

const SAMPLE_PDF = readFileSync(
  path.join(process.cwd(), "tests/fixtures/path-c-sample-inventory.pdf"),
);
const pageText = pageTextFromOcrResult(
  JSON.parse(
    readFileSync(
      path.join(process.cwd(), "tests/pdf-extraction/fixtures/sample-ocr.json"),
      "utf8",
    ),
  ) as MistralOcrResult,
);
const RUNS_URL = "http://localhost:3000/api/v1/pdf-extraction/runs";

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

describe("a PDF extraction run through the API", () => {
  let data: TestData;
  let documentId: string;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    data = await createTestData({ cityName: "PDF extraction e2e city" });
    await (await db.models.City.findByPk(data.cityId))!.addUser(data.userId);
    const document = await db.models.IngestDocument.create({
      contentHash: createHash("sha256").update(SAMPLE_PDF).digest("hex"),
      originalFileName: "path-c-sample-inventory.pdf",
      cityId: data.cityId,
      uploadedByUserId: data.userId,
      visibility: "city",
      markdownReady: false,
      data: SAMPLE_PDF,
    });
    documentId = document.id;
    jest.spyOn(Auth, "getServerSession").mockResolvedValue({
      user: { id: data.userId, role: Roles.User },
      expires: "1h",
    } as AppSession);
    setExtractorFlag(true);
  });

  afterAll(async () => {
    setExtractorFlag(false);
    jest.restoreAllMocks();
    // Jobs go with their submission and artifact rows with their job (ON
    // DELETE CASCADE); the document goes once no job points at it.
    await db.models.PdfExtractionSubmission.destroy({
      where: { scopeKey: `city:${data.cityId}` },
    });
    await db.models.IngestDocument.destroy({ where: { id: documentId } });
    await cleanupTestData(data);
    if (db.sequelize) await db.sequelize.close();
  });

  it("submits through the route, saves the sample PDF's replay run, and reads the stored result back through the routes", async () => {
    const request: ExtractionRequest = {
      contractVersion: "1",
      requestingModule: "ghgi",
      idempotencyKey: randomUUID(),
      source: { documentId, version: 1 },
      requestedCategories: ["inventory_emissions"],
      documentType: "inventory_report",
      scope: { mode: "full_document" },
      context: { reportingYear: 2024, inventoryBoundary: "citywide" },
    };

    const submitted = await POST(
      new NextRequest(new URL(RUNS_URL), {
        method: "POST",
        body: JSON.stringify(request),
      }),
      { params: Promise.resolve({}) },
    );
    expect(submitted.status).toBe(202);
    const runId: string = (await submitted.json()).data.jobs[0].runId;

    // What PR 3's runner will do: run the job and save its output.
    const job = await db.models.PdfExtractionJob.findByPk(runId);
    expect(
      await runReplayJob(job!, {
        store,
        now: () => new Date(),
        pageText,
        method: createReplayMethod(),
      }),
    ).toBe("completed");

    const statusResponse = await GET_RUN(
      new NextRequest(new URL(`${RUNS_URL}/${runId}`)),
      { params: Promise.resolve({ runId }) },
    );
    const resultResponse = await GET_RESULT(
      new NextRequest(new URL(`${RUNS_URL}/${runId}/result`)),
      { params: Promise.resolve({ runId }) },
    );

    const saved = (await db.models.PdfExtractionJob.findByPk(runId))!;
    const view = JSON.parse(
      JSON.stringify(
        toResultView(
          (await store.getJson(
            saved.resultKey!,
            saved.resultSha256!,
          )) as StoredResult,
        ),
      ),
    );
    expect(resultResponse.status).toBe(200);
    expect(await resultResponse.json()).toEqual({ data: view });
    expect(view.summary.observations).toBe(4);

    expect(statusResponse.status).toBe(200);
    const { data: status } = await statusResponse.json();
    expect(status).toMatchObject({
      runId,
      status: "completed",
      resultRef: `extraction-result:${runId}`,
      summary: view.summary,
      reviewRequired: view.reviewRequired,
      processingRequired: view.processingRequired,
      failure: null,
      timings: {
        queuedAt: saved.queuedAt.toISOString(),
        startedAt: saved.startedAt!.toISOString(),
        completedAt: saved.completedAt!.toISOString(),
        queueWaitMs: saved.startedAt!.getTime() - saved.queuedAt.getTime(),
        activeMs: saved.completedAt!.getTime() - saved.startedAt!.getTime(),
      },
    });
    expect(status.usage).toEqual(saved.usage);
  });
});
