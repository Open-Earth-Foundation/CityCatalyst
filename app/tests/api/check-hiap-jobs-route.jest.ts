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
jest.unstable_mockModule("@/backend/hiap/HiapService", () => ({
  checkBulkActionRankingJob: jest.fn(),
  checkSingleActionRankingJob: jest.fn(),
}));
jest.mock("@/backend/hiap/HiapService", () => ({
  checkBulkActionRankingJob: jest.fn(),
  checkSingleActionRankingJob: jest.fn(),
}));
jest.unstable_mockModule(
  "@/backend/hiap/BulkHiapPrioritizationService",
  () => ({
    BulkHiapPrioritizationService: { startNextBatch: jest.fn() },
  }),
);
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

  it("rejects a request without an Authorization header", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a wrong API key", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer wrong-key" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a Bearer token that is only a no-break space", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer \u00a0" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a Bearer token that is only a vertical tab", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer \u000b" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a Bearer token that is only a form feed", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer \u000c" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects every request when the cron API key is not configured", async () => {
    delete process.env.CC_CRON_JOB_API_KEY;
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer test-cron-key" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects an empty token when the cron API key is not configured", async () => {
    delete process.env.CC_CRON_JOB_API_KEY;
    const request = new NextRequest(
      "http://localhost/api/v1/cron/check-hiap-jobs",
      { headers: { Authorization: "Bearer \u00a0" } },
    );

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});
