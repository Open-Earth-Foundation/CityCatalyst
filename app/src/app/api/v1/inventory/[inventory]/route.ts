/**
 * @swagger
 * /api/v1/inventory/{inventory}:
 *   get:
 *     operationId: getInventory
 *     summary: Get inventory details by ID
 *     description: Returns inventory details including total emissions for the specified inventory ID. If 'default' is provided, returns the user's default inventory.
 *     tags:
 *       - inventory
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *         description: Inventory UUID or 'default'
 *     responses:
 *       200:
 *         description: Inventory details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     inventoryId:
 *                       type: string
 *                       format: uuid
 *                     inventoryName:
 *                       type: string
 *                       nullable: true
 *                     year:
 *                       type: integer
 *                       nullable: true
 *                     totalEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     totalCountryEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     isPublic:
 *                       type: boolean
 *                       nullable: true
 *                     publishedAt:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *                     inventoryType:
 *                       type: string
 *                       enum: [gpc_basic, gpc_basic_plus]
 *                       nullable: true
 *                     globalWarmingPotentialType:
 *                       type: string
 *                       enum: [ar6, ar5]
 *                       nullable: true
 *                     gwp:
 *                       type: object
 *                       nullable: true
 *                       description: GWP100 factors (from the GasToCO2Eq table) for the inventory's globalWarmingPotentialType.
 *                       properties:
 *                         version:
 *                           type: string
 *                           enum: [ar6, ar5]
 *                         ch4:
 *                           type: number
 *                           nullable: true
 *                         n2o:
 *                           type: number
 *                           nullable: true
 *                     lastUpdated:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *       400:
 *         description: Invalid inventory ID
 *       404:
 *         description: Inventory not found
 */
import { NextResponse } from "next/server";

import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";
import UserService from "@/backend/UserService";
import { upsertInventoryRequest } from "@/util/validation";
import { validate } from "uuid";
import { InventoryService } from "@/backend/InventoryService";
import { PermissionService } from "@/backend/permissions/PermissionService";
import { Inventory } from "@/models/Inventory";
import { withdrawGHGICatalogForInventory } from "@/backend/GHGINativeInputCatalogService";
import { withdrawHIAPCatalogForInventory } from "@/backend/hiap/HiapNativeInputCatalogService";
import { withdrawMEEDCatalogForInventory } from "@/backend/meed/MeedNativeInputCatalogService";
import WebhookService from "@/backend/webhooks/WebhookService";
import CalculationService from "@/backend/CalculationService";

function hasIsPublicProperty(
  inventory:
    | {
        inventoryName: string;
        year: number;
        totalEmissions?: number;
        totalCountryEmissions?: number;
      }
    | { isPublic?: boolean },
): inventory is { isPublic: boolean } {
  return (inventory as { isPublic: boolean }).isPublic !== undefined;
}

export const GET = apiHandler(async (req, { session, params }) => {
  let inventoryId = params.inventory;

  if (inventoryId === 'null') {
    throw new createHttpError.BadRequest("'null' is an invalid inventory id");
  }

  if ("default" === inventoryId) {
    // TODO: Add getUserDefaultInventory method to PermissionService
    inventoryId = await UserService.findUserDefaultInventory(session);
    if (!inventoryId) {
      throw new createHttpError.NotFound("user has no default inventory");
    }
  }

  if (!validate(inventoryId)) {
    throw new createHttpError.BadRequest(
      `'${inventoryId}' is not a valid inventory id (uuid)`,
    );
  }

  // Use PermissionService for access check only
  await PermissionService.canAccessInventory(session, inventoryId);

  const inventory = await InventoryService.getInventoryWithTotalEmissions(
    inventoryId,
    session,
  );

  const gwpVersion = CalculationService.resolveGwpVersion(
    inventory.globalWarmingPotentialType,
  );
  const gasToCO2Eqs = await CalculationService.loadGasToCO2Eqs(gwpVersion);
  const gwp = {
    version: gwpVersion,
    ch4: gasToCO2Eqs.find((entry) => entry.gas === "CH4")?.co2eqPerKg ?? null,
    n2o: gasToCO2Eqs.find((entry) => entry.gas === "N2O")?.co2eqPerKg ?? null,
  };

  return NextResponse.json({ data: { ...inventory.toJSON(), gwp } });
});

/**
 * @swagger
 * /api/v1/inventory/{inventory}:
 *   delete:
 *     operationId: deleteInventory
 *     summary: Delete an inventory by ID
 *     description: Deletes the specified inventory. Only users with ORG_ADMIN permission can delete inventories.
 *     tags:
 *       - inventory
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *         description: Inventory UUID
 *     responses:
 *       200:
 *         description: Inventory deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     inventoryId:
 *                       type: string
 *                       format: uuid
 *                     inventoryName:
 *                       type: string
 *                       nullable: true
 *                     year:
 *                       type: integer
 *                       nullable: true
 *                     totalEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     totalCountryEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     isPublic:
 *                       type: boolean
 *                       nullable: true
 *                     publishedAt:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *                     inventoryType:
 *                       type: string
 *                       enum: [gpc_basic, gpc_basic_plus]
 *                       nullable: true
 *                     globalWarmingPotentialType:
 *                       type: string
 *                       enum: [ar6, ar5]
 *                       nullable: true
 *                     lastUpdated:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *                 deleted:
 *                   type: boolean
 *       403:
 *         description: Forbidden - insufficient permissions
 *       404:
 *         description: Inventory not found
 */
