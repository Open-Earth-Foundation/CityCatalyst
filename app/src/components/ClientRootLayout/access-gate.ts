import { Roles } from "@/util/types";

type AccessFlags = {
  isProjectAdmin?: boolean;
  isOrgOwner?: boolean;
  isCollaborator?: boolean;
};

/** Platform roles that pass the root access gate whatever the access status says. */
export function hasPlatformRole(role: string | null | undefined): boolean {
  // TODO: Drop Roles.User once we have a way to handle new user access on dev
  return role === Roles.Admin || role === Roles.User;
}

/**
 * True when the root layout must show NoAccess instead of the page. Undecided
 * (no access status yet, or its request failed) counts as allowed, as before.
 */
export function isAccessDenied(
  accessStatus: AccessFlags | null | undefined,
  userRole: string | null | undefined,
): boolean {
  if (!accessStatus) return false;
  return !(
    accessStatus.isProjectAdmin ||
    accessStatus.isOrgOwner ||
    accessStatus.isCollaborator ||
    hasPlatformRole(userRole)
  );
}

/**
 * The page may mount (hidden) before the access check returns only when the
 * signed session token already carries a role that passes the gate on its
 * own. Every other user keeps waiting for the check, so a page that would end
 * on NoAccess never runs its effects.
 */
export function canMountBeforeAccessCheck(
  sessionRole: string | null | undefined,
): boolean {
  return hasPlatformRole(sessionRole);
}
