import { afterAll, beforeAll } from "@jest/globals";
import { randomUUID } from "crypto";
import * as dotenv from "dotenv";
import { db } from "@/models";
import { City } from "@/models/City";
import { Inventory } from "@/models/Inventory";
import {
  InventoryTypeEnum,
  GlobalWarmingPotentialTypeEnum,
} from "@/util/enums";

export interface ValidationInventory {
  city: City;
  inventory: Inventory;
}

/**
 * Registers beforeAll/afterAll hooks that initialize the DB and create a test
 * city with an AR5 GPC_BASIC 2023 inventory, then clean both up.
 */
export function useValidationInventory(
  inventoryName: string,
): ValidationInventory {
  const ctx = {} as ValidationInventory;

  beforeAll(async () => {
    // Load environment configuration
    dotenv.config();

    await db.initialize();

    // Create test city and inventory
    ctx.city = await db.models.City.create({
      cityId: randomUUID(),
      locode: "TEST",
    });

    ctx.inventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      inventoryName,
      cityId: ctx.city.cityId,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      // CSV expected CO2e totals were computed with AR5 GWPs (CH4=28, N2O=265).
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar5,
      year: 2023,
    });
  });

  afterAll(async () => {
    try {
      // Cleanup test data
      if (ctx.inventory) {
        await db.models.Inventory.destroy({
          where: { inventoryId: ctx.inventory.inventoryId },
        });
      }
      if (ctx.city) {
        await db.models.City.destroy({ where: { cityId: ctx.city.cityId } });
      }
      if (db.sequelize) {
        await db.sequelize.close();
      }
    } catch (error) {
      console.error("Cleanup error:", error);
    }
  });

  return ctx;
}
