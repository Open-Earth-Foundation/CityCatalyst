import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { expectStatusCode, mockRequest, setupTests } from "../helpers";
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

import { GET, PATCH } from "@/app/api/v1/inventory/[inventory]/hiap/route";
import * as HiapApiService from "@/backend/hiap/HiapApiService";
import GlobalAPIService from "@/backend/GlobalAPIService";

describe("Inventory HIAP API", () => {
  let inventoryId: string;
  let testData: TestData;
  let mockSession: AppSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // Create test data with proper relationships
    testData = await createTestData({
      cityName: "HIAP Test City",
      organizationName: "HIAP Test Org",
      projectName: "HIAP Test Project",
    });

    // Update city to have locode (required by InventoryService.getLocode)
    await db.models.City.update(
      { locode: "XX-TST" },
      { where: { cityId: testData.cityId } },
    );

    // Create test inventory
    const inventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: testData.cityId,
      year: 2024,
    });
    inventoryId = inventory.inventoryId;

    // Use admin session so access control passes
    mockSession = {
      user: { id: testData.userId, role: Roles.Admin },
      expires: "1h",
    };
  });

  beforeEach(() => {
    // Mock authentication
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockSession);

    // Mock HIAP API wrapper functions - these are the actual external API calls
    jest
      .spyOn(HiapApiService.hiapApiWrapper, "startPrioritization")
      .mockResolvedValue({
        taskId: "mock-task-id",
      });
    jest
      .spyOn(HiapApiService.hiapApiWrapper, "checkPrioritizationProgress")
      .mockResolvedValue({
        status: "completed",
      });
    jest
      .spyOn(HiapApiService.hiapApiWrapper, "getPrioritizationResult")
      .mockResolvedValue({
        metadata: { locode: "XX-TST", rankedDate: "" },
        rankedActionsMitigation: [
          {
            actionId: "test-action-1",
            rank: 1,
            explanation: {
              explanations: {
                en: "Test explanation for mitigation",
                es: "Explicación de prueba para mitigación",
                pt: "Explicação de teste para mitigação",
              },
            },
          },
        ],
        rankedActionsAdaptation: [],
      });

    // Mock the climate-actions catalog API — GET always fetches it to build
    // unrankedActions, so without this it hits the real external service.
    jest
      .spyOn(GlobalAPIService, "fetchAllClimateActions")
      .mockResolvedValue([]);
  });

  afterAll(async () => {
    // Cleanup test data - order matters due to foreign keys
    if (inventoryId) {
      // First delete any HIAP rankings and their actions
      const rankings = await db.models.HighImpactActionRanking.findAll({
        where: { inventoryId },
      });
      for (const ranking of rankings) {
        await db.models.HighImpactActionRanked.destroy({
          where: { hiaRankingId: ranking.id },
        });
      }
      await db.models.HighImpactActionRanking.destroy({
        where: { inventoryId },
      });

      // Then delete inventory
      await db.models.Inventory.destroy({ where: { inventoryId } });
    }

    // Cleanup test data created by helper
    await cleanupTestData(testData);

    if (db.sequelize) await db.sequelize.close();
  });

  describe("GET /api/v0/inventory/[inventory]/hiap", () => {
    it("creates new ranking and starts processing when none exists", async () => {
      const req = mockRequest(undefined, {
        actionType: "mitigation",
        lng: "en",
      });

      const res = await GET(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.data).toBeTruthy();

      // Verify startPrioritization was called
      expect(
        HiapApiService.hiapApiWrapper.startPrioritization,
      ).toHaveBeenCalled();

      // Verify a ranking was created in the database
      const ranking = await db.models.HighImpactActionRanking.findOne({
        where: { inventoryId },
      });
      expect(ranking).toBeTruthy();
      expect(ranking?.jobId).toBe("mock-task-id");
      expect(ranking?.status).toBe(HighImpactActionRankingStatus.PENDING); // Initially pending

      // Note: checkActionRankingJob runs in the background with a 10-second polling interval.
      // We're not testing the polling mechanism here - we just verify the ranking was created
      // with the correct job ID and initial PENDING status.

      // Cleanup
      if (ranking) {
        await db.models.HighImpactActionRanked.destroy({
          where: { hiaRankingId: ranking.id },
        });
        await db.models.HighImpactActionRanking.destroy({
          where: { id: ranking.id },
        });
      }
    }, 60000);

    it("returns existing HIAP ranking when it exists in database", async () => {
      // Create a completed ranking with ranked actions
      const ranking = await db.models.HighImpactActionRanking.create({
        id: randomUUID(),
        inventoryId,
        locode: "XX-TST",
        type: ACTION_TYPES.Mitigation,
        langs: ["en"],
        jobId: randomUUID(),
        status: HighImpactActionRankingStatus.SUCCESS,
        userId: testData.userId,
      });

      await db.models.HighImpactActionRanked.create({
        id: randomUUID(),
        hiaRankingId: ranking.id,
        actionId: randomUUID(),
        rank: 1,
        explanation: { explanations: { en: "Test explanation" } },
        lang: "en",
        type: "mitigation",
        name: "Test Action",
        isSelected: false,
      });

      const req = mockRequest(undefined, {
        actionType: "mitigation",
        lng: "en",
      });

      const res = await GET(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);
      const body = await res.json();
      expect(body.data).toBeTruthy();
      // The response contains the ranking data directly
      expect(body.data.actions || body.data.rankedActions).toBeTruthy();

      // Cleanup
      await db.models.HighImpactActionRanked.destroy({
        where: { hiaRankingId: ranking.id },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: ranking.id },
      });
    }, 60000);
  });

  describe("PATCH /api/v0/inventory/[inventory]/hiap", () => {
    it("updates selection flags for ranked actions", async () => {
      // Create a ranking and some ranked actions tied to this inventory
      const ranking = await db.models.HighImpactActionRanking.create({
        id: randomUUID(),
        inventoryId,
        locode: "XX-TST",
        type: ACTION_TYPES.Mitigation,
        langs: ["en"],
        jobId: randomUUID(),
        status: HighImpactActionRankingStatus.PENDING,
        userId: testData.userId,
      });

      const ranked1 = await db.models.HighImpactActionRanked.create({
        id: randomUUID(),
        hiaRankingId: ranking.id,
        actionId: randomUUID(),
        rank: 1,
        explanation: { explanations: { en: "Test explanation" } },
        lang: "en",
        type: "mitigation",
        name: "Test Action 1",
        isSelected: false,
      });

      const ranked2 = await db.models.HighImpactActionRanked.create({
        id: randomUUID(),
        hiaRankingId: ranking.id,
        actionId: randomUUID(),
        rank: 2,
        explanation: { explanations: { en: "Test explanation" } },
        lang: "en",
        type: "mitigation",
        name: "Test Action 2",
        isSelected: true,
      });

      const body = { selectedActionIds: [ranked1.id] };
      const req = mockRequest(body, {
        actionType: ACTION_TYPES.Mitigation,
      });
      const res = await PATCH(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(typeof json.updated).toBe("number");

      // Verify DB state: ranked1 true, ranked2 false
      const refreshed1 = await db.models.HighImpactActionRanked.findByPk(
        ranked1.id,
      );
      const refreshed2 = await db.models.HighImpactActionRanked.findByPk(
        ranked2.id,
      );
      expect(refreshed1?.isSelected).toBe(true);
      expect(refreshed2?.isSelected).toBe(false);

      // cleanup
      await db.models.HighImpactActionRanked.destroy({
        where: { id: [ranked1.id, ranked2.id] },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: ranking.id },
      });
    }, 60000);

    it("syncs ranked selection across language rows by actionId", async () => {
      const ranking = await db.models.HighImpactActionRanking.create({
        id: randomUUID(),
        inventoryId,
        locode: "XX-TST",
        type: ACTION_TYPES.Mitigation,
        langs: ["en", "pt"],
        jobId: randomUUID(),
        status: HighImpactActionRankingStatus.SUCCESS,
        userId: testData.userId,
      });

      const sharedActionId = "shared-action-1";
      const otherActionId = "other-action-2";

      const rows = await Promise.all(
        (
          [
            [sharedActionId, 1, "en", "Shared Action EN", false],
            [sharedActionId, 1, "pt", "Shared Action PT", false],
            [otherActionId, 2, "en", "Other Action EN", true],
            [otherActionId, 2, "pt", "Other Action PT", true],
          ] as const
        ).map(([actionId, rank, lang, name, isSelected]) =>
          db.models.HighImpactActionRanked.create({
            id: randomUUID(),
            hiaRankingId: ranking.id,
            actionId,
            rank,
            explanation: { explanations: { en: "EN", pt: "PT" } },
            lang,
            type: "mitigation",
            name,
            isSelected,
          }),
        ),
      );

      // Select EN row UUID only — PT row for same actionId should also become selected
      const req = mockRequest(
        { selectedActionIds: [rows[0].id] },
        { actionType: ACTION_TYPES.Mitigation },
      );
      const res = await PATCH(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);

      const refreshed = await Promise.all(
        rows.map((row) => db.models.HighImpactActionRanked.findByPk(row.id)),
      );
      expect(refreshed.map((row) => row?.isSelected)).toEqual([
        true,
        true,
        false,
        false,
      ]);

      await db.models.HighImpactActionRanked.destroy({
        where: { id: rows.map((row) => row.id) },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: ranking.id },
      });
    }, 60000);

    it("writes unranked selections for all languages", async () => {
      const unrankedActionId = "UNRANKED_ACTION_1";
      const req = mockRequest(
        { selectedActionIds: [unrankedActionId] },
        { actionType: ACTION_TYPES.Mitigation },
      );
      const res = await PATCH(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);

      const selections = await db.models.UnrankedActionSelection.findAll({
        where: {
          inventoryId,
          actionId: unrankedActionId,
          actionType: ACTION_TYPES.Mitigation,
        },
      });

      expect(selections.length).toBeGreaterThan(1);
      expect(selections.every((s) => s.isSelected)).toBe(true);
      expect(new Set(selections.map((s) => s.lang)).size).toBe(
        selections.length,
      );

      await db.models.UnrankedActionSelection.destroy({
        where: { inventoryId, actionId: unrankedActionId },
      });
    }, 60000);

    it("rejects PATCH without actionType", async () => {
      const req = mockRequest({ selectedActionIds: [] });
      const res = await PATCH(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 400);
    }, 60000);

    it("is a no-op when there are no rankings for inventory", async () => {
      const req = mockRequest(
        { selectedActionIds: [] },
        { actionType: ACTION_TYPES.Mitigation },
      );
      // Use the actual inventory ID which exists but has no rankings
      const res = await PATCH(req, {
        params: Promise.resolve({ inventory: inventoryId }),
      });

      await expectStatusCode(res, 200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.updated).toBe(0);
    }, 60000);
  });
});
