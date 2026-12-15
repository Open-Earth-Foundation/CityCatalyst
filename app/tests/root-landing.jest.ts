import { describe, expect, it } from "@jest/globals";
import {
  getClientLandingPath,
  getServerLandingPath,
} from "@/app/[lng]/root-landing";
import { Roles } from "@/util/types";

describe("client landing path", () => {
  it("sends users with zero or one project to the cities home", () => {
    expect(getClientLandingPath("en", [], undefined)).toBe("/en/cities/");
    expect(
      getClientLandingPath("de", [{ organizationId: "org-1" }], "org-2"),
    ).toBe("/de/cities/");
  });

  it("sends multi-project users to the active organization's projects", () => {
    const projects = [{ organizationId: "org-1" }, { organizationId: "org-2" }];
    expect(getClientLandingPath("en", projects, "org-2")).toBe(
      "/en/organization/org-2/project",
    );
  });

  it("falls back to the first project with an organization", () => {
    const projects = [{ organizationId: null }, { organizationId: "org-3" }];
    expect(getClientLandingPath("en", projects, undefined)).toBe(
      "/en/organization/org-3/project",
    );
  });

  it("uses the cities home when no project has an organization", () => {
    const projects = [{ organizationId: null }, {}];
    expect(getClientLandingPath("en", projects, undefined)).toBe("/en/cities/");
  });
});

describe("server landing path", () => {
  it("redirects platform users with at most one project like the client does", () => {
    for (const userRole of [Roles.User, Roles.Admin]) {
      for (const projectCount of [0, 1]) {
        const expected = getClientLandingPath(
          "pt",
          Array.from({ length: projectCount }, () => ({
            organizationId: "org-1",
          })),
          "org-9",
        );
        expect(getServerLandingPath("pt", { userRole, projectCount })).toBe(
          expected,
        );
      }
    }
  });

  it("leaves multi-project users to the client, which knows the active org", () => {
    expect(
      getServerLandingPath("en", { userRole: Roles.User, projectCount: 2 }),
    ).toBeNull();
  });

  it("leaves users the access gate may deny to the client", () => {
    expect(
      getServerLandingPath("en", { userRole: null, projectCount: 0 }),
    ).toBeNull();
    expect(
      getServerLandingPath("en", { userRole: undefined, projectCount: 1 }),
    ).toBeNull();
    expect(
      getServerLandingPath("en", { userRole: "viewer", projectCount: 1 }),
    ).toBeNull();
  });
});
