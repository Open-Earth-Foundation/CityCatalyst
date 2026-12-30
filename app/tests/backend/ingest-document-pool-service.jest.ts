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
import { SequelizeIngestDocumentPool } from "@/backend/ingest/IngestDocumentPoolService";
import { db } from "@/models";
import type { IngestDocument } from "@/models/IngestDocument";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";

describe("SequelizeIngestDocumentPool.getMetadata", () => {
  let data: TestData;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    data = await createTestData({ cityName: "Ingest pool metadata city" });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    // A catalog row goes once no document points at it.
    await db.models.IngestDocument.destroy({ where: { cityId: data.cityId } });
    await db.models.NativeInputCatalog.destroy({
      where: { cityId: data.cityId },
    });
    await cleanupTestData(data);
    if (db.sequelize) await db.sequelize.close();
  });

  it("reads what get reads, catalog state included, without selecting the bytes", async () => {
    const bytes = Buffer.from(`%PDF-1.7 pool metadata ${randomUUID()}`);
    const pool = new SequelizeIngestDocumentPool();
    const { document } = await pool.store({
      contentHash: createHash("sha256").update(bytes).digest("hex"),
      originalFileName: "inventory.pdf",
      buffer: bytes,
      scope: { cityId: data.cityId },
      uploadedByUserId: data.userId,
      visibility: "city",
    });
    // Withdrawing publishes a catalog row and withdraws it, so the read has
    // catalog state to report.
    await pool.withdraw(document.id);
    const full = await pool.get(document.id);
    const load = jest.spyOn(db.models.IngestDocument, "findByPk");

    const metadata = await pool.getMetadata(document.id);

    expect(full!.buffer).toEqual(bytes);
    expect(full!.availability).toBe("withdrawn");
    expect(metadata).toEqual({ ...full, buffer: null });
    const [row] = await Promise.all(
      load.mock.results.map(
        (result) => result.value as Promise<IngestDocument | null>,
      ),
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(row!.get("data")).toBeUndefined();
    expect(await pool.getMetadata(randomUUID())).toBeNull();
  });
});
