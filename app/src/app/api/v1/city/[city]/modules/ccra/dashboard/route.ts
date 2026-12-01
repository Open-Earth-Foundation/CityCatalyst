/**
 * @swagger
 * /api/v1/city/{city}/modules/ccra/dashboard:
 *   get:
 *     tags:
 *       - city
 *       - modules
 *     operationId: getCityModulesCcraDashboard
 *     summary: Get Climate Change Risk Assessment (CCRA) dashboard data for a city inventory
 *     description: Retrieves Climate Change Risk Assessment dashboard data for a city inventory. The latest option requires signed-in access to the city.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: inventoryId
 *         required: true
 *         schema:
 *           oneOf:
 *             - type: string
 *               format: uuid
 *             - type: string
 *               enum: [latest]
 *         description: An inventory ID or latest for the city's newest inventory.
 *     responses:
 *       200:
 *         description: CCRA dashboard data, or null when the latest option finds no inventory.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   nullable: true
 *                   description: CCRA dashboard data
 *                 metadata:
 *                   type: object
 *                   properties:
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                     inventoryId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     year:
 *                       type: integer
 *                       nullable: true
 *                     moduleId:
 *                       type: string
 *       400:
 *         description: Inventory does not belong to city.
 *       401:
 *         description: Authentication required.
 *       403:
 *         description: City, inventory, or module access denied.
 *       404:
 *         description: City or inventory not found.
 */
import { PermissionService } from "@/backend/permissions/PermissionService";
import { ModuleDashboardService } from "@/backend/ModuleDashboardService";
import { apiHandler } from "@/util/api";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Modules } from "@/util/constants";
import createHttpError from "http-errors";
import { db } from "@/models";
import {
  dashboardInventoryOrder,
  loadDashboardCityScope,
} from "@/backend/DashboardCityService";

const paramsSchema = z.object({
  city: z.string().uuid("City ID must be a valid UUID"),
});

const querySchema = z.object({
  inventoryId: z.string().uuid("Inventory ID must be a valid UUID"),
});

export const GET = apiHandler(async (req: Request, context) => {
  const { city: cityId } = paramsSchema.parse(context.params);
  const { session } = context;

  const searchParams = new URL(req.url).searchParams;
  const requestedInventoryId = searchParams.get("inventoryId");
  const inventoryId =
    requestedInventoryId === "latest"
      ? requestedInventoryId
      : querySchema.parse({ inventoryId: requestedInventoryId }).inventoryId;

  const city =
    inventoryId === "latest"
      ? await loadDashboardCityScope(cityId, session)
      : null;

  if (!city) {
    // Keep explicit inventory access and its public-inventory behavior.
    await PermissionService.canAccessInventory(session, inventoryId, {
      includeResource: false,
    });
  }

  const inventory = city
    ? await db.models.Inventory.findOne({
        where: { cityId },
        order: dashboardInventoryOrder,
      })
    : await db.models.Inventory.findByPk(inventoryId, {
        include: [
          {
            model: db.models.City,
            as: "city",
            attributes: ["cityId", "projectId", "locode"],
          },
        ],
      });

  if (!inventory) {
    if (city) {
      return NextResponse.json({
        data: null,
        metadata: {
          cityId,
          inventoryId: null,
          year: null,
          moduleId: Modules.CCRA.id,
        },
      });
    }
    throw new createHttpError.NotFound("Inventory not found");
  }

  // Verify the inventory belongs to the requested city
  if (inventory.cityId !== cityId) {
    throw new createHttpError.BadRequest(
      "Inventory does not belong to the specified city",
    );
  }

  // Get CCRA dashboard data for the specific inventory
  const ccraData = await ModuleDashboardService.getCCRADashboardData(
    cityId,
    inventory,
    undefined,
    city ?? inventory.city,
  );

  return NextResponse.json({
    data: ccraData,
    metadata: {
      cityId,
      inventoryId: city ? inventory.inventoryId : inventoryId,
      year: inventory.year,
      moduleId: Modules.CCRA.id,
    },
  });
});
