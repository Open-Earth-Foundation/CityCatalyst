import { fetchBaseQuery } from "@/modules/shared/canonical-base-query";
import { describe, expect, it } from "@jest/globals";
import { withTrailingSlash } from "@/util/trailing-slash";

describe("withTrailingSlash", () => {
  it("adds the slash Next.js would otherwise redirect to", () => {
    expect(withTrailingSlash("user")).toBe("user/");
    expect(withTrailingSlash("/city/abc/dashboard")).toBe(
      "/city/abc/dashboard/",
    );
  });

  it("puts the slash before the query string or fragment", () => {
    expect(withTrailingSlash("city/abc/dashboard?lng=en")).toBe(
      "city/abc/dashboard/?lng=en",
    );
    expect(withTrailingSlash("user/permissions?cityId=1#top")).toBe(
      "user/permissions/?cityId=1#top",
    );
  });

  it("leaves a path that already ends in a slash alone", () => {
    expect(withTrailingSlash("client/")).toBe("client/");
    expect(withTrailingSlash("city/abc/dashboard/?lng=en")).toBe(
      "city/abc/dashboard/?lng=en",
    );
  });

  it("leaves file paths, absolute URLs and empty paths alone", () => {
    expect(withTrailingSlash("files/report.csv")).toBe("files/report.csv");
    expect(withTrailingSlash("https://example.org/api/city")).toBe(
      "https://example.org/api/city",
    );
    expect(withTrailingSlash("//example.org/api/city")).toBe(
      "//example.org/api/city",
    );
    expect(withTrailingSlash("")).toBe("");
    expect(withTrailingSlash("?lng=en")).toBe("?lng=en");
  });

  it("keeps a dot in an earlier segment from counting as a file extension", () => {
    expect(withTrailingSlash("city/v1.2/boundary")).toBe("city/v1.2/boundary/");
  });
});

it("passes canonical paths and request options to the configured fetch function", async () => {
  const requests: Request[] = [];
  const query = fetchBaseQuery({
    baseUrl: "https://example.test/api/v1/",
    credentials: "include",
    fetchFn: async (input) => {
      requests.push(new Request(input));
      return Response.json({ ok: true });
    },
  });
  const api = {
    signal: new AbortController().signal,
    abort: () => {},
    dispatch: () => {
      throw new Error("Unexpected dispatch");
    },
    getState: () => ({}),
    extra: undefined,
    endpoint: "test",
    type: "query" as const,
  };
  await query("user?lang=en", api, {});
  await query(
    { url: "city/abc", method: "POST", body: { name: "Test" } },
    api,
    {},
  );
  expect(requests.map((request) => request.url)).toEqual([
    "https://example.test/api/v1/user/?lang=en",
    "https://example.test/api/v1/city/abc/",
  ]);
  expect(requests[1].credentials).toBe("include");
  expect(requests[1].method).toBe("POST");
  expect(await requests[1].json()).toEqual({ name: "Test" });
});
