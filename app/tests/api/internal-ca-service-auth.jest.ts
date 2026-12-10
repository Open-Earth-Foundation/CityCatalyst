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
import createHttpError from "http-errors";
import jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

import { POST as postAllowedCapabilities } from "@/app/api/v1/internal/ca/capabilities/allowed-capabilities/route";
import { POST as postUserToken } from "@/app/api/v1/internal/ca/user-token/route";
import { PermissionService } from "@/backend/permissions/PermissionService";
import { issueClimateAdvisorUserToken } from "@/backend/climate-advisor-token";
import { db } from "@/models";
import { Roles, UserRole } from "@/util/types";
import { WhereOptions } from "sequelize";
import { randomUUID } from "node:crypto";
import { setupTests } from "../helpers";
import {
  cleanupTestData,
  createTestData,
} from "../helpers/testDataCreationHelper";
import { cases } from "../helpers/cases";

const mockBuildStationaryEnergyContext = jest.fn<() => Promise<unknown>>();
const mockCommitAcceptedStationaryEnergyRows =
  jest.fn<() => Promise<unknown>>();
const mockListStationaryEnergyNotationKeyTargets =
  jest.fn<(inventory: unknown) => Promise<unknown>>();
const mockCommitStationaryEnergyNotationKeys =
  jest.fn<
    (params: {
      inventory: unknown;
      rows: unknown[];
      userId: string;
    }) => Promise<unknown>
  >();

jest.unstable_mockModule(
  "@/backend/agentic/ghgi/stationary-energy/context",
  () => ({
    buildStationaryEnergyContext: mockBuildStationaryEnergyContext,
  }),
);
jest.unstable_mockModule(
  "@/backend/agentic/ghgi/stationary-energy/commit",
  () => ({
    commitAcceptedStationaryEnergyRows: mockCommitAcceptedStationaryEnergyRows,
  }),
);
jest.unstable_mockModule(
  "@/backend/agentic/ghgi/stationary-energy/notation-keys",
  () => ({
    commitStationaryEnergyNotationKeys: mockCommitStationaryEnergyNotationKeys,
    listStationaryEnergyNotationKeyTargets:
      mockListStationaryEnergyNotationKeyTargets,
  }),
);

let postLoadContext: typeof import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context/route").POST;
let postCommitAccepted: typeof import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted/route").POST;
let postListNotationKeys: typeof import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys/route").POST;
let postCommitNotationKeys: typeof import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys/route").POST;

