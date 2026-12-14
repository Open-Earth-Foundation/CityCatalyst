import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import createHttpError from "http-errors";
import { NextRequest } from "next/server";

import type { AppSession } from "@/lib/auth";
import {
  isCrvaManagerAction,
  resolveCrvaUpstream,
} from "@/backend/crva/route-table";
import { Roles, UserRole } from "@/util/types";

const canAccessCity = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const issueClimateAdvisorUserToken =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
const hasServerFeatureFlag = jest.fn();
const validatePAT = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const hasFeatureFlag = jest.fn();

jest.unstable_mockModule("@/backend/permissions/PermissionService", () => ({
  PermissionService: { canAccessCity },
}));
// apiHandler validates a client Authorization header before the route runs;
// a personal access token is the way to let one through without a database.
jest.unstable_mockModule("@/lib/auth/access-token-validator", () => ({
  isPATToken: (token: string) => token.startsWith("cc_pat_"),
  validatePAT,
}));
jest.unstable_mockModule("@/backend/climate-advisor-token", () => ({
  issueClimateAdvisorUserToken,
}));
jest.unstable_mockModule("@/modules/shared/feature-flags", () => ({
  FeatureFlags: { CRVA_SERVICE: "CRVA_SERVICE" },
  hasFeatureFlag,
  hasServerFeatureFlag,
}));

// Loaded after the mocks: @/lib/auth and ./helpers load "@/modules/shared",
// which would link the real feature-flags module before the mock above.
const { Auth } = await import("@/lib/auth");
const { db } = await import("@/models");
const { logger } = await import("@/modules/shared");
const { expectStatusCode, setupTests } = await import("../helpers");

let route: typeof import("@/app/api/v1/city/[city]/crva/[...path]/route");

const cityId = "22222222-2222-4222-8222-222222222222";
const base = `http://localhost:3000/api/v1/city/${cityId}/crva`;
// Admin skips the frozen-organization lookup, which needs a database.
const session: AppSession = {
  user: { id: "11111111-1111-4111-8111-111111111111", role: Roles.Admin },
  expires: "1h",
};

function call(
  method: keyof typeof route,
  path: string[],
  init: {
    search?: string;
    headers?: Record<string, string>;
    body?: BodyInit;
    city?: string;
  } = {},
) {
  const city = init.city ?? cityId;
  const url = `http://localhost:3000/api/v1/city/${city}/crva/${path.join("/")}${init.search ?? ""}`;
  const req = new NextRequest(url, {
    method,
    headers: init.headers,
    body: init.body,
  });
  return route[method](req, {
    params: Promise.resolve({ city, path } as unknown as Record<
      string,
      string
    >),
  });
}

