import { apiHandler } from "@/util/api";
import { NextResponse } from "next/server";
import { ModuleDashboardService } from "@/backend/ModuleDashboardService";
import { PermissionService } from "@/backend/permissions/PermissionService";
import PopulationService from "@/backend/PopulationService";
import {
  dashboardInventoryOrder,
  loadDashboardCity,
} from "@/backend/DashboardCityService";
import { db } from "@/models";
import type {
  CityDashboardResponse,
  GHGInventorySummary,
  HIAPSummary,
  CCRASummary,
} from "@/util/types";
import type { Inventory } from "@/models/Inventory";
import { logger } from "@/services/logger";
import { QueryTypes } from "sequelize";
import { sqlOmitFromTotal } from "@/util/GHGI/reported-totals";

/**
 * @swagger
 * /api/v1/city/{city}/dashboard:
 *   get:
 *     operationId: getCityDashboard
 *     tags:
 *       - city
 *       - dashboard
 *     summary: Get consolidated dashboard data for a city
 *     description: Returns all dashboard data in a single response including city info, inventories, population, organization, and widget data (GHGI, HIAP, CCRA). Requires authentication and user access to the city.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: City ID
 *       - in: query
 *         name: lng
 *         required: false
 *         schema:
 *           type: string
 *         description: Language code for localized content, defaults to en
 *       - in: query
 *         name: deferCcra
 *         required: false
 *         schema:
 *           type: boolean
 *         description: Leave the CCRA widget null so a client can fetch it separately.
 *     responses:
 *       200:
 *         description: Consolidated dashboard data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     city:
 *                       type: object
 *                     inventories:
 *                       type: array
 *                       items:
 *                         type: object
 *                     population:
 *                       type: object
 *                       nullable: true
 *                     organization:
 *                       type: object
 *                       nullable: true
 *                     widgets:
 *                       type: object
 *                       properties:
 *                         ghgi:
 *                           type: object
 *                           nullable: true
 *                         hiap:
 *                           type: object
 *                           nullable: true
 *                         ccra:
 *                           type: object
 *                           nullable: true
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - user does not have access to this city
 *       404:
 *         description: City not found
 */

export const GET = apiHandler(async (req, { params, session }) => {
  const cityId = params.city;
  const searchParams = new URL(req.url).searchParams;
  const lng = searchParams.get("lng") || "en";
  const deferCcra = searchParams.get("deferCcra") === "true";

  const { city, organization } = await loadDashboardCity(cityId, session);
  const [inventories, populationData] = await Promise.all([
    db.models.Inventory.findAll({
      where: { cityId },
      order: dashboardInventoryOrder,
    }),
    PopulationService.getMostRecentPopulationDataForCity(cityId),
  ]);

  const latestInventory = inventories[0] as Inventory | undefined;
  const inventoryId = latestInventory?.inventoryId;

  // Fetch widget data in parallel when the city has an inventory.
  const widgetPromises = inventoryId
    ? [
        // GHGI dashboard data
        ModuleDashboardService.getGHGIDashboardData(
          cityId,
          latestInventory,
          city,
        ).catch((err) => {
          // Log error but don't fail the entire request
          logger.error({ error: err }, "Error fetching GHGI dashboard");
          return null;
        }),
        // HIAP dashboard data
        ModuleDashboardService.getHIAPDashboardData(
          cityId,
          latestInventory,
          lng,
          city,
        ).catch((err) => {
          logger.error({ error: err }, "Error fetching HIAP dashboard");
          return null;
        }),
        // CCRA dashboard data
        deferCcra
          ? Promise.resolve(null)
          : PermissionService.checkAccess(
              session,
              {
                inventoryId,
                cityId,
                projectId: city.projectId ?? undefined,
                organizationId: city.project?.organizationId ?? undefined,
              },
              {
                includeResource: false,
                allowPublicRead: latestInventory.isPublic === true,
              },
            )
              .then(() =>
                ModuleDashboardService.getCCRADashboardData(
                  cityId,
                  latestInventory,
                  undefined,
                  city,
                ),
              )
              .catch((err) => {
                logger.error({ error: err }, "Error fetching CCRA dashboard");
                return null;
              }),
      ]
    : [Promise.resolve(null), Promise.resolve(null), Promise.resolve(null)];

  const [[ghgiData, hiapData, ccraData], totalEmissionsByInventory] =
    await Promise.all([
      Promise.all(widgetPromises),
      getInventoryTotals(inventories),
    ]);

  const response: CityDashboardResponse = {
    city,
    inventories: inventories.map((inv) => ({
      ...inv.toJSON(),
      totalEmissions:
        totalEmissionsByInventory[inv.inventoryId] ??
        inv.totalEmissions ??
        undefined,
    })),
    population:
      populationData &&
      populationData.year !== null &&
      populationData.year !== undefined &&
      populationData.population !== null &&
      populationData.population !== undefined
        ? {
            cityId: populationData.cityId,
            year: populationData.year as number,
            population: populationData.population as number,
          }
        : null,
    organization: latestInventory ? organization : null,
    widgets: {
      ghgi: ghgiData as GHGInventorySummary | null,
      hiap: hiapData as HIAPSummary | null,
      ccra: ccraData as CCRASummary | null,
    },
  };

  return NextResponse.json({ data: response });
});

async function getInventoryTotals(inventories: Inventory[]) {
  // Compute totalEmissions for all inventories from InventoryValue.co2eq sums
  const totalEmissionsByInventory: Record<string, number | null> = {};
  if (inventories.length > 0) {
    const inventoryIds = inventories.map((inv) => inv.inventoryId);
    const emissionRows = (await db.sequelize!.query(
      `SELECT inventory_id,
        CASE WHEN COUNT(*) > 0 THEN COALESCE(SUM(co2eq), 0) ELSE NULL END AS sum
       FROM "InventoryValue"
       WHERE inventory_id IN (:inventoryIds)
         AND ${sqlOmitFromTotal()}
       GROUP BY inventory_id`,
      {
        replacements: { inventoryIds },
        type: QueryTypes.SELECT,
        raw: true,
      },
    )) as { inventory_id: string; sum: number | null }[];

    for (const row of emissionRows) {
      totalEmissionsByInventory[row.inventory_id] = row.sum;
    }
  }
  return totalEmissionsByInventory;
}
