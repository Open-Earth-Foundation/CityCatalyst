import { createHash } from "node:crypto";
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  resultKey,
  sourceKey,
  stageKey,
} from "@/backend/pdf-extraction/artifact-keys";
import {
  type ArtifactStore,
  ExtractionStageError,
  type Stage,
  STAGES,
} from "@/backend/pdf-extraction/contracts";
import { MemoryArtifactStore } from "./fixtures/memory-artifact-store";

const putFile =
  jest.fn<(key: string, body: Buffer, contentType: string) => Promise<void>>();
const getFileBuffer = jest.fn<(key: string) => Promise<Buffer>>();
const isS3Configured = jest.fn<() => boolean>();
const storageModule = () => ({
  __esModule: true,
  default: { putFile, getFileBuffer },
  isS3Configured,
});
jest.unstable_mockModule("@/backend/InventoryFileStorageService", () =>
  storageModule(),
);
jest.mock("@/backend/InventoryFileStorageService", () => storageModule());
const logger = {
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
};
jest.unstable_mockModule("@/modules/shared/logger", () => ({ logger }));
jest.mock("@/modules/shared/logger", () => ({ logger }));

let createS3ArtifactStore: typeof import("@/backend/pdf-extraction/host/s3-artifact-store").createS3ArtifactStore;

beforeAll(async () => {
  ({ createS3ArtifactStore } =
    await import("@/backend/pdf-extraction/host/s3-artifact-store"));
});

beforeEach(() => {
  isS3Configured.mockReset().mockReturnValue(true);
  putFile.mockReset().mockResolvedValue(undefined);
  getFileBuffer.mockReset();
});

const RUN_ID = "3f0c2a8e-6b1d-4c7e-9a52-1d4e8f7b6c90";
// Non-ASCII on purpose: the size is of the UTF-8 bytes, not of the characters.
const PAGE_TEXT = {
  page: 1,
  text: "Emissões de Escopo 1: 1.200,5 tCO₂e",
  tables: [],
};
const jsonBytes = (value: unknown) =>
  Buffer.from(JSON.stringify(value), "utf8");
const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/** Runs `action` and returns the error it throws. */
async function errorOf(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("expected the action to throw");
}

async function expectUnavailable(action: () => Promise<unknown>, key: string) {
  const error = await errorOf(action);
  expect(error).toBeInstanceOf(ExtractionStageError);
  expect((error as ExtractionStageError).code).toBe("result_unavailable");
  expect((error as ExtractionStageError).message).toContain(key);
  return error as ExtractionStageError;
}

