import { PATCH as updateUser } from "@/app/api/v1/user/route";
import { db } from "@/models";
import { UserAttributes } from "@/models/User";
import { beforeAll, afterAll, describe, it, expect } from "@jest/globals";
import {
  expectStatusCode,
  mockRequest,
  setupTests,
  testUserID,
} from "../helpers";
import {
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import { cases } from "../helpers/cases";

// Test Data
const inventoryId = "dab66377-a4fc-46d2-9782-5a87282d39fa";
const cityId = "1962df0f-8280-4ac8-aa32-c1e7184b3b38";
const cityUserId = "95e7c4e7-fc82-49bd-869b-480363677e99";
const userData: UserAttributes = {
  userId: testUserID,
  name: "TEST_USER_USER",
};

const userUpdate = {
  defaultInventoryId: inventoryId,
  defaultCityId: cityId,
};

const invalidUserUpdate = {
  defaultInventoryId: "invalid",
  defaultCityId: "invalid",
};

const emptyParams = { params: Promise.resolve({}) };

describe("User API", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // First, update any users that might have this city as their default
    await db.models.User.update(
      { defaultCityId: null },
      { where: { defaultCityId: cityId } },
    );

    await db.models.Inventory.destroy({
      where: { inventoryId },
    });
    await db.models.City.destroy({ where: { cityId } });
    await db.models.CityUser.destroy({ where: { cityUserId } });
    await db.models.User.upsert(userData);
    await db.models.City.create({ cityId });
    await db.models.CityUser.create({ cityUserId, cityId, userId: testUserID });
    await db.models.Inventory.create({
      inventoryId,
      year: 3000,
      cityId,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
  });

  afterAll(async () => {
    // Clean up in the correct order to avoid foreign key constraint violations
    await db.models.Inventory.destroy({
      where: { inventoryId },
    });

    // Update any users that might have this city as their default
    await db.models.User.update(
      { defaultCityId: null },
      { where: { defaultCityId: cityId } },
    );

    await db.models.CityUser.destroy({ where: { cityUserId } });
    await db.models.City.destroy({ where: { cityId } });

    if (db.sequelize) await db.sequelize.close();
  });

  it(
    "should update a user only with valid data",
    () =>
      cases({
        "should update a user": async () => {
          const req = mockRequest(userUpdate);
          const res = await updateUser(req, emptyParams);
          await expectStatusCode(res, 200);
          const data = await res.json();
          expect(data.success).toBeTruthy();
          const user = await db.models.User.findOne({
            where: { userId: userData.userId },
          });
          expect(user).not.toBeNull();
          expect(user!.defaultInventoryId).toBe(inventoryId);
          expect(user!.defaultCityId).toBe(cityId);
        },
        "should not update a user with invalid data": async () => {
          const req = mockRequest(invalidUserUpdate);
          const res = await updateUser(req, emptyParams);
          await expectStatusCode(res, 400);
          const user = await db.models.User.findOne({
            where: { userId: userData.userId },
          });
          expect(user).not.toBeNull();
          expect(user!.defaultInventoryId).not.toBe(
            invalidUserUpdate.defaultInventoryId,
          );
          expect(user!.defaultCityId).not.toBe(invalidUserUpdate.defaultCityId);
        },
      }),
    30_000,
  );
});
