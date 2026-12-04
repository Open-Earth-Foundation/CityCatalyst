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
import { AppSession, Auth } from "@/lib/auth";
import {
  Roles,
  ACTION_TYPES,
  HighImpactActionRankingStatus,
  LANGUAGES,
} from "@/util/types";
import { db } from "@/models";
import { randomUUID } from "node:crypto";
import {
  POST,
  PATCH,
  PUT,
} from "@/app/api/v1/admin/bulk-hiap-prioritization/route";
import { GET as CHECK_HIAP_JOBS_CRON } from "@/app/api/v1/cron/check-hiap-jobs/route";
import * as HiapApiService from "@/backend/hiap/HiapApiService";
import { Op } from "sequelize";
import {
  BulkHiapPrioritizationService,
  CityInventoryData,
} from "@/backend/hiap/BulkHiapPrioritizationService";

// Exposes BulkHiapPrioritizationService's private static methods for testing,
// avoiding `as any` at each call site below.
type BulkHiapPrioritizationServiceTestAccess = {
  fetchCitiesWithInventories: (
    projectId: string,
    year: number,
  ) => Promise<CityInventoryData[]>;
  createRankingRecords: (
    citiesData: CityInventoryData[],
    actionType: ACTION_TYPES,
    languages: LANGUAGES[],
  ) => Promise<void>;
  processBatch: (
    batchCities: CityInventoryData[],
    actionType: ACTION_TYPES,
    languages: LANGUAGES[],
    batchNumber: number,
  ) => Promise<{ taskId: string }>;
  markBatchRankingsAsFailed: (
    batchCities: CityInventoryData[],
    actionType: ACTION_TYPES,
    errorMessage: string,
  ) => Promise<void>;
};

const BulkHiapPrioritizationServiceInternal =
  BulkHiapPrioritizationService as unknown as BulkHiapPrioritizationServiceTestAccess;
import {
  checkBulkActionRankingJob,
  checkSingleActionRankingJob,
  hiapServiceWrapper,
} from "@/backend/hiap/HiapService";
import GlobalAPIService from "@/backend/GlobalAPIService";
import {
  createTestData,
  cleanupTestData,
  TestData,
} from "../helpers/testDataCreationHelper";
import { setupTests, mockRequest, expectStatusCode } from "../helpers";
import { cases } from "../helpers/cases";

const MOCK_CRON_API_KEY = "MOCK_CRON_API_KEY";

function callHiapCronJobRoute() {
  const req = mockRequest(
    {},
    {},
    { Authorization: "Bearer " + MOCK_CRON_API_KEY },
  );
  process.env.CC_CRON_JOB_API_KEY = MOCK_CRON_API_KEY;
  return CHECK_HIAP_JOBS_CRON(req);
}