export const DELETE = apiHandler(async (_req, { params, session }) => {
  // Use PermissionService for delete permission (ORG_ADMIN only)
  const { resource } = await PermissionService.canDeleteInventory(
    session,
    params.inventory,
  );

  const inventory = resource as Inventory;

  await withdrawGHGICatalogForInventory(inventory.inventoryId);
  await withdrawHIAPCatalogForInventory(inventory.inventoryId);
  await withdrawMEEDCatalogForInventory(inventory.inventoryId);
  await inventory.destroy();
  return NextResponse.json({ data: inventory, deleted: true });
});

/**
 * @swagger
 * /api/v1/inventory/{inventory}:
 *   patch:
 *     operationId: patchInventory
 *     summary: Update inventory details
 *     description: Updates the specified inventory. Only users with edit permission can update inventories.
 *     tags:
 *       - inventory
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *         description: Inventory UUID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             oneOf:
 *               - type: object
 *                 required:
 *                   - inventoryName
 *                   - year
 *                   - inventoryType
 *                   - globalWarmingPotentialType
 *                 properties:
 *                   inventoryName:
 *                     type: string
 *                     minLength: 1
 *                   year:
 *                     type: integer
 *                     minimum: 2000
 *                   totalEmissions:
 *                     type: integer
 *                   totalCountryEmissions:
 *                     type: integer
 *                   inventoryType:
 *                     type: string
 *                     enum: [gpc_basic, gpc_basic_plus]
 *                   globalWarmingPotentialType:
 *                     type: string
 *                     enum: [ar6, ar5]
 *               - type: object
 *                 properties:
 *                   isPublic:
 *                     type: boolean
 *     responses:
 *       200:
 *         description: Inventory updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     inventoryId:
 *                       type: string
 *                       format: uuid
 *                     inventoryName:
 *                       type: string
 *                       nullable: true
 *                     year:
 *                       type: integer
 *                       nullable: true
 *                     totalEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     totalCountryEmissions:
 *                       type: integer
 *                       format: int64
 *                       nullable: true
 *                     isPublic:
 *                       type: boolean
 *                       nullable: true
 *                     publishedAt:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *                     inventoryType:
 *                       type: string
 *                       enum: [gpc_basic, gpc_basic_plus]
 *                       nullable: true
 *                     globalWarmingPotentialType:
 *                       type: string
 *                       enum: [ar6, ar5]
 *                       nullable: true
 *                     lastUpdated:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *       400:
 *         description: Invalid request body
 *       401:
 *         description: Unauthorized - sign-in required, also for public inventories
 *       403:
 *         description: Forbidden - insufficient permissions
 *       404:
 *         description: Inventory not found
 */
export const PATCH = apiHandler(async (req, context) => {
  const { params, session } = context;
  const body = upsertInventoryRequest.parse(await req.json());
  // Use PermissionService for edit permission
  const { resource } = await PermissionService.canEditInventory(
    session,
    params.inventory,
  );

  const inventory = resource as Inventory;
  const wasPublic = Boolean(inventory.isPublic);
  const previousGwp = inventory.globalWarmingPotentialType;

  let updatedInventory = inventory;

  if (hasIsPublicProperty(body)) {
    const publishBody: { isPublic: boolean; publishedAt?: Date | null } = {
      ...body,
    };
    if (publishBody.isPublic && !inventory.isPublic) {
      publishBody.publishedAt = new Date();
    } else if (!publishBody.isPublic) {
      publishBody.publishedAt = null;
    }
    await inventory.update(publishBody);
  }
  updatedInventory = await inventory.update(body);

  // Recompute stored CO2e when the inventory GWP version changes.
  if (
    "globalWarmingPotentialType" in body &&
    body.globalWarmingPotentialType != null &&
    body.globalWarmingPotentialType !== previousGwp
  ) {
    await CalculationService.recalculateInventoryCO2eq(
      updatedInventory.inventoryId,
    );
  }

  if (hasIsPublicProperty(body) && body.isPublic && !wasPublic) {
    await WebhookService.emitForCity(
      updatedInventory.cityId,
      "inventory.published",
      {
        inventoryId: updatedInventory.inventoryId,
        cityId: updatedInventory.cityId,
        year: updatedInventory.year,
        publishedAt: (
          updatedInventory.publishedAt ?? new Date()
        ).toISOString(),
      },
    );
  }

  return NextResponse.json({ data: updatedInventory });
});
