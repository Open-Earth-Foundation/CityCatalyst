import { db } from "@/models";
import type { AppSession } from "@/lib/auth";
import type { CityAttributes } from "@/models/City";
import {
  Roles,
  type CityDashboardResponse,
  type OrganizationWithThemeResponse,
} from "@/util/types";
import createHttpError from "http-errors";
import { QueryTypes, type Order } from "sequelize";

export const dashboardInventoryOrder: Order = [
  ["year", "DESC"],
  ["inventoryId", "ASC"],
];

type DashboardCityScope = Pick<
  CityAttributes,
  "cityId" | "locode" | "projectId"
> & {
  projectOrganizationId: string | null;
};

type DashboardCityRow = CityAttributes &
  DashboardCityScope & {
    last_updated: Date | null;
    joinedProjectId: string | null;
    projectName: string | null;
    organizationId: string | null;
    organizationName: string | null;
    organizationLogo: string | null;
    organizationActive: boolean;
    organizationEmail: string | null;
    organizationCreated: Date | null;
    organizationUpdated: Date | null;
    themeId: string | null;
    themeKey: string | null;
  };

async function loadScopedCity<T extends DashboardCityScope>(
  cityId: string,
  session: AppSession | null,
  includeOverview: boolean,
): Promise<T> {
  if (!session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  const overviewColumns = includeOverview
    ? `c.name, c.shape, c.country, c.region,
       c.country_locode AS "countryLocode", c.region_locode AS "regionLocode",
       c.area, c.created, c.last_updated, p.project_id AS "joinedProjectId",
       p.name AS "projectName", o.organization_id AS "organizationId",
       o.name AS "organizationName", o.logo_url AS "organizationLogo",
       o.active AS "organizationActive", o.contact_email AS "organizationEmail",
       o.created AS "organizationCreated", o.last_updated AS "organizationUpdated",
       t.theme_id AS "themeId", t.theme_key AS "themeKey",`
    : "";
  const overviewJoins = includeOverview
    ? `LEFT JOIN "Organization" o ON o.organization_id = p.organization_id
       LEFT JOIN "Theme" t ON t.theme_id = o.theme_id`
    : "";
  // Read only the requested city and evaluate scoped roles without loading member records.
  const [row] = await db.sequelize!.query<T & { canRead: boolean }>(
    `SELECT
       c.city_id AS "cityId", c.locode, c.project_id AS "projectId",
       p.organization_id AS "projectOrganizationId",
       ${overviewColumns}

       ($isAdmin::boolean OR EXISTS (
         SELECT 1 FROM "CityUser" cu
         WHERE cu.city_id = c.city_id AND cu.user_id = $userId
       ) OR EXISTS (
         SELECT 1 FROM "ProjectAdmin" pa
         WHERE pa.project_id = p.project_id AND pa.user_id = $userId
       ) OR EXISTS (
         SELECT 1 FROM "OrganizationAdmin" oa
         WHERE oa.organization_id = p.organization_id AND oa.user_id = $userId
       )) AS "canRead"
     FROM "City" c
     LEFT JOIN "Project" p ON p.project_id = c.project_id
     ${overviewJoins}
     WHERE c.city_id = $cityId`,
    {
      bind: {
        cityId,
        userId: session.user.id,
        isAdmin: session.user.role === Roles.Admin,
      },
      type: QueryTypes.SELECT,
    },
  );

  if (!row) {
    throw new createHttpError.NotFound("City not found");
  }
  if (!row.canRead) {
    throw new createHttpError.Forbidden(
      "User does not have access to this city",
    );
  }

  return row;
}

export function loadDashboardCityScope(
  cityId: string,
  session: AppSession | null,
) {
  return loadScopedCity<DashboardCityScope>(cityId, session, false);
}

export async function loadDashboardCity(
  cityId: string,
  session: AppSession | null,
) {
  const row = await loadScopedCity<DashboardCityRow>(cityId, session, true);
  const organization: OrganizationWithThemeResponse | null = row.organizationId
    ? {
        organizationId: row.organizationId,
        name: row.organizationName ?? "",
        logoUrl: row.organizationLogo ?? undefined,
        active: row.organizationActive,
        contactEmail: row.organizationEmail ?? "",
        created: row.organizationCreated?.toISOString() ?? "",
        last_updated: row.organizationUpdated?.toISOString() ?? "",
        theme: { themeId: row.themeId ?? "", themeKey: row.themeKey ?? "" },
      }
    : null;

  // Keep the city and its relations on the dashboard's existing field list.
  const city = {
    cityId: row.cityId,
    locode: row.locode,
    name: row.name,
    shape: row.shape,
    country: row.country,
    region: row.region,
    countryLocode: row.countryLocode,
    regionLocode: row.regionLocode,
    area: row.area,
    created: row.created,
    last_updated: row.last_updated,
    projectId: row.projectId,
    project: row.joinedProjectId
      ? {
          projectId: row.joinedProjectId,
          name: row.projectName,
          organizationId: row.projectOrganizationId,
          organization: organization
            ? {
                organizationId: organization.organizationId,
                name: organization.name,
                logoUrl: row.organizationLogo,
                active: organization.active,
                theme: row.themeId ? { themeKey: row.themeKey } : null,
              }
            : null,
        }
      : null,
  };

  return { city: city as CityDashboardResponse["city"], organization };
}
