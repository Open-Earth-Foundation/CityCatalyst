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
import { resolveCrvaUpstream } from "@/backend/crva/route-table";
import { Roles } from "@/util/types";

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
  } = {},
) {
  const url = `${base}/${path.join("/")}${init.search ?? ""}`;
  const req = new NextRequest(url, {
    method,
    headers: init.headers,
    body: init.body,
  });
  return route[method](req, {
    params: Promise.resolve({ city: cityId, path } as unknown as Record<
      string,
      string
    >),
  });
}

const fetchMock = jest.fn<typeof fetch>();
const originalFetch = global.fetch;
const originalDbInitialized = db.initialized;
const originalCrvaUrl = process.env.CRVA_API_URL;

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
  if (originalCrvaUrl === undefined) delete process.env.CRVA_API_URL;
  else process.env.CRVA_API_URL = originalCrvaUrl;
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

describe("CRVA proxy route", () => {
  beforeEach(() => {
    setupTests();
    db.initialized = true;
    delete process.env.CRVA_API_URL;
    hasServerFeatureFlag.mockReturnValue(true);
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    validatePAT.mockReset().mockResolvedValue({ session });
    canAccessCity.mockReset().mockResolvedValue({ hasAccess: true });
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

  it("returns 502 when upstream is down", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 502);
  });

  it("returns 502 on upstream timeout", async () => {
    fetchMock.mockRejectedValue(
      new DOMException("The operation timed out", "TimeoutError"),
    );
    const response = await call("GET", ["crva", "taxonomy"]);
    await expectStatusCode(response, 502);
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
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await call("DELETE", ["crva", "x"]);
    await expectStatusCode(response, 204);
    expect(response.body).toBeNull();
  });

  it("forwards X-Mock-Scenario", async () => {
    await call("GET", ["crva", "taxonomy"], {
      headers: { "X-Mock-Scenario": "slow" },
    });
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      "X-Mock-Scenario": "slow",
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
