import { db } from "@/models";
import { logger } from "@/services/logger";
import { CityResponse, ProjectWithCities } from "@/util/types";
import { QueryTypes } from "sequelize";
import uniqBy from "lodash/uniqBy";

export class ProjectService {
  public static async fetchRoutingProjects(userId: string) {
    // Keep the detailed listing's access-path precedence for the fallback organization.
    return db.sequelize!.query<
      Pick<ProjectWithCities, "projectId" | "organizationId">
    >(
      `SELECT p.project_id AS "projectId", p.organization_id AS "organizationId"
       FROM "Project" p
       JOIN (
         SELECT project_id, 1 AS priority FROM "ProjectAdmin" WHERE user_id = :userId
         UNION ALL
         SELECT p.project_id, 2 FROM "OrganizationAdmin" oa
         JOIN "Project" p ON p.organization_id = oa.organization_id WHERE oa.user_id = :userId
         UNION ALL
         SELECT c.project_id, 3 FROM "CityUser" cu
         JOIN "City" c ON c.city_id = cu.city_id WHERE cu.user_id = :userId
       ) membership ON membership.project_id = p.project_id
       GROUP BY p.project_id, p.organization_id
       ORDER BY MIN(membership.priority), p.project_id`,
      { replacements: { userId }, type: QueryTypes.SELECT },
    );
  }

  public static async fetchUserProjects(
    userId: string,
  ): Promise<ProjectWithCities[]> {
    const projectAdminAssociations = await db.models.ProjectAdmin.findAll({
      where: {
        userId: userId,
      },
      include: [
        {
          model: db.models.Project,
          as: "project",
          include: [
            {
              model: db.models.City,
              as: "cities",
              include: [
                {
                  model: db.models.Inventory,
                  as: "inventories",
                },
              ],
            },
          ],
        },
      ],
    });

    const organizationAdminAssociations =
      await db.models.OrganizationAdmin.findAll({
        where: {
          userId: userId,
        },
        include: [
          {
            model: db.models.Organization,
            as: "organization",
            include: [
              {
                model: db.models.Project,
                as: "projects",
                include: [
                  {
                    model: db.models.City,
                    as: "cities",
                    include: [
                      {
                        model: db.models.Inventory,
                        as: "inventories",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });

    const cityUserAssociations = await db.models.CityUser.findAll({
      where: {
        userId: userId,
      },
      include: [
        {
          model: db.models.City,
          as: "city",
          include: [
            {
              model: db.models.Project,
              as: "project",
            },
            {
              model: db.models.Inventory,
              as: "inventories",
            },
          ],
        },
      ],
    });

    const dataList: ProjectWithCities[] = [
      ...projectAdminAssociations
        .filter((assoc) => {
          if (!assoc.project) {
            logger.warn(
              `ProjectAdmin's project not found for project id: ${assoc.projectId}`,
            );
          }
          return !!assoc.project;
        })
        .map((assoc) => ({
          projectId: assoc.project.projectId,
          name: assoc.project.name,
          organizationId: assoc.project.organizationId,
          description: assoc.project.description,
          cityCountLimit: assoc.project.cityCountLimit,
          cities: assoc.project.cities.map((city) => ({
            name: city.name as string,
            cityId: city.cityId as string,
            inventories:
              city.inventories as unknown as CityResponse["inventories"],
            country: city.country as string,
            countryLocode: city.countryLocode as string,
            region: city.region as string,
            regionLocode: city.regionLocode as string,
            locode: city.locode as string,
          })),
        })),
      ...organizationAdminAssociations.flatMap((assoc) =>
        assoc.organization?.projects.map((project) => ({
          projectId: project.projectId,
          name: project.name,
          organizationId: assoc.organization.organizationId,
          description: project.description,
          cityCountLimit: project.cityCountLimit,
          cities: project.cities.map((city) => ({
            name: city.name as string,
            cityId: city.cityId as string,
            inventories:
              city.inventories as unknown as CityResponse["inventories"],
            country: city.country as string,
            countryLocode: city.countryLocode as string,
            region: city.region as string,
            regionLocode: city.regionLocode as string,
            locode: city.locode as string,
          })),
        })),
      ),
    ];

    //   city user has access to only the cities
    const cityUserDataList: Record<string, ProjectWithCities> =
      cityUserAssociations
        .filter((assoc) => {
          if (!assoc.city?.project) {
            logger.warn(
              `CityUser's city project not found for city id: ${assoc.cityId}`,
            );
          }
          return !!assoc.city?.project;
        })
        .reduce((acc: Record<string, ProjectWithCities>, cityUserAsocc) => {
          const projectId = cityUserAsocc.city?.project?.projectId;
          const project = cityUserAsocc.city?.project;
          const existingProject = acc[projectId];
          const city = {
            name: cityUserAsocc.city.name as string,
            cityId: cityUserAsocc.city.cityId as string,
            inventories: cityUserAsocc.city
              .inventories as unknown as CityResponse["inventories"],
            country: cityUserAsocc.city.country as string,
            countryLocode: cityUserAsocc.city.countryLocode as string,
            region: cityUserAsocc.city.region as string,
            regionLocode: cityUserAsocc.city.regionLocode as string,
            locode: cityUserAsocc.city.locode as string,
          };
          if (!existingProject) {
            acc[projectId] = {
              projectId: project.projectId,
              name: project.name,
              organizationId: project.organizationId,
              description: project.description,
              cityCountLimit: project.cityCountLimit,
              cities: [city],
            };
          } else {
            existingProject.cities.push(city);
          }
          return acc;
        }, {});

    const projectList = dataList.concat(Object.values(cityUserDataList));

    // Remove duplicates based on projectId
    return uniqBy(projectList, "projectId");
  }
}
