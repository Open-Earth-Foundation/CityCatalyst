import { describe, expect, it, jest } from "@jest/globals";
import {
  canMountBeforeAccessCheck,
  hasPlatformRole,
  isAccessDenied,
} from "@/components/ClientRootLayout/access-gate";
import {
  addNextAuthTrailingSlash,
  installNextAuthTrailingSlashFetch,
} from "@/components/ClientRootLayout/nextauth-trailing-slash";
import { Roles } from "@/util/types";

const noFlags = {
  isProjectAdmin: false,
  isOrgOwner: false,
  isCollaborator: false,
};

describe("root access gate", () => {
  it("treats an unknown access status as allowed", () => {
    expect(isAccessDenied(undefined, undefined)).toBe(false);
    expect(isAccessDenied(null, null)).toBe(false);
  });

  it("allows any access flag or platform role", () => {
    expect(isAccessDenied({ ...noFlags, isProjectAdmin: true }, null)).toBe(
      false,
    );
    expect(isAccessDenied({ ...noFlags, isOrgOwner: true }, null)).toBe(false);
    expect(isAccessDenied({ ...noFlags, isCollaborator: true }, null)).toBe(
      false,
    );
    expect(isAccessDenied(noFlags, Roles.User)).toBe(false);
    expect(isAccessDenied(noFlags, Roles.Admin)).toBe(false);
  });

  it("denies a known status without flags or platform role", () => {
    expect(isAccessDenied(noFlags, null)).toBe(true);
    expect(isAccessDenied(noFlags, undefined)).toBe(true);
    expect(isAccessDenied(noFlags, "viewer")).toBe(true);
  });

  it("mounts the page early only for roles the gate always lets through", () => {
    expect(canMountBeforeAccessCheck(Roles.User)).toBe(true);
    expect(canMountBeforeAccessCheck(Roles.Admin)).toBe(true);
    expect(canMountBeforeAccessCheck(undefined)).toBe(false);
    expect(canMountBeforeAccessCheck(null)).toBe(false);
    expect(canMountBeforeAccessCheck("viewer")).toBe(false);
  });

  it("never lets a role mount early that the gate could deny", () => {
    for (const role of [Roles.User, Roles.Admin, "viewer", null, undefined]) {
      if (canMountBeforeAccessCheck(role)) {
        expect(hasPlatformRole(role)).toBe(true);
        expect(isAccessDenied(noFlags, role)).toBe(false);
      }
    }
  });
});

describe("next-auth trailing slash", () => {
  const origin = "https://app.example.org";

  it("adds the slash to slashless next-auth endpoints, keeping the query", () => {
    expect(addNextAuthTrailingSlash("/api/auth/session", origin)).toBe(
      "/api/auth/session/",
    );
    expect(addNextAuthTrailingSlash("/api/auth/csrf", origin)).toBe(
      "/api/auth/csrf/",
    );
    expect(
      addNextAuthTrailingSlash("/api/auth/callback/credentials", origin),
    ).toBe("/api/auth/callback/credentials/");
    expect(
      addNextAuthTrailingSlash(
        "/api/auth/signin/identity?prompt=login",
        origin,
      ),
    ).toBe("/api/auth/signin/identity/?prompt=login");
    expect(
      addNextAuthTrailingSlash(`${origin}/api/auth/providers`, origin),
    ).toBe(`${origin}/api/auth/providers/`);
  });

  it("leaves everything else alone", () => {
    expect(addNextAuthTrailingSlash("/api/auth/session/", origin)).toBeNull();
    expect(addNextAuthTrailingSlash("/api/v1/user", origin)).toBeNull();
    expect(addNextAuthTrailingSlash("/api/auth", origin)).toBeNull();
    expect(addNextAuthTrailingSlash("/api/auth/file.json", origin)).toBeNull();
    expect(
      addNextAuthTrailingSlash(
        "https://other.example.org/api/auth/session",
        origin,
      ),
    ).toBeNull();
  });

  it("rewrites only matching fetch calls, once", async () => {
    const calls: unknown[] = [];
    const fakeFetch = jest.fn(async (input: unknown) => {
      calls.push(input);
      return new Response("{}");
    });
    const target = {
      fetch: fakeFetch,
      location: { origin },
    } as unknown as Window;

    installNextAuthTrailingSlashFetch(target);
    installNextAuthTrailingSlashFetch(target);

    await target.fetch("/api/auth/session", { method: "GET" });
    await target.fetch("/api/v1/user/");
    const request = new Request(`${origin}/api/auth/session`);
    await target.fetch(request);

    expect(calls).toEqual(["/api/auth/session/", "/api/v1/user/", request]);
    expect(fakeFetch).toHaveBeenCalledTimes(3);
  });
});
