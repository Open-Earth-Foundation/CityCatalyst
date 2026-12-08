/**
 * @swagger
 * /api/v1/inventory/{inventory}/results/emissions-forecast:
 *   get:
 *     tags:
 *       - inventory
 *       - results
 *     operationId: getInventoryResultsEmissionsForecast
 *     summary: Get emissions forecast for an inventory.
 *     description: Returns annual projections by sector and the growth rates used, when available. Requires read access to the inventory.
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Inventory ID for which to generate emissions forecast
 *     responses:
 *       200:
 *         description: Emissions forecast data wrapped in data object.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     forecast:
 *                       type: object
 *                       nullable: true
 *                       description: Map of years to sector reference numbers and projected CO2e values.
 *                       additionalProperties:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                     cluster:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         id:
 *                           type: integer
 *                         description:
 *                           type: object
 *                           additionalProperties:
 *                             type: string
 *                     growthRates:
 *                       type: object
 *                       nullable: true
 *                       additionalProperties:
 *                         type: object
 *                         additionalProperties:
 *                           type: number
 *       401:
 *         description: Unauthorized - user lacks access to the inventory.
 *       404:
 *         description: Inventory not found.
 */
import { PermissionService } from "@/backend/permissions/PermissionService";
import { apiHandler } from "@/util/api";
import { NextResponse } from "next/server";
import { getEmissionsForecasts } from "@/backend/ResultsService";
import { Inventory } from "@/models/Inventory";

export const GET = apiHandler(
  async (_req, { session, params: { inventory } }) => {
    // ensure inventory belongs to user (read-only access with resource)
    const { resource } = await PermissionService.canAccessInventory(
      session,
      inventory,
    );

    const inventoryData = resource as Inventory;

    const forecast = await getEmissionsForecasts(inventoryData);
    return NextResponse.json({
      data: forecast,
    });
  },
);
