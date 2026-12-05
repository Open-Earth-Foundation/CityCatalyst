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
