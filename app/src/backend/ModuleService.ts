import { Op } from "sequelize";
import { db } from "@/models";
import { ModuleAccessService } from "./ModuleAccessService";
import type { Module, ModuleAttributes } from "@/models/Module";
import type { ProjectModules } from "@/models/ProjectModules";

type ProjectModulesWithModule = ProjectModules & { module: Module };

export class ModuleService {
  /** Read the active module IDs for a user's city projects in one query. */
  public static async getEnabledModuleIdsByProject(projectIds: string[]) {
    const idsByProject = new Map<string, string[]>();
    if (!projectIds.length) return idsByProject;
    const grants = await db.models.ProjectModules.findAll({
      attributes: ["projectId", "moduleId"],
      where: {
        projectId: [...new Set(projectIds)],
        [Op.or]: [
          { expiresOn: { [Op.is]: null } },
          { expiresOn: { [Op.gte]: new Date() } },
        ],
      },
      raw: true,
    });
    for (const { projectId, moduleId } of grants) {
      const ids = idsByProject.get(projectId) ?? [];
      ids.push(moduleId);
      idsByProject.set(projectId, ids);
    }
    return idsByProject;
  }

  public static async getEnabledProjectModules(
    projectId: string,
  ): Promise<ModuleAttributes[]> {
    const projectModules = (await db.models.ProjectModules.findAll({
      where: { projectId: projectId },
      include: [{ model: db.models.Module, as: "module" }],
    })) as ProjectModulesWithModule[];

    // Filter out expired modules using the same logic as ModuleAccessService
    const enabledModules = [];
    for (const pm of projectModules) {
      const expiresOn = pm.expiresOn || null;
      const isExpired = expiresOn && new Date() > new Date(expiresOn);

      if (!isExpired) {
        enabledModules.push(pm.module);
      }
    }

    return enabledModules;
  }

  public static async hasModuleAccess(
    projectId: string,
    moduleId: string,
  ): Promise<boolean> {
    return ModuleAccessService.hasModuleAccess(projectId, moduleId);
  }

  public static async getAllModules(): Promise<ModuleAttributes[]> {
    return db.models.Module.findAll();
  }

  /**
   * Get enabled modules for a city (via project)
   */
  public static async getEnabledCityModules(
    cityId: string,
  ): Promise<ModuleAttributes[]> {
    // Get city with project
    const city = await db.models.City.findByPk(cityId, {
      include: [{ model: db.models.Project, as: "project" }],
    });

    if (!city) {
      throw new Error(`City ${cityId} not found`);
    }

    return this.getEnabledProjectModules(city.project.projectId);
  }
}
