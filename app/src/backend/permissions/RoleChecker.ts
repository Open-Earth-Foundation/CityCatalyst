import { db } from "@/models";
import { QueryTypes } from "sequelize";
import { UserRole, type PermissionContext } from "./PermissionTypes";

interface RoleFacts {
  is_org_admin: boolean;
  is_project_admin: boolean;
  is_collaborator: boolean;
}

/**
 * Handles role checking and hierarchy logic
 */
export class RoleChecker {
  /**
   * Get user's role in organization with context awareness.
   *
   * The three membership checks run as one statement so a permission check
   * costs one round trip instead of up to three sequential ones. Precedence:
   * ORG_ADMIN, then PROJECT_ADMIN, then COLLABORATOR.
   */
  static async getUserRoleInOrganization(
    userId: string,
    organizationId: string,
    context: PermissionContext = {},
  ): Promise<UserRole> {
    // A project in the context narrows the project-admin check to that project.
    const projectAdminCheck = context.projectId
      ? `EXISTS (
          SELECT 1 FROM "ProjectAdmin"
          WHERE project_id = :projectId AND user_id = :userId
        )`
      : `EXISTS (
          SELECT 1 FROM "ProjectAdmin" pa
          JOIN "Project" p ON p.project_id = pa.project_id
          WHERE pa.user_id = :userId AND p.organization_id = :organizationId
        )`;

    // A city in the context narrows the collaborator check to that city.
    // Without one, the user is a collaborator if they belong to any city of
    // this organization. CityUser has no organization column, so the check
    // goes through the city's project to reach the organization.
    const collaboratorCheck = context.cityId
      ? `EXISTS (
          SELECT 1 FROM "CityUser"
          WHERE city_id = :cityId AND user_id = :userId
        )`
      : `EXISTS (
          SELECT 1 FROM "CityUser" cu
          JOIN "City" c ON c.city_id = cu.city_id
          JOIN "Project" p ON p.project_id = c.project_id
          WHERE cu.user_id = :userId AND p.organization_id = :organizationId
        )`;

    const [facts] = await db.sequelize!.query<RoleFacts>(
      `SELECT
        EXISTS (
          SELECT 1 FROM "OrganizationAdmin"
          WHERE organization_id = :organizationId AND user_id = :userId
        ) AS is_org_admin,
        ${projectAdminCheck} AS is_project_admin,
        ${collaboratorCheck} AS is_collaborator`,
      {
        replacements: {
          userId,
          organizationId,
          ...(context.projectId ? { projectId: context.projectId } : {}),
          ...(context.cityId ? { cityId: context.cityId } : {}),
        },
        type: QueryTypes.SELECT,
      },
    );

    if (facts?.is_org_admin) return UserRole.ORG_ADMIN;
    if (facts?.is_project_admin) return UserRole.PROJECT_ADMIN;
    if (facts?.is_collaborator) return UserRole.COLLABORATOR;
    return UserRole.NO_ACCESS;
  }
}
