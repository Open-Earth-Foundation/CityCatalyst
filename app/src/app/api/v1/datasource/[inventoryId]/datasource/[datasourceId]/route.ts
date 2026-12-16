import { db } from "@/models";
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";
import { NextResponse } from "next/server";
import { PermissionService } from "@/backend/permissions/PermissionService";

import { City } from "@/models/City";
import DataSourceService from "@/backend/DataSourceService";
import VersionHistoryService from "@/backend/VersionHistoryService";

/**
 * @swagger
 * /api/v1/datasource/{inventoryId}/datasource/{datasourceId}:
 *   delete:
 *     tags:
 *       - data
 *       - sources
 *     operationId: deleteDatasourceInventoryIdDatasource
 *     summary: Disconnect a data source and remove related inventory values (edit access).
 *     description: Disconnects a data source from an inventory and removes all associated inventory values. This operation permanently deletes the connection and all data values that were derived from this data source for the specified inventory. Requires edit access to the inventory.
 *     parameters:
 *       - in: path
 *         name: inventoryId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Inventory ID to remove data source from
 *       - in: path
 *         name: datasourceId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Data source ID to disconnect
 *     responses:
 *       200:
 *         description: Deleted values and deleted flag.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       datasourceId:
 *                         type: string
 *                         format: uuid
 *                       name:
 *                         type: string
 *                       data:
 *                         type: object
 *                         additionalProperties: true
 *                         description: Fetched data from the data source
 *                       error:
 *                         type: string
 *                         nullable: true
 *                         description: Error message if data fetch failed
 *                 deleted:
 *                   type: boolean
 *       404:
 *         description: Inventory value not found.
 */
export const DELETE = apiHandler(async (_req, { params, session }) => {
  await PermissionService.canEditInventory(session, params.inventoryId);

  const inventoryValues = await db.models.InventoryValue.findAll({
    where: {
      datasourceId: params.datasourceId,
      inventoryId: params.inventoryId,
    },
  });
  if (inventoryValues.length === 0) {
    // Already disconnected – return success for idempotency
    return NextResponse.json({ data: [], deleted: false });
  }

  await db.sequelize?.transaction(async (transaction) => {
    const inventoryValueIds = inventoryValues.map((iv) => iv.id);
    await db.models.ActivityValue.destroy({
      where: { inventoryValueId: inventoryValueIds },
      transaction,
    });

    await db.models.InventoryValue.destroy({
      where: {
        datasourceId: params.datasourceId,
        inventoryId: params.inventoryId,
      },
      transaction,
    });

    await VersionHistoryService.bulkCreateVersions(
      params.inventoryId,
      "InventoryValue",
      session?.user.id,
      inventoryValues,
      true,
      transaction,
    );
  });

  return NextResponse.json({ data: inventoryValues, deleted: true });
});

/**
 * @swagger
 * /api/v1/datasource/{inventoryId}/datasource/{datasourceId}:
 *   get:
 *     tags:
 *       - data
 *       - sources
 *     operationId: getDatasourceInventoryIdDatasource
 *     summary: Get a single data source with scaled data for an inventory (read access).
 *     description: Retrieves a single data source for an inventory with scaled data based on population factors. The data is automatically scaled using country and region population scale factors to match the inventory's geographic context. Returns the data source with processed data, scaling factors, and any population-related issues. Requires read access to the inventory (members, or anyone for public inventories).
 *     parameters:
 *       - in: path
 *         name: inventoryId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Inventory ID to retrieve data source for
 *       - in: path
 *         name: datasourceId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Data source ID to retrieve
 *     responses:
 *       200:
 *         description: Data source with scaled data and population factors.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 datasourceId:
 *                   type: string
 *                   format: uuid
 *                   description: Unique identifier for the data source
 *                 name:
 *                   type: string
 *                   description: Name of the data source
 *                 enabled:
 *                   type: boolean
 *                   description: Whether the data source is enabled
 *                 sectorId:
 *                   type: string
 *                   format: uuid
 *                   description: Associated sector identifier
 *                 data:
 *                   type: object
 *                   description: Processed data from the data source
 *                 populationIssue:
 *                   type: string
 *                   nullable: true
 *                   description: Population scaling issue if any
 *                 countryPopulationScaleFactor:
 *                   type: number
 *                   description: Scaling factor for country population
 *                 regionPopulationScaleFactor:
 *                   type: number
 *                   description: Scaling factor for region population
 *       401:
 *         description: Unauthorized - sign-in required for a private inventory.
 *       404:
 *         description: Inventory or data source not found.
 */
export const GET = apiHandler(async (_req, { params, session }) => {
  await PermissionService.canAccessInventory(session, params.inventoryId);

  const inventory = await db.models.Inventory.findOne({
    where: { inventoryId: params.inventoryId },
    include: [{ model: City, as: "city" }],
  });
  if (!inventory) {
    throw new createHttpError.NotFound("Inventory not found");
  }

  const source = await DataSourceService.findSource(
    params.inventoryId,
    params.datasourceId,
  );
  if (!source) {
    throw new createHttpError.NotFound("Data source not found");
  }

  const {
    countryPopulationScaleFactor,
    regionPopulationScaleFactor,
    populationIssue,
  } = await DataSourceService.findPopulationScaleFactors(inventory, [source]);
  const sourceData = await DataSourceService.getSourceWithData(
    source,
    inventory,
    countryPopulationScaleFactor,
    regionPopulationScaleFactor,
    populationIssue,
  );
  return NextResponse.json(sourceData);
});
