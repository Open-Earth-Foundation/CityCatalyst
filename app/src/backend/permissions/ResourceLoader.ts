import { db } from "@/models";
import {
  createPermissionError,
  PERMISSION_ERRORS,
} from "@/util/permission-errors";
import type { PermissionContext } from "./PermissionTypes";
import { QueryTypes } from "sequelize";
import { Inventory } from "@/models/Inventory";
import { City } from "@/models/City";
import { Project } from "@/models/Project";
import { Organization } from "@/models/Organization";
import { sqlOmitFromTotal } from "@/util/GHGI/reported-totals";

/**
 * Handles loading resources based on permission context
 */
export class ResourceLoader {
  /**
   * Get resource based on context with appropriate includes
   */
  static async getResource(
    context: PermissionContext,
  ): Promise<Inventory | City | Project | Organization | null> {
    if (context.inventoryId) {
      return this.getInventoryWithFullContext(context.inventoryId);
    }

    if (context.cityId) {
      return this.getCityWithContext(context.cityId);
    }

    if (context.projectId) {
      return this.getProjectWithContext(context.projectId);
    }

    if (context.organizationId) {
      return this.getOrganization(context.organizationId);
    }

    return null;
  }

  /**
   * Load inventory with full hierarchy context
   */
  private static async getInventoryWithFullContext(
    inventoryId: string,
  ): Promise<Inventory> {
    const inventory = await db.models.Inventory.findByPk(inventoryId, {
      include: [
        {
          model: db.models.City,
          as: "city",
          include: [
            {
              model: db.models.Project,
              as: "project",
              include: [
                {
                  model: db.models.Organization,
                  as: "organization",
                },
              ],
            },
          ],
        },
      ],
    });

    if (!inventory) {
      throw createPermissionError(PERMISSION_ERRORS.RESOURCE_NOT_FOUND, 404);
    }

    const rawQuery = `
    SELECT SUM(co2eq)
    FROM "InventoryValue"
    WHERE inventory_id = :inventoryId
      AND ${sqlOmitFromTotal()}
  `;

    const [{ sum }] = (await db.sequelize!.query(rawQuery, {
      replacements: { inventoryId },
      type: QueryTypes.SELECT,
      raw: true,
    })) as unknown as { sum: number }[];

    inventory.totalEmissions = sum;
    return inventory;
  }

  /**
   * Load city with project and organization context
   */
  private static async getCityWithContext(cityId: string) {
    return db.models.City.findByPk(cityId, {
      include: [
        {
          model: db.models.Project,
          as: "project",
          include: [
            {
              model: db.models.Organization,
              as: "organization",
            },
          ],
        },
      ],
    });
  }

  /**
   * Load project with organization and cities
   */
  private static async getProjectWithContext(projectId: string) {
    return db.models.Project.findByPk(projectId, {
      include: [
        {
          model: db.models.Organization,
          as: "organization",
        },
        {
          model: db.models.City,
          as: "cities",
        },
      ],
    });
  }

  /**
   * Load organization
   */
  private static async getOrganization(organizationId: string) {
    return db.models.Organization.findByPk(organizationId);
  }
}
