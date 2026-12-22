/**
 * IMP-006: worker auto-imports eCRF files (including negative CO2e) and fails
 * non-eCRF items with not_ecrf without calling OpenAI.
 */
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import env from "@next/env";
import { db } from "@/models";
import {
  testUserID,
  longTidyCsv,
  ecrfCsv as ecrfCsvFor,
  seedImportUser,
  seedImportCatalog,
  cleanupImportCatalog,
  cleanupImportJobs,
  cleanupImportCities,
  type ImportCatalog,
} from "../helpers/bulkInventoryImportFixtures";
import {
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import { DEFAULT_PROJECT_ID } from "@/util/constants";
import { BulkInventoryImportEnqueueService } from "@/backend/BulkInventoryImportEnqueueService";
import { createBulkInventoryImportZip } from "@/backend/BulkInventoryImportZip";
import { BulkInventoryImportWorkerService } from "@/backend/BulkInventoryImportWorkerService";
import { getEmissionResults } from "@/backend/ResultsService";

const PREFIX = `XX_IMP006_${randomUUID().slice(0, 8)}`;
const GPC_REF = `${PREFIX}.1.1`;

const ecrfCsv = (total: number) => ecrfCsvFor(GPC_REF, total);

describe("Bulk inventory import worker", () => {
  const createdCityIds: string[] = [];
  let jobId: string;
  let removalInventoryId: string;
  let positiveInventoryId: string;
  const catalog: ImportCatalog = {};

  beforeAll(async () => {
    env.loadEnvConfig(process.cwd());
    await db.initialize();
    await seedImportUser();

    await seedImportCatalog(catalog, PREFIX, GPC_REF);
  });

  afterAll(async () => {
    await cleanupImportJobs(jobId ? [jobId] : []);
    await cleanupImportCities(createdCityIds);
    await cleanupImportCatalog(catalog);
    if (db.sequelize) await db.sequelize.close();
  });

  it("imports two eCRF files including a removal and fails a non-eCRF file without OpenAI", async () => {
    const removalName = `${PREFIX}_Removal`;
    const positiveName = `${PREFIX}_Positive`;
    const junkName = `${PREFIX}_Junk`;

    const removalCity = await db.models.City.create({
      cityId: randomUUID(),
      name: removalName,
      projectId: DEFAULT_PROJECT_ID,
    });
    const positiveCity = await db.models.City.create({
      cityId: randomUUID(),
      name: positiveName,
      projectId: DEFAULT_PROJECT_ID,
    });
    const junkCity = await db.models.City.create({
      cityId: randomUUID(),
      name: junkName,
      projectId: DEFAULT_PROJECT_ID,
    });
    createdCityIds.push(
      removalCity.cityId,
      positiveCity.cityId,
      junkCity.cityId,
    );

    const removalInventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: removalCity.cityId,
      inventoryName: `${removalName} 2023`,
      year: 2023,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
    const positiveInventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: positiveCity.cityId,
      inventoryName: `${positiveName} 2023`,
      year: 2023,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
    await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: junkCity.cityId,
      inventoryName: `${junkName} 2023`,
      year: 2023,
      inventoryType: InventoryTypeEnum.GPC_BASIC,
      globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
    });
    removalInventoryId = removalInventory.inventoryId;
    positiveInventoryId = positiveInventory.inventoryId;

    const zip = await createBulkInventoryImportZip({
      [`${removalName}_CRFFormat_2023_20260917.csv`]: ecrfCsv(-239.5),
      [`${positiveName}_CRFFormat_2023_20260917.csv`]: ecrfCsv(10),
      [`${junkName}_CRFFormat_2023_20260917.csv`]: longTidyCsv(),
    });

    const enqueued = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp006.zip",
      userId: testUserID,
    });
    jobId = enqueued.jobId;
    expect(enqueued.itemCount).toBe(3);
    expect(enqueued.unmatchedCount).toBe(0);

    const processed = await BulkInventoryImportWorkerService.processDueJobs(
      10,
      enqueued.jobId,
    );
    expect(processed.itemsProcessed).toBe(3);

    const items = await db.models.BulkInventoryImportItem.findAll({
      where: { jobId },
    });
    const byCity = new Map(items.map((item) => [item.cityId, item]));

    const removalItem = byCity.get(removalCity.cityId);
    const positiveItem = byCity.get(positiveCity.cityId);
    const junkItem = byCity.get(junkCity.cityId);
    expect(removalItem?.status).toBe("completed");
    expect(positiveItem?.status).toBe("completed");
    expect(junkItem?.status).toBe("failed");
    expect(junkItem?.errorCode).toBe("not_ecrf");
    expect(junkItem?.errorLog).toMatch(/not_ecrf/);

    const removalValue = await db.models.InventoryValue.findOne({
      where: {
        inventoryId: removalInventoryId,
        gpcReferenceNumber: GPC_REF,
      },
    });
    expect(removalValue).not.toBeNull();
    expect(BigInt(removalValue!.co2eq as unknown as string)).toBe(-239500n);

    const removalActivity = await db.models.ActivityValue.findOne({
      where: { inventoryValueId: removalValue!.id },
    });
    expect(removalActivity).not.toBeNull();
    expect(BigInt(removalActivity!.co2eq as unknown as string)).toBe(-239500n);

    const results = await getEmissionResults(removalInventoryId);
    expect(results.removals?.toNumber()).toBe(-239500);

    const positiveValue = await db.models.InventoryValue.findOne({
      where: {
        inventoryId: positiveInventoryId,
        gpcReferenceNumber: GPC_REF,
      },
    });
    expect(positiveValue).not.toBeNull();
    expect(BigInt(positiveValue!.co2eq as unknown as string)).toBe(10000n);

    const job = await db.models.BulkInventoryImportJob.findByPk(jobId);
    expect(job?.status).toBe("completed");
    expect(job?.importedCount).toBe(2);
    expect(job?.failedCount).toBe(1);
  });

  it("claims pending items atomically so two workers cannot import the same file", async () => {
    const nameA = `${PREFIX}_ClaimA`;
    const nameB = `${PREFIX}_ClaimB`;

    const cityA = await db.models.City.create({
      cityId: randomUUID(),
      name: nameA,
      projectId: DEFAULT_PROJECT_ID,
    });
    const cityB = await db.models.City.create({
      cityId: randomUUID(),
      name: nameB,
      projectId: DEFAULT_PROJECT_ID,
    });
    createdCityIds.push(cityA.cityId, cityB.cityId);

    for (const city of [cityA, cityB]) {
      await db.models.Inventory.create({
        inventoryId: randomUUID(),
        cityId: city.cityId,
        inventoryName: `${city.name} 2023`,
        year: 2023,
        inventoryType: InventoryTypeEnum.GPC_BASIC,
        globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum.ar6,
      });
    }

    const zip = await createBulkInventoryImportZip({
      [`${nameA}_CRFFormat_2023_20260917.csv`]: ecrfCsv(1),
      [`${nameB}_CRFFormat_2023_20260917.csv`]: ecrfCsv(2),
    });
    const enqueued = await BulkInventoryImportEnqueueService.enqueue({
      projectId: DEFAULT_PROJECT_ID,
      year: 2023,
      zipBuffer: zip,
      zipFileName: "imp006-claim.zip",
      userId: testUserID,
    });
    const claimJobId = enqueued.jobId;
    expect(enqueued.itemCount).toBe(2);

    const [batch1, batch2] = await Promise.all([
      BulkInventoryImportWorkerService.claimPendingItems(10, claimJobId),
      BulkInventoryImportWorkerService.claimPendingItems(10, claimJobId),
    ]);

    const ids1 = new Set(batch1.map((item) => item.id));
    const ids2 = new Set(batch2.map((item) => item.id));
    for (const id of ids1) {
      expect(ids2.has(id)).toBe(false);
    }
    expect(ids1.size + ids2.size).toBe(2);
    expect(
      [...batch1, ...batch2].every((item) => item.status === "importing"),
    ).toBe(true);

    await db.models.BulkInventoryImportJob.destroy({
      where: { id: claimJobId },
    });
  });
});