const fetchMock = jest.fn<typeof fetch>();
const originalFetch = global.fetch;
const originalDbInitialized = db.initialized;
const originalCrvaUrl = process.env.CRVA_API_URL;
const originalForwardScenario = process.env.CRVA_FORWARD_MOCK_SCENARIO;

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function upstreamJson(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeAll(async () => {
  route = await import("@/app/api/v1/city/[city]/crva/[...path]/route");
});

afterAll(() => {
  global.fetch = originalFetch;
  db.initialized = originalDbInitialized;
  restoreEnv("CRVA_API_URL", originalCrvaUrl);
  restoreEnv("CRVA_FORWARD_MOCK_SCENARIO", originalForwardScenario);
});

describe("resolveCrvaUpstream", () => {
  beforeEach(() => {
    delete process.env.CRVA_API_URL;
  });

  it("resolves owners by path", () => {
    const owner = (path: string[]) => resolveCrvaUpstream(path)?.owner ?? null;
    expect(owner(["crva", "x", "documents"])).toBe("core-documents");
    expect(owner(["documents", "d1"])).toBe("core-documents");
    expect(owner(["extraction-runs", "r1", "result"])).toBe("pdf-extractor");
    expect(owner(["crva", "taxonomy"])).toBe("crva-service");
    expect(owner(["terms", "map"])).toBe("crva-service");
    expect(owner(["health"])).toBeNull();
    expect(owner(["mock", "reset"])).toBeNull();
  });

  it("uses CRVA_API_URL with a localhost default", () => {
    expect(resolveCrvaUpstream(["crva"])?.baseUrl).toBe(
      "http://localhost:8082",
    );
    process.env.CRVA_API_URL = "http://crva.test";
    expect(resolveCrvaUpstream(["crva"])?.baseUrl).toBe("http://crva.test");
  });
});

describe("isCrvaManagerAction", () => {
  it.each([
    ["DELETE", ["crva", "c1"], true],
    ["POST", ["crva", "c1", "ready-to-report"], true],
    ["POST", ["crva"], false],
    ["GET", ["crva", "c1"], false],
    ["PATCH", ["crva", "c1"], false],
    ["POST", ["crva", "c1", "generate"], false],
    ["DELETE", ["crva", "c1", "documents"], false],
    ["DELETE", ["documents", "d1"], false],
    ["POST", ["crva", "c1", "ready-to-report", "x"], false],
  ])("%s %j is a manager action: %s", (method, path, expected) => {
    expect(isCrvaManagerAction(method, path)).toBe(expected);
  });
});

describe("CRVA proxy route", () => {
  beforeEach(() => {
    setupTests();
    db.initialized = true;
    delete process.env.CRVA_API_URL;
    delete process.env.CRVA_FORWARD_MOCK_SCENARIO;
    hasServerFeatureFlag.mockReturnValue(true);
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    validatePAT.mockReset().mockResolvedValue({ session });
    canAccessCity
      .mockReset()
      .mockResolvedValue({ hasAccess: true, userRole: UserRole.COLLABORATOR });
    issueClimateAdvisorUserToken.mockReset().mockResolvedValue({
      access_token: "issued-token",
      expires_in: 3600,
      token_type: "Bearer",
    });
    fetchMock.mockReset().mockResolvedValue(upstreamJson(200, { ok: true }));
    global.fetch = fetchMock;
  });

  it("forwards GET with bearer and city header", async () => {
    const response = await call("GET", ["crva", "taxonomy"], {
      search: "?x=1",
    });

    await expectStatusCode(response, 200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(issueClimateAdvisorUserToken).toHaveBeenCalledWith({
      userId: session.user.id,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8082/crva/taxonomy?x=1");
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer issued-token",
      "X-City-Id": cityId,
    });
  });

  it("passes multipart through unchanged", async () => {
    const form = new FormData();
    form.append(
      "file",
      new Blob(["%PDF-1.4 fake bytes"], { type: "application/pdf" }),
      "doc.pdf",
    );
    const request = new NextRequest(`${base}/crva/r1/documents`, {
      method: "POST",
      body: form,
    });
    const sentType = request.headers.get("content-type");
    const sentBytes = new Uint8Array(await request.clone().arrayBuffer());
    expect(sentType).toMatch(/^multipart\/form-data; boundary=/);

    const response = await route.POST(request, {
      params: Promise.resolve({
        city: cityId,
        path: ["crva", "r1", "documents"],
      } as unknown as Record<string, string>),
    });

    await expectStatusCode(response, 200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8082/crva/r1/documents");
    expect(init?.headers).toMatchObject({ "content-type": sentType });
    expect((init as { duplex?: string }).duplex).toBe("half");
    const received = new Uint8Array(
      await new Response(init?.body as ReadableStream).arrayBuffer(),
    );
    expect(Buffer.from(received).equals(Buffer.from(sentBytes))).toBe(true);
  });

  it("overrides cityId on POST crva", async () => {
    await call("POST", ["crva"], {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cityId: "someone-elses-city", name: "A" }),
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8082/crva");
    expect(JSON.parse(init?.body as string)).toEqual({ cityId, name: "A" });
  });

  it("sends application/json upstream after rewriting the POST crva body", async () => {
    await call("POST", ["crva"], {
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ cityId: "someone-elses-city", name: "A" }),
    });

    const [, init] = fetchMock.mock.calls[0];
    expect((init?.headers as Record<string, string>)["content-type"]).toBe(
      "application/json",
    );
  });

  it("forwards only the allow-listed headers", async () => {
    process.env.CRVA_FORWARD_MOCK_SCENARIO = "1";
    await call("GET", ["crva", "taxonomy"], {
      headers: {
        cookie: "session=secret",
        authorization: "Bearer cc_pat_client-token",
        "x-mock-scenario": "slow",
        "content-type": "application/json",
      },
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(init?.headers).toEqual({
      Authorization: "Bearer issued-token",
      "X-City-Id": cityId,
      "content-type": "application/json",
      "X-Mock-Scenario": "slow",
    });
  });

  it("returns 404 when CRVA_SERVICE is off", async () => {
    hasServerFeatureFlag.mockReturnValue(false);
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(issueClimateAdvisorUserToken).not.toHaveBeenCalled();
  });

  it("returns 401 without a session", async () => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 403 when city access is denied", async () => {
    canAccessCity.mockRejectedValue(new createHttpError.Forbidden("denied"));
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(issueClimateAdvisorUserToken).not.toHaveBeenCalled();
  });

  it("returns 404 for paths no service owns", async () => {
    const response = await call("GET", ["mock", "reset"]);
    await expectStatusCode(response, 404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [[".."]],
    [["crva", ".."]],
    [["."]],
    [["%2e%2e"]],
    [["crva", "%2E%2E", "x"]],
    [["http:"]],
    [["a%2Fb"]],
    [["a%5Cb"]],
    [["%E0%A4%A"]],
  ])("returns 400 for traversal segments %j", async (path) => {
    const response = await call("GET", path);
    await expectStatusCode(response, 400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(issueClimateAdvisorUserToken).not.toHaveBeenCalled();
  });

  it("re-encodes segments in the upstream URL", async () => {
    await call("GET", ["crva", "a%20b"]);
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8082/crva/a%20b");
  });

  it("returns 502 and logs when upstream is down", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => {});
    const error = new TypeError("fetch failed");
    fetchMock.mockRejectedValue(error);
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 502);
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "CRVA service unavailable" },
    });
    expect(warn).toHaveBeenCalledWith(
      {
        err: error,
        owner: "crva-service",
        baseUrl: "http://localhost:8082",
        timedOut: false,
      },
      "CRVA upstream request failed",
    );
    warn.mockRestore();
  });

  it("returns 504 and logs on upstream timeout", async () => {
    const warn = jest.spyOn(logger, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValue(
      new DOMException("The operation timed out", "TimeoutError"),
    );
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 504);
    await expect(response.json()).resolves.toMatchObject({
      error: { message: "CRVA service timed out" },
    });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ timedOut: true, owner: "crva-service" }),
      "CRVA upstream request failed",
    );
    warn.mockRestore();
  });

  it("passes upstream 409 and 422 through", async () => {
    fetchMock.mockResolvedValueOnce(upstreamJson(409, { detail: "conflict" }));
    const conflict = await call("GET", ["crva", "x"]);
    await expectStatusCode(conflict, 409);
    await expect(conflict.json()).resolves.toEqual({ detail: "conflict" });

    fetchMock.mockResolvedValueOnce(upstreamJson(422, { detail: "bad" }));
    const invalid = await call("GET", ["crva", "x"]);
    await expectStatusCode(invalid, 422);
    await expect(invalid.json()).resolves.toEqual({ detail: "bad" });
  });

  it("returns a null body for 204", async () => {
    canAccessCity.mockResolvedValue({
      hasAccess: true,
      userRole: UserRole.PROJECT_ADMIN,
    });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await call("DELETE", ["crva", "x"]);
    await expectStatusCode(response, 204);
    expect(response.body).toBeNull();
  });

  it("forwards X-Mock-Scenario when CRVA_FORWARD_MOCK_SCENARIO=1", async () => {
    process.env.CRVA_FORWARD_MOCK_SCENARIO = "1";
    await call("GET", ["crva", "taxonomy"], {
      headers: { "X-Mock-Scenario": "failed" },
    });
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "X-Mock-Scenario": "failed",
    });
  });

  it("drops X-Mock-Scenario when CRVA_FORWARD_MOCK_SCENARIO is unset", async () => {
    await call("GET", ["crva", "taxonomy"], {
      headers: { "X-Mock-Scenario": "failed" },
    });
    expect(fetchMock.mock.calls[0][1]?.headers).not.toHaveProperty(
      "X-Mock-Scenario",
    );
  });

  it("returns 400 for a city id that is not a UUID", async () => {
    const response = await call("GET", ["crva", "taxonomy"], {
      city: "not-a-uuid",
    });
    await expectStatusCode(response, 400);
    expect(canAccessCity).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lowercases the city id before the access check and upstream", async () => {
    await call("GET", ["crva", "taxonomy"], { city: cityId.toUpperCase() });
    expect(canAccessCity.mock.calls[0][1]).toBe(cityId);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "X-City-Id": cityId,
    });
  });

  describe("City Manager actions", () => {
    const asRole = (userRole: UserRole) =>
      canAccessCity.mockResolvedValue({ hasAccess: true, userRole });

    it("returns 403 when a collaborator deletes a CRVA", async () => {
      asRole(UserRole.COLLABORATOR);
      const response = await call("DELETE", ["crva", "c1"]);
      await expectStatusCode(response, 403);
      await expect(response.json()).resolves.toMatchObject({
        error: { message: "Only a city manager can do this" },
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(issueClimateAdvisorUserToken).not.toHaveBeenCalled();
    });

    it("returns 403 when a collaborator marks Ready to Report", async () => {
      asRole(UserRole.COLLABORATOR);
      const response = await call("POST", ["crva", "c1", "ready-to-report"]);
      await expectStatusCode(response, 403);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([UserRole.PROJECT_ADMIN, UserRole.ORG_ADMIN])(
      "forwards a delete by %s",
      async (role) => {
        asRole(role);
        fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
        const response = await call("DELETE", ["crva", "c1"]);
        await expectStatusCode(response, 204);
        expect(fetchMock.mock.calls[0][0]).toBe(
          "http://localhost:8082/crva/c1",
        );
      },
    );

    it("forwards Ready to Report by a project admin", async () => {
      asRole(UserRole.PROJECT_ADMIN);
      await call("POST", ["crva", "c1", "ready-to-report"]);
      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://localhost:8082/crva/c1/ready-to-report",
      );
    });

    it("forwards create by a collaborator", async () => {
      asRole(UserRole.COLLABORATOR);
      const response = await call("POST", ["crva"], {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "A", mode: "clima", aiConsent: true }),
      });
      await expectStatusCode(response, 200);
      expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8082/crva");
    });
  });

  it("lets token issuer HttpErrors propagate", async () => {
    issueClimateAdvisorUserToken.mockRejectedValue(
      createHttpError(503, "no token", { expose: true }),
    );
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
