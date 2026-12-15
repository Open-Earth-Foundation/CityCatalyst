/**
 * @jest-environment jsdom
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  EARLY_DATA_GLOBAL,
  EARLY_DATA_MAX_AGE_MS,
  earlyDataPaths,
  earlyDataScript,
  fetchWithEarlyData,
  takeEarlyResponse,
  type EarlyDataStore,
} from "@/modules/shared/early-data";
import { Modules } from "@/util/constants";

const city = "5eed0000-0000-4000-8000-000000000004";
const inventory = "5eed0000-0000-4000-8000-000000202400";
const subSector = "abe4c7b0-242d-3ed2-a146-48885d6fb38d";
const ghgiModule = "077690c6-6fa3-44e1-84b7-6d758a6a4d88";
const hiapModule = "9ee0e1ea-94ea-4329-b156-28d10ecd0ff8";
const shell = [
  "/api/v1/user/",
  "/api/v1/user/access-status/",
  "/api/v1/modules/",
  "/api/v1/user/organizations/",
];

const win = window as unknown as Record<string, EarlyDataStore | undefined>;
const response = (body: string) => ({ body }) as unknown as Response;

describe("earlyDataPaths", () => {
  it.each([
    ["/en/auth/login/"],
    ["/en/public/cities/x/dashboard/"],
    ["/en/authorize/"],
    ["/docs/"],
    ["/"],
  ])("asks for nothing on %s", (pathname) => {
    expect(earlyDataPaths(pathname)).toEqual([]);
  });

  it("asks for the shell requests on any signed-in page", () => {
    expect(earlyDataPaths("/pt/cities/")).toEqual(shell);
    // The permissions endpoint needs a resource id, unavailable on this page.
    expect(earlyDataPaths("/en/settings/")).toEqual(shell);
  });

  it("adds the city requests on the city home", () => {
    expect(earlyDataPaths(`/en/cities/${city}/`)).toEqual([
      ...shell,
      `/api/v1/city/${city}/`,
      `/api/v1/city/${city}/population/`,
      `/api/v1/city/${city}/organization/`,
      `/api/v1/city/${city}/ghgi/`,
    ]);
  });

  it("adds module access on every GHGI inventory page and progress on a data step", () => {
    expect(
      earlyDataPaths(`/en/cities/${city}/GHGI/${inventory}/data/1/`),
    ).toEqual([
      ...shell,
      `/api/v1/city/${city}/modules/${ghgiModule}/access/`,
      `/api/v1/inventory/${inventory}/progress/`,
    ]);
  });

  it.each([
    ["manage-sectors/"],
    ["data/manage-sectors/"],
    ["data/review/"],
    ["data/"],
    ["cdp/"],
    ["preferences/activities/"],
  ])("does not ask for progress on %s, which does not read it", (rest) => {
    expect(
      earlyDataPaths(`/en/cities/${city}/GHGI/${inventory}/${rest}`),
    ).toEqual([...shell, `/api/v1/city/${city}/modules/${ghgiModule}/access/`]);
  });

  it("adds the inventory requests on the GHGI home", () => {
    expect(earlyDataPaths(`/en/cities/${city}/GHGI/${inventory}/`)).toEqual([
      ...shell,
      `/api/v1/city/${city}/modules/${ghgiModule}/access/`,
      `/api/v1/inventory/${inventory}/progress/`,
      `/api/v1/inventory/${inventory}/`,
      `/api/v1/city/${city}/`,
      `/api/v1/city/${city}/years/`,
      `/api/v1/inventory/${inventory}/organization/`,
      `/api/v1/user/permissions/?cityId=${city}`,
    ]);
  });

  it("adds the values and activities of a sub-sector page", () => {
    expect(
      earlyDataPaths(
        `/en/cities/${city}/GHGI/${inventory}/data/1/${subSector}/`,
      ),
    ).toEqual([
      ...shell,
      `/api/v1/city/${city}/modules/${ghgiModule}/access/`,
      `/api/v1/inventory/${inventory}/progress/`,
      `/api/v1/inventory/${inventory}/`,
      `/api/v1/inventory/${inventory}/value/subsector/${subSector}/`,
      `/api/v1/inventory/${inventory}/activity-value/?subSectorId=${subSector}`,
    ]);
  });

  it("adds the ranking status in the page language on the HIAP page", () => {
    expect(earlyDataPaths(`/pt/cities/${city}/HIAP/${inventory}/`)).toEqual([
      ...shell,
      `/api/v1/city/${city}/`,
      `/api/v1/inventory/${inventory}/`,
      `/api/v1/city/${city}/inventory/`,
      `/api/v1/city/${city}/modules/${hiapModule}/access/`,
      `/api/v1/inventory/${inventory}/hiap/status/?actionType=mitigation&lng=pt`,
    ]);
  });

  it("uses the module ids the app uses", () => {
    expect(ghgiModule).toBe(Modules.GHGI.id);
    expect(hiapModule).toBe(Modules.HIAP.id);
  });

  it("does not build API paths from segments that are not ids", () => {
    expect(earlyDataPaths("/en/cities/onboarding/setup/")).toEqual(shell);
    expect(earlyDataPaths(`/en/cities/${city}/GHGI/onboarding/`)).toEqual(
      shell,
    );
  });
});

describe("earlyDataScript", () => {
  afterEach(() => {
    jest.useRealTimers();
    delete win[EARLY_DATA_GLOBAL];
  });

  it("starts one credentialed request per path and keeps the promises", () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn((path: string) =>
      Promise.resolve(response(path)),
    );
    // Runs the script the way the browser does, with its own fetch and location.
    new Function("fetch", "location", "window", earlyDataScript())(
      fetchMock,
      { pathname: "/en/cities/" },
      window,
    );
    expect(fetchMock.mock.calls).toEqual(
      shell.map((path) => [path, { credentials: "include" }]),
    );
    expect(Object.keys(win[EARLY_DATA_GLOBAL]!.responses)).toEqual(shell);
    jest.advanceTimersByTime(EARLY_DATA_MAX_AGE_MS);
    expect(win[EARLY_DATA_GLOBAL]!.responses).toEqual({});
  });
});

describe("takeEarlyResponse and fetchWithEarlyData", () => {
  const realFetch = globalThis.fetch;
  let network: jest.Mock;

  beforeEach(() => {
    network = jest.fn(() => Promise.resolve(response("network")));
    globalThis.fetch = network as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete win[EARLY_DATA_GLOBAL];
  });

  const store = (
    paths: Record<string, Promise<Response>>,
    startedAt = Date.now(),
  ) => {
    win[EARLY_DATA_GLOBAL] = { startedAt, responses: { ...paths } };
  };

  it("hands a response out once, with or without the trailing slash", async () => {
    store({ "/api/v1/user/": Promise.resolve(response("early")) });
    expect(await fetchWithEarlyData("http://localhost/api/v1/user")).toEqual(
      response("early"),
    );
    expect(await fetchWithEarlyData("http://localhost/api/v1/user/")).toEqual(
      response("network"),
    );
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("matches a query string exactly", async () => {
    store({
      "/api/v1/user/permissions/?cityId=c1": Promise.resolve(response("early")),
    });
    expect(
      await fetchWithEarlyData(
        "http://localhost/api/v1/user/permissions?cityId=c2",
      ),
    ).toEqual(response("network"));
    expect(
      await fetchWithEarlyData(
        "http://localhost/api/v1/user/permissions?cityId=c1",
      ),
    ).toEqual(response("early"));
  });

  it("goes to the network for other URLs and queries", async () => {
    store({ "/api/v1/user/": Promise.resolve(response("early")) });
    await fetchWithEarlyData("https://example.org/api/v1/user/");
    await fetchWithEarlyData("http://localhost/api/v1/modules/");
    await fetchWithEarlyData("http://localhost/api/v1/user/?x=1");
    expect(network).toHaveBeenCalledTimes(3);
    expect(win[EARLY_DATA_GLOBAL]!.responses["/api/v1/user/"]).toBeDefined();
  });

  it("takes the URL and method from a Request, as RTK Query passes one", async () => {
    store({ "/api/v1/user/": Promise.resolve(response("early")) });
    const request = { url: "http://localhost/api/v1/user", method: "GET" };
    expect(await fetchWithEarlyData(request as unknown as Request)).toEqual(
      response("early"),
    );
    expect(network).not.toHaveBeenCalled();
  });

  it("uses no early response after the page has sent a write", async () => {
    store({
      "/api/v1/user/": Promise.resolve(response("early")),
      "/api/v1/modules/": Promise.resolve(response("early")),
    });
    await fetchWithEarlyData({
      url: "http://localhost/api/v1/inventory/i/notation-keys",
      method: "POST",
    } as unknown as Request);
    expect(await fetchWithEarlyData("http://localhost/api/v1/user/")).toEqual(
      response("network"),
    );
    expect(
      await fetchWithEarlyData("http://localhost/api/v1/modules/"),
    ).toEqual(response("network"));
  });

  it("ignores a response the page asks for too late", () => {
    const startedAt = 1_000_000;
    store({ "/api/v1/user/": Promise.resolve(response("early")) }, startedAt);
    expect(
      takeEarlyResponse(
        "http://localhost/api/v1/user/",
        startedAt + EARLY_DATA_MAX_AGE_MS + 1,
      ),
    ).toBeUndefined();
    // It is dropped either way, so it cannot be used later still.
    expect(win[EARLY_DATA_GLOBAL]!.responses["/api/v1/user/"]).toBeUndefined();
  });

  it("asks the network again when the early request failed", async () => {
    const failed = Promise.reject(new TypeError("Failed to fetch"));
    failed.catch(() => {});
    store({ "/api/v1/user/": failed });
    expect(await fetchWithEarlyData("http://localhost/api/v1/user/")).toEqual(
      response("network"),
    );
  });

  it("returns an early error response as it is", async () => {
    const denied = { status: 401, ok: false } as unknown as Response;
    store({ "/api/v1/user/": Promise.resolve(denied) });
    expect(await fetchWithEarlyData("http://localhost/api/v1/user/")).toBe(
      denied,
    );
    expect(network).not.toHaveBeenCalled();
  });

  it("works without an early store", async () => {
    expect(await fetchWithEarlyData("http://localhost/api/v1/user/")).toEqual(
      response("network"),
    );
  });
});
