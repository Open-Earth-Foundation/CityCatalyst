import UserService from "@/backend/UserService";
import { PermissionService } from "@/backend/permissions/PermissionService";
import createHttpError from "http-errors";
import { City } from "@/models/City";
import { apiHandler } from "@/util/api";
import { createCityRequest } from "@/util/validation";
import { NextResponse } from "next/server";
import { Inventory } from "@/models/Inventory";
import { User } from "@/models/User";
import { db } from "@/models";
import { QueryTypes } from "sequelize";
import { logger } from "@/services/logger";
import { DEFAULT_PROJECT_ID } from "@/util/constants";
import { withdrawGHGICatalogForCity } from "@/backend/GHGINativeInputCatalogService";
import { withdrawHIAPCatalogForCity } from "@/backend/hiap/HiapNativeInputCatalogService";
import { withdrawMEEDCatalogForInventory } from "@/backend/meed/MeedNativeInputCatalogService";
/**
 * @swagger
 * /api/v1/city/{city}:
 *   get:
 *     tags:
 *       - city
 *     operationId: getCity
 *     summary: Get a single city by ID for the current user.
 *     description: Retrieves detailed information about a single city including its ID, name, region, country, location code (locode), population data, and boundary information. Requires authentication and access to the city. Returns the city data wrapped in a data object.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: City wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                     name:
 *                       type: string
 *                     region:
 *                       type: string
 *                       nullable: true
 *                     country:
 *                       type: string
 *                       nullable: true
 *                     locode:
 *                       type: string
 *                       nullable: true
 *                     population:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           year:
 *                             type: number
 *                           population:
 *                             type: number
 *                     boundaries:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           boundaryId:
 *                             type: string
 *                             format: uuid
 *                           name:
 *                             type: string
 */

export const GET = apiHandler(async (_req, { params, session }) => {
  const city = await UserService.findUserCity(params.city, session, true);
  return NextResponse.json({ data: city });
});

/**
 * @swagger
 * /api/v1/city/{city}:
 *   delete:
 *     tags:
 *       - city
 *     operationId: deleteCity
 *     summary: Delete a city by ID for the current user.
 *     description: Deletes a city and all associated data. If the deleted city was the user's default city, the system automatically selects another city from the user's accessible cities as the new default. Requires authentication as an admin of the city's organization (or a system admin); city collaborators and project admins cannot delete cities. Returns the deleted city data with a deleted flag.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Deleted city wrapped in data and deleted flag.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                 deleted:
 *                   type: boolean
 *             examples:
 *               example:
 *                 value:
 *                   data: { cityId: "..." }
 *                   deleted: true
 *       403:
 *         description: Forbidden - only organization admins can delete cities
 *       404:
 *         description: City not found
 */
export const DELETE = apiHandler(async (_req, { params, session }) => {
  // Deleting a city is limited to org admins (and system admins), like
  // deleting an inventory. City membership alone is not enough.
  const { resource } = await PermissionService.canDeleteCity(
    session,
    params.city,
  );
  if (!resource) {
    throw new createHttpError.NotFound("City not found");
  }
  const city = resource as City;
  const userId = session!.user.id;
  const currentDefaultInventory = await User.findOne({
    attributes: [],
    where: {
      userId,
    },
    include: [
      {
        model: Inventory,
        as: "defaultInventory",
        attributes: ["cityId"],
      },
    ],
  });

  const currentDefaultCityId =
    currentDefaultInventory?.defaultInventory?.cityId;
  if (currentDefaultCityId === params.city) {
    const rawQuery = `
        SELECT i.inventory_id, i.city_id
        FROM "CityUser" cu
                 JOIN "City" c ON c.city_id = cu.city_id
                 JOIN "Inventory" i ON i.city_id = c.city_id
        WHERE cu.user_id = :userId
          AND cu.city_id != :cityId
        LIMIT 1;
    `;
    const nextDefaultInventory: { inventory_id: string; city_id: string }[] =
      await db.sequelize!.query(rawQuery, {
        replacements: { userId, cityId: currentDefaultCityId },
        type: QueryTypes.SELECT,
      });

    if (nextDefaultInventory.length > 0) {
      const nextDefault = nextDefaultInventory[0];
      const inventoryId = nextDefault.inventory_id ?? null;
      const cityId = nextDefault.city_id ?? null;
      await User.update(
        { defaultInventoryId: inventoryId, defaultCityId: cityId },
        { where: { userId } },
      );
    } else {
      await User.update(
        { defaultInventoryId: null, defaultCityId: null },
        { where: { userId } },
      );
    }
  }
  await withdrawGHGICatalogForCity(params.city);
  await withdrawHIAPCatalogForCity(params.city);
  const cityInventories = await Inventory.findAll({
    where: { cityId: params.city },
    attributes: ["inventoryId"],
  });
  for (const inventory of cityInventories) {
    await withdrawMEEDCatalogForInventory(inventory.inventoryId);
  }
  await city.destroy();
  return NextResponse.json({ data: city, deleted: true });
});

/**
 * @swagger
 * /api/v1/city/{city}:
 *   patch:
 *     tags:
 *       - city
 *     operationId: patchCity
 *     summary: Update city fields by ID.
 *     description: Updates city information including location code (locode), name, geographic shape, area, and associated project. If no project ID is provided, defaults to the default project. Requires authentication and access to the city. Returns the updated city data wrapped in a data object.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               locode:
 *                 type: string
 *               name:
 *                 type: string
 *               shape:
 *                 type: object
 *                 nullable: true
 *               area:
 *                 type: integer
 *                 nullable: true
 *               projectId:
 *                 type: string
 *                 format: uuid
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Updated city wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                     name:
 *                       type: string
 *                     region:
 *                       type: string
 *                       nullable: true
 *                     country:
 *                       type: string
 *                       nullable: true
 *                     locode:
 *                       type: string
 *                       nullable: true
 *                     population:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           year:
 *                             type: number
 *                           population:
 *                             type: number
 *                     boundaries:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           boundaryId:
 *                             type: string
 *                             format: uuid
 *                           name:
 *                             type: string
 */
export const PATCH = apiHandler(async (req, { params, session }) => {
  const body = createCityRequest.parse(await req.json());
  const projectId = body.projectId;
  if (!projectId) {
    logger.info("Project ID is not provided, defaulting to Default Project");
    body.projectId = DEFAULT_PROJECT_ID;
  }
  let city = await UserService.findUserCity(params.city, session);
  city = await city.update(body);
  return NextResponse.json({ data: city });
});
