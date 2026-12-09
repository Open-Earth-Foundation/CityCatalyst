/**
 * @swagger
 * /api/v1/city/{city}/enabledModuleIds:
 * /api/v1/city/{city}/  type: array
 * /api/v1/city/{city}/  description: Module IDs enabled for this city project.
 * /api/v1/city/{city}/  items:
 * /api/v1/city/{city}/    type: string
 * /api/v1/city/{city}/    format: uuid
 * /api/v1/city/{city}/years:
 *   get:
 *     tags:
 *       - city
 *     operationId: getCityYears
 *     summary: List inventory identifiers and years for a city.
 *     description: "Returns the basic city info plus a list of inventory IDs with years and last update timestamps. Requires a signed‑in user (future: public if inventory is public). Response is wrapped in data object."
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: City and years wrapped in data.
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
 *                       properties:
 *                         cityId:
 *                           type: string
 *                           format: uuid
 *                         name:
 *                           type: string
 *                         region:
 *                           type: string
 *                           nullable: true
 *                         country:
 *                           type: string
 *                           nullable: true
 *                         locode:
 *                           type: string
 *                           nullable: true
 *                     years:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           year:
 *                             type: integer
 *                           inventoryId:
 *                             type: string
 *                             format: uuid
 *                           lastUpdate:
 *                             type: string
 *                             format: date-time
 *       404:
 *         description: City not found.
 */
// fetch the years of the inventories attached to a city

import { apiHandler } from "@/util/api";
import { NextRequest, NextResponse } from "next/server";
import createHttpError from "http-errors";
import { ModuleService } from "@/backend/ModuleService";
import { db } from "@/models";
import UserService from "@/backend/UserService";

export const GET = apiHandler(
  async (_req: NextRequest, { params, session }) => {
    const city = await UserService.findUserCity(params.city, session, true, [
      {
        model: db.models.Inventory,
        as: "inventories",
        attributes: ["year", "inventoryId", "lastUpdated"],
        order: [["year", "ASC"]],
      },
    ]);

    if (!city) {
      throw new createHttpError.NotFound("City not found");
    }

    const grants = await ModuleService.getEnabledModuleIdsByProject(
      city.projectId ? [city.projectId] : [],
    );
    return NextResponse.json({
      data: {
        city: {
          name: city.name,
          locode: city.locode,
          area: city.area,
          country: city.country,
          countryLocode: city.countryLocode,
          region: city.region,
          regionLocode: city.regionLocode,
          cityId: city.cityId,
        },
        enabledModuleIds: grants.get(city.projectId ?? "") ?? [],
        years: city.inventories.map((inventory) => ({
          year: inventory.year,
          inventoryId: inventory.inventoryId,
          lastUpdate: inventory.lastUpdated,
        })),
      },
    });
  },
);
