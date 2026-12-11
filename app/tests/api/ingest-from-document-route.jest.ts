import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { POST as ingestFromDocument } from "@/app/api/v1/modules/[module]/ingest/from-document/[documentId]/route";
import InventoryImportService from "@/backend/InventoryImportService";
import { GhgiIngestPlugin } from "@/backend/ingest/plugins/GhgiIngestPlugin";
import type { ECRFImportResult } from "@/backend/ECRFImportService";
import { AppSession, Auth } from "@/lib/auth";
import { db } from "@/models";
import { Roles } from "@/util/types";
import { NextRequest } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { Op } from "sequelize";
import { setupTests } from "../helpers";
import {
  cleanupTestData,
  createTestData,
  TestData,
} from "../helpers/testDataCreationHelper";

const ecrfResult: ECRFImportResult = {
  rows: [
    {
      gpcRefNo: "I.1.1",
      sectorId: "s",
      subsectorId: "ss",
      subcategoryId: null,
      scopeId: "1",
      totalCO2e: 10,
      rowIndex: 0,
    },
  ],
  errors: [],
  warnings: [],
  rowCount: 1,
  validRowCount: 1,
};

function postRequest(body: unknown): NextRequest {
  return new NextRequest(new URL("http://localhost:3000/api/v1"), {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function sessionFor(userId: string): AppSession {
  return { user: { id: userId, role: Roles.User }, expires: "1h" } as AppSession;
}

describe("POST /api/v1/modules/{module}/ingest/from-document/{documentId}", () => {
  let ownData: TestData;
  let otherData: TestData;
  const collaboratorId = randomUUID();
  const projectAdminId = randomUUID();
  const ownInventoryId = randomUUID();
  const otherInventoryId = randomUUID();
  let documentId: string;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    ownData = await createTestData({ cityName: "From-document own city" });
    otherData = await createTestData({ cityName: "From-document other city" });
    await db.models.User.bulkCreate([
      { userId: collaboratorId, name: "From-document collaborator" },
      { userId: projectAdminId, name: "From-document project admin" },
    ]);
    const city = await db.models.City.findByPk(ownData.cityId);
    await city!.addUser(collaboratorId);
    await db.models.ProjectAdmin.create({
      projectAdminId: randomUUID(),
      userId: projectAdminId,
      projectId: ownData.projectId,
    });
    await db.models.Inventory.create({
      inventoryId: ownInventoryId,
      cityId: ownData.cityId,
      inventoryName: "From-document own inventory",
      year: 2023,
    });
    await db.models.Inventory.create({
      inventoryId: otherInventoryId,
      cityId: otherData.cityId,
      inventoryName: "From-document other inventory",
      year: 2023,
      isPublic: false,
    });
    const buffer = Buffer.from(`ecrf ${randomUUID()}\n`);
    const document = await db.models.IngestDocument.create({
      contentHash: createHash("sha256").update(buffer).digest("hex"),
      originalFileName: "city.csv",
      cityId: ownData.cityId,
      uploadedByUserId: collaboratorId,
      visibility: "city",
      markdownReady: false,
      data: buffer,
    });
    documentId = document.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await db.models.IngestJob.destroy({
      where: { uploadedByUserId: { [Op.in]: [collaboratorId, projectAdminId] } },
    });
    await db.models.NativeInputCatalog.destroy({
      where: { userId: collaboratorId },
    });
    await db.models.IngestDocument.destroy({ where: { id: documentId } });
    await db.models.Inventory.destroy({
      where: { inventoryId: { [Op.in]: [ownInventoryId, otherInventoryId] } },
    });
    await db.models.ProjectAdmin.destroy({ where: { userId: projectAdminId } });
    await db.models.User.destroy({
      where: { userId: { [Op.in]: [collaboratorId, projectAdminId] } },
    });
    await cleanupTestData(ownData);
    await cleanupTestData(otherData);
    if (db.sequelize) await db.sequelize.close();
  });

  function stubGhgiPipeline() {
    jest
      .spyOn(GhgiIngestPlugin.prototype, "detect")
      .mockResolvedValue(undefined);
    jest.spyOn(GhgiIngestPlugin.prototype, "adapt").mockResolvedValue({
      kind: "ecrf",
      importResult: ecrfResult,
      originalFileName: "city.csv",
    });
    return jest
      .spyOn(InventoryImportService, "importECRFData")
      .mockResolvedValue({
        totalRows: 1,
        importedRows: 1,
        skippedRows: 0,
        errors: [],
        warnings: [],
      });
  }

  function post(body: unknown) {
    return ingestFromDocument(postRequest(body), {
      params: Promise.resolve({ module: "ghgi", documentId }),
    });
  }

  // A project admin of the document's project can read the document but has
  // no role in the other organization.
  it("returns 403 and imports nothing when the body names another organization's inventory", async () => {
    jest
      .spyOn(Auth, "getServerSession")
      .mockResolvedValue(sessionFor(projectAdminId));
    const importEcrf = stubGhgiPipeline();

    const res = await post({ inventoryId: otherInventoryId });

    expect(res.status).toBe(403);
    expect(importEcrf).not.toHaveBeenCalled();
    expect(
      await db.models.IngestJob.count({
        where: { uploadedByUserId: projectAdminId },
      }),
    ).toBe(0);
  });

  it("imports into the caller's own inventory", async () => {
    jest
      .spyOn(Auth, "getServerSession")
      .mockResolvedValue(sessionFor(collaboratorId));
    const importEcrf = stubGhgiPipeline();

    const res = await post({ inventoryId: ownInventoryId });

    expect(res.status).toBe(200);
    expect(importEcrf).toHaveBeenCalledWith(
      ownInventoryId,
      ecrfResult,
      expect.anything(),
    );
  });

  it("returns 401 without a session", async () => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
    const importEcrf = stubGhgiPipeline();

    const res = await post({ inventoryId: ownInventoryId });

    expect(res.status).toBe(401);
    expect(importEcrf).not.toHaveBeenCalled();
  });
});
