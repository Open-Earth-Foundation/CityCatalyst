/**
 * Unit tests for the login page's callbackUrl handling (issue #3398).
 */
import { describe, expect, it } from "@jest/globals";
import { getLoginCallbackUrl } from "@/util/login-callback-url";

describe("getLoginCallbackUrl", () => {
  it("keeps a same-site path", () => {
    expect(getLoginCallbackUrl({ callbackUrl: "/en/cities/" })).toBe(
      "/en/cities/",
    );
  });

  it("decodes an encoded same-site path", () => {
    expect(getLoginCallbackUrl({ callbackUrl: "%2Fen%2Fcities%2F" })).toBe(
      "/en/cities/",
    );
  });

  it("falls back to the default instead of throwing on a malformed value", () => {
    expect(() => getLoginCallbackUrl({ callbackUrl: "%" })).not.toThrow();
    expect(getLoginCallbackUrl({ callbackUrl: "%" })).toBe("/");
    expect(getLoginCallbackUrl({ callbackUrl: "/en/%E0%A4%A" })).toBe("/");
  });

  it("leaves the destination empty for a malformed value when a token is present", () => {
    expect(getLoginCallbackUrl({ callbackUrl: "%", token: "abc" })).toBe("");
  });

  it("drops a destination on another site", () => {
    expect(getLoginCallbackUrl({ callbackUrl: "https://example.com/" })).toBe(
      "/",
    );
  });

  it("defaults to the root when no callbackUrl is given", () => {
    expect(getLoginCallbackUrl({})).toBe("/");
    expect(getLoginCallbackUrl({ token: "abc" })).toBe("");
  });
});