describe("Bulk HIAP Prioritization API", () => {
  let testData: TestData;
  let projectId: string;
  const inventoryIds: string[] = [];
  const cityIds: string[] = [];
  let mockAdminSession: AppSession;
  let mockUserSession: AppSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // Set BATCH_SIZE to 2 for testing multi-batch scenarios
    BulkHiapPrioritizationService.BATCH_SIZE = 2;

    // Create test data with proper relationships
    testData = await createTestData({
      cityName: "Bulk HIAP Test City 1",
      organizationName: "Bulk HIAP Test Org",
      projectName: "Bulk HIAP Test Project",
    });

    projectId = testData.projectId;

    // Create multiple test cities and inventories
    for (let i = 1; i <= 3; i++) {
      const city = await db.models.City.create({
        cityId: randomUUID(),
        locode: `XX-TST-${i}`,
        name: `Test City ${i}`,
        projectId,
      });
      cityIds.push(city.cityId);

      const inventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        cityId: city.cityId,
        year: 2024,
      });
      inventoryIds.push(inventory.inventoryId);
    }

    // Setup mock sessions
    mockAdminSession = {
      user: { id: testData.userId, role: Roles.Admin },
      expires: "1h",
    };

    mockUserSession = {
      user: { id: testData.userId, role: Roles.User },
      expires: "1h",
    };
  });

  const installMocks = () => {
    // Mock authentication
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(mockAdminSession);

    // Mock hiapServiceWrapper.getCityContextAndEmissionsData
    jest
      .spyOn(hiapServiceWrapper, "getCityContextAndEmissionsData")
      .mockResolvedValue({
        cityContextData: {
          locode: "XX-TST-1",
          populationSize: 100000,
        },
        cityEmissionsData: {
          stationaryEnergyEmissions: 1000,
          transportationEmissions: 2000,
          wasteEmissions: 500,
          ippuEmissions: 300,
          afoluEmissions: 200,
        },
      });

    // Mock HIAP API wrapper functions - these are the actual external API calls
    jest
      .spyOn(HiapApiService.hiapApiWrapper, "startBulkPrioritization")
      .mockResolvedValue({
        taskId: "mock-bulk-task-id",
      });

    jest
      .spyOn(HiapApiService.hiapApiWrapper, "checkBulkPrioritizationProgress")
      .mockResolvedValue({
        status: "completed",
      });

    jest
      .spyOn(HiapApiService.hiapApiWrapper, "getBulkPrioritizationResult")
      .mockResolvedValue({
        prioritizerResponseList: [
          {
            metadata: {
              locode: "XX-TST-1",
              rankedDate: new Date().toISOString(),
            },
            rankedActionsMitigation: [
              {
                actionId: "test-action-1",
                rank: 1,
                explanation: {
                  explanations: {
                    en: "Test explanation for mitigation",
                    pt: "Explicação de teste para mitigação",
                  },
                },
              },
            ],
            rankedActionsAdaptation: [],
          },
          {
            metadata: {
              locode: "XX-TST-2",
              rankedDate: new Date().toISOString(),
            },
            rankedActionsMitigation: [
              {
                actionId: "test-action-2",
                rank: 1,
                explanation: {
                  explanations: {
                    en: "Test explanation for mitigation",
                    pt: "Explicação de teste para mitigação",
                  },
                },
              },
            ],
            rankedActionsAdaptation: [],
          },
          {
            metadata: {
              locode: "XX-TST-3",
              rankedDate: new Date().toISOString(),
            },
            rankedActionsMitigation: [
              {
                actionId: "test-action-3",
                rank: 1,
                explanation: {
                  explanations: {
                    en: "Test explanation for mitigation",
                    pt: "Explicação de teste para mitigação",
                  },
                },
              },
            ],
            rankedActionsAdaptation: [],
          },
        ],
      });

    // Mock GlobalAPIService.fetchAllClimateActions to return test climate action data
    jest.spyOn(GlobalAPIService, "fetchAllClimateActions").mockResolvedValue([
      {
        ActionID: "test-action-1",
        ActionName: "Test Mitigation Action 1",
        ActionType: [ACTION_TYPES.Mitigation],
        Hazard: null,
        Sector: ["Energy"],
        Subsector: ["Electricity"],
        PrimaryPurpose: ["Reduce emissions"],
        Description: "Test description for action 1",
        CoBenefits: {},
        EquityAndInclusionConsiderations: "Test equity considerations",
        GHGReductionPotential: {},
        AdaptationEffectiveness: null,
        CostInvestmentNeeded: "low",
        TimelineForImplementation: "<5 years",
        Dependencies: [],
        KeyPerformanceIndicators: [],
        PowersAndMandates: null,
        AdaptationEffectivenessPerHazard: {},
        biome: null,
      },
      {
        ActionID: "test-action-2",
        ActionName: "Test Mitigation Action 2",
        ActionType: [ACTION_TYPES.Mitigation],
        Hazard: null,
        Sector: ["Transport"],
        Subsector: ["Public Transit"],
        PrimaryPurpose: ["Reduce emissions"],
        Description: "Test description for action 2",
        CoBenefits: {},
        EquityAndInclusionConsiderations: "Test equity considerations",
        GHGReductionPotential: {},
        AdaptationEffectiveness: null,
        CostInvestmentNeeded: "medium",
        TimelineForImplementation: "5-10 years",
        Dependencies: [],
        KeyPerformanceIndicators: [],
        PowersAndMandates: null,
        AdaptationEffectivenessPerHazard: {},
        biome: null,
      },
      {
        ActionID: "test-action-3",
        ActionName: "Test Mitigation Action 3",
        ActionType: [ACTION_TYPES.Mitigation],
        Hazard: null,
        Sector: ["Buildings"],
        Subsector: ["Residential"],
        PrimaryPurpose: ["Reduce emissions"],
        Description: "Test description for action 3",
        CoBenefits: {},
        EquityAndInclusionConsiderations: "Test equity considerations",
        GHGReductionPotential: {},
        AdaptationEffectiveness: null,
        CostInvestmentNeeded: "high",
        TimelineForImplementation: ">10 years",
        Dependencies: [],
        KeyPerformanceIndicators: [],
        PowersAndMandates: null,
        AdaptationEffectivenessPerHazard: {},
        biome: null,
      },
    ]);
  };

  const cleanupRankings = async () => {
    // Only wipe this suite's rankings. `where: {}` on Ranked deletes every
    // worker's HIAP fixtures and races with city-hiap-action_plan.jest.ts in CI.
    if (inventoryIds.length > 0) {
      const rankings = await db.models.HighImpactActionRanking.findAll({
        attributes: ["id"],
        where: { inventoryId: inventoryIds },
      });
      const rankingIds = rankings.map((ranking) => ranking.id);
      if (rankingIds.length > 0) {
        await db.models.HighImpactActionRanked.destroy({
          where: { hiaRankingId: rankingIds },
        });
      }
      await db.models.HighImpactActionRanking.destroy({
        where: { inventoryId: inventoryIds },
      });
    }

    jest.clearAllMocks();
  };

  beforeEach(installMocks);
  afterEach(cleanupRankings);

  // What a separate test would start from: the afterEach work, then the beforeEach work.
  const resetState = async () => {
    await cleanupRankings();
    installMocks();
  };

  afterAll(async () => {
    // Reset BATCH_SIZE to default
    BulkHiapPrioritizationService.BATCH_SIZE = 100;

    // Cleanup test data
    if (inventoryIds.length > 0) {
      // Delete rankings and ranked actions
      const rankings = await db.models.HighImpactActionRanking.findAll({
        where: { inventoryId: inventoryIds },
      });

      for (const ranking of rankings) {
        await db.models.HighImpactActionRanked.destroy({
          where: { hiaRankingId: ranking.id },
        });
      }

      await db.models.HighImpactActionRanking.destroy({
        where: { inventoryId: inventoryIds },
      });

      // Delete inventories
      await db.models.Inventory.destroy({
        where: { inventoryId: inventoryIds },
      });
    }

    // Delete cities
    if (cityIds.length > 0) {
      await db.models.City.destroy({ where: { cityId: cityIds } });
    }

    // Cleanup test data created by helper
    await cleanupTestData(testData);

    if (db.sequelize) await db.sequelize.close();
  });

  describe("POST /api/v1/admin/bulk-hiap-prioritization", () => {
    it(
      "rejects unauthenticated, non-admin and invalid requests",
      () =>
        cases(
          {
            "returns 401 when user is not authenticated": async () => {
              jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);

              const req = mockRequest({
                projectId,
                year: 2024,
                actionType: ACTION_TYPES.Mitigation,
                languages: [LANGUAGES.en],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 401);
              const body = await res.json();
              expect(body.error.message).toContain("Unauthorized");
            },

            "returns 403 when user is not an admin": async () => {
              jest
                .spyOn(Auth, "getServerSession")
                .mockResolvedValue(mockUserSession);

              const req = mockRequest({
                projectId,
                year: 2024,
                actionType: ACTION_TYPES.Mitigation,
                languages: [LANGUAGES.en],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 403);
              const body = await res.json();
              expect(body.error.message).toContain("Forbidden");
            },

            "returns 400 when required parameters are missing": async () => {
              const req = mockRequest({
                projectId,
                // Missing year, actionType, language
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 400);
              const body = await res.json();
              expect(body.error).toBeTruthy();
            },

            "returns 400 when actionType is invalid": async () => {
              const req = mockRequest({
                projectId,
                year: 2024,
                actionType: "invalid-type",
                languages: [LANGUAGES.en],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 400);
              const body = await res.json();
              expect(body.error.issues).toBeDefined();
              expect(body.error.issues[0].path).toContain("actionType");
            },

            "returns 400 when language is invalid": async () => {
              const req = mockRequest({
                projectId,
                year: 2024,
                actionType: ACTION_TYPES.Mitigation,
                languages: ["invalid-lang"],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 400);
              const body = await res.json();
              expect(body.error.issues).toBeDefined();
              expect(body.error.issues[0].path).toContain("languages");
            },
          },
          { reset: resetState },
        ),
      90000,
    );

    it(
      "creates rankings and starts the first batch for the requested year and action type",
      () =>
        cases(
          {
            "returns immediately with job info when prioritization starts successfully":
              async () => {
                const req = mockRequest({
                  projectId,
                  year: 2024,
                  actionType: ACTION_TYPES.Mitigation,
                  languages: [LANGUAGES.en],
                });

                const res = await POST(req, { params: Promise.resolve({}) });

                await expectStatusCode(res, 200);
                const body = await res.json();

                // Should return immediately with summary
                expect(body.data.totalCities).toBe(3); // 3 cities created in beforeAll
                expect(body.data.firstBatchSize).toBe(2); // First batch has 2 cities (BATCH_SIZE=2)
                expect(body.data.message).toContain("Cron");

                // Verify ranking records were created and first batch started
                const rankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      inventoryId: inventoryIds,
                      type: ACTION_TYPES.Mitigation,
                    },
                  });

                expect(rankings.length).toBe(3);

                // Check counts: 2 PENDING (first batch), 1 TO_DO (waiting for next batch)
                const pendingRankings = rankings.filter(
                  (r) => r.status === HighImpactActionRankingStatus.PENDING,
                );
                const todoRankings = rankings.filter(
                  (r) => r.status === HighImpactActionRankingStatus.TO_DO,
                );

                expect(pendingRankings.length).toBe(2);
                expect(todoRankings.length).toBe(1);

                // Verify PENDING rankings have the correct jobId
                pendingRankings.forEach((ranking) => {
                  expect(ranking.jobId).toBe("mock-bulk-task-id");
                });

                // Verify TO_DO ranking has no jobId
                todoRankings.forEach((ranking) => {
                  expect(ranking.jobId).toBeNull();
                });
              },

            "handles empty project gracefully": async () => {
              // Use the existing project but query for a year with no inventories
              const req = mockRequest({
                projectId,
                year: 2023, // Different year than the test inventories (2024)
                actionType: ACTION_TYPES.Mitigation,
                languages: [LANGUAGES.en],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();
              expect(body.data.totalCities).toBe(0);
              expect(body.data.firstBatchSize).toBe(0);
            },

            "handles adaptation action type correctly": async () => {
              const req = mockRequest({
                projectId,
                year: 2024,
                actionType: ACTION_TYPES.Adaptation,
                languages: [LANGUAGES.pt],
              });

              const res = await POST(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();
              expect(body.data.totalCities).toBeGreaterThan(0);

              // Verify rankings were created with correct type
              const rankings = await db.models.HighImpactActionRanking.findAll({
                where: {
                  inventoryId: inventoryIds,
                  type: ACTION_TYPES.Adaptation,
                },
              });

              expect(rankings.length).toBeGreaterThan(0);
              rankings.forEach((ranking) => {
                expect(ranking.type).toBe(ACTION_TYPES.Adaptation);
              });
            },
          },
          { reset: resetState },
        ),
      90000,
    );
  });

  describe("BulkHiapPrioritizationService", () => {
    describe("createRankingRecords", () => {
      it(
        "creates one TO_DO ranking per city and upserts duplicates",
        () =>
          cases(
            {
              "creates ranking records for all cities": async () => {
                const citiesData = [
                  {
                    cityId: cityIds[0],
                    inventoryId: inventoryIds[0],
                    locode: "XX-TST-1",
                    cityName: "Test City 1",
                  },
                ];

                await BulkHiapPrioritizationServiceInternal.createRankingRecords(
                  citiesData,
                  ACTION_TYPES.Mitigation,
                  [LANGUAGES.en],
                );

                const ranking = await db.models.HighImpactActionRanking.findOne(
                  {
                    where: {
                      inventoryId: inventoryIds[0],
                      type: ACTION_TYPES.Mitigation,
                    },
                  },
                );

                expect(ranking).toBeTruthy();
                expect(ranking?.locode).toBe("XX-TST-1");
                expect(ranking?.status).toBe(
                  HighImpactActionRankingStatus.TO_DO,
                );
                expect(ranking?.jobId).toBeNull();
              },

              "handles duplicate rankings gracefully (upsert)": async () => {
                const citiesData = [
                  {
                    cityId: cityIds[0],
                    inventoryId: inventoryIds[0],
                    locode: "XX-TST-1",
                    cityName: "Test City 1",
                  },
                ];

                // Create first time
                await BulkHiapPrioritizationServiceInternal.createRankingRecords(
                  citiesData,
                  ACTION_TYPES.Mitigation,
                  [LANGUAGES.en],
                );

                // Create again (should upsert)
                await BulkHiapPrioritizationServiceInternal.createRankingRecords(
                  citiesData,
                  ACTION_TYPES.Mitigation,
                  [LANGUAGES.en],
                );

                const rankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      inventoryId: inventoryIds[0],
                      type: ACTION_TYPES.Mitigation,
                    },
                  });

                // Should still have only one ranking (upserted, not duplicated)
                expect(rankings.length).toBe(1);
              },
            },
            { reset: resetState },
          ),
        60000,
      );
    });

    describe("fetchCitiesWithInventories", () => {
      it("returns empty array for non-existent project", async () => {
        const cities =
          await BulkHiapPrioritizationServiceInternal.fetchCitiesWithInventories(
            randomUUID(),
            2024,
          );

        expect(cities.length).toBe(0);
      });
    });

    describe("markBatchRankingsAsFailed", () => {
      it("updates ranking status and stores error message", async () => {
        // Create a test ranking
        const ranking = await db.models.HighImpactActionRanking.create({
          id: randomUUID(),
          inventoryId: inventoryIds[0],
          locode: "XX-TST-1",
          type: ACTION_TYPES.Mitigation,
          langs: [LANGUAGES.en],
          status: HighImpactActionRankingStatus.PENDING,
          userId: testData.userId,
        });

        const citiesData = [
          {
            cityId: cityIds[0],
            inventoryId: inventoryIds[0],
            locode: "XX-TST-1",
            cityName: "Test City 1",
          },
        ];

        const errorMessage = "Test error: API timeout";

        await BulkHiapPrioritizationServiceInternal.markBatchRankingsAsFailed(
          citiesData,
          ACTION_TYPES.Mitigation,
          errorMessage,
        );

        // Verify the ranking was updated
        const updatedRanking = await db.models.HighImpactActionRanking.findByPk(
          ranking.id,
        );

        expect(updatedRanking?.status).toBe(
          HighImpactActionRankingStatus.FAILURE,
        );
        expect(updatedRanking?.errorMessage).toBe(errorMessage);
      });
    });

    describe("processBatch", () => {
      it(
        "fails the cities whose context data fetch fails, and the whole batch when all fail",
        () =>
          cases(
            {
              "handles partial batch failure when some cities fail context data fetch":
                async () => {
                  // Mock getCityContextAndEmissionsData to fail for specific inventory
                  const mockGetContext = jest.spyOn(
                    hiapServiceWrapper,
                    "getCityContextAndEmissionsData",
                  );

                  // Make it fail for the first city but succeed for the second
                  mockGetContext.mockImplementation(
                    async (inventoryId: string) => {
                      if (inventoryId === inventoryIds[0]) {
                        throw new Error("Failed to fetch context data");
                      }
                      return {
                        cityContextData: {
                          locode: "XX-TST-2",
                          populationSize: 100000,
                        },
                        cityEmissionsData: {
                          stationaryEnergyEmissions: 1000,
                          transportationEmissions: 2000,
                          wasteEmissions: 500,
                          ippuEmissions: 300,
                          afoluEmissions: 200,
                        },
                      };
                    },
                  );

                  // Create rankings with TO_DO status
                  await Promise.all(
                    inventoryIds.slice(0, 2).map((invId, idx) =>
                      db.models.HighImpactActionRanking.create({
                        id: randomUUID(),
                        inventoryId: invId,
                        locode: `XX-TST-${idx + 1}`,
                        type: ACTION_TYPES.Mitigation,
                        langs: [LANGUAGES.en],
                        status: HighImpactActionRankingStatus.TO_DO,
                        jobId: null,
                        userId: testData.userId,
                      }),
                    ),
                  );

                  const citiesData = cityIds.slice(0, 2).map((cid, idx) => ({
                    cityId: cid,
                    inventoryId: inventoryIds[idx],
                    locode: `XX-TST-${idx + 1}`,
                    cityName: `Test City ${idx + 1}`,
                  }));

                  try {
                    await BulkHiapPrioritizationServiceInternal.processBatch(
                      citiesData,
                      ACTION_TYPES.Mitigation,
                      [LANGUAGES.en],
                      1,
                    );

                    // Verify first city failed
                    const failedRanking =
                      await db.models.HighImpactActionRanking.findOne({
                        where: {
                          inventoryId: inventoryIds[0],
                          type: ACTION_TYPES.Mitigation,
                        },
                      });
                    expect(failedRanking?.status).toBe(
                      HighImpactActionRankingStatus.FAILURE,
                    );
                    expect(failedRanking?.errorMessage).toContain(
                      "Failed to fetch city context data",
                    );

                    // Verify second city is PENDING (cron will mark SUCCESS later)
                    const successRanking =
                      await db.models.HighImpactActionRanking.findOne({
                        where: {
                          inventoryId: inventoryIds[1],
                          type: ACTION_TYPES.Mitigation,
                        },
                      });
                    expect(successRanking?.status).toBe(
                      HighImpactActionRankingStatus.PENDING,
                    );
                    expect(successRanking?.jobId).toBe("mock-bulk-task-id");
                  } finally {
                    mockGetContext.mockRestore();
                  }
                },

              "throws error when all cities in batch fail context data fetch":
                async () => {
                  // Mock getCityContextAndEmissionsData to fail for all cities
                  const mockGetContext = jest.spyOn(
                    hiapServiceWrapper,
                    "getCityContextAndEmissionsData",
                  );
                  mockGetContext.mockRejectedValue(
                    new Error("Failed to fetch context data"),
                  );

                  const citiesData = [
                    {
                      cityId: cityIds[0],
                      inventoryId: inventoryIds[0],
                      locode: "XX-TST-1",
                      cityName: "Test City 1",
                    },
                  ];

                  await expect(
                    BulkHiapPrioritizationServiceInternal.processBatch(
                      citiesData,
                      ACTION_TYPES.Mitigation,
                      [LANGUAGES.en],
                      1,
                    ),
                  ).rejects.toThrow(
                    "Failed to get context data for all cities in batch",
                  );

                  mockGetContext.mockRestore();
                },
            },
            { reset: resetState },
          ),
        60000,
      );
    });

    describe("startNextBatch", () => {
      it(
        "starts at most BATCH_SIZE TO_DO rankings",
        () =>
          cases(
            {
              "returns false when no TO_DO rankings exist": async () => {
                // Ensure no TO_DO rankings exist
                await db.models.HighImpactActionRanking.update(
                  { status: HighImpactActionRankingStatus.SUCCESS },
                  { where: { status: HighImpactActionRankingStatus.TO_DO } },
                );

                const result =
                  await BulkHiapPrioritizationService.startNextBatch(
                    projectId,
                    ACTION_TYPES.Mitigation,
                  );

                expect(result.started).toBe(false);
                expect(result.batchSize).toBe(0);
                expect(result.taskId).toBeUndefined();
              },

              "respects BATCH_SIZE limit": async () => {
                // Clean up any existing TO_DO rankings first
                await db.models.HighImpactActionRanking.update(
                  { status: HighImpactActionRankingStatus.SUCCESS },
                  { where: { status: HighImpactActionRankingStatus.TO_DO } },
                );

                // Create additional inventories and rankings (more than BATCH_SIZE)
                const extraInventories = await Promise.all(
                  Array.from({ length: 5 }, async () => {
                    const inventory = await db.models.Inventory.create({
                      inventoryId: randomUUID(),
                      cityId: cityIds[0], // Reuse existing city
                      year: 2025, // Different year to avoid conflicts
                    });
                    return inventory;
                  }),
                );

                // Create rankings for these new inventories
                const extraRankings = await Promise.all(
                  extraInventories.map((inventory) =>
                    db.models.HighImpactActionRanking.create({
                      id: randomUUID(),
                      inventoryId: inventory.inventoryId,
                      locode: `XX-TST-1`, // Use same locode as city
                      type: ACTION_TYPES.Mitigation,
                      langs: [LANGUAGES.en],
                      status: HighImpactActionRankingStatus.TO_DO,
                      jobId: null,
                      userId: testData.userId,
                    }),
                  ),
                );

                const result =
                  await BulkHiapPrioritizationService.startNextBatch(
                    projectId,
                    ACTION_TYPES.Mitigation,
                  );

                expect(result.started).toBe(true);
                expect(result.batchSize).toBe(2); // Only 2 rankings processed (BATCH_SIZE limit of 2)
                expect(result.taskId).toBe("mock-bulk-task-id");

                // Verify only 2 rankings were updated to PENDING
                const pendingRankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      id: extraRankings.map((r) => r.id),
                      status: HighImpactActionRankingStatus.PENDING,
                    },
                  });
                expect(pendingRankings.length).toBe(2);

                // Verify 3 rankings are still TO_DO
                const todoRankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      id: extraRankings.map((r) => r.id),
                      status: HighImpactActionRankingStatus.TO_DO,
                    },
                  });
                expect(todoRankings.length).toBe(3);

                // Clean up extra rankings and inventories
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: extraRankings.map((r) => r.id) },
                });
                await db.models.Inventory.destroy({
                  where: {
                    inventoryId: extraInventories.map((i) => i.inventoryId),
                  },
                });
              },
            },
            { reset: resetState },
          ),
        60000,
      );
    });
  });

  describe("Success flow: PENDING → SUCCESS", () => {
    it(
      "saves ranked actions per action type, city and language",
      () =>
        cases(
          {
            "saves ranked actions for both mitigation and adaptation":
              async () => {
                // Create PENDING ranking
                const ranking = await db.models.HighImpactActionRanking.create({
                  id: randomUUID(),
                  inventoryId: inventoryIds[0],
                  locode: "XX-TST-1",
                  type: ACTION_TYPES.Mitigation,
                  langs: [LANGUAGES.en],
                  jobId: "test-mixed-actions-job",
                  status: HighImpactActionRankingStatus.PENDING,
                  userId: testData.userId,
                });

                // Mock result with both mitigation and adaptation actions
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      {
                        metadata: {
                          locode: "XX-TST-1",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: {
                              explanations: {
                                en: "Top mitigation action",
                              },
                            },
                          },
                        ],
                        rankedActionsAdaptation: [
                          {
                            actionId: "test-action-2",
                            rank: 1,
                            explanation: {
                              explanations: {
                                en: "Top adaptation action",
                              },
                            },
                          },
                        ],
                      },
                    ],
                  });

                // Process the job
                await checkBulkActionRankingJob(
                  "test-mixed-actions-job",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Verify both types of actions were saved
                const mitigationActions =
                  await db.models.HighImpactActionRanked.findAll({
                    where: {
                      hiaRankingId: ranking.id,
                      type: ACTION_TYPES.Mitigation,
                    },
                  });

                const adaptationActions =
                  await db.models.HighImpactActionRanked.findAll({
                    where: {
                      hiaRankingId: ranking.id,
                      type: ACTION_TYPES.Adaptation,
                    },
                  });

                expect(mitigationActions.length).toBe(1);
                expect(mitigationActions[0].actionId).toBe("test-action-1");

                expect(adaptationActions.length).toBe(1);
                expect(adaptationActions[0].actionId).toBe("test-action-2");

                // Cleanup
                await db.models.HighImpactActionRanked.destroy({
                  where: { hiaRankingId: ranking.id },
                });
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: ranking.id },
                });
              },

            "processes multiple rankings in same batch (same jobId)":
              async () => {
                // Create 3 PENDING rankings with same jobId (simulating a batch)
                const rankings = await Promise.all([
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[0],
                    locode: "XX-TST-1",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    jobId: "test-batch-job",
                    status: HighImpactActionRankingStatus.PENDING,
                    userId: testData.userId,
                  }),
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[1],
                    locode: "XX-TST-2",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    jobId: "test-batch-job",
                    status: HighImpactActionRankingStatus.PENDING,
                    userId: testData.userId,
                  }),
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[2],
                    locode: "XX-TST-3",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    jobId: "test-batch-job",
                    status: HighImpactActionRankingStatus.PENDING,
                    userId: testData.userId,
                  }),
                ]);

                // Mock result with all 3 cities
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      {
                        metadata: {
                          locode: "XX-TST-1",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: { explanations: { en: "Test" } },
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                      {
                        metadata: {
                          locode: "XX-TST-2",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-2",
                            rank: 1,
                            explanation: { explanations: { en: "Test" } },
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                      {
                        metadata: {
                          locode: "XX-TST-3",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-3",
                            rank: 1,
                            explanation: { explanations: { en: "Test" } },
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                    ],
                  });

                // Process the batch
                await checkBulkActionRankingJob(
                  "test-batch-job",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Verify all 3 rankings updated to SUCCESS
                const updatedRankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: { jobId: "test-batch-job" },
                  });

                expect(updatedRankings.length).toBe(3);
                updatedRankings.forEach((ranking) => {
                  expect(ranking.status).toBe(
                    HighImpactActionRankingStatus.SUCCESS,
                  );
                });

                // Verify all 3 have ranked actions
                for (const ranking of rankings) {
                  const actions =
                    await db.models.HighImpactActionRanked.findAll({
                      where: { hiaRankingId: ranking.id },
                    });
                  expect(actions.length).toBeGreaterThan(0);
                }

                // Cleanup
                await db.models.HighImpactActionRanked.destroy({
                  where: { hiaRankingId: rankings.map((r) => r.id) },
                });
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: rankings.map((r) => r.id) },
                });
              },

            "processes and saves ranked actions for all languages":
              async () => {
                // Verify that when a ranking has multiple languages, actions are saved for all of them
                const ranking = await db.models.HighImpactActionRanking.create({
                  id: randomUUID(),
                  inventoryId: inventoryIds[0],
                  locode: "XX-TST-1",
                  type: ACTION_TYPES.Mitigation,
                  langs: [LANGUAGES.en, LANGUAGES.pt], // Multiple languages
                  jobId: "test-multi-lang-job",
                  status: HighImpactActionRankingStatus.PENDING,
                  userId: testData.userId,
                });

                // Mock result with ranked actions
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      {
                        metadata: {
                          locode: "XX-TST-1",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: {
                              explanations: {
                                en: "English explanation",
                                pt: "Explicação em português",
                              },
                            },
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                    ],
                  });

                // Process the job
                await checkBulkActionRankingJob(
                  "test-multi-lang-job",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Verify ranking updated to SUCCESS
                const updatedRanking =
                  await db.models.HighImpactActionRanking.findByPk(ranking.id);
                expect(updatedRanking?.status).toBe(
                  HighImpactActionRankingStatus.SUCCESS,
                );

                // Verify actions were saved for BOTH languages
                const allRankedActions =
                  await db.models.HighImpactActionRanked.findAll({
                    where: { hiaRankingId: ranking.id },
                    order: [["lang", "ASC"]],
                  });

                expect(allRankedActions.length).toBe(2); // One for 'en', one for 'pt'

                const enActions = allRankedActions.filter(
                  (a) => a.lang === LANGUAGES.en,
                );
                const ptActions = allRankedActions.filter(
                  (a) => a.lang === LANGUAGES.pt,
                );

                expect(enActions.length).toBe(1);
                expect(ptActions.length).toBe(1);

                // Both should have the same action data
                expect(enActions[0].actionId).toBe("test-action-1");
                expect(ptActions[0].actionId).toBe("test-action-1");
                expect(enActions[0].rank).toBe(1);
                expect(ptActions[0].rank).toBe(1);

                // Cleanup
                await db.models.HighImpactActionRanked.destroy({
                  where: { hiaRankingId: ranking.id },
                });
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: ranking.id },
                });
              },

            "ensures each city gets unique rankings (no double-merging bug)":
              async () => {
                // Create rankings for 3 different cities
                const rankings = await Promise.all(
                  inventoryIds.map(async (inventoryId, idx) =>
                    db.models.HighImpactActionRanking.create({
                      id: randomUUID(),
                      inventoryId,
                      locode: `XX-TST-${idx + 1}`,
                      type: ACTION_TYPES.Mitigation,
                      langs: [LANGUAGES.en],
                      jobId: "test-unique-rankings-job",
                      status: HighImpactActionRankingStatus.PENDING,
                      userId: testData.userId,
                    }),
                  ),
                );

                // Mock HIAP API to return DIFFERENT rankings for each city
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      {
                        metadata: {
                          locode: "XX-TST-1",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: {},
                          },
                          {
                            actionId: "test-action-2",
                            rank: 2,
                            explanation: {},
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                      {
                        metadata: {
                          locode: "XX-TST-2",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-2",
                            rank: 1,
                            explanation: {},
                          }, // Different order!
                          {
                            actionId: "test-action-1",
                            rank: 2,
                            explanation: {},
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                      {
                        metadata: {
                          locode: "XX-TST-3",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: {},
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                    ],
                  });

                // Process the job
                await checkBulkActionRankingJob(
                  "test-unique-rankings-job",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Verify each city has UNIQUE rankings
                for (let idx = 0; idx < rankings.length; idx++) {
                  const ranking = rankings[idx];
                  const rankedActions =
                    await db.models.HighImpactActionRanked.findAll({
                      where: { hiaRankingId: ranking.id, lang: LANGUAGES.en },
                      order: [["rank", "ASC"]],
                    });

                  // City 1: test-action-1 (rank 1), test-action-2 (rank 2)
                  if (idx === 0) {
                    expect(rankedActions.length).toBe(2);
                    expect(rankedActions[0].actionId).toBe("test-action-1");
                    expect(rankedActions[0].rank).toBe(1);
                    expect(rankedActions[1].actionId).toBe("test-action-2");
                    expect(rankedActions[1].rank).toBe(2);
                  }

                  // City 2: test-action-2 (rank 1), test-action-1 (rank 2) - DIFFERENT ORDER
                  if (idx === 1) {
                    expect(rankedActions.length).toBe(2);
                    expect(rankedActions[0].actionId).toBe("test-action-2");
                    expect(rankedActions[0].rank).toBe(1);
                    expect(rankedActions[1].actionId).toBe("test-action-1");
                    expect(rankedActions[1].rank).toBe(2);
                  }

                  // City 3: Only test-action-1 - DIFFERENT COUNT
                  if (idx === 2) {
                    expect(rankedActions.length).toBe(1);
                    expect(rankedActions[0].actionId).toBe("test-action-1");
                    expect(rankedActions[0].rank).toBe(1);
                  }
                }

                // Cleanup
                await db.models.HighImpactActionRanked.destroy({
                  where: { hiaRankingId: rankings.map((r) => r.id) },
                });
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: rankings.map((r) => r.id) },
                });
              },
          },
          { reset: resetState },
        ),
      120000,
    );
  });

  describe("Error handling", () => {
    it(
      "keeps the POST response successful and stores an error message for failed or missing results",
      () =>
        cases(
          {
            "handles error when HIAP API call fails during background processing":
              async () => {
                // This test verifies the API endpoint handles the initial request correctly
                // even if background processing will fail
                const req = mockRequest({
                  projectId,
                  year: 2024,
                  actionType: ACTION_TYPES.Mitigation,
                  languages: [LANGUAGES.en],
                });

                const res = await POST(req, { params: Promise.resolve({}) });

                // API should still return 200 since it responds immediately
                await expectStatusCode(res, 200);
                const body = await res.json();
                expect(body.data.totalCities).toBeGreaterThan(0);

                // Note: Background processing would handle the actual failure asynchronously
                // The markBatchRankingsAsFailed service method would store the error message
              },

            "stores error message when job status check returns failed":
              async () => {
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "checkBulkPrioritizationProgress",
                  )
                  .mockResolvedValue({
                    status: "failed",
                    error: "HIAP processing failed",
                  });

                const ranking = await db.models.HighImpactActionRanking.create({
                  id: randomUUID(),
                  inventoryId: inventoryIds[0],
                  locode: "XX-TST-1",
                  type: ACTION_TYPES.Mitigation,
                  langs: [LANGUAGES.en],
                  jobId: "test-failed-job-id",
                  status: HighImpactActionRankingStatus.PENDING,
                  userId: testData.userId,
                });

                // Call checkBulkActionRankingJob directly
                const isComplete = await checkBulkActionRankingJob(
                  "test-failed-job-id",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Should return true for completed (failed) jobs
                expect(isComplete).toBe(true);

                // Verify ranking was updated with error message
                const updatedRanking =
                  await db.models.HighImpactActionRanking.findByPk(ranking.id);

                expect(updatedRanking?.status).toBe(
                  HighImpactActionRankingStatus.FAILURE,
                );
                expect(updatedRanking?.errorMessage).toBeTruthy();
              },

            "stores error message when no result found for city locode":
              async () => {
                // Mock result with missing city
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      // Only return result for XX-TST-2, missing XX-TST-1
                      {
                        metadata: {
                          locode: "XX-TST-2",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [],
                        rankedActionsAdaptation: [],
                      },
                    ],
                  });

                const ranking = await db.models.HighImpactActionRanking.create({
                  id: randomUUID(),
                  inventoryId: inventoryIds[0],
                  locode: "XX-TST-1",
                  type: ACTION_TYPES.Mitigation,
                  langs: [LANGUAGES.en],
                  jobId: "test-missing-city-job-id",
                  status: HighImpactActionRankingStatus.PENDING,
                  userId: testData.userId,
                });

                // Call checkBulkActionRankingJob
                const isComplete = await checkBulkActionRankingJob(
                  "test-missing-city-job-id",
                  LANGUAGES.en,
                  ACTION_TYPES.Mitigation,
                );

                // Should return true for completed jobs
                expect(isComplete).toBe(true);

                // Verify ranking was marked as failed with appropriate error message
                const updatedRanking =
                  await db.models.HighImpactActionRanking.findByPk(ranking.id);
                expect(updatedRanking?.status).toBe(
                  HighImpactActionRankingStatus.FAILURE,
                );
                expect(updatedRanking?.errorMessage).toContain("XX-TST-1");
                expect(updatedRanking?.errorMessage).toContain(
                  "No prioritization result",
                );
              },
          },
          { reset: resetState },
        ),
      90000,
    );
  });

  describe("Cron Job Integration: Step 3 - TO_DO with no PENDING", () => {
    it(
      "cron job starts a TO_DO batch only when no PENDING job is processing",
      () =>
        cases(
          {
            "cron job starts batch when TO_DO rankings exist with no PENDING jobs":
              async () => {
                // Setup: Clean only test inventories' rankings
                await db.models.HighImpactActionRanking.destroy({
                  where: { inventoryId: inventoryIds },
                });

                // Create TO_DO rankings (no PENDING jobs)
                const todoRankings = await Promise.all(
                  inventoryIds.slice(0, 2).map((inventoryId, idx) =>
                    db.models.HighImpactActionRanking.create({
                      id: randomUUID(),
                      inventoryId,
                      locode: `XX-TST-${idx + 1}`,
                      type: ACTION_TYPES.Mitigation,
                      langs: [LANGUAGES.en],
                      status: HighImpactActionRankingStatus.TO_DO,
                      jobId: null,
                      isBulk: true,
                      userId: testData.userId,
                    }),
                  ),
                );

                // Verify precondition: No PENDING jobs in test data
                const pendingJobs =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      inventoryId: inventoryIds,
                      status: HighImpactActionRankingStatus.PENDING,
                      jobId: { [Op.ne]: null },
                    },
                  });
                expect(pendingJobs.length).toBe(0);

                // Call cron endpoint (simulating cron job run)
                const response = await callHiapCronJobRoute();
                await expectStatusCode(response, 200);

                // Parse response body
                const responseBody = await response.json();

                // Verify response indicates a batch was started
                expect(responseBody.startedBatches).toBeGreaterThan(0);

                // Verify rankings were picked up and updated to PENDING
                const updatedRankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: {
                      id: todoRankings.map((r) => r.id),
                    },
                  });

                const pendingRankings = updatedRankings.filter(
                  (r) => r.status === HighImpactActionRankingStatus.PENDING,
                );
                expect(pendingRankings.length).toBe(2);

                // Verify jobId was assigned
                pendingRankings.forEach((ranking) => {
                  expect(ranking.jobId).toBe("mock-bulk-task-id");
                });

                // Cleanup
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: todoRankings.map((r) => r.id) },
                });
              },

            "cron job does NOT start TO_DO batch when PENDING job is still processing":
              async () => {
                // Setup: Create a project with both PENDING (still processing) and TO_DO rankings
                // This verifies Step 3 respects sequential processing (doesn't interfere with active batches)
                await db.models.HighImpactActionRanking.destroy({
                  where: { inventoryId: inventoryIds },
                });

                // Create 1 PENDING ranking (active, still processing)
                const pendingRanking =
                  await db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[0],
                    locode: "XX-TST-1",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.PENDING,
                    jobId: "existing-job-id",
                    isBulk: true, // Mark as bulk job
                    userId: testData.userId,
                  });

                // Create 1 TO_DO ranking (should NOT be picked up while PENDING is active)
                const todoRanking =
                  await db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[1],
                    locode: "XX-TST-2",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.TO_DO,
                    jobId: null,
                    isBulk: true,
                    userId: testData.userId,
                  });

                // Mock HIAP API to return "pending" for existing job (still processing)
                // Override the global mock for this specific test
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "checkBulkPrioritizationProgress",
                  )
                  .mockResolvedValueOnce({
                    status: "pending",
                  });

                // Call cron endpoint
                const response = await callHiapCronJobRoute();
                await expectStatusCode(response, 200);

                // Parse response body
                const responseBody = await response.json();

                // Verify: PENDING job should remain PENDING (still processing)
                const updatedPending =
                  await db.models.HighImpactActionRanking.findByPk(
                    pendingRanking.id,
                  );
                expect(updatedPending?.status).toBe(
                  HighImpactActionRankingStatus.PENDING,
                );
                expect(updatedPending?.jobId).toBe("existing-job-id");

                // Verify: TO_DO ranking should NOT be started (PENDING job still active)
                const updatedTodo =
                  await db.models.HighImpactActionRanking.findByPk(
                    todoRanking.id,
                  );
                expect(updatedTodo?.status).toBe(
                  HighImpactActionRankingStatus.TO_DO,
                );
                expect(updatedTodo?.jobId).toBeNull();

                // Verify: Step 2 should NOT complete job (PENDING still processing)
                // Verify: Step 3 should NOT start new batch (PENDING exists system-wide)
                expect(responseBody.checkedJobs).toBe(1);
                expect(responseBody.completedJobs).toBe(0);
                expect(responseBody.startedBatches).toBe(0);

                // Cleanup
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: [pendingRanking.id, todoRanking.id] },
                });
              },
          },
          { reset: resetState },
        ),
      60000,
    );
  });

  describe("Single vs Bulk Job Handling", () => {
    it("uses single job API endpoint when isBulk is false", async () => {
      const ranking = await db.models.HighImpactActionRanking.create({
        id: randomUUID(),
        inventoryId: inventoryIds[0],
        locode: "XX-TST-1",
        type: ACTION_TYPES.Mitigation,
        langs: [LANGUAGES.en],
        jobId: "test-single-job-id",
        status: HighImpactActionRankingStatus.PENDING,
        isBulk: false, // Single job
        userId: testData.userId,
      });

      // Mock single job API endpoint
      const checkProgressSpy = jest
        .spyOn(HiapApiService.hiapApiWrapper, "checkPrioritizationProgress")
        .mockResolvedValue({ status: "completed" });

      const getResultSpy = jest
        .spyOn(HiapApiService.hiapApiWrapper, "getPrioritizationResult")
        .mockResolvedValue({
          metadata: {
            locode: "XX-TST-1",
            rankedDate: new Date().toISOString(),
          },
          rankedActionsMitigation: [
            { actionId: "test-action-1", rank: 1, explanation: {} },
          ],
          rankedActionsAdaptation: [],
        });

      // Process the job
      await checkSingleActionRankingJob(
        "test-single-job-id",
        LANGUAGES.en,
        ACTION_TYPES.Mitigation,
      );

      // Verify single job endpoints were called (not bulk endpoints)
      expect(checkProgressSpy).toHaveBeenCalledWith("test-single-job-id");
      expect(getResultSpy).toHaveBeenCalledWith("test-single-job-id");

      // Verify ranking was updated to SUCCESS
      const updatedRanking = await db.models.HighImpactActionRanking.findByPk(
        ranking.id,
      );
      expect(updatedRanking?.status).toBe(
        HighImpactActionRankingStatus.SUCCESS,
      );

      // Cleanup
      await db.models.HighImpactActionRanked.destroy({
        where: { hiaRankingId: ranking.id },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: ranking.id },
      });
    });
  });

  describe("PATCH /api/v1/admin/bulk-hiap-prioritization - Exclude Cities", () => {
    it(
      "excludes the given cities, optionally per jobId, and retries the rest",
      () =>
        cases(
          {
            "excludes specified cities and retries the rest": async () => {
              // Create 3 failed rankings
              const rankings = await Promise.all(
                inventoryIds.map((invId, idx) =>
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: invId,
                    locode: `XX-TST-${idx + 1}`,
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.FAILURE,
                    jobId: "failed-job-id",
                    errorMessage: "Batch failed",
                    userId: testData.userId,
                  }),
                ),
              );

              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                excludedCityLocodes: ["XX-TST-1"], // Exclude first city
              });

              const res = await PATCH(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();

              // Should exclude 1 and retry 2
              expect(body.data.excludedCount).toBe(1);
              expect(body.data.retriedCount).toBe(2);

              // Verify database state
              const updatedRankings =
                await db.models.HighImpactActionRanking.findAll({
                  where: { id: rankings.map((r) => r.id) },
                  order: [["locode", "ASC"]],
                });

              // First city should be EXCLUDED
              expect(updatedRankings[0].locode).toBe("XX-TST-1");
              expect(updatedRankings[0].status).toBe(
                HighImpactActionRankingStatus.EXCLUDED,
              );
              expect(updatedRankings[0].errorMessage).toContain(
                "excluded from retry",
              );
              expect(updatedRankings[0].jobId).toBeNull();

              // Other cities should be TO_DO
              expect(updatedRankings[1].status).toBe(
                HighImpactActionRankingStatus.TO_DO,
              );
              expect(updatedRankings[1].errorMessage).toBeNull();
              expect(updatedRankings[2].status).toBe(
                HighImpactActionRankingStatus.TO_DO,
              );
              expect(updatedRankings[2].errorMessage).toBeNull();

              // Cleanup
              await db.models.HighImpactActionRanking.destroy({
                where: { id: rankings.map((r) => r.id) },
              });
            },

            "excludes multiple cities when specified": async () => {
              const rankings = await Promise.all(
                inventoryIds.map((invId, idx) =>
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: invId,
                    locode: `XX-TST-${idx + 1}`,
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.FAILURE,
                    jobId: "failed-job-id",
                    userId: testData.userId,
                  }),
                ),
              );

              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                excludedCityLocodes: ["XX-TST-1", "XX-TST-2"], // Exclude two cities
              });

              const res = await PATCH(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();

              expect(body.data.excludedCount).toBe(2);
              expect(body.data.retriedCount).toBe(1);

              // Cleanup
              await db.models.HighImpactActionRanking.destroy({
                where: { id: rankings.map((r) => r.id) },
              });
            },

            "retries all without exclusions when excludedCityLocodes is empty":
              async () => {
                const rankings = await Promise.all(
                  inventoryIds.slice(0, 2).map((invId, idx) =>
                    db.models.HighImpactActionRanking.create({
                      id: randomUUID(),
                      inventoryId: invId,
                      locode: `XX-TST-${idx + 1}`,
                      type: ACTION_TYPES.Mitigation,
                      langs: [LANGUAGES.en],
                      status: HighImpactActionRankingStatus.FAILURE,
                      jobId: "failed-job-id",
                      userId: testData.userId,
                    }),
                  ),
                );

                const req = mockRequest({
                  projectId,
                  actionType: ACTION_TYPES.Mitigation,
                  // No excludedCityLocodes
                });

                const res = await PATCH(req, { params: Promise.resolve({}) });

                await expectStatusCode(res, 200);
                const body = await res.json();

                expect(body.data.excludedCount).toBe(0);
                expect(body.data.retriedCount).toBe(2);

                const updatedRankings =
                  await db.models.HighImpactActionRanking.findAll({
                    where: { id: rankings.map((r) => r.id) },
                  });

                // All should be TO_DO (none excluded)
                updatedRankings.forEach((ranking) => {
                  expect(ranking.status).toBe(
                    HighImpactActionRankingStatus.TO_DO,
                  );
                });

                // Cleanup
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: rankings.map((r) => r.id) },
                });
              },

            "only excludes cities from specified jobIds when provided":
              async () => {
                // Create rankings with two different jobIds
                const batch1Rankings = await Promise.all(
                  inventoryIds.slice(0, 2).map((invId, idx) =>
                    db.models.HighImpactActionRanking.create({
                      id: randomUUID(),
                      inventoryId: invId,
                      locode: `XX-TST-${idx + 1}`,
                      type: ACTION_TYPES.Mitigation,
                      langs: [LANGUAGES.en],
                      status: HighImpactActionRankingStatus.FAILURE,
                      jobId: "batch-1",
                      userId: testData.userId,
                    }),
                  ),
                );

                const batch2Ranking =
                  await db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: inventoryIds[2],
                    locode: "XX-TST-3",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.FAILURE,
                    jobId: "batch-2",
                    userId: testData.userId,
                  });

                const req = mockRequest({
                  projectId,
                  actionType: ACTION_TYPES.Mitigation,
                  jobIds: ["batch-1"], // Only retry batch-1
                  excludedCityLocodes: ["XX-TST-1"],
                });

                const res = await PATCH(req, { params: Promise.resolve({}) });

                await expectStatusCode(res, 200);
                const body = await res.json();

                // Should only affect batch-1
                expect(body.data.excludedCount).toBe(1);
                expect(body.data.retriedCount).toBe(1);

                // Verify batch-2 is unchanged
                const unchangedRanking =
                  await db.models.HighImpactActionRanking.findByPk(
                    batch2Ranking.id,
                  );
                expect(unchangedRanking?.status).toBe(
                  HighImpactActionRankingStatus.FAILURE,
                );
                expect(unchangedRanking?.jobId).toBe("batch-2");

                // Cleanup
                await db.models.HighImpactActionRanking.destroy({
                  where: {
                    id: [...batch1Rankings.map((r) => r.id), batch2Ranking.id],
                  },
                });
              },
          },
          { reset: resetState },
        ),
      120000,
    );
  });

  describe("PUT /api/v1/admin/bulk-hiap-prioritization - Un-exclude Cities", () => {
    it(
      "moves only the specified excluded cities back to TO_DO",
      () =>
        cases(
          {
            "moves excluded cities back to TO_DO": async () => {
              // Create excluded rankings
              const rankings = await Promise.all(
                inventoryIds.slice(0, 2).map((invId, idx) =>
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: invId,
                    locode: `XX-TST-${idx + 1}`,
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.EXCLUDED,
                    errorMessage: "City excluded from retry",
                    userId: testData.userId,
                  }),
                ),
              );

              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                cityLocodes: ["XX-TST-1", "XX-TST-2"],
              });

              const res = await PUT(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();

              expect(body.data.unexcludedCount).toBe(2);

              // Verify database state
              const updatedRankings =
                await db.models.HighImpactActionRanking.findAll({
                  where: { id: rankings.map((r) => r.id) },
                });

              updatedRankings.forEach((ranking) => {
                expect(ranking.status).toBe(
                  HighImpactActionRankingStatus.TO_DO,
                );
                expect(ranking.errorMessage).toBeNull();
              });

              // Cleanup
              await db.models.HighImpactActionRanking.destroy({
                where: { id: rankings.map((r) => r.id) },
              });
            },

            "only un-excludes specified cities": async () => {
              const rankings = await Promise.all(
                inventoryIds.map((invId, idx) =>
                  db.models.HighImpactActionRanking.create({
                    id: randomUUID(),
                    inventoryId: invId,
                    locode: `XX-TST-${idx + 1}`,
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    status: HighImpactActionRankingStatus.EXCLUDED,
                    errorMessage: "Excluded",
                    userId: testData.userId,
                  }),
                ),
              );

              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                cityLocodes: ["XX-TST-1"], // Only un-exclude first city
              });

              const res = await PUT(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 200);
              const body = await res.json();

              expect(body.data.unexcludedCount).toBe(1);

              // Verify only first city is TO_DO
              const updatedRankings =
                await db.models.HighImpactActionRanking.findAll({
                  where: { id: rankings.map((r) => r.id) },
                  order: [["locode", "ASC"]],
                });

              expect(updatedRankings[0].status).toBe(
                HighImpactActionRankingStatus.TO_DO,
              );
              expect(updatedRankings[1].status).toBe(
                HighImpactActionRankingStatus.EXCLUDED,
              );
              expect(updatedRankings[2].status).toBe(
                HighImpactActionRankingStatus.EXCLUDED,
              );

              // Cleanup
              await db.models.HighImpactActionRanking.destroy({
                where: { id: rankings.map((r) => r.id) },
              });
            },
          },
          { reset: resetState },
        ),
      60000,
    );

    it(
      "rejects empty cityLocodes and non-admins, and un-excludes nothing for unknown cities",
      () =>
        cases(
          {
            "returns 400 when cityLocodes is empty": async () => {
              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                cityLocodes: [], // Empty array
              });

              const res = await PUT(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 400);
              const body = await res.json();
              expect(body.error).toBeTruthy();
            },

            "returns 0 unexcluded when no matching excluded cities found":
              async () => {
                const req = mockRequest({
                  projectId,
                  actionType: ACTION_TYPES.Mitigation,
                  cityLocodes: ["NON-EXISTENT"],
                });

                const res = await PUT(req, { params: Promise.resolve({}) });

                await expectStatusCode(res, 200);
                const body = await res.json();
                expect(body.data.unexcludedCount).toBe(0);
              },

            "requires admin permission": async () => {
              jest
                .spyOn(Auth, "getServerSession")
                .mockResolvedValue(mockUserSession);

              const req = mockRequest({
                projectId,
                actionType: ACTION_TYPES.Mitigation,
                cityLocodes: ["XX-TST-1"],
              });

              const res = await PUT(req, { params: Promise.resolve({}) });

              await expectStatusCode(res, 403);
              const body = await res.json();
              expect(body.error.message).toContain("Forbidden");
            },
          },
          { reset: resetState },
        ),
      60000,
    );
  });

  describe("Cron Job Error Handling - 404 Task Not Found", () => {
    it(
      "marks a job whose check fails as FAILURE and keeps processing the other jobs",
      () =>
        cases(
          {
            "marks PENDING job as FAILURE when HIAP API returns 404":
              async () => {
                // Clean up only test inventories' rankings
                await db.models.HighImpactActionRanking.destroy({
                  where: { inventoryId: inventoryIds },
                });

                // Create a PENDING ranking (simulating a job that's been sent to HIAP)
                const ranking = await db.models.HighImpactActionRanking.create({
                  id: randomUUID(),
                  inventoryId: inventoryIds[0],
                  locode: "XX-TST-1",
                  type: ACTION_TYPES.Mitigation,
                  langs: [LANGUAGES.en],
                  jobId: "non-existent-job-id",
                  status: HighImpactActionRankingStatus.PENDING,
                  isBulk: true, // Mark as bulk job
                  userId: testData.userId,
                });

                // Mock HIAP API to throw 404 error (task not found)
                // Override the global mock for this specific test
                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "checkBulkPrioritizationProgress",
                  )
                  .mockRejectedValueOnce(
                    new Error("Failed to check bulk job status"),
                  );

                // Call cron endpoint
                const response = await callHiapCronJobRoute();
                await expectStatusCode(response, 200);

                // Parse response body
                const responseBody = await response.json();

                // Verify the job was marked as completed (even though it failed)
                expect(responseBody.completedJobs).toBe(1);
                expect(responseBody.checkedJobs).toBe(1);

                // Verify ranking was updated to FAILURE (unblocking the queue)
                const updatedRanking =
                  await db.models.HighImpactActionRanking.findByPk(ranking.id);
                expect(updatedRanking?.status).toBe(
                  HighImpactActionRankingStatus.FAILURE,
                );
                expect(updatedRanking?.errorMessage).toContain(
                  "Job check failed",
                );

                // Cleanup - clean up any ranked actions first
                await db.models.HighImpactActionRanked.destroy({
                  where: { hiaRankingId: ranking.id },
                });
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: ranking.id },
                });
              },

            "continues processing other jobs when one job check fails":
              async () => {
                // Clean up only test inventories' rankings
                await db.models.HighImpactActionRanking.destroy({
                  where: { inventoryId: inventoryIds },
                });

                // Create two PENDING rankings with different jobIds
                const ranking1 = await db.models.HighImpactActionRanking.create(
                  {
                    id: randomUUID(),
                    inventoryId: inventoryIds[0],
                    locode: "XX-TST-1",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    jobId: "failing-job-id",
                    status: HighImpactActionRankingStatus.PENDING,
                    isBulk: true, // Mark as bulk job
                    userId: testData.userId,
                  },
                );

                const ranking2 = await db.models.HighImpactActionRanking.create(
                  {
                    id: randomUUID(),
                    inventoryId: inventoryIds[1],
                    locode: "XX-TST-2",
                    type: ACTION_TYPES.Mitigation,
                    langs: [LANGUAGES.en],
                    jobId: "successful-job-id",
                    status: HighImpactActionRankingStatus.PENDING,
                    isBulk: true, // Mark as bulk job
                    userId: testData.userId,
                  },
                );

                // Mock HIAP API to fail for first job but succeed for second
                // Override the global mock with custom implementation
                const checkProgressSpy = jest.spyOn(
                  HiapApiService.hiapApiWrapper,
                  "checkBulkPrioritizationProgress",
                );

                checkProgressSpy.mockImplementation(async (taskId: string) => {
                  if (taskId === "failing-job-id") {
                    throw new Error("Task not found");
                  }
                  return { status: "completed" };
                });

                // Mock GlobalAPIService for the successful job
                jest
                  .spyOn(GlobalAPIService, "fetchAllClimateActions")
                  .mockResolvedValue([
                    {
                      ActionID: "test-action-1",
                      ActionName: "Test Action",
                      ActionType: [ACTION_TYPES.Mitigation],
                      Hazard: null,
                      Sector: ["Energy"],
                      Subsector: ["Electricity"],
                      PrimaryPurpose: ["Reduce emissions"],
                      Description: "Test",
                      CoBenefits: {},
                      EquityAndInclusionConsiderations: "Test",
                      GHGReductionPotential: {},
                      AdaptationEffectiveness: null,
                      CostInvestmentNeeded: "low",
                      TimelineForImplementation: "<5 years",
                      Dependencies: [],
                      KeyPerformanceIndicators: [],
                      PowersAndMandates: null,
                      AdaptationEffectivenessPerHazard: {},
                      biome: null,
                    },
                  ]);

                jest
                  .spyOn(
                    HiapApiService.hiapApiWrapper,
                    "getBulkPrioritizationResult",
                  )
                  .mockResolvedValue({
                    prioritizerResponseList: [
                      {
                        metadata: {
                          locode: "XX-TST-2",
                          rankedDate: new Date().toISOString(),
                        },
                        rankedActionsMitigation: [
                          {
                            actionId: "test-action-1",
                            rank: 1,
                            explanation: { explanations: { en: "Test" } },
                          },
                        ],
                        rankedActionsAdaptation: [],
                      },
                    ],
                  });

                // Call cron endpoint
                const response = await callHiapCronJobRoute();
                await expectStatusCode(response, 200);

                const responseBody = await response.json();

                // Should check 2 jobs and complete 2 (one failed, one succeeded)
                expect(responseBody.checkedJobs).toBe(2);
                expect(responseBody.completedJobs).toBe(2);

                // Verify first job is FAILURE
                const updatedRanking1 =
                  await db.models.HighImpactActionRanking.findByPk(ranking1.id);
                expect(updatedRanking1?.status).toBe(
                  HighImpactActionRankingStatus.FAILURE,
                );

                // Verify second job is SUCCESS
                const updatedRanking2 =
                  await db.models.HighImpactActionRanking.findByPk(ranking2.id);
                expect(updatedRanking2?.status).toBe(
                  HighImpactActionRankingStatus.SUCCESS,
                );

                // Cleanup - clean up ranked actions first
                const allRankedActions =
                  await db.models.HighImpactActionRanked.findAll({
                    where: { hiaRankingId: [ranking1.id, ranking2.id] },
                  });
                if (allRankedActions.length > 0) {
                  await db.models.HighImpactActionRanked.destroy({
                    where: { hiaRankingId: [ranking1.id, ranking2.id] },
                  });
                }
                await db.models.HighImpactActionRanking.destroy({
                  where: { id: [ranking1.id, ranking2.id] },
                });
              },
          },
          { reset: resetState },
        ),
      60000,
    );
  });
});
