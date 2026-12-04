import {
  DELETE as deleteInventory,
  GET as findInventory,
  PATCH as updateInventory,
} from "@/app/api/v1/inventory/[inventory]/route";
import { POST as createInventory } from "@/app/api/v1/city/[city]/inventory/route";
import { POST as submitInventory } from "@/app/api/v1/inventory/[inventory]/cdp/route";
import CDPService from "@/backend/CDPService";
import { db } from "@/models";
import { CreateInventoryRequest } from "@/util/validation";
import { randomUUID } from "node:crypto";
import { Op } from "sequelize";
import {
  expectStatusCode,
  expectToBeLooselyEqual,
  mockRequest,
  setupTests,
} from "../helpers";
import {
  createTestData,
  cleanupTestData,
  TestData,
} from "../helpers/testDataCreationHelper";
import { SubSector } from "@/models/SubSector";
import { City } from "@/models/City";
import { Inventory } from "@/models/Inventory";
import { Sector } from "@/models/Sector";
import { SubCategory } from "@/models/SubCategory";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { activityValues } from "./results.data";
import {
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import { AppSession, Auth } from "@/lib/auth";
import { Roles } from "@/util/types";
import { cdpEmissionsRows } from "@/util/cdp-emissions-crosswalk";
import { cases } from "../helpers/cases";

jest.useFakeTimers();

const locode = "XX_INVENTORY_CITY";
// Matches name given by CDP for API testing
const cityName = "Open Earth Foundation API City Discloser";
const cityCountry = "United Kingdom of Great Britain and Northern Ireland";
const inventoryName = "TEST_INVENTORY_INVENTORY";
const sectorName = "XX_INVENTORY_TEST_SECTOR";
const subcategoryName = "XX_INVENTORY_TEST_SUBCATEGORY";
const subsectorName = "XX_INVENTORY_TEST_SUBSECTOR_1";
const subSectorName2 = "XX_INVENTORY_TEST_SUBSECTOR_2";

// Test users with different permission levels
const collaboratorUserId = randomUUID();
const orgAdminUserId = randomUUID();

process.env.CDP_MODE = "test";

const inventoryData: CreateInventoryRequest = {
  inventoryName,
  year: 3000,
  totalEmissions: 1337,
  globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
  inventoryType: InventoryTypeEnum.GPC_BASIC,
};

const inventoryData2: CreateInventoryRequest = {
  inventoryName,
  year: 3001,
  totalEmissions: 1338,
  globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
  inventoryType: InventoryTypeEnum.GPC_BASIC,
};

const invalidInventory = {
  inventoryName: "",
  year: 0,
  totalEmissions: "246kg co2eq",
  globalWarmingPotentialType: "ar4",
  inventoryType: "gpc_premium",
};

const inventoryValue = {
  activityValue: 20,
  activityUnits: "km",
  emissionFactorValue: 20,
  totalEmissions: 400,
};

describe("Inventory API", () => {
  let city: City;
  let inventory: Inventory;
  let sector: Sector;
  let subCategory: SubCategory;
  let subSector: SubSector;
  let subSector2: SubSector;
  let testData: TestData;

  // Mock sessions for different user types
  const collaboratorSession: AppSession = {
    user: { id: collaboratorUserId, role: Roles.User },
    expires: "1h",
  };
  const orgAdminSession: AppSession = {
    user: { id: orgAdminUserId, role: Roles.User },
    expires: "1h",
  };

  const prevGetServerSession = Auth.getServerSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    // this also deletes all Sector/SubSectorValue instances associated with it (cascade)
    await db.models.Inventory.destroy({
      where: { inventoryName },
    });

    await db.models.Sector.destroy({
      where: { sectorName: { [Op.like]: "XX_INVENTORY_TEST%" } },
    });
    await db.models.City.destroy({ where: { locode } });
    await db.models.SubCategory.destroy({
      where: { subcategoryName },
    });
    await db.models.SubSector.destroy({
      where: { subsectorName: { [Op.like]: "XX_INVENTORY_%" } },
    });
    await db.models.Sector.destroy({
      where: { sectorName: { [Op.like]: "XX_INVENTORY_TEST%" } },
    });
    await db.models.Sector.destroy({ where: { sectorName } });

    // Create proper test data hierarchy
    testData = await createTestData({
      cityName: cityName,
      countryLocode: "XX",
    });

    city = (await db.models.City.findByPk(testData.cityId)) as City;
    if (!city) {
      throw new Error(`Failed to find city with ID ${testData.cityId}`);
    }

    // Update city with test-specific data
    await city.update({
      name: cityName,
      country: cityCountry,
      locode,
    });

    // Create test users
    await db.models.User.upsert({
      userId: collaboratorUserId,
      name: "COLLABORATOR_USER",
    });
    await db.models.User.upsert({
      userId: orgAdminUserId,
      name: "ORG_ADMIN_USER",
    });

    // Set up permissions:
    // 1. Collaborator - can only access/edit inventories, not create/delete
    await city.addUser(collaboratorUserId);

    // 2. Org Admin - can create/delete inventories
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      userId: orgAdminUserId,
      organizationId: testData.organizationId,
    });
    sector = await db.models.Sector.create({
      sectorId: randomUUID(),
      sectorName,
    });
    subSector = await db.models.SubSector.create({
      subsectorId: randomUUID(),
      sectorId: sector.sectorId,
      subsectorName: subsectorName,
    });
    subSector2 = await db.models.SubSector.create({
      subsectorId: randomUUID(),
      sectorId: sector.sectorId,
      subsectorName: subSectorName2,
    });
    subCategory = await db.models.SubCategory.create({
      subcategoryId: randomUUID(),
      subsectorId: subSector2.subsectorId,
    });
  });

  async function recreateInventory() {
    await db.models.Inventory.destroy({ where: { inventoryName } });
    inventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: testData.cityId,
      ...inventoryData,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
    const inventoryValueDb = await db.models.InventoryValue.create({
      id: randomUUID(),
      inventoryId: inventory.inventoryId,
      subCategoryId: subCategory.subcategoryId,
      ...inventoryValue,
    });

    await db.models.ActivityValue.bulkCreate(
      activityValues.map((i) => ({
        ...i,
        inventoryValueId: inventoryValueDb.id,
        inventoryId: inventory.inventoryId,
        id: randomUUID(),
      })),
    );
    await db.models.Population.upsert({
      cityId: city.cityId!,
      year: inventoryData.year,
      population: 1000,
      countryPopulation: 10000,
      regionPopulation: 5000,
    });
  }

  beforeEach(recreateInventory);

  afterAll(async () => {
    Auth.getServerSession = prevGetServerSession;
    await db.models.SubCategory.destroy({
      where: { subcategoryId: subCategory.subcategoryId },
    });
    await db.models.SubSector.destroy({
      where: { subsectorId: subSector.subsectorId },
    });
    await db.models.SubSector.destroy({
      where: { subsectorId: subSector2.subsectorId },
    });
    await db.models.Sector.destroy({ where: { sectorId: sector.sectorId } });
    await cleanupTestData(testData);
    if (db.sequelize) await db.sequelize.close();
  });

  it(
    "should create inventories only for org admins sending valid data",
    () =>
      cases(
        {
          "should create an inventory as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            await db.models.Inventory.destroy({
              where: { inventoryName },
            });
            const req = mockRequest(inventoryData);
            const res = await createInventory(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await db.models.Population.create({
              cityId: city.cityId!,
              year: 2020,
              population: 1000,
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            expect(data.inventoryName).toEqual(inventory.inventoryName);
            expect(data.year).toEqual(inventory.year);
            expect(data.totalEmissions).toEqual(inventory.totalEmissions);
          },
          "should reject inventory creation as collaborator": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest(inventoryData);
            const res = await createInventory(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 403);
            const { error } = await res.json();
            expect(error.message).toEqual(
              "You do not have permission to create inventories in this city",
            );
          },
          "should apply BASIC+ when reusing an existing city year":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(orgAdminSession),
              );
              const year = 3010;
              await db.models.Inventory.destroy({
                where: { cityId: city.cityId, year },
              });
              const basicBody = {
                ...inventoryData,
                year,
                inventoryName: "REUSE_YEAR_BASIC",
                inventoryType: InventoryTypeEnum.GPC_BASIC,
              };
              const first = await createInventory(mockRequest(basicBody), {
                params: Promise.resolve({ city: city.cityId }),
              });
              await expectStatusCode(first, 200);

              const plusBody = {
                ...basicBody,
                inventoryName: "REUSE_YEAR_BASIC_PLUS",
                inventoryType: InventoryTypeEnum.GPC_BASIC_PLUS,
              };
              const second = await createInventory(mockRequest(plusBody), {
                params: Promise.resolve({ city: city.cityId }),
              });
              await expectStatusCode(second, 200);
              const { data } = await second.json();
              expect(data.inventoryType).toEqual(
                InventoryTypeEnum.GPC_BASIC_PLUS,
              );
              expect(data.inventoryName).toEqual("REUSE_YEAR_BASIC_PLUS");

              await db.models.Inventory.destroy({
                where: { cityId: city.cityId, year },
              });
            },
          "should not create an inventory with invalid data": async () => {
            const req = mockRequest(invalidInventory);
            const res = await createInventory(req, {
              params: Promise.resolve({ city: locode }),
            });
            await expectStatusCode(res, 400);
            const {
              error: { issues },
            } = await res.json();
            expect(issues.length).toEqual(5);
          },
        },
        { reset: recreateInventory },
      ),
    120_000,
  );

  it(
    "should find an existing inventory for org admins and collaborators",
    () =>
      cases(
        {
          "should find an inventory as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            const req = mockRequest();
            const res = await findInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            expect(data.inventoryName).toEqual(inventory.inventoryName);
            expect(data.year).toEqual(inventory.year);
            const totalSumOfActivityValues = 79735;
            expectToBeLooselyEqual(
              data.totalEmissions,
              totalSumOfActivityValues,
            );
          },
          "should find an inventory as collaborator": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest();
            const res = await findInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            expect(data.inventoryName).toEqual(inventory.inventoryName);
            expect(data.year).toEqual(inventory.year);
            const totalSumOfActivityValues = 79735;
            expectToBeLooselyEqual(
              data.totalEmissions,
              totalSumOfActivityValues,
            );
          },
          "should not find non-existing inventories as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            const req = mockRequest(invalidInventory);
            const res = await findInventory(req, {
              params: Promise.resolve({ inventory: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },
          "should return 404 for non-existing inventories as collaborator":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(collaboratorSession),
              );

              const req = mockRequest(invalidInventory);
              const res = await findInventory(req, {
                params: Promise.resolve({ inventory: randomUUID() }),
              });
              await expectStatusCode(res, 404);
            },
        },
        { reset: recreateInventory },
      ),
    120_000,
  );

  it(
    "should update an inventory only with valid data",
    () =>
      cases(
        {
          "should update an inventory": async () => {
            const req = mockRequest(inventoryData2);
            const res = await updateInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            expect(data.inventoryName).toEqual(inventoryData2.inventoryName);
            expect(data.year).toEqual(inventoryData2.year);
            expect(data.totalEmissions).toEqual(inventoryData2.totalEmissions);
          },
          "should not update an inventory with invalid data": async () => {
            const req = mockRequest(invalidInventory);
            const res = await updateInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 400);
            const {
              error: { issues },
            } = await res.json();
            expect(issues.length).toEqual(1);
          },
        },
        { reset: recreateInventory },
      ),
    60_000,
  );

  it(
    "should delete an existing inventory only for org admins",
    () =>
      cases(
        {
          "should delete an inventory as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            const req = mockRequest();
            const res = await deleteInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 200);
            const { data, deleted } = await res.json();
            expect(deleted).toEqual(true);
            expect(data.inventoryName).toEqual(inventory.inventoryName);
            expect(data.year).toEqual(inventory.year);
          },
          "should reject inventory deletion as collaborator": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest();
            const res = await deleteInventory(req, {
              params: Promise.resolve({ inventory: inventory.inventoryId }),
            });
            await expectStatusCode(res, 403);
            const { error } = await res.json();
            expect(error.message).toEqual(
              "You do not have permission to delete this inventory",
            );
          },
          "should not delete a non-existing inventory as org admin":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(orgAdminSession),
              );

              const req = mockRequest();
              const res = await deleteInventory(req, {
                params: Promise.resolve({ inventory: randomUUID() }),
              });
              await expectStatusCode(res, 404);
            },
        },
        { reset: recreateInventory },
      ),
    90_000,
  );

  it("should submit an inventory to the CDP API (mocked)", async () => {
    // Avoid live CDP calls — CI/local often lack a valid CDP_API_KEY.
    Auth.getServerSession = jest.fn(() => Promise.resolve(orgAdminSession));

    const matrixRowTitles = [
      "Total scope 1 emissions excluding generation of grid-supplied energy",
      "Scope 1 emissions from generation of grid-supplied energy",
      "Total scope 2 emissions",
      "Total scope 3 emissions",
      "Stationary Energy – scope 1",
      "Stationary Energy – scope 2",
      "Stationary Energy – scope 3",
      "Transportation – scope 1",
      "Transportation – scope 2",
      "Transportation – scope 3",
      "Waste within the city boundary – scope 1",
      "Waste within the city boundary – scope 3",
      "Waste outside the city boundary – scope 1",
      "TOTAL BASIC emissions",
    ];

    const getCityID = jest
      .spyOn(CDPService, "getCityID")
      .mockResolvedValue("mock-cdp-city-id");
    const getQuestions = jest
      .spyOn(CDPService, "getQuestions")
      .mockResolvedValue({
        sections: [
          { questions: [] },
          { questions: [] },
          { questions: [] },
          {
            questions: [
              {
                id: "emissions-inventory-q",
                text: "Do you report an emissions inventory?",
                options: [{ id: "yes-option", name: "Yes" }],
              },
              { id: "unused-q", text: "Unused" },
              {
                id: "emissions-matrix-q",
                text: "Emissions by category",
                columns: [
                  {
                    id: "emissions-col",
                    text: "Emissions (metric tonnes CO2e)",
                  },
                ],
                rows: matrixRowTitles.map((title, index) => ({
                  id: `matrix-row-${index}`,
                  title,
                })),
              },
            ],
          },
        ],
      });
    const submitSingleSelect = jest
      .spyOn(CDPService, "submitSingleSelect")
      .mockResolvedValue(true);
    const submitMatrix = jest
      .spyOn(CDPService, "submitMatrix")
      .mockResolvedValue(true);

    try {
      const req = mockRequest({});
      const res = await submitInventory(req, {
        params: Promise.resolve({ inventory: inventory.inventoryId }),
      });
      await expectStatusCode(res, 200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(submitSingleSelect).toHaveBeenCalled();
      expect(submitMatrix).toHaveBeenCalled();
      // Every crosswalk regex should resolve to a matrix row.
      const submittedRows = submitMatrix.mock.calls[0][2] as {
        rowId: string;
        content: string;
      }[];
      expect(submittedRows.length).toBe(cdpEmissionsRows.length);
    } finally {
      // Restore only CDP spies — do not restoreAllMocks (breaks Auth session spy).
      getCityID.mockRestore();
      getQuestions.mockRestore();
      submitSingleSelect.mockRestore();
      submitMatrix.mockRestore();
    }
  });

  // TODO: set up a default inventory for the test user, then check that
  // GET with inventory "default" returns 200

  it(
    "should reject inventory IDs that are malformed or unknown",
    () =>
      cases(
        {
          "should return 400 for a non-UUID string in inventory ID":
            async () => {
              const req = mockRequest();
              const res = await findInventory(req, {
                params: Promise.resolve({ inventory: "not-an-inventory-id" }),
              });
              await expectStatusCode(res, 400);
            },
          "should return 404 for a uuid string in that doesn't exist as org admin":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(orgAdminSession),
              );

              const req = mockRequest();
              const res = await findInventory(req, {
                params: Promise.resolve({
                  inventory: "D8802AA9-F9DA-460F-86FE-F45F7D8D23F9",
                }),
              });
              await expectStatusCode(res, 404);
            },
        },
        { reset: recreateInventory },
      ),
    60_000,
  );
});
