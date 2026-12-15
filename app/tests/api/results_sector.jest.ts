import { db } from "@/models";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { GET as getBreakdown } from "@/app/api/v1/inventory/[inventory]/results/[sectorName]/route";

import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  expectStatusCode,
  mockRequest,
  setupTests,
  testUserID,
} from "../helpers";

import { Inventory } from "@/models/Inventory";
import {
  activityValues as activityValuesData,
  baseInventory,
  inventoryId,
  inventoryValueId1,
  inventoryValueId2,
  inventoryValueId3,
  inventoryValues as inventoryValuesData,
} from "./results_sector.data";
import { Op } from "sequelize";
import { City } from "@/models/City";
import {
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import { Sector, SubSector } from "@/models/init-models";

const locode = "XX_SUBCATEGORY_CITY";

function summaryRequest(): NextRequest {
  const url = new URL(mockRequest().url);
  url.searchParams.set("includeActivities", "false");
  return new NextRequest(url);
}

// TODO [ON-2579] fix tests - tests work locally but fail on CI
describe("Results API", () => {
  let inventory: Inventory;
  let city: City;
  let sector: Sector;
  let subSector1: SubSector;
  let subSector2: SubSector;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    const defaultProject = await db.models.Project.findOne({
      where: { name: "cc_project_default" },
    });

    city = await db.models.City.create({
      cityId: randomUUID(),
      locode,
      projectId: defaultProject!.projectId,
    });
    await db.models.User.upsert({ userId: testUserID, name: "TEST_USER" });
    await city.addUser(testUserID);

    // Upsert required Sector, SubSector, and SubCategory records (they may already exist in CI)
    sector = (
      await db.models.Sector.upsert({
        sectorId: "5da765a9-1ca6-37e1-bcd6-7b387f909a4e",
        sectorName: "Stationary Energy",
      })
    )[0];

    subSector1 = (
      await db.models.SubSector.upsert({
        subsectorId: "a235005c-f223-3c64-a0d2-f55d6f22f32f",
        sectorId: sector.sectorId,
        subsectorName: "Commercial and institutional buildings and facilities",
      })
    )[0];

    subSector2 = (
      await db.models.SubSector.upsert({
        subsectorId: "abe4c7b0-242d-3ed2-a146-48885d6fb38d",
        sectorId: sector.sectorId,
        subsectorName: "Residential buildings",
      })
    )[0];

    await db.models.SubCategory.upsert({
      subcategoryId: "942f2e36-ab1f-3fbf-af9e-31d997f518c7",
      subsectorId: subSector1.subsectorId,
    });

    await db.models.SubCategory.upsert({
      subcategoryId: "58a9822a-fae0-3831-9f8b-4ec1fb48a54f",
      subsectorId: subSector2.subsectorId,
    });

    // Create required DataSource records
    await db.models.DataSource.upsert({
      datasourceId: "814d43fd-42bf-49f9-a10f-2c5486cf0344",
      datasourceName: "Test DataSource 1",
    });

    await db.models.DataSource.upsert({
      datasourceId: "6bbbab3d-2978-4e7d-a2a7-295ecf35f338",
      datasourceName: "Test DataSource 2",
    });

    // Clean up any existing test data before creating
    await db.models.ActivityValue.destroy({
      where: {
        inventoryValueId: {
          [Op.in]: [inventoryValueId3, inventoryValueId1, inventoryValueId2],
        },
      },
    });
    await db.models.InventoryValue.destroy({
      where: {
        inventoryId,
      },
    });

    const [inventoryResult] = await db.models.Inventory.upsert({
      inventoryId: inventoryId,
      ...baseInventory,
      inventoryName: "ReportResultInventory",
      cityId: city.cityId,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
    inventory = inventoryResult;

    // Create InventoryValue records first
    const createdInventoryValues = [];
    for (const inventoryValueData of inventoryValuesData) {
      try {
        // If co2eq is a string, convert to BigInt for DB insertion
        const data = {
          ...inventoryValueData,
          co2eq:
            typeof inventoryValueData.co2eq === "string"
              ? BigInt(inventoryValueData.co2eq)
              : inventoryValueData.co2eq,
        };
        const created = await db.models.InventoryValue.create(data);
        createdInventoryValues.push(created);
      } catch (error) {
        console.error("Error creating InventoryValue:", error);
        console.error("Data:", inventoryValueData);
        throw new Error(
          `Failed to create InventoryValue: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // Verify all InventoryValue records were created
    expect(createdInventoryValues).toHaveLength(inventoryValuesData.length);

    for (const activityValueData of activityValuesData) {
      try {
        // If co2eq is a string, convert to BigInt for DB insertion
        const data = {
          ...activityValueData,
          co2eq:
            typeof activityValueData.co2eq === "string"
              ? BigInt(activityValueData.co2eq)
              : activityValueData.co2eq,
        };
        await db.models.ActivityValue.create(data);
      } catch (error) {
        console.error("Error creating ActivityValue:", error);
        console.error("Data:", activityValueData);
        throw new Error(
          `Failed to create ActivityValue: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  });

  afterAll(async () => {
    await db.models.ActivityValue.destroy({
      where: {
        inventoryValueId: {
          [Op.in]: [inventoryValueId3, inventoryValueId1, inventoryValueId2],
        },
      },
    });
    await db.models.InventoryValue.destroy({ where: { inventoryId } });
    await db.models.Inventory.destroy({ where: { inventoryId } });
    await db.models.City.destroy({ where: { cityId: city.cityId } });
    if (db.sequelize) await db.sequelize.close();
  });

  it("should return correct results for a sector", async () => {
    const req = mockRequest();
    const res = await getBreakdown(req, {
      params: Promise.resolve({
        inventory: inventory.inventoryId,
        sectorName: "stationary-energy",
      }),
    });

    await expectStatusCode(res, 200);

    const expected = {
      data: {
        byScope: [
          {
            activities: [
              {
                activityData: {
                  "activity-total-fuel-consumption": "200000000",
                  "activity-total-fuel-consumption-unit": "units-gallons",
                  "commercial-building-fuel-type": "fuel-type-natural-gas",
                  "commercial-building-type": "type-institutional-buildings",
                  "data-source": "datasource",
                },
                co2eq: "200",
                co2eqYears: 100,
                created: expect.any(String),
                datasourceId: null,
                id: expect.any(String),
                inventoryValueId: inventoryValueId2,
                last_updated: expect.any(String),
                metadata: {
                  emissionFactorType: "6a508faa-80a8-3246-9941-90d8cc8dec85",
                },
              },
              {
                activityData: {
                  "activity-total-fuel-consumption": "200",
                  "activity-total-fuel-consumption-unit": "units-gallons",
                  "commercial-building-fuel-type": "fuel-type-natural-gas",
                  "commercial-building-type": "type-commercial-institutional",
                  "data-source": "source",
                },
                co2eq: "500",
                co2eqYears: 100,
                created: expect.any(String),
                datasourceId: null,
                id: expect.any(String),
                inventoryValueId: inventoryValueId1,
                last_updated: expect.any(String),
                metadata: {
                  emissionFactorType: "6a508faa-80a8-3246-9941-90d8cc8dec85",
                },
              },
              {
                activityData: {
                  "activity-total-fuel-consumption": "150",
                  "activity-total-fuel-consumption-unit": "units-kwh",
                  "commercial-building-fuel-type": "fuel-type-electricity",
                  "commercial-building-type": "type-commercial-institutional",
                  "data-source": "source2",
                },
                co2eq: "250",
                co2eqYears: 100,
                created: expect.any(String),
                datasourceId: null,
                id: expect.any(String),
                inventoryValueId: inventoryValueId1,
                last_updated: expect.any(String),
                metadata: {
                  emissionFactorType: "6a508faa-80a8-3246-9941-90d8cc8dec85",
                },
              },
            ],
            activityTitle:
              "Commercial and institutional buildings and facilities",
            datasource_id: null,
            datasource_name: null,
            datasource_source_type: null,
            percentage: 76, // 950/1250 ≈ 76%
            scopes: {
              "1": "950",
            },
            totalEmissions: "950",
          },
          {
            activities: [
              {
                activityData: {
                  ch4_amount: 29,
                  co2_amount: 66,
                  n2o_amount: 19,
                  "residential-building-fuel-type": "fuel-type-gasoline",
                  "residential-building-type": "residential-building-type-all",
                  "residential-buildings-fuel-source": "Sit ad impedit par",
                },
                co2eq: "300",
                co2eqYears: 100,
                created: expect.any(String),
                datasourceId: "6bbbab3d-2978-4e7d-a2a7-295ecf35f338",
                id: expect.any(String),
                inventoryValueId: inventoryValueId3,
                last_updated: expect.any(String),
                metadata: { emissionFactorType: "" },
              },
            ],
            activityTitle: "Residential buildings",
            datasource_id: "814d43fd-42bf-49f9-a10f-2c5486cf0344",
            datasource_name: "Test DataSource 1",
            datasource_source_type: null,
            percentage: 24, // 300/1250 ≈ 24%
            scopes: {
              "1": "300",
            },
            totalEmissions: "300",
          },
        ],
        grossTotalEmissions: "1250",
        omittedFromTotal: [],
      },
    };
    const result = await res.json();

    // Sort scopes by activityTitle to make the test order-independent
    if (result.data?.byScope) {
      result.data.byScope.sort(
        (a: { activityTitle: string }, b: { activityTitle: string }) =>
          a.activityTitle.localeCompare(b.activityTitle),
      );
    }
    if (expected.data?.byScope) {
      expected.data.byScope.sort(
        (a: { activityTitle: string }, b: { activityTitle: string }) =>
          a.activityTitle.localeCompare(b.activityTitle),
      );
    }

    // Sort activities by co2eq within each scope to make the test order-independent
    if (result.data?.byScope?.[0]?.activities) {
      result.data.byScope[0].activities.sort(
        (a: { co2eq: string }, b: { co2eq: string }) =>
          parseInt(a.co2eq) - parseInt(b.co2eq),
      );
    }
    if (expected.data?.byScope?.[0]?.activities) {
      expected.data.byScope[0].activities.sort(
        (a: { co2eq: string }, b: { co2eq: string }) =>
          parseInt(a.co2eq) - parseInt(b.co2eq),
      );
    }

    expect(result).toEqual(expected);
  });

  it("returns exact summary totals and keeps full activities in the default response", async () => {
    const omittedId = randomUUID();
    const directId = randomUUID();
    const nullActivityId = randomUUID();
    const newIds = [omittedId, directId, nullActivityId];
    const activitySource = "6bbbab3d-2978-4e7d-a2a7-295ecf35f338";
    const valueSource = "814d43fd-42bf-49f9-a10f-2c5486cf0344";
    const template = inventoryValuesData[2];

    try {
      await db.models.InventoryValue.bulkCreate([
        {
          ...template,
          id: omittedId,
          gpcReferenceNumber: "I.1.2",
          datasourceId: undefined,
          co2eq: 999n,
          omitFromTotal: true,
        },
        {
          ...template,
          id: directId,
          gpcReferenceNumber: "I.1.3",
          co2eq: -11n,
        },
        {
          ...template,
          id: nullActivityId,
          gpcReferenceNumber: "I.1.4",
          co2eq: 777n,
        },
      ]);
      // Equal timestamps are common in bulk imports. The lowest id wins
      // among the earliest activities, regardless of insertion order.
      const suffix = randomUUID().slice(1);
      await db.models.ActivityValue.bulkCreate([
        {
          id: `f${suffix}`,
          inventoryValueId: omittedId,
          datasourceId: valueSource,
          co2eq: 0n,
          created: new Date("2024-01-01"),
        },
        {
          id: `1${suffix}`,
          inventoryValueId: omittedId,
          datasourceId: activitySource,
          co2eq: -9007199254740993n,
          created: new Date("2024-01-01"),
        },
        {
          id: randomUUID(),
          inventoryValueId: omittedId,
          datasourceId: valueSource,
          co2eq: 5n,
          created: new Date("2024-01-02"),
        },
        {
          id: randomUUID(),
          inventoryValueId: nullActivityId,
          co2eq: undefined,
        },
      ]);

      const params = Promise.resolve({
        inventory: inventory.inventoryId,
        sectorName: "stationary-energy",
      });
      const full = await getBreakdown(mockRequest(), { params });
      const summary = await getBreakdown(summaryRequest(), { params });

      await expectStatusCode(full, 200);
      await expectStatusCode(summary, 200);
      const fullData = (await full.json()).data;
      const summaryData = (await summary.json()).data;
      const sortRows = <
        T extends { activityTitle: string; datasource_id: string | null },
      >(
        rows: T[],
      ): T[] =>
        rows
          .slice()
          .sort(
            (a, b) =>
              a.activityTitle.localeCompare(b.activityTitle) ||
              (a.datasource_id ?? "").localeCompare(b.datasource_id ?? ""),
          );
      const summarize = (
        rows: Array<{
          activityTitle: string;
          datasource_id: string | null;
          activities: unknown[];
        }>,
      ) => sortRows(rows.map((row) => ({ ...row, activities: [] })));

      expect({
        ...summaryData,
        byScope: sortRows(summaryData.byScope),
        omittedFromTotal: sortRows(summaryData.omittedFromTotal),
      }).toEqual({
        ...fullData,
        byScope: summarize(fullData.byScope),
        omittedFromTotal: summarize(fullData.omittedFromTotal),
      });
      expect(fullData.omittedFromTotal[0].activities).toHaveLength(3);
      expect(summaryData.grossTotalEmissions).toBe("1250");
      expect(summaryData.byScope).toContainEqual(
        expect.objectContaining({
          activityTitle: "Residential buildings",
          datasource_id: valueSource,
          totalEmissions: "289",
          scopes: { "1": "289" },
          percentage: 23,
        }),
      );
      expect(summaryData.omittedFromTotal).toEqual([
        expect.objectContaining({
          gpcReferenceNumber: "I.1.2",
          totalEmissions: "-9007199254740988",
          scopes: { "1": "-9007199254740988" },
          percentage: null,
          datasource_id: activitySource,
          activities: [],
        }),
      ]);
    } finally {
      await db.models.ActivityValue.destroy({
        where: { inventoryValueId: { [Op.in]: newIds } },
      });
      await db.models.InventoryValue.destroy({
        where: { id: { [Op.in]: newIds } },
      });
    }
  });

  it("preserves legacy Decimal rounding when activity sums exceed its precision", async () => {
    const valueId = randomUUID();
    try {
      await db.models.InventoryValue.create({
        ...inventoryValuesData[2],
        id: valueId,
        gpcReferenceNumber: "I.1.5",
        co2eq: 1n,
        omitFromTotal: true,
      });
      await db.models.ActivityValue.bulkCreate(
        Array.from({ length: 12 }, () => ({
          id: randomUUID(),
          inventoryValueId: valueId,
          co2eq: 9223372036854775807n,
        })),
      );
      const params = Promise.resolve({
        inventory: inventory.inventoryId,
        sectorName: "stationary-energy",
      });
      const full = await getBreakdown(mockRequest(), { params });
      const summary = await getBreakdown(summaryRequest(), { params });

      await expectStatusCode(full, 200);
      await expectStatusCode(summary, 200);
      const [fullRow] = (await full.json()).data.omittedFromTotal;
      const [summaryRow] = (await summary.json()).data.omittedFromTotal;
      expect(fullRow.activities).toHaveLength(12);
      expect(summaryRow).toEqual({ ...fullRow, activities: [] });
      expect(summaryRow.totalEmissions).toBe("110680464442257309690");
    } finally {
      await db.models.ActivityValue.destroy({
        where: { inventoryValueId: valueId },
      });
      await db.models.InventoryValue.destroy({ where: { id: valueId } });
    }
  });

  it.each([false, true])(
    "counts an unsplit subsector without a scope column with activities = %s",
    async (withActivities) => {
      const valueId = randomUUID();
      try {
        await db.models.InventoryValue.create({
          ...inventoryValuesData[0],
          id: valueId,
          subCategoryId: undefined,
          gpcReferenceNumber: "I.2",
          co2eq: 901n,
        });
        if (withActivities) {
          await db.models.ActivityValue.create({
            id: randomUUID(),
            inventoryValueId: valueId,
            co2eq: 120n,
          });
        }
        const params = Promise.resolve({
          inventory: inventory.inventoryId,
          sectorName: "stationary-energy",
        });
        const full = await getBreakdown(mockRequest(), { params });
        const summary = await getBreakdown(summaryRequest(), { params });

        await expectStatusCode(full, 200);
        await expectStatusCode(summary, 200);
        const selectUnsplit = (body: {
          data: { byScope: { unsplitReferences?: string[] }[] };
        }) =>
          body.data.byScope.find((row) =>
            row.unsplitReferences?.includes("I.2"),
          );
        const fullData = await full.json();
        const summaryData = await summary.json();
        const fullRow = selectUnsplit(fullData);
        expect(fullRow).toBeDefined();
        expect(selectUnsplit(summaryData)).toEqual({
          ...fullRow,
          totalEmissions: withActivities ? "1070" : "1851",
          scopes: { "1": "950" },
          unsplitReferences: ["I.2"],
          activities: [],
        });
        expect(summaryData.data.grossTotalEmissions).toBe(
          withActivities ? "1370" : "2151",
        );
        expect(fullData.data.grossTotalEmissions).toBe(
          summaryData.data.grossTotalEmissions,
        );
      } finally {
        await db.models.ActivityValue.destroy({
          where: { inventoryValueId: valueId },
        });
        await db.models.InventoryValue.destroy({ where: { id: valueId } });
      }
    },
  );
});
