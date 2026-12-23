import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { NextRequest } from "next/server";

const query = jest.fn();
const checkSingleActionRankingJob = jest.fn<() => Promise<boolean>>();
const loadedModules = new Set<string>();
const originalKey = process.env.CC_CRON_JOB_API_KEY;

jest.unstable_mockModule("@/models", () => ({
  db: { initialized: true, sequelize: { query } },
}));
jest.unstable_mockModule("@/modules/shared", () => ({
  logger: { info: jest.fn(), error: jest.fn() },
}));
jest.unstable_mockModule("@/backend/hiap/HiapService", () => {
  loadedModules.add("HiapService");
  return { checkSingleActionRankingJob };
});
jest.unstable_mockModule("@/backend/hiap/BulkHiapPrioritizationService", () => {
  loadedModules.add("BulkHiapPrioritizationService");
  return { BulkHiapPrioritizationService: { startNextBatch: jest.fn() } };
});

const { GET } = await import("@/app/api/v1/cron/check-hiap-jobs/route");

beforeAll(() => {
  process.env.CC_CRON_JOB_API_KEY = "test-cron-key";
});
afterAll(() => {
  if (originalKey === undefined) delete process.env.CC_CRON_JOB_API_KEY;
  else process.env.CC_CRON_JOB_API_KEY = originalKey;
});

const request = () =>
  new NextRequest("http://localhost/api/v1/cron/check-hiap-jobs", {
    headers: { Authorization: "Bearer test-cron-key" },
  });

describe("check-hiap-jobs lazy loading", () => {
  it("does not load services on an idle tick and loads them for a pending job", async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await GET(request())).status).toBe(200);
    expect(loadedModules.size).toBe(0);

    query.mockResolvedValueOnce([
      { jobId: "job-1", type: "mitigation", langs: ["en"], isBulk: false },
    ]);
    checkSingleActionRankingJob.mockResolvedValueOnce(false);
    const response = await GET(request());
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
