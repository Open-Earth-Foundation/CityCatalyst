import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import type { PdfOcrJob } from "@/models/PdfOcrJob";
import { cases } from "./helpers/cases";

const issueToken = jest.fn<() => Promise<{ access_token: string }>>();
const getSourceFormat = jest.fn<() => "pdf" | "markdown">();
const isLegacyMarkdownOnlyPdfJobMock = jest.fn<(job: PdfOcrJob) => boolean>();

jest.unstable_mockModule("@/models", () => ({
  db: { models: { PdfOcrJob: { findAll: jest.fn() } } },
}));
jest.unstable_mockModule("@/backend/climate-advisor-token", () => ({
  issueClimateAdvisorUserToken: issueToken,
}));
jest.unstable_mockModule("@/backend/PdfOcrService", () => ({
  getConceptNoteSourceFormat: getSourceFormat,
  isLegacyMarkdownOnlyPdfJob: isLegacyMarkdownOnlyPdfJobMock,
}));
jest.unstable_mockModule("@/modules/shared/logger", () => ({
  logger: { warn: jest.fn() },
}));

let deliverPdfOcrJob: typeof import("@/backend/PdfOcrDeliveryService").deliverPdfOcrJob;
let serializeMarkdownDeliveryPayload: typeof import("@/backend/PdfOcrDeliveryService").serializeMarkdownDeliveryPayload;
let resolvePdfOcrDeliverySource: typeof import("@/backend/PdfOcrDeliveryService").resolvePdfOcrDeliverySource;

const job = {
  status: "succeeded",
  resultS3Key: "result.md",
  resultSha256: "a".repeat(64),
  pageCount: 1,
  annotationMode: "visual_context",
  structuredS3Key: "document.structured.json",
  structuredSha256: "b".repeat(64),
  structuredSizeBytes: 120,
  structuredSchemaVersion: "citycatalyst.structured-document.1",
} as PdfOcrJob;
const source = {
  runId: "11111111-1111-4111-8111-111111111111",
  uploadId: "22222222-2222-4222-8222-222222222222",
  userId: "33333333-3333-4333-8333-333333333333",
  filename: "plan.pdf",
  sourceLabel: "Plan",
  sourceFormat: "pdf" as const,
};

beforeAll(async () => {
  ({
    deliverPdfOcrJob,
    serializeMarkdownDeliveryPayload,
    resolvePdfOcrDeliverySource,
  } = await import("@/backend/PdfOcrDeliveryService"));
});

