import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import createHttpError from "http-errors";

import type { AppSession } from "@/lib/auth";
import { Roles } from "@/util/types";

const discoverNativeInputs = jest.fn();
const readNativeInputCapability = jest.fn();
const hasServerFeatureFlag = jest.fn();
const hasFeatureFlag = jest.fn();

jest.unstable_mockModule(
  "@/backend/NativeInputCatalogCapabilityService",
  () => ({
    discoverNativeInputs,
    readNativeInputCapability,
  }),
);
jest.unstable_mockModule("@/modules/shared/feature-flags", () => ({
  FeatureFlags: {
    CA_SERVICE_INTEGRATION: "CA_SERVICE_INTEGRATION",
  },
  hasFeatureFlag,
  hasServerFeatureFlag,
}));

// Loaded after the mocks: @/lib/auth and ./helpers load "@/modules/shared",
// which would link the real feature-flags module before the mock above.
const { Auth } = await import("@/lib/auth");
const { expectStatusCode, mockRequest, setupTests } = await import("./helpers");

let discoverRoute: typeof import("@/app/api/v1/internal/ca/capabilities/native-inputs/discover/route").POST;
let readRoute: typeof import("@/app/api/v1/internal/ca/capabilities/native-inputs/read/route").POST;

const userId = "11111111-1111-4111-8111-111111111111";
const cityId = "22222222-2222-4222-8222-222222222222";
const serviceKey = "test-cc-service-key";
const serviceHeaders = {
  "X-Service-Name": "climate-advisor",
  "X-Service-Key": serviceKey,
};
const session: AppSession = {
  user: { id: userId, role: Roles.User },
  expires: "1h",
};
const discoveredEntry = () => ({
  catalog_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  kind: "inventory_import",
  owning_module: "ghgi",
  source_type: "inventory",
  capability_ids: ["ghgi.inventory.status_overview"],
});

type RejectedRequest = {
  label: string;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
  status: number;
  setup?: () => void;
};

beforeAll(async () => {
  ({ POST: discoverRoute } =
    await import("@/app/api/v1/internal/ca/capabilities/native-inputs/discover/route"));
  ({ POST: readRoute } =
    await import("@/app/api/v1/internal/ca/capabilities/native-inputs/read/route"));
});

