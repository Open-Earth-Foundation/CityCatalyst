import { db } from "@/models";
import { logger } from "@/services/logger";
import { CityResponse, ProjectWithCities } from "@/util/types";
import uniqBy from "lodash/uniqBy";

// Only the City fields copied into the response below; the full row also
// carries the boundary geometry.
const CITY_RESPONSE_ATTRIBUTES = [
  "cityId",
  "name",
  "country",
  "countryLocode",
  "region",
  "regionLocode",
  "locode",
];

export class ProjectService {
  /**
   * The ids of the projects fetchUserProjects would return, without loading
   * their cities and inventories. For callers that only need the count.
   */
  public static async fetchUserProjectIds(userId: string): Promise<string[]> {
    // One after another, like fetchUserProjects: one request holds one pooled
    // connection at a time.
    const projectAdmins = await db.models.ProjectAdmin.findAll({
      where: { userId },
      attributes: ["projectId"],
      include: [
        {
          model: db.models.Project,
          as: "project",
          attributes: ["projectId"],
          required: true,
        },
      ],
    });
    const organizationAdmins = await db.models.OrganizationAdmin.findAll({
      where: { userId },
      attributes: ["organizationId"],
    });
    const cityUsers = await db.models.CityUser.findAll({
      where: { userId },
      attributes: ["cityId"],
      include: [
        {
          model: db.models.City,
          as: "city",
          attributes: ["cityId", "projectId"],
          required: true,
          include: [
            {
              model: db.models.Project,
              as: "project",
              attributes: ["projectId"],
              required: true,
            },
          ],
        },
      ],
    });

    const organizationIds = organizationAdmins.map(
      (assoc) => assoc.organizationId,
    );
    const organizationProjects =
      organizationIds.length > 0
        ? await db.models.Project.findAll({
            where: { organizationId: organizationIds },
            attributes: ["projectId"],
          })
        : [];

    return Array.from(
      new Set([
        ...projectAdmins.map((assoc) => assoc.project.projectId),
        ...organizationProjects.map((project) => project.projectId),
        ...cityUsers.map((assoc) => assoc.city.project.projectId),
      ]),
    );
  }

  public static async fetchUserProjects(
    userId: string,
  ): Promise<ProjectWithCities[]> {
    // The three memberships are read in sequence, not in parallel, so one
    // request holds at most one pooled connection (the Sequelize pool is small).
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
              attributes: CITY_RESPONSE_ATTRIBUTES,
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
                    attributes: CITY_RESPONSE_ATTRIBUTES,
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
          attributes: CITY_RESPONSE_ATTRIBUTES,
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