describe("PDF OCR delivery", () => {
  const setUpMocks = () => {
    getSourceFormat.mockReturnValue("pdf");
    isLegacyMarkdownOnlyPdfJobMock.mockImplementation(
      (candidate) =>
        candidate.sourceType === "concept_note_upload" &&
        candidate.status === "succeeded" &&
        candidate.annotationMode === "none" &&
        candidate.resultS3Key != null &&
        typeof candidate.resultSha256 === "string" &&
        /^[0-9a-f]{64}$/.test(candidate.resultSha256) &&
        candidate.pageCount === 1 &&
        candidate.structuredS3Key == null &&
        candidate.structuredSha256 == null &&
        candidate.structuredSizeBytes == null &&
        candidate.structuredSchemaVersion == null,
    );
    issueToken.mockResolvedValue({ access_token: "token" });
  };

  const tearDownMocks = () => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    delete process.env.CA_BASE_URL;
    delete process.env.CC_SERVICE_API_KEY;
  };

  const resetMocks = () => {
    tearDownMocks();
    setUpMocks();
  };

  beforeEach(setUpMocks);

  afterEach(tearDownMocks);

  const serializeRows = [
    ["pdf", "plan.pdf", 1, job, source],
    [
      "markdown",
      "plan.md",
      null,
      { ...job, model: "direct_markdown", pageCount: null } as PdfOcrJob,
      { ...source, filename: "plan.md", sourceFormat: "markdown" as const },
    ],
  ] as const;
  const incompleteLegacyPatches = [
    { status: "failed" },
    { sourceType: "inventory_import" },
    { annotationMode: "visual_context" },
    { structuredSha256: "partial" },
    { resultSha256: "invalid" },
    { pageCount: 0 },
  ];

  it("serializes delivery metadata for current and legacy jobs", () =>
    cases(
      [
        ...serializeRows.map(
          ([sourceFormat, filename, pageCount, testJob, testSource]) =>
            [
              `serializes ${sourceFormat} delivery metadata`,
              () => {
                getSourceFormat.mockReturnValue(sourceFormat);
                const body = JSON.parse(
                  serializeMarkdownDeliveryPayload(testJob, testSource),
                );
                expect(body).toEqual({
                  markdown_s3_key: "result.md",
                  filename,
                  source_label: "Plan",
                  source_format: sourceFormat,
                  page_count: pageCount,
                  sha256: "a".repeat(64),
                  ...(sourceFormat === "pdf"
                    ? {
                        annotation_mode: "visual_context",
                        structured_s3_key: "document.structured.json",
                        structured_sha256: "b".repeat(64),
                        structured_size_bytes: 120,
                        structured_schema_version:
                          "citycatalyst.structured-document.1",
                      }
                    : {}),
                });
              },
            ] as const,
        ),
        [
          "replays only a complete pre-feature CNB PDF as Markdown-only",
          () => {
            const legacyJob = {
              ...job,
              sourceType: "concept_note_upload",
              status: "succeeded",
              model: "mistral-ocr-latest",
              annotationMode: "none",
              structuredS3Key: null,
              structuredSha256: null,
              structuredSizeBytes: null,
              structuredSchemaVersion: null,
            } as PdfOcrJob;
            const legacyPayload = JSON.parse(
              serializeMarkdownDeliveryPayload(legacyJob, source),
            );

            expect(legacyPayload).toEqual({
              markdown_s3_key: "result.md",
              filename: "plan.pdf",
              source_label: "Plan",
              source_format: "pdf",
              page_count: 1,
              sha256: "a".repeat(64),
            });
          },
        ] as const,
        ...incompleteLegacyPatches.map(
          (patch) =>
            [
              `does not classify incomplete legacy state as recoverable: ${JSON.stringify(patch)}`,
              () => {
                const candidate = {
                  ...job,
                  sourceType: "concept_note_upload",
                  model: "mistral-ocr-latest",
                  annotationMode: "none",
                  structuredS3Key: null,
                  structuredSha256: null,
                  structuredSizeBytes: null,
                  structuredSchemaVersion: null,
                  ...patch,
                } as PdfOcrJob;

                expect(isLegacyMarkdownOnlyPdfJobMock(candidate)).toBe(false);
                expect(() =>
                  serializeMarkdownDeliveryPayload(candidate, source),
                ).toThrow();
              },
            ] as const,
        ),
      ],
      { reset: resetMocks },
    ));

  const caStatusRows = [
    [409, false, "markdown_identity_conflict"],
    [422, false, "ca_delivery_rejected"],
    [429, true, "ca_delivery_transient_error"],
    [503, true, "ca_delivery_transient_error"],
  ] as const;

  it("delivers OCR results and classifies CA responses", () =>
    cases(
      [
        [
          "accepts idempotent 202 responses without changing OCR state",
          async () => {
            process.env.CA_BASE_URL = "http://climate-advisor";
            issueToken.mockResolvedValue({ access_token: "token" });
            const fetchMock = jest
              .spyOn(global, "fetch")
              .mockResolvedValue(new Response("", { status: 202 }));
            await expect(
              deliverPdfOcrJob(job, source),
            ).resolves.toBeUndefined();
            expect(fetchMock.mock.calls[0][0]).toContain(
              `/concept-notes/${source.runId}/uploads/${source.uploadId}/markdown`,
            );
            expect(job.status).toBe("succeeded");
          },
        ] as const,
        ...caStatusRows.map(
          ([status, retryable, code]) =>
            [
              `classifies CA status ${status} independently`,
              async () => {
                process.env.CA_BASE_URL = "http://climate-advisor";
                issueToken.mockResolvedValue({ access_token: "token" });
                jest
                  .spyOn(global, "fetch")
                  .mockResolvedValue(new Response("", { status }));
                await expect(
                  deliverPdfOcrJob(job, source),
                ).rejects.toMatchObject({
                  retryable,
                  code,
                });
              },
            ] as const,
        ),
        [
          "delivers a terminal OCR failure without requiring Markdown",
          async () => {
            process.env.CA_BASE_URL = "http://climate-advisor";
            issueToken.mockResolvedValue({ access_token: "token" });
            const fetchMock = jest
              .spyOn(global, "fetch")
              .mockResolvedValue(new Response("", { status: 200 }));
            await deliverPdfOcrJob(
              {
                ...job,
                status: "failed",
                errorCode: "mistral_unavailable",
                resultS3Key: null,
              } as PdfOcrJob,
              source,
            );
            expect(fetchMock.mock.calls[0][0]).toContain(
              `/concept-notes/${source.runId}/uploads/${source.uploadId}/failed`,
            );
            expect(
              JSON.parse(String(fetchMock.mock.calls[0][1]?.body)),
            ).toEqual({
              error_code: "mistral_unavailable",
            });
          },
        ] as const,
      ],
      { reset: resetMocks },
    ));

  it("resolves source format through reverse service authentication", async () => {
    process.env.CA_BASE_URL = "http://climate-advisor";
    process.env.CC_SERVICE_API_KEY = "shared-key";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      Response.json({
        upload_id: source.uploadId,
        run_id: source.runId,
        user_id: source.userId,
        filename: "plan.md",
        source_label: source.sourceLabel,
        source_format: "markdown",
      }),
    );

    await expect(
      resolvePdfOcrDeliverySource({
        ...job,
        sourceType: "concept_note_upload",
        sourceId: source.uploadId,
      } as PdfOcrJob),
    ).resolves.toEqual({
      ...source,
      filename: "plan.md",
      sourceFormat: "markdown",
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      `/concept-note-uploads/${source.uploadId}/delivery-context`,
    );
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      "X-CC-Service-Key": "shared-key",
    });
  });
});
