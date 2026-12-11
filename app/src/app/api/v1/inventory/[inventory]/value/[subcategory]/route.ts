/**
 * @swagger
 * /api/v1/inventory/{inventory}/value/{subcategory}:
 *   get:
 *     tags:
 *       - inventory
 *       - values
 *     operationId: getInventoryValueSubcategory
 *     summary: Get inventory value for a subcategory
 *     description: Retrieves a single inventory value for a specific subcategory within an inventory. Returns detailed information including associated data sources, activity values, gas values, and emissions factors. Requires read access to the inventory (members, or anyone for public inventories).
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: subcategory
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Inventory value returned.
 *       404:
 *         description: Not found.
 */
import { PermissionService } from "@/backend/permissions/PermissionService";
import VersionHistoryService from "@/backend/VersionHistoryService";
import CalculationService from "@/backend/CalculationService";
import { db } from "@/models";
import { Inventory } from "@/models/Inventory";
import { logger } from "@/modules/shared";
import { apiHandler } from "@/util/api";
import { createInventoryValue } from "@/util/validation";
import { decimalToBigInt } from "@/util/big_int";
import { Decimal } from "decimal.js";
import createHttpError from "http-errors";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Op } from "sequelize";

export const GET = apiHandler(async (_req, { params, session }) => {
  const { resource } = await PermissionService.canAccessInventory(
    session,
    params.inventory,
  );

  const inventory = resource as Inventory;

  const inventoryValue = await db.models.InventoryValue.findOne({
    where: {
      subCategoryId: params.subcategory,
      inventoryId: inventory.inventoryId,
    },
    include: [
      { model: db.models.DataSource, as: "dataSource" },
      {
        model: db.models.ActivityValue,
        as: "activityValues",
        include: [
          {
            model: db.models.GasValue,
            as: "gasValues",
            include: [
              {
                model: db.models.EmissionsFactor,
                as: "emissionsFactor",
                include: [{ model: db.models.DataSource, as: "dataSources" }],
              },
            ],
          },
        ],
      },
    ],
  });

  if (!inventoryValue) {
    throw new createHttpError.NotFound("Inventory value not found");
  }

  return NextResponse.json({ data: inventoryValue });
});

/**
 * @swagger
 * /api/v1/inventory/{inventory}/value/{subcategory}:
 *   patch:
 *     tags:
 *       - inventory
 *       - values
 *     operationId: patchInventoryValueSubcategory
 *     summary: Upsert inventory value for a subcategory
 *     description: Creates or updates an inventory value for a specific subcategory. Handles gas values, emissions factors, and activity values. Automatically calculates CO2 equivalent values based on gas amounts and global warming potentials. Supports marking data as unavailable with reason and explanation. Requires edit access to the inventory.
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: subcategory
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
 *     responses:
 *       200:
 *         description: Inventory value updated or created.
 *       400:
 *         description: Invalid request.
 */
