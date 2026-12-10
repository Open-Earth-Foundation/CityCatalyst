/**
 * IMP-007: createMissingCities creates city + inventory shells, then the
 * worker imports. A second run does not duplicate the city.
 */
import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import env from "@next/env";
import { db } from "@/models";
import {
  testUserID,
  lettersFromUuid,
  ecrfCsv as ecrfCsvFor,
  seedImportUser,
  seedImportCatalog,
  cleanupImportCatalog,
  cleanupImportJobs,
  cleanupImportCities,
  type ImportCatalog,
} from "../helpers/bulkInventoryImportFixtures";
import {
  BulkInventoryImportItemStatus,
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import { DEFAULT_PROJECT_ID } from "@/util/constants";
import { BulkInventoryImportEnqueueService } from "@/backend/BulkInventoryImportEnqueueService";
import { createBulkInventoryImportZip } from "@/backend/BulkInventoryImportZip";
import { BulkInventoryImportWorkerService } from "@/backend/BulkInventoryImportWorkerService";
import OpenClimateService from "@/backend/OpenClimateService";
import CityBoundaryService from "@/backend/CityBoundaryService";
import { formatStoredLocode } from "@/backend/BulkInventoryImportMatcher";

const PREFIX = `XX_IMP007_${randomUUID().slice(0, 8)}`;
const GPC_REF = `${PREFIX}.1.1`;

const ecrfCsv = (total: number) => ecrfCsvFor(GPC_REF, total);

describe("Bulk inventory import createMissingCities", () => {
  const createdCityIds: string[] = [];
  const createdProjectIds: string[] = [];
  const jobIds: string[] = [];
  const catalog: ImportCatalog = {};
  const locodeToken = lettersFromUuid(3);
  const locode = formatStoredLocode(`XX-${locodeToken}`);
  const nameOnlyCity = `${PREFIX}_Ghost`;

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    await seedImportUser();

    jest
      .spyOn(OpenClimateService, "getCityName")
      .mockResolvedValue(null as never);
    jest
      .spyOn(OpenClimateService, "getPopulationData")
      .mockResolvedValue({ error: "skip" } as never);
    jest
      .spyOn(OpenClimateService, "searchCities")
      .mockResolvedValue([] as never);
    jest
      .spyOn(CityBoundaryService, "getCityBoundary")
      .mockRejectedValue(new Error("skip") as never);

    await seedImportCatalog(catalog, PREFIX, GPC_REF);
  });

  afterAll(async () => {
    await cleanupImportJobs(jobIds);
    await cleanupImportCities(createdCityIds);
    if (createdProjectIds.length) {
      await db.models.Project.destroy({
        where: { projectId: createdProjectIds },
      });
    }
    await cleanupImportCatalog(catalog);
    jest.restoreAllMocks();
    if (db.sequelize) await db.sequelize.close();
  });

  it("leaves unmatched files unmatched when createMissingCities is false", async () => {
    const zip = await createBulkInventoryImportZip({
      [`XX-${locodeToken}-2023.csv`]: ecrfCsv(1),
    });
    const result = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp007-no-create.zip",
      userId: testUserID,
      createMissingCities: false,
    });
    jobIds.push(result.jobId);
    expect(result.unmatchedCount).toBe(1);

    const cities = await db.models.City.findAll({
      where: { locode },
    });
    expect(cities).toHaveLength(0);
  });

  it("creates a city + inventory for a new locode, imports, and does not duplicate on a second run", async () => {
    const zip = await createBulkInventoryImportZip({
      [`XX-${locodeToken}-2023.csv`]: ecrfCsv(-239.5),
    });

    const first = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp007-create.zip",
      userId: testUserID,
      createMissingCities: true,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      gwp: GlobalWarmingPotentialTypeEnum.ar6,
    });
    jobIds.push(first.jobId);
    expect(first.unmatchedCount).toBe(0);
    expect(first.itemCount).toBe(1);

    const items = await db.models.BulkInventoryImportItem.findAll({
      where: { jobId: first.jobId },
    });
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe(BulkInventoryImportItemStatus.PENDING);
    expect(items[0].cityId).toBeTruthy();
    expect(items[0].inventoryId).toBeTruthy();
    expect(items[0].locode).toBe(locode);
    expect(items[0].warnings).toEqual(
      expect.arrayContaining(["created_city", "created_inventory"]),
    );
    createdCityIds.push(items[0].cityId!);

    const cityUser = await db.models.CityUser.findOne({
      where: { cityId: items[0].cityId!, userId: testUserID },
    });
    expect(cityUser).not.toBeNull();

    const processed = await BulkInventoryImportWorkerService.processDueJobs(
      10,
      first.jobId,
    );
    expect(processed.itemsProcessed).toBeGreaterThanOrEqual(1);

    const importedItem = await db.models.BulkInventoryImportItem.findByPk(
      items[0].id,
    );
    expect(importedItem?.status).toBe("completed");

    const inventoryValue = await db.models.InventoryValue.findOne({
      where: {
        inventoryId: items[0].inventoryId!,
        gpcReferenceNumber: GPC_REF,
      },
    });
    expect(inventoryValue).not.toBeNull();
    expect(BigInt(inventoryValue!.co2eq as unknown as string)).toBe(-239500n);

    const activity = await db.models.ActivityValue.findOne({
      where: { inventoryValueId: inventoryValue!.id },
    });
    expect(activity).not.toBeNull();
    expect(BigInt(activity!.co2eq as unknown as string)).toBe(-239500n);

    const second = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp007-create-again.zip",
      userId: testUserID,
      createMissingCities: true,
    });
    jobIds.push(second.jobId);

    const cities = await db.models.City.findAll({ where: { locode } });
    expect(cities).toHaveLength(1);
    expect(cities[0].cityId).toBe(items[0].cityId);

    const secondItems = await db.models.BulkInventoryImportItem.findAll({
      where: { jobId: second.jobId },
    });
    expect(secondItems[0].cityId).toBe(items[0].cityId);
    expect(secondItems[0].status).toBe(BulkInventoryImportItemStatus.PENDING);
    expect(secondItems[0].warnings ?? []).not.toContain("created_city");
  });

  it("creates a city in this project when the locode already belongs to another", async () => {
    const sharedToken = lettersFromUuid(3);
    const sharedLocode = formatStoredLocode(`XX-${sharedToken}`);
    const defaultProject = await db.models.Project.findByPk(DEFAULT_PROJECT_ID);
    expect(defaultProject).not.toBeNull();
    const otherProject = await db.models.Project.create({
      projectId: randomUUID(),
      name: `${PREFIX} other`,
      description: `${PREFIX} other project`,
      cityCountLimit: 10,
      organizationId: defaultProject!.organizationId,
    });
    const otherCity = await db.models.City.create({
      cityId: randomUUID(),
      name: `${PREFIX} other city`,
      locode: sharedLocode,
      projectId: otherProject.projectId,
    });
    createdCityIds.push(otherCity.cityId);
    createdProjectIds.push(otherProject.projectId);

    const zip = await createBulkInventoryImportZip({
      [`XX-${sharedToken}-2022.csv`]: ecrfCsv(12),
    });
    const first = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2022,
      zipBuffer: zip,
      zipFileName: "cc1022-other-project.zip",
      userId: testUserID,
      createMissingCities: true,
      replaceExisting: true,
    });
    jobIds.push(first.jobId);

    const item = await db.models.BulkInventoryImportItem.findOne({
      where: { jobId: first.jobId },
    });
    expect(item?.status).toBe(BulkInventoryImportItemStatus.PENDING);
    expect(item?.errorLog).toBeNull();
    expect(item?.cityId).toBeTruthy();
    expect(item?.cityId).not.toBe(otherCity.cityId);
    createdCityIds.push(item!.cityId!);

    const created = await db.models.City.findByPk(item!.cityId!);
    expect(created?.projectId).toBe(DEFAULT_PROJECT_ID);
    expect(created?.locode).toBe(sharedLocode);

    const second = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2022,
      zipBuffer: zip,
      zipFileName: "cc1022-other-project-again.zip",
      userId: testUserID,
      createMissingCities: true,
      replaceExisting: true,
    });
    jobIds.push(second.jobId);
    const secondItem = await db.models.BulkInventoryImportItem.findOne({
      where: { jobId: second.jobId },
    });
    expect(secondItem?.cityId).toBe(item!.cityId);
    expect(secondItem?.inventoryId).toBe(item!.inventoryId);
    expect(secondItem?.warnings ?? []).not.toContain("created_city");

    const sameLocode = await db.models.City.findAll({
      where: { locode: sharedLocode },
    });
    expect(sameLocode).toHaveLength(2);
    const inventories = await db.models.Inventory.findAll({
      where: { cityId: item!.cityId!, year: 2022 },
    });
    expect(inventories).toHaveLength(1);
  });

  it("creates a name-only CRFFormat city when no locode exists", async () => {
    const zip = await createBulkInventoryImportZip({
      [`${nameOnlyCity}_CRFFormat_2023_20260917.csv`]: ecrfCsv(10),
    });
    const result = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp007-name.zip",
      userId: testUserID,
      createMissingCities: true,
    });
    jobIds.push(result.jobId);
    expect(result.unmatchedCount).toBe(0);

    const item = await db.models.BulkInventoryImportItem.findOne({
      where: { jobId: result.jobId },
    });
    expect(item?.cityId).toBeTruthy();
    createdCityIds.push(item!.cityId!);

    const city = await db.models.City.findByPk(item!.cityId!);
    expect(city?.name).toBe(nameOnlyCity);
    expect(city?.locode == null || city?.locode === "").toBe(true);
  });
});