describe("artifact keys", () => {
  it("place each object under its run and its attempt", () => {
    expect(stageKey(RUN_ID, 2, "verification")).toBe(
      `pdf-extraction/runs/${RUN_ID}/attempt-2/verification.json`,
    );
    expect(sourceKey(RUN_ID, 2, "p1-ocr")).toBe(
      `pdf-extraction/runs/${RUN_ID}/attempt-2/source/p1-ocr.json`,
    );
    expect(resultKey(RUN_ID, 2)).toBe(
      `pdf-extraction/runs/${RUN_ID}/attempt-2/result.json`,
    );
  });

  // Two attempts never write one object: the loser of two completions, or a
  // second attempt's page text, cannot replace what another attempt recorded.
  it("give two attempts of a run different keys", () => {
    expect(sourceKey(RUN_ID, 1, "p1-ocr")).not.toBe(
      sourceKey(RUN_ID, 2, "p1-ocr"),
    );
    expect(resultKey(RUN_ID, 1)).not.toBe(resultKey(RUN_ID, 2));
  });

  it("name every stage of a run", () => {
    expect(STAGES).toEqual([
      "request",
      "source",
      "extraction",
      "parsing",
      "verification",
      "conversion",
      "result",
    ]);
    for (const stage of STAGES)
      expect(stageKey(RUN_ID, 1, stage)).toBe(
        `pdf-extraction/runs/${RUN_ID}/attempt-1/${stage}.json`,
      );
  });

  it("hold only the run ID, the attempt, the stage and the artifact ID", () => {
    const keys = [
      ...STAGES.map((stage) => stageKey(RUN_ID, 12, stage)),
      sourceKey(RUN_ID, 12, "p140-ocr"),
      resultKey(RUN_ID, 12),
    ];
    for (const key of keys)
      expect(key).toMatch(
        /^pdf-extraction\/runs\/[0-9a-f-]{36}\/attempt-\d+\/([a-z]+|source\/[a-z0-9-]+)\.json$/,
      );
  });

  it.each([
    ["a document name", "Annual Report 2024.pdf"],
    ["a path", `${RUN_ID}/../other`],
    ["an ID that is not a UUID", "run-1"],
    ["an upper-case UUID", RUN_ID.toUpperCase()],
    ["an empty ID", ""],
  ])("refuse %s as a run ID", (_name, runId) => {
    expect(() => stageKey(runId, 1, "request")).toThrow("Invalid run ID");
    expect(() => sourceKey(runId, 1, "p1-ocr")).toThrow("Invalid run ID");
    expect(() => resultKey(runId, 1)).toThrow("Invalid run ID");
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuse the attempt %p",
    (attempt) => {
      expect(() => stageKey(RUN_ID, attempt, "request")).toThrow(
        "Invalid attempt",
      );
      expect(() => sourceKey(RUN_ID, attempt, "p1-ocr")).toThrow(
        "Invalid attempt",
      );
      expect(() => resultKey(RUN_ID, attempt)).toThrow("Invalid attempt");
    },
  );

  it("refuse a stage that is not one of STAGES", () => {
    expect(() => stageKey(RUN_ID, 1, "summary" as Stage)).toThrow(
      "Invalid stage",
    );
    expect(() => stageKey(RUN_ID, 1, "../result" as Stage)).toThrow(
      "Invalid stage",
    );
  });

  it.each([
    ["a document name", "Annual Report.pdf"],
    ["a path", "../p1-ocr"],
    ["a slash", "p1/ocr"],
    ["upper case", "P1-OCR"],
    ["an underscore", "p1_ocr"],
    ["an empty ID", ""],
  ])("refuse %s as a source artifact ID", (_name, id) => {
    expect(() => sourceKey(RUN_ID, 1, id)).toThrow(
      "Invalid source artifact ID",
    );
  });

  it("do not repeat the input they refuse", () => {
    for (const build of [
      () => sourceKey(RUN_ID, 1, "Annual Report.pdf"),
      () => resultKey("Annual Report.pdf", 1),
    ]) {
      expect(build).toThrow(Error);
      expect(build).not.toThrow(/Annual/);
    }
  });
});

describe("the in-memory artifact store", () => {
  const key = sourceKey(RUN_ID, 1, "p1-ocr");

  it("returns the value it stored and the SHA-256 and size of its bytes", async () => {
    const store = new MemoryArtifactStore();
    const stored = await store.putJson(key, PAGE_TEXT);
    const bytes = jsonBytes(PAGE_TEXT);

    expect(stored).toEqual({ key, sha256: sha256(bytes), bytes: bytes.length });
    expect(stored.bytes).toBeGreaterThan(JSON.stringify(PAGE_TEXT).length);
    expect(store.bytesOf(key)).toEqual(bytes);
    expect(store.keys()).toEqual([key]);
    expect(await store.getJson(key, stored.sha256)).toEqual(PAGE_TEXT);
  });

  it("refuses a tampered object", async () => {
    const store = new MemoryArtifactStore();
    const stored = await store.putJson(key, PAGE_TEXT);
    store.replaceBytes(
      key,
      jsonBytes({ ...PAGE_TEXT, text: "Emissões de Escopo 1: 1.700,5 tCO₂e" }),
    );

    const error = await expectUnavailable(
      () => store.getJson(key, stored.sha256),
      key,
    );
    expect(error.message).not.toContain("Emissões");
  });

  it("refuses an object whose SHA-256 is not the recorded one", async () => {
    const store = new MemoryArtifactStore();
    const stored = await store.putJson(key, PAGE_TEXT);
    await expectUnavailable(() => store.getJson(key, "0".repeat(64)), key);
    await expectUnavailable(
      () => store.getJson(key, stored.sha256.toUpperCase()),
      key,
    );
  });

  it("refuses a missing object", async () => {
    const store = new MemoryArtifactStore();
    await expectUnavailable(() => store.getJson(key, "0".repeat(64)), key);
  });

  it("refuses an object that is not JSON, even with a matching SHA-256", async () => {
    const store = new MemoryArtifactStore();
    await store.putJson(key, PAGE_TEXT);
    const broken = Buffer.from('{"page": 1, "text": "Emiss', "utf8");
    store.replaceBytes(key, broken);
    await expectUnavailable(() => store.getJson(key, sha256(broken)), key);
  });

  it("overwrites an object stored again under its key", async () => {
    const store = new MemoryArtifactStore();
    const first = await store.putJson(key, PAGE_TEXT);
    const second = await store.putJson(key, { ...PAGE_TEXT, page: 2 });

    expect(store.keys()).toEqual([key]);
    expect(await store.getJson(key, second.sha256)).toEqual({
      ...PAGE_TEXT,
      page: 2,
    });
    await expectUnavailable(() => store.getJson(key, first.sha256), key);
  });

  it("keeps its own copy of the bytes", async () => {
    const store = new MemoryArtifactStore();
    const stored = await store.putJson(key, PAGE_TEXT);
    store.bytesOf(key)!.fill(0);
    expect(await store.getJson(key, stored.sha256)).toEqual(PAGE_TEXT);
  });

  it("cannot tamper with an object it does not hold", () => {
    const store = new MemoryArtifactStore();
    expect(() => store.replaceBytes(key, Buffer.from("{}"))).toThrow(key);
  });

  it("refuses a value that has no JSON text", async () => {
    const store = new MemoryArtifactStore();
    await expect(store.putJson(key, undefined)).rejects.toThrow("no JSON text");
    expect(store.keys()).toEqual([]);
  });
});

describe("the S3 artifact store", () => {
  const key = stageKey(RUN_ID, 1, "extraction");
  const S3_TEXT = "The specified key does not exist. Emissões de Escopo 1";

  /** An error as the AWS SDK throws it: its name is the exception's. */
  const s3Error = (name: string) =>
    Object.assign(new Error(S3_TEXT), { name, $metadata: {} });

  const loggedText = () =>
    JSON.stringify([
      logger.error.mock.calls,
      logger.warn.mock.calls,
      logger.info.mock.calls,
      logger.debug.mock.calls,
    ]);

  it("uploads the JSON bytes as application/json under the key", async () => {
    const store = createS3ArtifactStore();
    const stored = await store.putJson(key, PAGE_TEXT);
    const bytes = jsonBytes(PAGE_TEXT);

    expect(putFile).toHaveBeenCalledTimes(1);
    const [uploadedKey, body, contentType] = putFile.mock.calls[0];
    expect(uploadedKey).toBe(key);
    expect(contentType).toBe("application/json");
    expect(Buffer.from(body)).toEqual(bytes);
    expect(stored).toEqual({ key, sha256: sha256(body), bytes: body.length });
  });

  it("hashes and sizes the bytes as the in-memory store does", async () => {
    const memory: ArtifactStore = new MemoryArtifactStore();
    expect(await createS3ArtifactStore().putJson(key, PAGE_TEXT)).toEqual(
      await memory.putJson(key, PAGE_TEXT),
    );
  });

  it("reads back the value whose bytes match the recorded SHA-256", async () => {
    const bytes = jsonBytes(PAGE_TEXT);
    getFileBuffer.mockResolvedValue(bytes);

    expect(await createS3ArtifactStore().getJson(key, sha256(bytes))).toEqual(
      PAGE_TEXT,
    );
    expect(getFileBuffer).toHaveBeenCalledWith(key);
  });

  it("refuses an object that changed since it was recorded", async () => {
    const recorded = sha256(jsonBytes(PAGE_TEXT));
    getFileBuffer.mockResolvedValue(jsonBytes({ ...PAGE_TEXT, page: 2 }));

    await expectUnavailable(
      () => createS3ArtifactStore().getJson(key, recorded),
      key,
    );
    expect(loggedText()).toContain(key);
    expect(loggedText()).not.toContain("Emiss");
  });

  it("refuses an object that is not JSON", async () => {
    const broken = Buffer.from("not json", "utf8");
    getFileBuffer.mockResolvedValue(broken);
    await expectUnavailable(
      () => createS3ArtifactStore().getJson(key, sha256(broken)),
      key,
    );
  });

  it.each(["NoSuchKey", "AccessDenied", "TimeoutError"])(
    "refuses a download that fails with %s and logs only the key and the error's name",
    async (name) => {
      getFileBuffer.mockRejectedValue(s3Error(name));

      const error = await expectUnavailable(
        () => createS3ArtifactStore().getJson(key, "0".repeat(64)),
        key,
      );
      expect(error.message).not.toContain(S3_TEXT);
      expect(error.cause).toBeUndefined();
      expect(loggedText()).toContain(key);
      expect(loggedText()).toContain(name);
      expect(loggedText()).not.toContain("specified key");
      expect(loggedText()).not.toContain("Emiss");
    },
  );

  it("reports a failed upload without the S3 client's text", async () => {
    putFile.mockRejectedValue(s3Error("SlowDown"));

    const error = (await errorOf(() =>
      createS3ArtifactStore().putJson(key, PAGE_TEXT),
    )) as Error;
    expect(error.message).toContain(key);
    expect(error.message).not.toContain(S3_TEXT);
    expect(error.cause).toBeUndefined();
    expect(loggedText()).toContain(key);
    expect(loggedText()).toContain("SlowDown");
    expect(loggedText()).not.toContain("specified key");
    expect(loggedText()).not.toContain("Emiss");
  });

  it("throws a configuration error when no bucket is configured", () => {
    isS3Configured.mockReturnValue(false);
    expect(() => createS3ArtifactStore()).toThrow(
      "AWS_FILE_UPLOAD_S3_BUCKET_ID",
    );
    expect(putFile).not.toHaveBeenCalled();
    expect(getFileBuffer).not.toHaveBeenCalled();
  });

  // The bucket also holds users' inventory uploads, and an upload overwrites.
  it.each([
    ["a key of another feature", "inventory/report-2024.xlsx"],
    ["a key beside the runs", "pdf-extraction/other.json"],
    ["the prefix without its slash", "pdf-extraction/runs"],
    ["the prefix not at the start", `files/pdf-extraction/runs/${RUN_ID}`],
    ["an empty key", ""],
  ])(
    "refuses %s on upload and on download, before any S3 call",
    async (_name, badKey) => {
      const store = createS3ArtifactStore();

      for (const action of [
        () => store.putJson(badKey, PAGE_TEXT),
        () => store.getJson(badKey, "0".repeat(64)),
      ]) {
        const error = await errorOf(action);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(ExtractionStageError);
        expect((error as Error).message).toContain("pdf-extraction/runs/");
      }
      expect(putFile).not.toHaveBeenCalled();
      expect(getFileBuffer).not.toHaveBeenCalled();
    },
  );
});