export const PATCH = apiHandler(async (req, { params, session }) => {
  const body = createInventoryValue.parse(await req.json());
  const userId = session?.user.id;

  const { resource } = await PermissionService.canEditInventory(
    session,
    params.inventory,
  );

  const inventory = resource as Inventory;

  let inventoryValue = await db.models.InventoryValue.findOne({
    where: {
      subCategoryId: params.subcategory,
      inventoryId: inventory.inventoryId,
    },
    include: [
      {
        model: db.models.ActivityValue,
        as: "activityValues",
        include: [{ model: db.models.GasValue, as: "gasValues" }],
      },
      { model: db.models.DataSource, as: "dataSource" },
    ],
  });
  const gasValuesData = body.gasValues;
  delete body.gasValues;

  const subCategory = await db.models.SubCategory.findOne({
    where: { subcategoryId: params.subcategory },
    include: [{ model: db.models.SubSector, as: "subsector" }],
  });
  if (!subCategory) {
    throw new createHttpError.NotFound(
      "Sub category not found: " + params.subcategory,
    );
  }

  await db.sequelize?.transaction(async (transaction) => {
    // check if data is marked as not occurring/ otherwise unavailable
    if (body.unavailableReason || body.unavailableExplanation) {
      if (!body.unavailableReason || !body.unavailableExplanation) {
        throw new createHttpError.BadRequest(
          "unavailableReason and unavailableExplanation need to both be provided if one is used",
        );
      }

      body.co2eq = undefined;
      body.co2eqYears = undefined;

      // for existing data, delete left over ActivityValues
      if (inventoryValue) {
        const existingActivityValues = await db.models.ActivityValue.findAll({
          where: { inventoryValueId: inventoryValue.id },
        });
        await db.models.ActivityValue.destroy({
          where: { inventoryValueId: inventoryValue.id },
          transaction,
        });
        await VersionHistoryService.bulkCreateVersions(
          inventory.inventoryId,
          "ActivityValue",
          userId,
          existingActivityValues,
          true,
          transaction,
        );
      }
    }

    if (inventoryValue) {
      inventoryValue = await inventoryValue.update(
        {
          ...body,
          id: inventoryValue.id,
          datasourceId: body.unavailableReason
            ? null
            : inventoryValue.datasourceId,
        },
        { transaction },
      );
    } else {
      inventoryValue = await db.models.InventoryValue.create({
        ...body,
        id: randomUUID(),
        subCategoryId: params.subcategory,
        subSectorId: subCategory.subsectorId,
        sectorId: subCategory.subsector.sectorId,
        inventoryId: params.inventory,
        gpcReferenceNumber: subCategory.referenceNumber,
      });
    }

    const gasValues = await db.models.GasValue.findAll({
      where: { inventoryValueId: inventoryValue.id },
      include: { model: db.models.EmissionsFactor, as: "emissionsFactor" },
    });
    // only update gas values when data is passed
    if (gasValuesData) {
      for (const gasValue of gasValues) {
        // remove deleted values or update
        const gasData = gasValuesData.find((data) => data.gas === gasValue.gas);
        if (!gasData) {
          await gasValue.destroy();
          await VersionHistoryService.createVersion(
            inventory.inventoryId,
            "GasValue",
            gasValue.id,
            userId,
            gasValue,
            true,
            transaction,
          );
        } else {
          // create user emissions factors if necessary
          let emissionsFactorId = gasData.emissionsFactorId;
          const emissionsFactorData = gasData.emissionsFactor;
          delete gasData.emissionsFactor;
          if (emissionsFactorData) {
            let emissionsFactor;

            // has existing emissions factor with inventoryId (= defined by user)?
            if (gasValue.emissionsFactor?.inventoryId) {
              emissionsFactor =
                await gasValue.emissionsFactor.update(emissionsFactorData);
              emissionsFactorId = gasValue.emissionsFactorId;
            } else {
              emissionsFactor = await db.models.EmissionsFactor.create({
                ...emissionsFactorData,
                id: randomUUID(),
                inventoryId: params.inventory,
              });
              emissionsFactorId = emissionsFactor.id;
            }
            await VersionHistoryService.createVersion(
              inventory.inventoryId,
              "EmissionsFactor",
              emissionsFactor.id,
              userId,
              emissionsFactor,
              false,
              transaction,
            );
          }

          const updatedGasValue = await gasValue.update({
            ...gasData,
            emissionsFactorId,
          });
          await VersionHistoryService.createVersion(
            inventory.inventoryId,
            "GasValue",
            updatedGasValue.id,
            userId,
            updatedGasValue,
            false,
            transaction,
          );
        }
      }

      // create new gas values if necessary
      for (const gasData of gasValuesData) {
        const value = gasValues.find((value) => value.gas === gasData.gas);
        if (!value) {
          // create user emissions factors if necessary
          let emissionsFactorId = gasData.emissionsFactorId;
          const emissionsFactorData = gasData.emissionsFactor;
          delete gasData.emissionsFactor;
          if (emissionsFactorData) {
            const emissionsFactor = await db.models.EmissionsFactor.create({
              ...emissionsFactorData,
              id: randomUUID(),
              inventoryId: params.inventory,
            });
            emissionsFactorId = emissionsFactor.id;
          }

          const gasValue = await db.models.GasValue.create({
            ...gasData,
            id: randomUUID(),
            inventoryValueId: inventoryValue.id,
            emissionsFactorId,
          });
          await VersionHistoryService.createVersion(
            inventory.inventoryId,
            "GasValue",
            gasValue.id,
            userId,
            gasValue,
            false,
            transaction,
          );
        }
      }
    }

    // calculate new co2eq value
    // load gas values again to take any modifications into account
    if (body.co2eq == null && !body.unavailableReason) {
      const newGasValues = await db.models.GasValue.findAll({
        where: { inventoryValueId: inventoryValue.id },
        include: { model: db.models.EmissionsFactor, as: "emissionsFactor" },
      });
      const gases: string[] = newGasValues
        .map((value) => value.gas!)
        .filter((value) => !!value);
      const gwpVersion = CalculationService.resolveGwpVersion(
        inventory.globalWarmingPotentialType,
      );
      const gasesToCo2Eq =
        gases.length === 0
          ? []
          : await db.models.GasToCO2Eq.findAll({
              where: {
                gas: { [Op.any]: gases },
                gwpVersion,
              },
            });
      inventoryValue.co2eqYears = gasesToCo2Eq.reduce(
        (acc, gasToCO2Eq) => Math.max(acc, gasToCO2Eq.co2eqYears || 0),
        0,
      );
      inventoryValue.co2eq = newGasValues.reduce((acc, gasValue) => {
        const hasActivityValue = inventoryValue?.activityValue != null;
        const gasToCo2Eq = gasesToCo2Eq.find(
          (entry) => entry.gas === gasValue.gas,
        );
        if (gasToCo2Eq == null) {
          logger.error(
            `Failed to find GasToCo2Eq entry for gas ${gasValue.gas}`,
          );
          return acc;
        }
        if (!hasActivityValue && gasValue.gasAmount == null) {
          logger.error(
            `Neither activityValue nor GasValue.gasAmount present for InventoryValue ${inventoryValue?.id}`,
          );
          return acc;
        }
        if (hasActivityValue && gasValue.emissionsFactor == null) {
          logger.error(
            `No emissions factor present for InventoryValue ${inventoryValue?.id} and gas ${gasValue.gas}`,
          );
          return acc;
        }

        let gasAmount: Decimal;
        if (hasActivityValue) {
          gasAmount = new Decimal(
            inventoryValue!.activityValue! *
              gasValue.emissionsFactor.emissionsPerActivity!,
          );
        } else {
          gasAmount = new Decimal(gasValue.gasAmount!.toString());
        }

        const co2eq = Decimal.mul(gasAmount, gasToCo2Eq.co2eqPerKg ?? 0);
        return acc + decimalToBigInt(co2eq);
      }, 0n);
      await inventoryValue.save();
    }

    await VersionHistoryService.createVersion(
      params.inventory,
      "InventoryValue",
      inventoryValue.id,
      userId,
      inventoryValue,
      false,
      transaction,
    );
  });

  return NextResponse.json({ data: inventoryValue });
});
