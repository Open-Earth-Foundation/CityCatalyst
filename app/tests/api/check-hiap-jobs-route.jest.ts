import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { NextRequest } from "next/server";

const query = jest.fn();
const backfillMissingHIAPRankings = jest.fn();
const backfillMissingHIAPActionPlans = jest.fn();
const checkSingleActionRankingJob = jest.fn<() => Promise<boolean>>();
// Set by the module factories, so the tests can see when the route loads them.
const loadedModules = new Set<string>();

jest.unstable_mockModule("@/models", () => ({
  db: {
    initialized: true,
    sequelize: { query },
    models: {
      HighImpactActionRanking: { update: jest.fn(), findOne: jest.fn() },
    },
  },
}));
jest.mock("@/models", () => ({
  db: {
    initialized: true,
    sequelize: { query },
    models: {
      HighImpactActionRanking: { update: jest.fn(), findOne: jest.fn() },
    },
  },
}));
jest.unstable_mockModule("@/modules/shared/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn() },
}));
jest.mock("@/modules/shared/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn() },
}));
jest.unstable_mockModule("@/backend/hiap/HiapService", () => {
  loadedModules.add("HiapService");
  return {
    checkBulkActionRankingJob: jest.fn(),
    checkSingleActionRankingJob,
  };
});
jest.mock("@/backend/hiap/HiapService", () => ({
  checkBulkActionRankingJob: jest.fn(),
  checkSingleActionRankingJob: jest.fn(),
}));
jest.unstable_mockModule("@/backend/hiap/BulkHiapPrioritizationService", () => {
  loadedModules.add("BulkHiapPrioritizationService");
  return {
    BulkHiapPrioritizationService: { startNextBatch: jest.fn() },
  };
});
jest.mock("@/backend/hiap/BulkHiapPrioritizationService", () => ({
  BulkHiapPrioritizationService: { startNextBatch: jest.fn() },
}));
jest.unstable_mockModule(
  "@/backend/hiap/HiapNativeInputCatalogService",
  () => ({
    backfillMissingHIAPRankings,
    backfillMissingHIAPActionPlans,
  }),
);
jest.mock("@/backend/hiap/HiapNativeInputCatalogService", () => ({
  backfillMissingHIAPRankings,
  backfillMissingHIAPActionPlans,
}));

let GET: typeof import("@/app/api/v1/cron/check-hiap-jobs/route").GET;

beforeAll(async () => {
  ({ GET } = await import("@/app/api/v1/cron/check-hiap-jobs/route"));
});

beforeEach(() => {
  process.env.CC_CRON_JOB_API_KEY = "test-cron-key";
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
});

afterEach(() => {
  jest.clearAllMocks();
});

describe("check-hiap-jobs route", () => {
  it("keeps NativeInputCatalog backfills out of the Web polling request", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer test-cron-key" } },
    );

    const response = await GET(request);
    const responseBody = await response.json();

    expect(response.status).toBe(200);
    expect(backfillMissingHIAPRankings).not.toHaveBeenCalled();
    expect(backfillMissingHIAPActionPlans).not.toHaveBeenCalled();
    expect(responseBody).not.toHaveProperty("catalogBackfilled");
    expect(responseBody).not.toHaveProperty("actionPlansBackfilled");
  });

  it("does not load the HIAP services when there is no work", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer test-cron-key" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(loadedModules.size).toBe(0);
  });

  it("loads the HIAP services once a PENDING job is found", async () => {
    query.mockReset();
    query.mockResolvedValueOnce([
      { jobId: "job-1", type: "mitigation", langs: ["en"], isBulk: false },
    ]);
    checkSingleActionRankingJob.mockResolvedValueOnce(false);
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer test-cron-key" } },
    );

    const response = await GET(request);
    const responseBody = await response.json();

    expect(response.status).toBe(200);
    expect(responseBody).toMatchObject({ checkedJobs: 1, completedJobs: 0 });
    expect(checkSingleActionRankingJob).toHaveBeenCalledWith(
      "job-1",
      "en",
      "mitigation",
    );
    expect(loadedModules).toEqual(
      new Set(["HiapService", "BulkHiapPrioritizationService"]),
    );
  });
});
