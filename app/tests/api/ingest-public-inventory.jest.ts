import { POST as enqueueIngest } from "@/app/api/v1/modules/[module]/ingest/route";
import {
  GET as getReviewDraft,
  PATCH as patchReviewDraft,
} from "@/app/api/v1/ingest/items/[itemId]/review-draft/route";
import { POST as approveReviewDraft } from "@/app/api/v1/ingest/items/[itemId]/review-draft/approve/route";
import { POST as confirmColumnMap } from "@/app/api/v1/ingest/items/[itemId]/column-map/confirm/route";
import InventoryImportService from "@/backend/InventoryImportService";
import { db } from "@/models";
import { AppSession, Auth } from "@/lib/auth";
import { Roles } from "@/util/types";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  expectStatusCode,
  mockRequest,
  mockRequestFormData,
  setupTests,
} from "../helpers";
import {
  cleanupTestData,
  createTestData,
  TestData,
} from "../helpers/testDataCreationHelper";

const ECRF_FIXTURE = path.resolve(
  process.cwd(),
  "tests/fixtures/A3-05_Nairobi_2023_eCRF_only.xlsx",
);

function sessionFor(userId: string): AppSession {
  return { user: { id: userId, role: Roles.User }, expires: "1h" };
}

function ingestForm(inventoryId: string, cityId: string): FormData {
  const form = new FormData();
  form.append("inventoryId", inventoryId);
  form.append("cityId", cityId);
  form.append(
    "file",
    new File([fs.readFileSync(ECRF_FIXTURE)], path.basename(ECRF_FIXTURE)),
  );
  return form;
}

describe("Ingest writes into a public inventory", () => {
  let testData: TestData;
  let inventoryId: string;
  let memberId: string;
  let outsiderId: string;
  const prevGetServerSession = Auth.getServerSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    testData = await createTestData({ cityName: "Ingest Public City" });
    inventoryId = randomUUID();
    await db.models.Inventory.create({
      inventoryId,
      inventoryName: "Ingest public inventory",
      year: 2023,
      cityId: testData.cityId,
      isPublic: true,
    });
    memberId = randomUUID();
    outsiderId = randomUUID();
    await db.models.User.bulkCreate([
      { userId: memberId, name: "Ingest member" },
      { userId: outsiderId, name: "Ingest outsider" },
    ]);
    await db.models.CityUser.create({
      cityUserId: randomUUID(),
      userId: memberId,
      cityId: testData.cityId,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Auth.getServerSession = prevGetServerSession;
  });

  afterAll(async () => {
    await db.models.IngestItem.destroy({
      where: { targetInventoryId: inventoryId },
    });
    await db.models.IngestJob.destroy({ where: { cityId: testData.cityId } });
    await db.models.IngestDocument.destroy({
      where: { cityId: testData.cityId },
    });
    await db.models.Inventory.destroy({ where: { inventoryId } });
    await db.models.User.destroy({ where: { userId: [memberId, outsiderId] } });
    await cleanupTestData(testData);
    if (db.sequelize) await db.sequelize.close();
  });

  it("rejects an upload from a signed-in non-member (403) and imports nothing", async () => {
    const importSpy = jest
      .spyOn(InventoryImportService, "importECRFData")
      .mockResolvedValue({ importedRows: 1, skippedRows: 0 } as never);
    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(sessionFor(outsiderId)),
    );

    const res = await enqueueIngest(
      mockRequestFormData(ingestForm(inventoryId, testData.cityId)),
      { params: Promise.resolve({ module: "ghgi" }) },
    );

    await expectStatusCode(res, 403);
    expect(importSpy).not.toHaveBeenCalled();
  });

  it("keeps a public preview read-only and reserves the lock for an editor", async () => {
    const job = await db.models.IngestJob.create({
      moduleId: "ghgi",
      cityId: testData.cityId,
    });
    const item = await db.models.IngestItem.create({
      jobId: job.id,
      originalFileName: "review.csv",
      status: "awaiting_review",
      targetInventoryId: inventoryId,
      reviewDraftVersion: 1,
      reviewDraft: {
        version: 1,
        bundleDigest: "digest",
        sourceContentHash: "hash",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        targetBinding: { inventoryId },
        decision: { status: "pending" },
        payload: {},
      },
    });
    async function readAs(userId: string) {
      Auth.getServerSession = jest.fn(() =>
        Promise.resolve(sessionFor(userId)),
      );
      const response = await getReviewDraft(mockRequest(), {
        params: Promise.resolve({ itemId: item.id }),
      });
      await expectStatusCode(response, 200);
      return (await response.json()).data;
    }

    expect(await readAs(outsiderId)).toMatchObject({
      readOnly: true,
      editorUserId: null,
      lockExpiresAt: null,
    });
    expect(await item.reload()).toMatchObject({
      reviewLockedByUserId: null,
      reviewLockedAt: null,
    });
    const editor = await readAs(memberId);
    expect(editor).toMatchObject({ readOnly: false, editorUserId: memberId });
    expect(await readAs(outsiderId)).toMatchObject({
      readOnly: true,
      editorUserId: memberId,
      lockExpiresAt: editor.lockExpiresAt,
    });
  });

  it("lets a member upload into the public inventory and rejects item writes from a non-member", async () => {
    const importSpy = jest
      .spyOn(InventoryImportService, "importECRFData")
      .mockResolvedValue({ importedRows: 1, skippedRows: 0 } as never);
    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(sessionFor(memberId)),
    );

    const res = await enqueueIngest(
      mockRequestFormData(ingestForm(inventoryId, testData.cityId)),
      { params: Promise.resolve({ module: "ghgi" }) },
    );

    await expectStatusCode(res, 200);
    expect(importSpy).toHaveBeenCalledWith(
      inventoryId,
      expect.anything(),
      expect.anything(),
    );
    const { data } = await res.json();
    const itemId: string = data.items[0].id;

    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(sessionFor(outsiderId)),
    );
    const params = { params: Promise.resolve({ itemId }) };
    await expectStatusCode(
      await patchReviewDraft(
        mockRequest({ reviewDraftVersion: 1, payload: {} }),
        params,
      ),
      403,
    );
    await expectStatusCode(
      await approveReviewDraft(mockRequest({ reviewDraftVersion: 1 }), params),
      403,
    );
    await expectStatusCode(
      await confirmColumnMap(
        mockRequest({
          reviewDraftVersion: 1,
          mappings: [{ sourceColumn: "a", taxonomyField: "b" }],
        }),
        params,
      ),
      403,
    );
  });
});
