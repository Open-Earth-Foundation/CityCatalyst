import { db } from "@/models";
import { createPermissionError, PERMISSION_ERRORS } from "@/util/permission-errors";
import type { PermissionContext } from "./PermissionTypes";

export interface InventoryAccessFacts {
  isPublic: boolean;
  organizationId: string | null;
}

export type InventoryFactsLoader = () => Promise<InventoryAccessFacts | null>;

/**
 * Handles organization context resolution from any resource context
 */
export class PermissionResolver {
  
  /**
   * Resolve organization ID from any context
   *
   * `loadInventoryFacts` lets a caller that has already read the inventory's
   * public flag reuse that row instead of joining the inventory again.
   */
  static async resolveOrganizationId(
    context: PermissionContext,
    loadInventoryFacts?: InventoryFactsLoader,
  ): Promise<string | null> {
    if (context.organizationId) return context.organizationId;
    if (context.projectId) return this.getOrgFromProject(context.projectId);
    if (context.cityId) return this.getOrgFromCity(context.cityId);
    if (context.inventoryId) {
      const facts = await (loadInventoryFacts
        ? loadInventoryFacts()
        : this.getInventoryFacts(context.inventoryId));
      return facts?.organizationId ?? null;
    }
    return null;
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
      include: [{
        model: db.models.City,
        as: 'city',
        attributes: ['cityId', 'projectId'],
        include: [{
          model: db.models.Project,
          as: 'project',
          attributes: ['projectId', 'organizationId']
        }]
      }]
    });
    if (!inventory) return null;
    return {
      isPublic: !!inventory.isPublic,
      organizationId: inventory.city?.project?.organizationId || null,
    };
  }

  /**
   * Get organization ID from project ID
   */
  private static async getOrgFromProject(projectId: string): Promise<string | null> {
    const project = await db.models.Project.findByPk(projectId, {
      attributes: ['organizationId']
    });
    return project?.organizationId || null;
  }

  /**
   * Get organization ID from city ID
   */
  private static async getOrgFromCity(cityId: string): Promise<string | null> {
    const city = await db.models.City.findByPk(cityId, {
      attributes: ['projectId'],
      include: [{
        model: db.models.Project,
        as: 'project',
        attributes: ['organizationId']
      }]
    });
    return city?.project?.organizationId || null;
  }

  /**
   * Ensure organization is active
   */
  static async ensureOrganizationActive(organizationId: string): Promise<void> {
    const org = await db.models.Organization.findByPk(organizationId, {
      attributes: ['active', 'name']
    });
    
    if (!org) {
      throw createPermissionError(PERMISSION_ERRORS.ORGANIZATION_NOT_FOUND, 404);
    }
    
    if (!org.active) {
      throw createPermissionError(PERMISSION_ERRORS.ORGANIZATION_INACTIVE);
    }
  }
}