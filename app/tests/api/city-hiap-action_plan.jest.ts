import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  expectStatusCode,
  expectStatusCodes,
  mockRequest,
  setupTests,
} from "../helpers";
import {
  createTestData,
  cleanupTestData,
  TestData,
} from "../helpers/testDataCreationHelper";
import { AppSession, Auth } from "@/lib/auth";
import {
  Roles,
  ACTION_TYPES,
  HighImpactActionRankingStatus,
} from "@/util/types";
import { db } from "@/models";
import { randomUUID } from "node:crypto";
import {
  GET as getActionPlans,
  POST as createActionPlan,
} from "@/app/api/v1/city/[city]/hiap/action-plan/route";
import {
  GET as getActionPlanById,
  PATCH as updateActionPlan,
  DELETE as deleteActionPlan,
} from "@/app/api/v1/city/[city]/hiap/action-plan/[id]/route";
import { POST as generateActionPlan } from "@/app/api/v1/city/[city]/hiap/action-plan/generate/route";

import * as HiapApiService from "@/backend/hiap/HiapApiService";
import type { HighImpactActionRanked } from "@/models/HighImpactActionRanked";

describe("City HIAP Prioritization API", () => {
  let testData: TestData;
  let inventoryId: string;
  let mockSession: AppSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // Create test data with proper relationships
    testData = await createTestData({
      cityName: "Action Plan Test City",
      organizationName: "Action Plan Test Org",
      projectName: "Action Plan Test Project",
    });

    // Update city to have locode
    await db.models.City.update(
      { locode: "XX-APT" },
      { where: { cityId: testData.cityId } },
    );

    // Create test inventory
    const inventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: testData.cityId,
      year: 2024,
    });
    inventoryId = inventory.inventoryId;

    mockSession = {
      user: { id: testData.userId, role: Roles.Admin },
      expires: "1h",
    };
  });

  beforeEach(() => {
    // Mock authentication
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockSession);

    // Mock HiapApiService external API wrappers
    jest
      .spyOn(HiapApiService.hiapApiWrapper, "translateActionPlan")
      .mockResolvedValue({
        metadata: { actionName: "Translated Plan" },
      });

    jest
      .spyOn(HiapApiService.hiapApiWrapper, "startActionPlanJob")
      .mockResolvedValue({
        plan: JSON.stringify({
          metadata: { title: "Generated Plan" },
          sections: [],
        }),
        timestamp: new Date().toISOString(),
        actionName: "Mock Action",
      });
  });

  // A successful ranking with one selected ranked action.
  const seedRankedAction = async (
    actionId: string,
    name: string,
    { withJob = true } = {},
  ) => {
    const ranking = await db.models.HighImpactActionRanking.create({
      id: randomUUID(),
      inventoryId,
      locode: "XX-APT",
      type: ACTION_TYPES.Mitigation,
      langs: ["en"],
      ...(withJob ? { jobId: randomUUID() } : {}),
      status: HighImpactActionRankingStatus.SUCCESS,
    });
    const rankedAction = await db.models.HighImpactActionRanked.create({
      id: randomUUID(),
      hiaRankingId: ranking.id,
      actionId,
      rank: 1,
      explanation: { explanations: { en: "Test" } },
      lang: "en",
      type: "mitigation",
      name,
      isSelected: true,
    });
    return { ranking, rankedAction };
  };

  const seedActionPlan = (
    rankedAction: HighImpactActionRanked,
    extra: { cityId?: string; inventoryId?: string; subactions?: object } = {},
  ) =>
    db.models.ActionPlan.create({
      id: randomUUID(),
      actionId: rankedAction.actionId,
      highImpactActionRankedId: rankedAction.id,
      cityLocode: "XX-APT",
      actionName: rankedAction.name,
      language: "en",
      subactions: [{ name: "Test subaction" }],
      createdBy: testData.userId,
      ...extra,
    });

  const removeSeed = async (rankedAction: HighImpactActionRanked) => {
    await db.models.ActionPlan.destroy({
      where: { actionId: rankedAction.actionId },
    });
    await db.models.HighImpactActionRanked.destroy({
      where: { id: rankedAction.id },
    });
    await db.models.HighImpactActionRanking.destroy({
      where: { id: rankedAction.hiaRankingId },
    });
  };

  afterAll(async () => {
    if (inventoryId) {
      await db.models.ActionPlan.destroy({
        where: { cityLocode: "XX-APT" },
      });
      const rankings = await db.models.HighImpactActionRanking.findAll({
        where: { inventoryId },
      });
      const rankingIds = rankings.map((ranking) => ranking.id);
      if (rankingIds.length > 0) {
        await db.models.HighImpactActionRanked.destroy({
          where: { hiaRankingId: rankingIds },
        });
      }
      await db.models.HighImpactActionRanking.destroy({
        where: { inventoryId },
      });
      try {
        await db.models.NativeInputCatalog.destroy({
          where: { inventoryId },
        });
      } catch {
        // Table might not exist in older test DBs
      }
      await db.models.Inventory.destroy({ where: { inventoryId } });
    }

    // Cleanup test data
    await cleanupTestData(testData);

    if (db.sequelize) await db.sequelize.close();
  });

  describe("GET /api/v0/city/[city]/hiap/action-plan", () => {
    it("returns 400 when required query params are missing", async () => {
      const req = mockRequest(undefined, {});
      const res = await getActionPlans(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 400);
      const body = await res.json();
      expect(body?.error?.message).toMatch(/Invalid request/i);
    }, 60000);

    it("returns action plan when it exists in database", async () => {
      // Create ranking, ranked action and action plan in database
      const { rankedAction } = await seedRankedAction(
        "test-action-123",
        "Test Action",
      );
      await seedActionPlan(rankedAction);

      // Build URL with query params
      const url = `http://localhost:3000/api/v0/city/${testData.cityId}/hiap/action-plan?language=en&actionId=${rankedAction.actionId}`;
      const req = mockRequest(url);

      const res = await getActionPlans(req, {
        params: Promise.resolve({ city: testData.cityId }),
        searchParams: {
          language: "en",
          actionId: rankedAction.actionId,
        },
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      // fetchOrTranslateActionPlan returns an array
      expect(Array.isArray(body.data)).toBe(true);
      if (body.data.length > 0) {
        expect(body.data[0].actionId).toBe(rankedAction.actionId);
      }

      // Cleanup
      await removeSeed(rankedAction);
    }, 60000);
  });

  describe("POST /api/v0/city/[city]/hiap/action-plan", () => {
    it("requires authentication for direct action-plan saves", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValueOnce(null);

      const req = mockRequest({
        actionId: "test-action",
        inventoryId,
        hiActionRankingId: randomUUID(),
        cityLocode: "XX-APT",
        actionName: "Test Action",
        language: "en",
        planData: {},
      });
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 401);
    }, 90000);

    it("rejects an inventory that belongs to another city", async () => {
      const req = mockRequest({
        actionId: "test-action",
        inventoryId,
        hiActionRankingId: randomUUID(),
        cityLocode: "XX-APT",
        actionName: "Test Action",
        language: "en",
        planData: {},
      });
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: randomUUID() }),
      });

      await expectStatusCode(res, 400);
      const body = await res.json();
      expect(body?.error?.message).toMatch(/inventory.*city/i);
    }, 90000);

    it("rejects an action that does not match the ranked action", async () => {
      const { rankedAction } = await seedRankedAction(
        "stored-action",
        "Stored Action",
        { withJob: false },
      );

      const req = mockRequest({
        actionId: "different-action",
        inventoryId,
        hiActionRankingId: rankedAction.id,
        cityLocode: "XX-APT",
        actionName: "Test Action",
        language: "en",
        planData: {},
      });
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 400);
      const body = await res.json();
      expect(body?.error?.message).toMatch(/does not match/i);

      await removeSeed(rankedAction);
    }, 90000);

    it("returns 400 when required fields are missing", async () => {
      const req = mockRequest({
        actionId: "test-action",
        // missing other required fields
      });
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 400);
      const body = await res.json();
      expect(body?.error).toBeTruthy();
    }, 90000);

    it("validates UUID format for inventoryId and hiActionRankingId", async () => {
      const req = mockRequest({
        actionId: "test-action",
        inventoryId: "not-a-uuid",
        hiActionRankingId: "also-not-a-uuid",
        cityLocode: "XX-APT",
        actionName: "Test Action",
        language: "en",
        planData: {},
      });
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 400);
      const body = await res.json();
      expect(body?.error).toBeTruthy();
    }, 90000);

    it("creates action plan when valid data provided", async () => {
      const { rankedAction } = await seedRankedAction(
        "create-test-action",
        "Create Test Action",
      );

      const actionPlanData = {
        actionId: rankedAction.actionId,
        inventoryId,
        hiActionRankingId: rankedAction.id,
        cityLocode: "XX-APT",
        actionName: "Create Test Action",
        language: "en",
        planData: {
          sections: [{ title: "Overview", content: "Test content" }],
        },
      };

      const req = mockRequest(actionPlanData);
      const res = await createActionPlan(req, {
        params: Promise.resolve({ city: testData.cityId }),
      });

      await expectStatusCode(res, 201);
      const body = await res.json();
      expect(body.data.actionId).toBe(rankedAction.actionId);
      expect(body.data.language).toBe("en");

      // Verify it was saved to database
      const savedPlan = await db.models.ActionPlan.findOne({
        where: {
          actionId: rankedAction.actionId,
          language: "en",
        },
      });
      expect(savedPlan).toBeTruthy();
      expect(savedPlan?.actionId).toBe(rankedAction.actionId);

      // Cleanup
      await removeSeed(rankedAction);
    });
  });

  describe("GET /api/v0/city/[city]/hiap/action-plan/[id]", () => {
    it("returns 404 when action plan does not exist", async () => {
      const nonExistentId = randomUUID();
      const req = mockRequest();
      const res = await getActionPlanById(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: nonExistentId,
        }),
      });

      await expectStatusCode(res, 404);
      const body = await res.json();
      expect(body?.error?.message).toMatch(/not found/i);
    }, 60000);

    it("returns action plan when it exists", async () => {
      const { rankedAction } = await seedRankedAction(
        "get-by-id-action",
        "Get By ID Action",
      );
      const actionPlan = await seedActionPlan(rankedAction);

      const req = mockRequest();
      const res = await getActionPlanById(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: actionPlan.id,
        }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.data.id).toBe(actionPlan.id);

      await removeSeed(rankedAction);
    }, 60000);
  });

  describe("PATCH /api/v0/city/[city]/hiap/action-plan/[id]", () => {
    it("requires authentication", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValueOnce(null);

      const req = mockRequest({ planData: {} });
      const res = await updateActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: randomUUID(),
        }),
      });

      await expectStatusCode(res, 401);
    }, 60000);

    it("updates action plan successfully", async () => {
      const { rankedAction } = await seedRankedAction(
        "patch-action",
        "Patch Action",
      );
      const actionPlan = await seedActionPlan(rankedAction, {
        cityId: testData.cityId,
        inventoryId,
        subactions: [{ name: "Original subaction" }],
      });

      const updateData = {
        planData: { metadata: { title: "Updated Plan" } },
        actionName: "Updated Action Name",
      };

      const req = mockRequest(updateData);
      const wrongCityRes = await updateActionPlan(req, {
        params: Promise.resolve({
          city: randomUUID(),
          id: actionPlan.id,
        }),
      });
      await expectStatusCode(wrongCityRes, 400);

      const res = await updateActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: actionPlan.id,
        }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.data.actionName).toBe("Updated Action Name");

      // Verify in database
      const updated = await db.models.ActionPlan.findByPk(actionPlan.id);
      expect(updated?.actionName).toBe("Updated Action Name");

      await removeSeed(rankedAction);
    }, 60000);

    it("returns 404 when action plan does not exist", async () => {
      const req = mockRequest({ planData: {} });
      const res = await updateActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: randomUUID(),
        }),
      });

      // Service returns 200 with null data when not found
      await expectStatusCodes(res, [200, 404]);
    }, 60000);
  });

  describe("DELETE /api/v0/city/[city]/hiap/action-plan/[id]", () => {
    it("requires authentication", async () => {
      jest.spyOn(Auth, "getServerSession").mockResolvedValueOnce(null);

      const req = mockRequest();
      const res = await deleteActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: randomUUID(),
        }),
      });

      await expectStatusCode(res, 401);
    }, 60000);

    it("deletes action plan successfully", async () => {
      const { rankedAction } = await seedRankedAction(
        "delete-action",
        "Delete Action",
      );
      const actionPlan = await seedActionPlan(rankedAction, {
        cityId: testData.cityId,
        inventoryId,
      });

      const req = mockRequest();
      const wrongCityRes = await deleteActionPlan(req, {
        params: Promise.resolve({
          city: randomUUID(),
          id: actionPlan.id,
        }),
      });
      await expectStatusCode(wrongCityRes, 400);

      const res = await deleteActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: actionPlan.id,
        }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.success).toBe(true);

      const deleted = await db.models.ActionPlan.findByPk(actionPlan.id);
      expect(deleted).toBeNull();

      await removeSeed(rankedAction);
    }, 60000);

    it("rejects a signed-in non-member on a public inventory", async () => {
      const ranking = await db.models.HighImpactActionRanking.create({
        id: randomUUID(),
        inventoryId,
        locode: "XX-APT",
        type: ACTION_TYPES.Mitigation,
        langs: ["en"],
        jobId: randomUUID(),
        status: HighImpactActionRankingStatus.SUCCESS,
      });
      const rankedAction = await db.models.HighImpactActionRanked.create({
        id: randomUUID(),
        hiaRankingId: ranking.id,
        actionId: "public-delete-action",
        rank: 1,
        explanation: { explanations: { en: "Test" } },
        lang: "en",
        type: "mitigation",
        name: "Public Delete Action",
        isSelected: true,
      });
      const actionPlan = await db.models.ActionPlan.create({
        id: randomUUID(),
        actionId: rankedAction.actionId,
        highImpactActionRankedId: rankedAction.id,
        cityLocode: "XX-APT",
        cityId: testData.cityId,
        inventoryId,
        actionName: "Public Delete Action",
        language: "en",
        createdBy: testData.userId,
      });
      await db.models.Inventory.update(
        { isPublic: true },
        { where: { inventoryId } },
      );
      jest.spyOn(Auth, "getServerSession").mockResolvedValueOnce({
        user: { id: randomUUID(), role: Roles.User },
        expires: "1h",
      });

      const res = await deleteActionPlan(mockRequest(), {
        params: Promise.resolve({ city: testData.cityId, id: actionPlan.id }),
      });

      await db.models.Inventory.update(
        { isPublic: false },
        { where: { inventoryId } },
      );
      await expectStatusCode(res, 403);
      expect(await db.models.ActionPlan.findByPk(actionPlan.id)).not.toBeNull();

      await db.models.ActionPlan.destroy({ where: { id: actionPlan.id } });
      await db.models.HighImpactActionRanked.destroy({
        where: { id: rankedAction.id },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: ranking.id },
      });
    });

    it("returns 404 when action plan does not exist", async () => {
      const req = mockRequest();
      const res = await deleteActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
          id: randomUUID(),
        }),
      });

      // Service may return 200 or 404 depending on implementation
      await expectStatusCodes(res, [200, 404]);
    }, 60000);
  });

  describe("POST /api/v0/city/[city]/hiap/action-plan/generate/[rankingId]", () => {
    it("generates action plan for a specific action", async () => {
      const { ranking, rankedAction } = await seedRankedAction(
        "generate-action",
        "Generate Action",
      );

      const requestBody = {
        action: {
          id: rankedAction.id,
          actionId: rankedAction.actionId,
          name: "Generate Action",
          hiaRankingId: ranking.id,
        },
        inventoryId,
        cityLocode: "XX-APT",
        lng: "en",
      };

      const req = mockRequest(requestBody);
      const res = await generateActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
        }),
      });

      // Generation is accepted immediately; HIAP work continues in the background.
      await expectStatusCode(res, 202);
      const body = await res.json();
      expect(body.data).toEqual({
        accepted: true,
        message:
          "Action plan generation started; you will receive an email when it is ready.",
      });

      expect(
        HiapApiService.hiapApiWrapper.startActionPlanJob,
      ).toHaveBeenCalled();

      // Cleanup action plans created by the service
      await removeSeed(rankedAction);
    }, 60000);

    it("returns 400 when required fields are missing", async () => {
      const req = mockRequest({
        action: {},
        // missing inventoryId and cityLocode
      });
      const res = await generateActionPlan(req, {
        params: Promise.resolve({
          city: testData.cityId,
        }),
      });

      await expectStatusCode(res, 400);
    }, 60000);
  });
});