describe("internal CA NativeInputCatalog discovery route", () => {
  /** Also run between the cases of a merged test, so each starts like a separate test. */
  beforeEach(() => {
    setupTests();
    process.env.CC_SERVICE_API_KEY = serviceKey;
    hasServerFeatureFlag.mockReturnValue(true);
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    discoverNativeInputs.mockReset();
    readNativeInputCapability.mockReset();
    discoverNativeInputs.mockResolvedValue({
      entries: [discoveredEntry()],
    });
    readNativeInputCapability.mockResolvedValue({
      action: "ghgi.inventory.status_overview",
      success: true,
      data: { inventory_name: "Downtown inventory", status: "ready" },
    });
  });

  it("returns the Core safe discovery envelope", async () => {
    const response = await discoverRoute(
      mockRequest({ userId, cityId }, undefined, serviceHeaders),
      { params: Promise.resolve({}) },
    );

    await expectStatusCode(response, 200);
    await expect(response.json()).resolves.toEqual({
      action: "native_input.discover",
      success: true,
      data: { entries: [discoveredEntry()] },
    });
    expect(discoverNativeInputs).toHaveBeenCalledWith(
      { userId, cityId },
      session,
    );
  }, 60000);

  it("relays an optional opaque cursor and returns a continuation cursor", async () => {
    discoverNativeInputs.mockResolvedValue({
      entries: [discoveredEntry()],
      continuationCursor: "opaque-core-cursor",
    });

    const response = await discoverRoute(
      mockRequest(
        { userId, cityId, cursor: "opaque-core-cursor" },
        undefined,
        serviceHeaders,
      ),
      { params: Promise.resolve({}) },
    );

    await expectStatusCode(response, 200);
    await expect(response.json()).resolves.toEqual({
      action: "native_input.discover",
      success: true,
      data: {
        entries: [discoveredEntry()],
        continuationCursor: "opaque-core-cursor",
      },
    });
    expect(discoverNativeInputs).toHaveBeenCalledWith(
      { userId, cityId, cursor: "opaque-core-cursor" },
      session,
    );
  }, 60000);

  for (const [caseLabel, caseBody] of (
    [
      {
        label: "rejects a malformed discovery cursor before calling Core",
        body: { cursor: "" },
        status: 400,
      },
      {
        label: "requires the Climate Advisor service contract",
        body: { userId },
        headers: {},
        status: 401,
      },
      {
        label:
          "requires a bearer-bound session even when the body omits userId",
        body: {},
        status: 401,
        setup: () => {
          jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
        },
      },
      {
        label: "rejects a body user that does not match the bearer session",
        body: { userId: "33333333-3333-4333-8333-333333333333" },
        status: 403,
      },
      {
        label: "rejects malformed discovery filters before calling Core",
        body: { cityId: "not-a-uuid" },
        status: 400,
      },
      {
        label: "returns not found when the integration feature is disabled",
        body: { userId },
        status: 404,
        setup: () => {
          hasServerFeatureFlag.mockReturnValue(false);
        },
      },
    ] satisfies RejectedRequest[]
  ).map(
    ({
      label,
      body,
      headers = serviceHeaders,
      status,
      setup,
    }: RejectedRequest) =>
      [
        label,
        async () => {
          setup?.();
          const response = await discoverRoute(
            mockRequest(body, undefined, headers),
            { params: Promise.resolve({}) },
          );
          await expectStatusCode(response, status);
          expect(discoverNativeInputs).not.toHaveBeenCalled();
        },
      ] as const,
  ))
    it(caseLabel, caseBody, 60000);

  it("returns the Core bounded selected-read envelope", async () => {
    const catalogId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const response = await readRoute(
      mockRequest(
        {
          catalogId,
          capabilityId: "ghgi.inventory.status_overview",
          userId,
          cityId,
          input: { include_summary: true },
        },
        undefined,
        serviceHeaders,
      ),
      { params: Promise.resolve({}) },
    );

    await expectStatusCode(response, 200);
    await expect(response.json()).resolves.toEqual({
      action: "ghgi.inventory.status_overview",
      success: true,
      data: { inventory_name: "Downtown inventory", status: "ready" },
    });
    expect(readNativeInputCapability).toHaveBeenCalledWith(
      {
        catalogId,
        capabilityId: "ghgi.inventory.status_overview",
        userId,
        cityId,
        input: { include_summary: true },
      },
      session,
    );
  }, 60000);

  it("preserves the stable non-disclosing unavailable-selection error", async () => {
    const unavailable = new createHttpError.NotFound(
      "Requested capability is unavailable.",
    ) as createHttpError.HttpError & { code?: string };
    unavailable.code = "capability_unavailable";
    readNativeInputCapability.mockRejectedValueOnce(unavailable);

    const response = await readRoute(
      mockRequest(
        {
          catalogId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          capabilityId: "ghgi.inventory.status_overview",
          input: {},
        },
        undefined,
        serviceHeaders,
      ),
      { params: Promise.resolve({}) },
    );

    await expectStatusCode(response, 404);
    await expect(response.json()).resolves.toEqual({
      error: {
        message: "Requested capability is unavailable.",
        code: "capability_unavailable",
      },
    });
  }, 60000);

  for (const [caseLabel, caseBody] of (
    [
      {
        label:
          "requires the Climate Advisor service contract for selected reads",
        body: {
          catalogId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          capabilityId: "ghgi.inventory.status_overview",
          input: {},
        },
        headers: {},
        status: 401,
      },
      {
        label: "rejects malformed selected-read input before calling Core",
        body: { catalogId: "not-a-uuid", capabilityId: "", input: [] },
        status: 400,
      },
      {
        label:
          "rejects a selected-read body user that does not match the bearer session",
        body: {
          catalogId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          capabilityId: "ghgi.inventory.status_overview",
          userId: "33333333-3333-4333-8333-333333333333",
          input: {},
        },
        status: 403,
      },
      {
        label:
          "returns not found when the selected-read integration feature is disabled",
        body: {
          catalogId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          capabilityId: "ghgi.inventory.status_overview",
          input: {},
        },
        status: 404,
        setup: () => {
          hasServerFeatureFlag.mockReturnValue(false);
        },
      },
    ] satisfies RejectedRequest[]
  ).map(
    ({
      label,
      body,
      headers = serviceHeaders,
      status,
      setup,
    }: RejectedRequest) =>
      [
        label,
        async () => {
          setup?.();
          const response = await readRoute(
            mockRequest(body, undefined, headers),
            { params: Promise.resolve({}) },
          );
          await expectStatusCode(response, status);
          expect(readNativeInputCapability).not.toHaveBeenCalled();
        },
      ] as const,
  ))
    it(caseLabel, caseBody, 60000);
});