beforeAll(async () => {
  ({ POST: postLoadContext } =
    await import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context/route"));
  ({ POST: postCommitAccepted } =
    await import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted/route"));
  ({ POST: postListNotationKeys } =
    await import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys/route"));
  ({ POST: postCommitNotationKeys } =
    await import("@/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys/route"));
});

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const CITY_ID = "33333333-3333-4333-8333-333333333333";
const INVENTORY_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_INVENTORY_ID = "55555555-5555-4555-8555-555555555555";
const DRAFT_RUN_ID = "66666666-6666-4666-8666-666666666666";
const PROPOSAL_ID = "77777777-7777-4777-8777-777777777777";
const SELECTED_SOURCE_ID = "88888888-8888-4888-8888-888888888888";
const NOTATION_TARGET_ID = "99999999-9999-4999-8999-999999999999";

function makeRequest(
  pathName: string,
  body: unknown,
  headers?: HeadersInit,
): NextRequest {
  const request = new NextRequest(new URL(`http://localhost:3000${pathName}`), {
    headers,
    method: "POST",
  });
  request.json = jest.fn(async () => body) as unknown as typeof request.json;
  return request;
}

function jsonHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Content-Type", "application/json");
  return headers;
}

function serviceToken(
  userId: string | undefined,
  overrides: {
    audience?: string;
    issuer?: string;
    issuedBy?: string;
    expiresIn?: SignOptions["expiresIn"];
  } = {},
): string {
  const payload: Record<string, unknown> = {
    role: Roles.User,
    issued_by: overrides.issuedBy ?? "climate-advisor-service",
  };
  if (userId !== undefined) {
    payload.sub = userId;
  }
  const options: SignOptions = {
    audience: overrides.audience ?? process.env.HOST,
    expiresIn: overrides.expiresIn ?? "1h",
    issuer: overrides.issuer ?? "climate-advisor-service",
  };
  return jwt.sign(payload, process.env.VERIFICATION_TOKEN_SECRET!, options);
}

function serviceHeaders(
  token: string,
  extra?: Record<string, string>,
): Headers {
  return jsonHeaders({
    Authorization: `Bearer ${token}`,
    "X-Service-Name": "climate-advisor",
    "X-Service-Key": "ci-shared-service-key",
    ...extra,
  });
}

function allowedBody(
  userId = USER_ID,
  inventoryId = INVENTORY_ID,
): Record<string, string> {
  return {
    city_id: CITY_ID,
    inventory_id: inventoryId,
    sector_code: "stationary_energy",
    user_id: userId,
    workflow_step: "draft",
  };
}

function loadContextBody(userId = USER_ID): Record<string, string> {
  return {
    city_id: CITY_ID,
    inventory_id: INVENTORY_ID,
    sector_code: "stationary_energy",
    user_id: userId,
  };
}

function commitAcceptedBody(userId = USER_ID): Record<string, unknown> {
  return {
    city_id: CITY_ID,
    draft_run_id: DRAFT_RUN_ID,
    inventory_id: INVENTORY_ID,
    rows: [
      {
        decision_version: 1,
        proposal_id: PROPOSAL_ID,
        row_type: "selected_source",
        selected_source_id: SELECTED_SOURCE_ID,
        target_ref: { subsector_id: "I.1" },
      },
    ],
    user_id: userId,
  };
}

function listNotationKeysBody(userId = USER_ID): Record<string, string> {
  return {
    city_id: CITY_ID,
    draft_run_id: DRAFT_RUN_ID,
    inventory_id: INVENTORY_ID,
    sector_code: "stationary_energy",
    user_id: userId,
  };
}

function commitNotationKeysBody(userId = USER_ID): Record<string, unknown> {
  return {
    city_id: CITY_ID,
    draft_run_id: DRAFT_RUN_ID,
    inventory_id: INVENTORY_ID,
    rows: [
      {
        decision_version: 1,
        notation_key: "NE",
        proposal_id: PROPOSAL_ID,
        target_id: NOTATION_TARGET_ID,
        target_ref: { subcategory_id: "I.1.1" },
        unavailable_explanation: "No local source is available yet.",
      },
    ],
    user_id: userId,
  };
}

async function expectJsonStatus(
  response: Response,
  status: number,
): Promise<unknown> {
  expect(response.status).toBe(status);
  return response.json();
}

describe("internal CA service auth contract", () => {
  const originalFeatureFlags = process.env.NEXT_PUBLIC_FEATURE_FLAGS;
  const originalServiceKey = process.env.CC_SERVICE_API_KEY;
  const originalVerificationSecret = process.env.VERIFICATION_TOKEN_SECRET;
  const originalHost = process.env.HOST;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  function setUpEnvAndStubs() {
    Reflect.deleteProperty(
      globalThis,
      Symbol.for("citycatalyst.ca-user-token-cache.v1"),
    );
    process.env.CC_SERVICE_API_KEY = "ci-shared-service-key";
    process.env.HOST = "http://localhost:3000";
    process.env.NEXT_PUBLIC_FEATURE_FLAGS =
      "CA_SERVICE_INTEGRATION,STATIONARY_ENERGY_AGENTIC";
    process.env.VERIFICATION_TOKEN_SECRET = "ci-jwt-secret";

    jest.spyOn(db.models.User, "findByPk").mockImplementation(async (userId) =>
      db.models.User.build({
        email: `${String(userId)}@example.test`,
        name: `User ${String(userId)}`,
        pictureUrl: undefined,
        role: Roles.User,
        userId: userId as string,
      }),
    );
    jest
      .spyOn(db.models.User, "findOne")
      .mockImplementation(
        async (options?: { where?: WhereOptions & { userId?: string } }) =>
          db.models.User.build({
            email: `${String(options?.where?.userId)}@example.test`,
            name: `User ${String(options?.where?.userId)}`,
            pictureUrl: undefined,
            role: Roles.User,
            userId: options?.where?.userId ?? "",
          }),
      );
    jest.spyOn(PermissionService, "canAccessInventory").mockResolvedValue({
      hasAccess: true,
      organizationId: randomUUID(),
      userRole: UserRole.COLLABORATOR,
      resource: db.models.Inventory.build({
        cityId: CITY_ID,
        inventoryId: randomUUID(),
      }),
    });
    mockBuildStationaryEnergyContext.mockResolvedValue({
      city: {},
      current_values: [],
      guidance_context: {},
      inventory: {},
      permission_summary: {},
      source_candidates: [],
      taxonomy: [],
    });
    mockCommitAcceptedStationaryEnergyRows.mockResolvedValue([
      { proposal_id: PROPOSAL_ID, status: "committed" },
    ]);
    mockListStationaryEnergyNotationKeyTargets.mockResolvedValue({
      allowed_notation_keys: [{ notation_key: "NE" }],
      targets: [{ target_id: NOTATION_TARGET_ID }],
    });
    mockCommitStationaryEnergyNotationKeys.mockResolvedValue([
      { proposal_id: PROPOSAL_ID, status: "committed" },
    ]);
  }

  function restoreStubs() {
    Reflect.deleteProperty(
      globalThis,
      Symbol.for("citycatalyst.ca-user-token-cache.v1"),
    );
    jest.restoreAllMocks();
    mockBuildStationaryEnergyContext.mockReset();
    mockCommitAcceptedStationaryEnergyRows.mockReset();
    mockListStationaryEnergyNotationKeyTargets.mockReset();
    mockCommitStationaryEnergyNotationKeys.mockReset();
  }

  beforeEach(setUpEnvAndStubs);
  afterEach(restoreStubs);

  // What afterEach and beforeEach do between two separate tests.
  const reset = () => {
    restoreStubs();
    setUpEnvAndStubs();
  };

  afterAll(async () => {
    if (db.sequelize) await db.sequelize.close();
    process.env.NEXT_PUBLIC_FEATURE_FLAGS = originalFeatureFlags;
    process.env.CC_SERVICE_API_KEY = originalServiceKey;
    process.env.VERIFICATION_TOKEN_SECRET = originalVerificationSecret;
    process.env.HOST = originalHost;
  });

  it(
    "issues user tokens only to the CA service and only for existing users",
    () =>
      cases(
        {
          "rejects missing and wrong X-CA-Service-Key on the token route":
            async () => {
              const missingResponse = await postUserToken(
                makeRequest("/api/v1/internal/ca/user-token", {
                  inventory_id: INVENTORY_ID,
                  user_id: USER_ID,
                }),
              );
              const wrongResponse = await postUserToken(
                makeRequest(
                  "/api/v1/internal/ca/user-token",
                  {
                    inventory_id: INVENTORY_ID,
                    user_id: USER_ID,
                  },
                  { "X-CA-Service-Key": "wrong" },
                ),
              );

              expect(missingResponse.status).toBe(401);
              expect(wrongResponse.status).toBe(401);
            },
          "rejects token exchange for nonexistent users": async () => {
            (
              db.models.User.findByPk as jest.MockedFunction<
                typeof db.models.User.findByPk
              >
            ).mockResolvedValueOnce(null);

            const response = await postUserToken(
              makeRequest(
                "/api/v1/internal/ca/user-token",
                {
                  inventory_id: INVENTORY_ID,
                  user_id: USER_ID,
                },
                { "X-CA-Service-Key": "ci-shared-service-key" },
              ),
            );

            expect(response.status).toBe(404);
            await expect(response.json()).resolves.toEqual({
              error: "User not found",
            });
          },
          "issues a deployment-compatible user-scoped JWT without inventory claims":
            async () => {
              const response = await postUserToken(
                makeRequest(
                  "/api/v1/internal/ca/user-token",
                  {
                    inventory_id: INVENTORY_ID,
                    user_id: USER_ID,
                  },
                  { "X-CA-Service-Key": "ci-shared-service-key" },
                ),
              );

              const payload = (await expectJsonStatus(response, 200)) as {
                access_token: string;
              };
              const decoded = jwt.verify(
                payload.access_token,
                process.env.VERIFICATION_TOKEN_SECRET!,
              ) as jwt.JwtPayload;
              expect(decoded.sub).toBe(USER_ID);
              expect(decoded.aud).toBe(process.env.HOST);
              expect(decoded.iss).toBe("climate-advisor-service");
              expect(decoded.issued_by).toBe("climate-advisor-service");
              expect(decoded.inventory_id).toBeUndefined();
            },
        },
        { reset },
      ),
    45_000,
  );

  it(
    "checks the service JWT and live user access on every capability request",
    () =>
      cases(
        {
          "rechecks live role, permissions, and user existence with a cached token":
            async () => {
              jest.mocked(db.models.User.findByPk).mockResolvedValueOnce(
                db.models.User.build({
                  userId: USER_ID,
                  email: "user@example.test",
                  role: Roles.Admin,
                }),
              );
              const fetchSpy = jest
                .spyOn(global, "fetch")
                .mockImplementation(async (_, init) =>
                  postUserToken(
                    makeRequest(
                      "/api/v1/internal/ca/user-token",
                      JSON.parse(String(init?.body)),
                      init?.headers,
                    ),
                  ),
                );
              const token = await issueClimateAdvisorUserToken({
                userId: USER_ID,
              });
              const request = () =>
                postAllowedCapabilities(
                  makeRequest(
                    "/api/v1/internal/ca/capabilities/allowed-capabilities",
                    allowedBody(),
                    serviceHeaders(token.access_token),
                  ),
                  { params: Promise.resolve({}) },
                );
              expect((await request()).status).toBe(200);
              expect(
                jest
                  .mocked(PermissionService.canAccessInventory)
                  .mock.calls.at(-1)?.[0].user.role,
              ).toBe(Roles.User);

              jest
                .mocked(PermissionService.canAccessInventory)
                .mockRejectedValueOnce(
                  new createHttpError.Forbidden("Access revoked"),
                );
              expect((await request()).status).toBe(403);
              jest.mocked(db.models.User.findOne).mockResolvedValueOnce(null);
              expect((await request()).status).toBe(401);
              expect(
                (await issueClimateAdvisorUserToken({ userId: USER_ID }))
                  .access_token,
              ).toBe(token.access_token);
              expect(fetchSpy).toHaveBeenCalledTimes(1);
            },
          "rejects malformed and signed-but-wrong service JWTs": async () => {
            const tokenCases = [
              {
                expectedStatus: 401,
                token: "not-a-real-jwt",
              },
              {
                expectedStatus: 401,
                token: serviceToken(USER_ID, {
                  audience: "https://wrong.example",
                }),
              },
              {
                expectedStatus: 401,
                token: serviceToken(USER_ID, {
                  issuedBy: "wrong-service",
                  issuer: "wrong-service",
                }),
              },
              {
                expectedStatus: 401,
                token: serviceToken(undefined),
              },
              {
                bodyUserId: OTHER_USER_ID,
                expectedStatus: 403,
                token: serviceToken(USER_ID),
              },
            ];

            for (const testCase of tokenCases) {
              const response = await postAllowedCapabilities(
                makeRequest(
                  "/api/v1/internal/ca/capabilities/allowed-capabilities",
                  allowedBody(testCase.bodyUserId ?? USER_ID),
                  serviceHeaders(testCase.token),
                ),
                { params: Promise.resolve({}) },
              );
              expect(response.status).toBe(testCase.expectedStatus);
            }
          },
          "accepts a valid token and rejects inaccessible inventory at capability check time":
            async () => {
              const tokenResponse = await postUserToken(
                makeRequest(
                  "/api/v1/internal/ca/user-token",
                  {
                    inventory_id: OTHER_INVENTORY_ID,
                    user_id: USER_ID,
                  },
                  { "X-CA-Service-Key": "ci-shared-service-key" },
                ),
              );
              const payload = (await expectJsonStatus(tokenResponse, 200)) as {
                access_token: string;
              };

              const validResponse = await postAllowedCapabilities(
                makeRequest(
                  "/api/v1/internal/ca/capabilities/allowed-capabilities",
                  allowedBody(),
                  serviceHeaders(payload.access_token),
                ),
                { params: Promise.resolve({}) },
              );
              await expectJsonStatus(validResponse, 200);

              jest
                .spyOn(PermissionService, "canAccessInventory")
                .mockRejectedValueOnce(
                  new createHttpError.Forbidden("No inventory access"),
                );
              const inaccessibleResponse = await postAllowedCapabilities(
                makeRequest(
                  "/api/v1/internal/ca/capabilities/allowed-capabilities",
                  allowedBody(USER_ID, OTHER_INVENTORY_ID),
                  serviceHeaders(payload.access_token),
                ),
                { params: Promise.resolve({}) },
              );
              expect(inaccessibleResponse.status).toBe(403);
            },
        },
        { reset },
      ),
    45_000,
  );

  it("requires current inventory membership for draft capabilities and commits", async () => {
    jest.mocked(PermissionService.canAccessInventory).mockRestore();
    jest.mocked(db.models.User.findOne).mockRestore();
    const fixture = await createTestData();
    const headers = serviceHeaders(serviceToken(fixture.userId));
    const context = { params: Promise.resolve({}) };

    try {
      const inventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        cityId: fixture.cityId,
        inventoryName: "Stationary Energy test inventory",
        year: 2024,
        isPublic: false,
      });
      const scope = {
        city_id: fixture.cityId,
        inventory_id: inventory.inventoryId,
        user_id: fixture.userId,
      };
      const capabilities = (workflowStep: "draft" | "review") =>
        postAllowedCapabilities(
          makeRequest(
            "/api/v1/internal/ca/capabilities/allowed-capabilities",
            { ...allowedBody(), ...scope, workflow_step: workflowStep },
            headers,
          ),
          context,
        );
      const commitAccepted = () =>
        postCommitAccepted(
          makeRequest(
            "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted",
            { ...commitAcceptedBody(), ...scope },
            headers,
          ),
          context,
        );
      const commitNotationKeys = () =>
        postCommitNotationKeys(
          makeRequest(
            "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys",
            { ...commitNotationKeysBody(), ...scope },
            headers,
          ),
          context,
        );

      expect((await capabilities("draft")).status).toBe(403);
      expect((await commitAccepted()).status).toBe(403);
      expect((await commitNotationKeys()).status).toBe(403);
      expect(mockCommitAcceptedStationaryEnergyRows).not.toHaveBeenCalled();
      expect(mockCommitStationaryEnergyNotationKeys).not.toHaveBeenCalled();

      await inventory.update({ isPublic: true });
      expect((await capabilities("draft")).status).toBe(403);

      const city = await db.models.City.findByPk(fixture.cityId);
      await city!.addUser(fixture.userId);
      expect((await capabilities("draft")).status).toBe(200);
      expect((await capabilities("review")).status).toBe(200);
      expect((await commitAccepted()).status).toBe(200);
      expect((await commitNotationKeys()).status).toBe(200);

      await city!.removeUser(fixture.userId);
      expect((await capabilities("draft")).status).toBe(403);
      expect((await capabilities("review")).status).toBe(403);
      expect((await commitAccepted()).status).toBe(403);
      expect((await commitNotationKeys()).status).toBe(403);
      const loadContext = await postLoadContext(
        makeRequest(
          "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context",
          { ...loadContextBody(), ...scope },
          headers,
        ),
        context,
      );
      const listNotationKeys = await postListNotationKeys(
        makeRequest(
          "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys",
          { ...listNotationKeysBody(), ...scope },
          headers,
        ),
        context,
      );
      expect(loadContext.status).toBe(403);
      expect(listNotationKeys.status).toBe(403);
      expect(mockBuildStationaryEnergyContext).not.toHaveBeenCalled();
      expect(mockListStationaryEnergyNotationKeyTargets).not.toHaveBeenCalled();
      expect(mockCommitAcceptedStationaryEnergyRows).toHaveBeenCalledTimes(1);
      expect(mockCommitStationaryEnergyNotationKeys).toHaveBeenCalledTimes(1);
    } finally {
      await cleanupTestData(fixture);
    }
  });

  it("applies subject-binding checks to Stationary Energy internal routes", async () => {
    const token = serviceToken(USER_ID);
    const loadMismatch = await postLoadContext(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context",
        loadContextBody(OTHER_USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const commitMismatch = await postCommitAccepted(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted",
        commitAcceptedBody(OTHER_USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const listNotationMismatch = await postListNotationKeys(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys",
        listNotationKeysBody(OTHER_USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const commitNotationMismatch = await postCommitNotationKeys(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys",
        commitNotationKeysBody(OTHER_USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );

    expect(loadMismatch.status).toBe(403);
    expect(commitMismatch.status).toBe(403);
    expect(listNotationMismatch.status).toBe(403);
    expect(commitNotationMismatch.status).toBe(403);

    const loadValid = await postLoadContext(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context",
        loadContextBody(USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const commitValid = await postCommitAccepted(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted",
        commitAcceptedBody(USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const listNotationValid = await postListNotationKeys(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys",
        listNotationKeysBody(USER_ID),
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );
    const notationCommitBody = commitNotationKeysBody(USER_ID);
    const commitNotationValid = await postCommitNotationKeys(
      makeRequest(
        "/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys",
        notationCommitBody,
        serviceHeaders(token),
      ),
      { params: Promise.resolve({}) },
    );

    await expectJsonStatus(loadValid, 200);
    const commitPayload = (await expectJsonStatus(commitValid, 200)) as {
      results: Array<{ status: string }>;
    };
    expect(commitPayload.results[0].status).toBe("committed");
    const listNotationPayload = (await expectJsonStatus(
      listNotationValid,
      200,
    )) as {
      targets: Array<{ target_id: string }>;
    };
    expect(listNotationPayload.targets[0].target_id).toBe(NOTATION_TARGET_ID);
    const commitNotationPayload = (await expectJsonStatus(
      commitNotationValid,
      200,
    )) as {
      results: Array<{ status: string }>;
    };
    expect(commitNotationPayload.results[0].status).toBe("committed");
    expect(mockListStationaryEnergyNotationKeyTargets).toHaveBeenCalledWith(
      expect.objectContaining({ cityId: CITY_ID }),
    );
    expect(mockCommitStationaryEnergyNotationKeys).toHaveBeenCalledWith({
      inventory: expect.objectContaining({ cityId: CITY_ID }),
      rows: notationCommitBody.rows as unknown[],
      userId: USER_ID,
    });
  });

  it("keeps every internal CA route that requires request users in the auth matrix", () => {
    const routesRoot = path.join(
      process.cwd(),
      "src/app/api/v1/internal/ca/capabilities",
    );
    const coveredRoutes = new Set([
      "allowed-capabilities",
      "ghgi/stationary-energy/commit-accepted",
      "ghgi/stationary-energy/commit-notation-keys",
      "ghgi/stationary-energy/list-notation-keys",
      "ghgi/stationary-energy/load-context",
      "native-inputs/discover",
      "native-inputs/read",
    ]);

    function collectRouteFiles(directory: string): string[] {
      return fs
        .readdirSync(directory, { withFileTypes: true })
        .flatMap((entry) => {
          const entryPath = path.join(directory, entry.name);
          if (entry.isDirectory()) {
            return collectRouteFiles(entryPath);
          }
          return entry.name === "route.ts" ? [entryPath] : [];
        });
    }

    const requestUserRoutes = collectRouteFiles(routesRoot)
      .filter((routeFile) =>
        fs.readFileSync(routeFile, "utf-8").includes("requireRequestUser"),
      )
      .map((routeFile) =>
        path
          .relative(routesRoot, path.dirname(routeFile))
          .replaceAll(path.sep, "/"),
      );

    for (const route of coveredRoutes) {
      expect(requestUserRoutes).toContain(route);
    }
    expect(
      requestUserRoutes.filter((route) => !coveredRoutes.has(route)),
    ).toEqual([]);
  });
});
