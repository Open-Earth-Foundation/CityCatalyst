import { randomUUID } from "node:crypto";
import { db } from "@/models";
import { Roles } from "@/util/types";

export const testUserID = "beb9634a-b68c-4c1b-a20b-2ab0ced5e3c2";

export async function seedImportUser() {
  await db.models.User.upsert({
    userId: testUserID,
    name: "Test User",
    email: "test@example.com",
    role: Roles.Admin,
  });
}

export function lettersFromUuid(count: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const hex = randomUUID().replace(/-/g, "");
  let out = "";
  for (let i = 0; i < count; i++) {
    out += alphabet[parseInt(hex[i * 2] ?? "0", 16) % alphabet.length];
  }
  return out;
}

export function ecrfCsv(gpcRef: string, totalCO2e: number): string {
  return [
    "GPC ref. no.,CRF - Sector,CRF - Sub-sector,Scope,GHGs (metric tonnes CO2e) - Total CO2e",
    `${gpcRef},Stationary Energy,Residential Buildings,1,${totalCO2e}`,
    "",
  ].join("\n");
}

export function longTidyCsv(): string {
  return "Year,Sector,GHG Emissions\n2023,Stationary Energy,100\n";
}

export interface ImportCatalog {
  sectorId?: string;
  subsectorId?: string;
  subcategoryId?: string;
  createdScopeId?: string | null;
}

export async function seedImportCatalog(
  catalog: ImportCatalog,
  prefix: string,
  gpcRef: string,
) {
  let scope = await db.models.Scope.findOne({ where: { scopeName: "1" } });
  if (!scope) {
    scope = await db.models.Scope.create({
      scopeId: randomUUID(),
      scopeName: "1",
    });
    catalog.createdScopeId = scope.scopeId;
  }

  const sector = await db.models.Sector.create({
    sectorId: randomUUID(),
    sectorName: `${prefix} AFOLU`,
  });
  catalog.sectorId = sector.sectorId;
  const subsector = await db.models.SubSector.create({
    subsectorId: randomUUID(),
    sectorId: sector.sectorId,
    subsectorName: `${prefix} land`,
    scopeId: scope.scopeId,
  });
  catalog.subsectorId = subsector.subsectorId;
  const subcategory = await db.models.SubCategory.create({
    subcategoryId: randomUUID(),
    subsectorId: subsector.subsectorId,
    subcategoryName: `${prefix} land remaining`,
    referenceNumber: gpcRef,
    scopeId: scope.scopeId,
  });
  catalog.subcategoryId = subcategory.subcategoryId;
}

export async function cleanupImportCatalog(catalog: ImportCatalog) {
  const { subcategoryId, subsectorId, sectorId, createdScopeId } = catalog;
  if (subcategoryId) {
    await db.models.SubCategory.destroy({
      where: { subcategoryId },
    });
  }
  if (subsectorId) {
    await db.models.SubSector.destroy({ where: { subsectorId } });
  }
  if (sectorId) {
    await db.models.Sector.destroy({ where: { sectorId } });
  }
  if (createdScopeId) {
    await db.models.Scope.destroy({ where: { scopeId: createdScopeId } });
  }
}

export async function cleanupImportJobs(ids: string[]) {
  if (ids.length)
    await db.models.BulkInventoryImportJob.destroy({ where: { id: ids } });
}

export async function cleanupImportCities(cityIds: string[]) {
  if (!cityIds.length) return;
  // City delete SET NULLs IngestJob.city_id and trips IngestJob_scope_check.
  await db.models.IngestItem.destroy({
    where: { targetCityId: cityIds },
  });
  await db.models.IngestDocument.destroy({
    where: { cityId: cityIds },
  });
  await db.models.IngestJob.destroy({
    where: { cityId: cityIds },
  });
  await db.models.Population.destroy({
    where: { cityId: cityIds },
  });
  await db.models.CityUser.destroy({
    where: { cityId: cityIds },
  });
  const inventories = await db.models.Inventory.findAll({
    where: { cityId: cityIds },
  });
  const inventoryIds = inventories.map((inv) => inv.inventoryId);
  if (inventoryIds.length) {
    await db.models.ImportedInventoryFile.destroy({
      where: { inventoryId: inventoryIds },
    });
    const values = await db.models.InventoryValue.findAll({
      where: { inventoryId: inventoryIds },
    });
    const valueIds = values.map((value) => value.id);
    if (valueIds.length) {
      const activities = await db.models.ActivityValue.findAll({
        where: { inventoryValueId: valueIds },
      });
      const activityIds = activities.map((activity) => activity.id);
      if (activityIds.length) {
        await db.models.GasValue.destroy({
          where: { activityValueId: activityIds },
        });
      }
      await db.models.GasValue.destroy({
        where: { inventoryValueId: valueIds },
      });
      await db.models.ActivityValue.destroy({
        where: { inventoryValueId: valueIds },
      });
      await db.models.InventoryValue.destroy({
        where: { inventoryId: inventoryIds },
      });
    }
    await db.models.Inventory.destroy({
      where: { inventoryId: inventoryIds },
    });
  }
  await db.models.City.destroy({ where: { cityId: cityIds } });
}
