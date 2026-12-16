import { db } from "@/models";
import {
  createPermissionError,
  PERMISSION_ERRORS,
} from "@/util/permission-errors";
import type { PermissionContext } from "./PermissionTypes";

export interface InventoryAccessFacts extends PermissionContext {
  isPublic: boolean;
}

export type InventoryFactsLoader = () => Promise<InventoryAccessFacts | null>;

/**
 * Handles organization context resolution from any resource context
 */
export class PermissionResolver {
  /** Resolve parents from the most specific resource, never from caller hints. */
  static async resolveContext(
    context: PermissionContext,
    loadInventoryFacts: InventoryFactsLoader,
  ): Promise<PermissionContext> {
    if (context.inventoryId) {
      const inventory = await loadInventoryFacts();
      return {
        inventoryId: context.inventoryId,
        cityId: inventory?.cityId,
        projectId: inventory?.projectId,
        organizationId: inventory?.organizationId,
      };
    }
    if (context.cityId) {
      const city = await db.models.City.findByPk(context.cityId, {
        attributes: ["projectId"],
        include: [
          {
            model: db.models.Project,
            as: "project",
            attributes: ["organizationId"],
          },
        ],
      });
      return {
        cityId: context.cityId,
        projectId: city?.projectId,
        organizationId: city?.project?.organizationId,
      };
    }
    if (context.projectId) {
      const project = await db.models.Project.findByPk(context.projectId, {
        attributes: ["organizationId"],
      });
      return {
        projectId: context.projectId,
        organizationId: project?.organizationId,
      };
    }
    return { organizationId: context.organizationId };
  }

  /**
   * Read an inventory's public flag and its organization in one query. The
   * public check and the organization lookup each used to load the inventory
   * (the latter with every City column, including the boundary geometry).
   */
  static async getInventoryFacts(
    inventoryId: string,
  ): Promise<InventoryAccessFacts | null> {
    const inventory = await db.models.Inventory.findByPk(inventoryId, {
      attributes: ["inventoryId", "isPublic"],
      include: [
        {
          model: db.models.City,
          as: "city",
          attributes: ["cityId", "projectId"],
          include: [
            {
              model: db.models.Project,
              as: "project",
              attributes: ["projectId", "organizationId"],
            },
          ],
        },
      ],
    });
    if (!inventory) return null;
    return {
      isPublic: !!inventory.isPublic,
      cityId: inventory.city?.cityId,
      projectId: inventory.city?.projectId,
      organizationId: inventory.city?.project?.organizationId,
    };
  }

  /**
   * Ensure organization is active
   */
  static async ensureOrganizationActive(organizationId: string): Promise<void> {
    const org = await db.models.Organization.findByPk(organizationId, {
      attributes: ["active", "name"],
    });

    if (!org) {
      throw createPermissionError(
        PERMISSION_ERRORS.ORGANIZATION_NOT_FOUND,
        404,
      );
    }

    if (!org.active) {
      throw createPermissionError(PERMISSION_ERRORS.ORGANIZATION_INACTIVE);
    }
  }
}
