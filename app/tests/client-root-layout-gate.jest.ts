import { describe, expect, it } from "@jest/globals";
import {
  canMountBeforeAccessCheck,
  hasPlatformRole,
  isAccessDenied,
} from "@/components/ClientRootLayout/access-gate";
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
