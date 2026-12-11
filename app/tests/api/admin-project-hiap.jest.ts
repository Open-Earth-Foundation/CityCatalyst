import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { AppSession, Auth } from "@/lib/auth";
import {
  ACTION_TYPES,
  HighImpactActionRankingStatus,
  LANGUAGES,
  Roles,
} from "@/util/types";
import { db } from "@/models";
import { GET as getHiapJobs } from "@/app/api/v1/admin/project/[projectId]/hiap-jobs/route";
import { POST as migrateHiapSelections } from "@/app/api/v1/admin/project/[projectId]/migrate-hiap-selections/route";
import {
  createTestData,
  cleanupTestData,
  TestData,
} from "../helpers/testDataCreationHelper";
import { expectStatusCode, mockRequest, setupTests } from "../helpers";

function hiapJobsRequest(projectId: string) {
  return new NextRequest(
    new URL(
      `http://localhost:3000/api/v1/admin/project/${projectId}/hiap-jobs?year=2024&actionType=mitigation`,
    ),
  );
}

describe("Admin project HIAP API", () => {
  let testData: TestData;
  let inventoryId: string;
  let rankingId: string;
  let mockAdminSession: AppSession;
  let mockUserSession: AppSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    testData = await createTestData({
      cityName: "Admin HIAP Jobs Test City",
      organizationName: "Admin HIAP Jobs Test Org",
      projectName: "Admin HIAP Jobs Test Project",
    });

    inventoryId = randomUUID();
    await db.models.Inventory.create({
      inventoryId,
      cityId: testData.cityId,
      year: 2024,
    });

    rankingId = randomUUID();
    await db.models.HighImpactActionRanking.create({
      id: rankingId,
      inventoryId,
      locode: "XX-AHJ",
      type: ACTION_TYPES.Mitigation,
      langs: [LANGUAGES.en],
      status: HighImpactActionRankingStatus.PENDING,
      jobId: "admin-hiap-jobs-test-task",
      userId: testData.userId,
    });

    mockAdminSession = {
      user: { id: testData.userId, role: Roles.Admin },
      expires: "1h",
    };
    mockUserSession = {
      user: { id: testData.userId, role: Roles.User },
      expires: "1h",
    };
  });

  beforeEach(() => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockAdminSession);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await db.models.HighImpactActionRanking.destroy({
      where: { id: rankingId },
    });
    await db.models.Inventory.destroy({ where: { inventoryId } });
    await cleanupTestData(testData);
    if (db.sequelize) await db.sequelize.close();
  });

  describe("GET /api/v1/admin/project/{projectId}/hiap-jobs", () => {
    it("returns 401 when user is not authenticated", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);

      const res = await getHiapJobs(hiapJobsRequest(testData.projectId), {
        params: Promise.resolve({ projectId: testData.projectId }),
      });

      await expectStatusCode(res, 401);
    });

    it("returns 403 when user is not an admin", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockUserSession);

      const res = await getHiapJobs(hiapJobsRequest(testData.projectId), {
        params: Promise.resolve({ projectId: testData.projectId }),
      });

      await expectStatusCode(res, 403);
    });

    it("returns the project's HIAP jobs for an admin", async () => {
      const res = await getHiapJobs(hiapJobsRequest(testData.projectId), {
        params: Promise.resolve({ projectId: testData.projectId }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({
        cityId: testData.cityId,
        cityName: "Admin HIAP Jobs Test City",
        inventoryId,
        year: 2024,
        taskId: "admin-hiap-jobs-test-task",
        actionType: ACTION_TYPES.Mitigation,
        status: HighImpactActionRankingStatus.PENDING,
      });
    });
  });

  describe("POST /api/v1/admin/project/{projectId}/migrate-hiap-selections", () => {
    it("returns 401 when user is not authenticated", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);

      const res = await migrateHiapSelections(mockRequest({ year: 2024 }), {
        params: Promise.resolve({ projectId: testData.projectId }),
      });

      await expectStatusCode(res, 401);
    });

    it("returns 403 when user is not an admin", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockUserSession);

      const res = await migrateHiapSelections(mockRequest({ year: 2024 }), {
        params: Promise.resolve({ projectId: testData.projectId }),
      });

      await expectStatusCode(res, 403);
    });

    it("lets an admin past the auth check", async () => {
      const res = await migrateHiapSelections(mockRequest({ year: 2024 }), {
        params: Promise.resolve({ projectId: randomUUID() }),
      });

      await expectStatusCode(res, 404);
    });
  });
});
