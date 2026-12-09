import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { NextRequest } from "next/server";
import { cases } from "./helpers/cases";

const enforceRetentionPolicies = jest.fn<() => Promise<{ runId: string }>>();
const purgeWithdrawnDocumentBytes =
  jest.fn<
    () => Promise<{ matched: number; applied: number; failed: number }>
  >();
const initialize = jest.fn<() => Promise<void>>();
const emptyBytePurge = { matched: 0, applied: 0, failed: 0 };

jest.unstable_mockModule("@/models", () => ({
  db: { initialized: false, initialize },
}));
jest.unstable_mockModule("@/backend/gdpr/RetentionService", () => ({
  enforceRetentionPolicies,
}));
jest.unstable_mockModule("@/backend/ingest/document-retention", () => ({
  purgeWithdrawnDocumentBytes,
}));
jest.unstable_mockModule("@/modules/shared/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

let POST: typeof import("@/app/api/v1/cron/enforce-retention/route").POST;
const routeContext = { params: Promise.resolve({}) };

beforeAll(async () => {
  ({ POST } = await import("@/app/api/v1/cron/enforce-retention/route"));
});

describe("retention cron authentication", () => {
  /** Also run between the cases of a merged test, so each starts like a separate test. */
  function resetState() {
    jest.clearAllMocks();
    process.env.CC_CRON_JOB_API_KEY = "cron-secret";
    enforceRetentionPolicies.mockResolvedValue({ runId: "run-1" });
    purgeWithdrawnDocumentBytes.mockResolvedValue(emptyBytePurge);
  }

  beforeEach(resetState);

  it("rejects a missing or wrong cron secret", () =>
    cases(
      [undefined, "Bearer wrong"].map((authorization) => [
        `rejects ${authorization}`,
        async () => {
          const request = new NextRequest(
            "http://localhost/api/v1/cron/enforce-retention",
            {
              method: "POST",
              headers: authorization ? { Authorization: authorization } : {},
            },
          );
          expect((await POST(request, routeContext)).status).toBe(401);
          expect(enforceRetentionPolicies).not.toHaveBeenCalled();
          expect(purgeWithdrawnDocumentBytes).not.toHaveBeenCalled();
        },
      ]),
      { reset: resetState },
    ));

  it("runs retention for a valid secret", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/cron/enforce-retention",
      {
        method: "POST",
        headers: { Authorization: "Bearer cron-secret" },
      },
    );
    const response = await POST(request, routeContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      runId: "run-1",
      withdrawnDocumentBytes: emptyBytePurge,
    });
    expect(enforceRetentionPolicies).toHaveBeenCalled();
    expect(purgeWithdrawnDocumentBytes).toHaveBeenCalled();
  });
});
