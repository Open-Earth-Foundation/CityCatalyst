import { hasPlatformRole } from "@/components/ClientRootLayout/access-gate";

type LandingProject = { organizationId?: string | null };

/**
 * Where "/" sends a signed-in user once their projects are known. Multi-project
 * users go to the project list of the organization active in the sidebar org
 * switcher (falling back to the first project's), everyone else to the cities
 * home.
 */
export function getClientLandingPath(
  lng: string,
  projects: LandingProject[],
  activeOrganizationId: string | undefined,
): string {
  if (projects.length > 1) {
    const organizationId =
      activeOrganizationId ??
      projects.find((project) => project.organizationId)?.organizationId;
    if (organizationId) {
      return `/${lng}/organization/${organizationId}/project`;
    }
  }
  return `/${lng}/cities/`;
}

/**
 * The same decision made on the server, before any HTML is sent, or null when
 * only the client page can make it:
 * - multi-project users: the active organization lives in localStorage;
 * - users without a platform role (or without a user row): the root access
 *   gate may show NoAccess on "/" for them, which a redirect would bypass.
 */
export function getServerLandingPath(
  lng: string,
  {
    userRole,
    projectCount,
  }: { userRole: string | null | undefined; projectCount: number },
): string | null {
  if (!hasPlatformRole(userRole)) return null;
  if (projectCount > 1) return null;
  return getClientLandingPath(lng, [], undefined);
}
