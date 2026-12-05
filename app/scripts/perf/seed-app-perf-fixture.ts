/**
 * Deterministic fixture for application-performance measurements.
 *
 * Creates one user who can open:
 *  - a populated city with ten inventories (2015-2024), HIAP rankings and population rows;
 *  - an empty city without inventories.
 *
 * The 2024 inventory carries the three shapes the sector results view has to handle:
 *  - Stationary Energy: activity-heavy (PERF_HEAVY_ACTIVITIES_PER_VALUE activities per value);
 *  - Transportation: a handful of activities;
 *  - Waste, IPPU, AFOLU: values without activities, including negative and omitted rows.
 * The 2023 inventory has a medium Stationary Energy sector for a scaling curve.
 *
 * Everything is synthetic. The script refuses to run against a database whose name does not
 * contain "perf" and can be re-run to reset the fixture.
 *
 *   DATABASE_NAME=cc_app_perf npx tsx scripts/perf/seed-app-perf-fixture.ts
 */
import { db } from "@/models";
import env from "@next/env";
import bcrypt from "bcrypt";
import fs from "node:fs";
import { QueryTypes, type Transaction } from "sequelize";

const IDS = {
  user: "5eed0000-0000-4000-8000-000000000001",
  organization: "5eed0000-0000-4000-8000-000000000002",
  project: "5eed0000-0000-4000-8000-000000000003",
  populatedCity: "5eed0000-0000-4000-8000-000000000004",
  emptyCity: "5eed0000-0000-4000-8000-000000000005",
  datasourceA: "5eed0000-0000-4000-8000-000000000020",
  datasourceB: "5eed0000-0000-4000-8000-000000000021",
  theme: "d1b2e3f4-5678-90ab-cdef-1234567890b1", // violet_theme
};
const MODULE_IDS = [
  "077690c6-6fa3-44e1-84b7-6d758a6a4d88", // GHGI
  "9ee0e1ea-94ea-4329-b156-28d10ecd0ff8", // HIAP
  "3d1a4b2c-8e7f-4d5a-9c6b-1f2e3d4c5b6a", // CCRA
];
const EMAIL = "perf-user@citycatalyst.local";
const PASSWORD = process.env.PERF_FIXTURE_PASSWORD ?? "PerfUser!2026";
const LOCODE = "BR RIO";
const FIRST_YEAR = 2015;
const LAST_YEAR = 2024;
const HEAVY_PER_VALUE = Number(
  process.env.PERF_HEAVY_ACTIVITIES_PER_VALUE ?? 960,
);
const MEDIUM_PER_VALUE = Number(
  process.env.PERF_MEDIUM_ACTIVITIES_PER_VALUE ?? 100,
);

const inventoryId = (year: number) => `5eed0000-0000-4000-8000-000000${year}00`;

/** Stable pseudo-random integer in [0, modulo) derived from a text key, in SQL. */
const sqlHash = (keyExpr: string, modulo: number) =>
  `(('x' || substr(md5(${keyExpr}), 1, 8))::bit(32)::bigint % ${modulo})`;

async function run(sql: string, transaction: Transaction, replacements = {}) {
  await db.sequelize!.query(sql, { transaction, replacements });
}

async function resetFixture(transaction: Transaction) {
  const cities = [IDS.populatedCity, IDS.emptyCity];
  const inv = `SELECT inventory_id FROM "Inventory" WHERE city_id IN (:cities)`;
  const iv = `SELECT id FROM "InventoryValue" WHERE inventory_id IN (${inv})`;
  const statements = [
    `DELETE FROM "HighImpactActionRanked" WHERE hia_ranking_id IN
       (SELECT id FROM "HighImpactActionRanking" WHERE inventory_id IN (${inv}))`,
    `DELETE FROM "HighImpactActionRanking" WHERE inventory_id IN (${inv})`,
    `DELETE FROM "ActivityValue" WHERE inventory_value_id IN (${iv})`,
    `DELETE FROM "InventoryValue" WHERE inventory_id IN (${inv})`,
    `UPDATE "User" SET default_inventory_id = NULL, default_city_id = NULL WHERE user_id = :user`,
    `DELETE FROM "Inventory" WHERE city_id IN (:cities)`,
    `DELETE FROM "Population" WHERE city_id IN (:cities)`,
    `DELETE FROM "CityUser" WHERE city_id IN (:cities)`,
    `DELETE FROM "City" WHERE city_id IN (:cities)`,
    `DELETE FROM "ProjectModules" WHERE project_id = :project`,
    `DELETE FROM "Project" WHERE project_id = :project`,
    `DELETE FROM "Organization" WHERE organization_id = :organization`,
    `DELETE FROM "User" WHERE user_id = :user`,
    `DELETE FROM "DataSourceI18n" WHERE datasource_id IN (:datasources)`,
  ];
  for (const sql of statements) {
    await run(sql, transaction, {
      cities,
      user: IDS.user,
      project: IDS.project,
      organization: IDS.organization,
      datasources: [IDS.datasourceA, IDS.datasourceB],
    });
  }
}

async function seedTenancy(transaction: Transaction) {
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  await run(
    `INSERT INTO "Organization" (organization_id, name, contact_email, theme_id, active, plan_type, created, last_updated)
     VALUES (:organization, 'ZZ Perf Organization', :email, :theme, true, 'paid', now(), now())`,
    transaction,
    { organization: IDS.organization, email: EMAIL, theme: IDS.theme },
  );
  await run(
    `INSERT INTO "Project" (project_id, organization_id, city_count_limit, name, description, created, last_updated)
     VALUES (:project, :organization, 10, 'ZZ Perf Project', 'Synthetic application-performance fixture', now(), now())`,
    transaction,
    { project: IDS.project, organization: IDS.organization },
  );
  await run(
    `INSERT INTO "ProjectModules" (id, project_id, module_id, created, last_updated)
     SELECT md5('zzperf-pm-' || m)::uuid, :project, m::uuid, now(), now() FROM unnest(ARRAY[:modules]) AS m`,
    transaction,
    { project: IDS.project, modules: MODULE_IDS },
  );
  await run(
    `INSERT INTO "City" (city_id, locode, name, country, region, country_locode, region_locode, area, project_id, created, last_updated)
     VALUES (:populated, :locode, 'ZZ Perf Populated City', 'Brazil', 'Rio de Janeiro', 'BR', 'BR-RJ', 1200, :project, now(), now()),
            (:empty, 'BR ZZE', 'ZZ Perf Empty City', 'Brazil', 'Rio de Janeiro', 'BR', 'BR-RJ', 300, :project, now(), now())`,
    transaction,
    {
      populated: IDS.populatedCity,
      empty: IDS.emptyCity,
      locode: LOCODE,
      project: IDS.project,
    },
  );
  await run(
    `INSERT INTO "User" (user_id, name, email, password_hash, role, preferred_language, created, last_updated)
     VALUES (:user, 'ZZ Perf User', :email, :passwordHash, 'user', 'en', now(), now())`,
    transaction,
    { user: IDS.user, email: EMAIL, passwordHash },
  );
  await run(
    `INSERT INTO "CityUser" (city_user_id, user_id, city_id, created, last_updated)
     SELECT md5('zzperf-cu-' || c)::uuid, :user, c::uuid, now(), now() FROM unnest(ARRAY[:cities]) AS c`,
    transaction,
    { user: IDS.user, cities: [IDS.populatedCity, IDS.emptyCity] },
  );
  await run(
    `INSERT INTO "DataSourceI18n" (datasource_id, datasource_name, source_type, created, last_updated)
     VALUES (:a, 'ZZ Perf Third-Party Dataset', 'third_party', now(), now()),
            (:b, 'ZZ Perf Imported File', 'file_import', now(), now())`,
    transaction,
    { a: IDS.datasourceA, b: IDS.datasourceB },
  );
  await run(
    `INSERT INTO "Population" (city_id, year, population, country_population, region_population, created, last_updated)
     SELECT :populated, y, 6000000 + (y - ${FIRST_YEAR}) * 45000, 200000000 + (y - ${FIRST_YEAR}) * 1500000,
            16000000 + (y - ${FIRST_YEAR}) * 90000, now(), now()
     FROM generate_series(${FIRST_YEAR}, ${LAST_YEAR}) AS y`,
    transaction,
    { populated: IDS.populatedCity },
  );
  await run(
    `INSERT INTO "Population" (city_id, year, population, country_population, region_population, created, last_updated)
     VALUES (:empty, ${LAST_YEAR}, 250000, 213500000, 16810000, now(), now())`,
    transaction,
    { empty: IDS.emptyCity },
  );
}

async function seedInventories(transaction: Transaction) {
  for (let year = FIRST_YEAR; year <= LAST_YEAR; year++) {
    const id = inventoryId(year);
    await run(
      `INSERT INTO "Inventory" (inventory_id, inventory_name, year, city_id, is_public, inventory_type, global_warming_potential_type, created, last_updated)
       VALUES (:id, :name, :year, :city, false, 'gpc_basic_plus', 'ar6', now(), now())`,
      transaction,
      {
        id,
        year,
        city: IDS.populatedCity,
        name: `ZZ Perf Populated City - ${year}`,
      },
    );
    // One value per sub-category (sectors I-III).
    await run(
      `INSERT INTO "InventoryValue" (id, inventory_id, sector_id, sub_sector_id, sub_category_id, gpc_reference_number,
                                     co2eq, co2eq_years, activity_units, input_methodology, omit_from_total, datasource_id, created, last_updated)
       SELECT md5('zzperf-iv-' || :id || sc.reference_number)::uuid, :id, ss.sector_id, ss.subsector_id, sc.subcategory_id,
              sc.reference_number,
              1000000 + ${sqlHash(`'co2-' || :id || sc.reference_number`, 9000000)},
              100, 'units-kilowatt-hours', 'direct-measure', false,
              CASE ${sqlHash("'ds-' || sc.reference_number", 4)} WHEN 0 THEN :dsA::uuid ELSE NULL END,
              now(), now()
       FROM "SubCategory" sc
       JOIN "SubSector" ss ON ss.subsector_id = sc.subsector_id
       JOIN "Sector" s ON s.sector_id = ss.sector_id
       WHERE s.reference_number IN ('I', 'II', 'III')`,
      transaction,
      { id, dsA: IDS.datasourceA },
    );
    // IPPU and AFOLU are reported at sub-sector level; V.2 is a net removal.
    await run(
      `INSERT INTO "InventoryValue" (id, inventory_id, sector_id, sub_sector_id, gpc_reference_number,
                                     co2eq, co2eq_years, input_methodology, omit_from_total, created, last_updated)
       SELECT md5('zzperf-iv-' || :id || ss.reference_number)::uuid, :id, ss.sector_id, ss.subsector_id, ss.reference_number,
              (CASE WHEN ss.reference_number = 'V.2' THEN -1 ELSE 1 END)
                * (500000 + ${sqlHash(`'co2-' || :id || ss.reference_number`, 4000000)}),
              100, 'direct-measure', false, now(), now()
       FROM "SubSector" ss
       JOIN "Sector" s ON s.sector_id = ss.sector_id
       WHERE s.reference_number IN ('IV', 'V')`,
      transaction,
      { id },
    );
  }

  // Shapes the sector view must handle, on every inventory: an omitted Waste row, a
  // negative Waste row and an omitted Stationary Energy row.
  await run(
    `UPDATE "InventoryValue" SET omit_from_total = true
     WHERE inventory_id IN (SELECT inventory_id FROM "Inventory" WHERE city_id = :city)
       AND gpc_reference_number IN ('III.1.3', 'I.4.4')`,
    transaction,
    { city: IDS.populatedCity },
  );
  await run(
    `UPDATE "InventoryValue" SET co2eq = -co2eq
     WHERE inventory_id IN (SELECT inventory_id FROM "Inventory" WHERE city_id = :city)
       AND gpc_reference_number = 'III.2.1'`,
    transaction,
    { city: IDS.populatedCity },
  );
}

/**
 * Adds `perValue` activities to every inventory value of one sector and makes each value's
 * co2eq equal the sum of its activities, as the application does when activities are saved.
 */
async function seedActivities(
  transaction: Transaction,
  year: number,
  sectorRef: string,
  perValue: number,
  onlyReferences?: string[],
) {
  const id = inventoryId(year);
  const tag = `${year}-${sectorRef}`;
  await run(
    `INSERT INTO "ActivityValue" (id, inventory_value_id, datasource_id, co2eq, co2eq_years, activity_data_jsonb, metadata, created, last_updated)
     SELECT md5('zzperf-av-${tag}-' || iv.gpc_reference_number || '-' || n)::uuid,
            iv.id,
            -- Imported files cite the source on the activity, not on the inventory value.
            CASE WHEN iv.datasource_id IS NULL AND ${sqlHash("'avds-' || iv.gpc_reference_number", 3)} = 0
                 THEN :dsB::uuid ELSE NULL END,
            -- One activity in fifty is a small negative correction.
            (CASE WHEN n % 50 = 0 THEN -1 ELSE 1 END)
              * (1000 + ${sqlHash(`'avco2-${tag}-' || iv.gpc_reference_number || n`, 990000)}),
            100,
            jsonb_build_object(
              'activity-type', 'fuel-type-' || (ARRAY['diesel', 'gasoline', 'natural-gas', 'lpg', 'kerosene'])[1 + n % 5],
              'building-type', 'building-type-' || (ARRAY['commercial', 'institutional', 'residential', 'street-lighting'])[1 + n % 4],
              'activity-total-fuel-consumption', 100 + ${sqlHash(`'fuel-${tag}-' || n`, 900000)} / 10.0,
              'activity-total-fuel-consumption-unit', 'units-liters',
              'data-source', 'Synthetic utility ledger row ' || n,
              'co2_amount', 900 + n, 'ch4_amount', 12 + n % 7, 'n2o_amount', 3 + n % 5
            ),
            jsonb_build_object(
              'emissionFactorType', 'emission-factor-' || (n % 3),
              'activityId', 'fuel-combustion-activity',
              'activityTitle', 'fuel-consumption',
              'dataQuality', (ARRAY['high', 'medium', 'low'])[1 + n % 3],
              'sourceExplanation', 'Synthetic source note for facility ' || n || ': metered consumption reported by the operator and reconciled against monthly invoices for the reporting year.'
            ),
            now() - (n || ' seconds')::interval, now()
     FROM "InventoryValue" iv
     JOIN "Sector" s ON s.sector_id = iv.sector_id
     CROSS JOIN generate_series(1, :perValue) AS n
     WHERE iv.inventory_id = :id AND s.reference_number = :sectorRef
       ${onlyReferences ? "AND iv.gpc_reference_number IN (:onlyReferences)" : ""}`,
    transaction,
    { id, sectorRef, perValue, dsB: IDS.datasourceB, onlyReferences },
  );
  await run(
    `UPDATE "InventoryValue" iv SET co2eq = sums.total
     FROM (SELECT inventory_value_id, SUM(co2eq) AS total FROM "ActivityValue" GROUP BY inventory_value_id) sums
     WHERE sums.inventory_value_id = iv.id AND iv.inventory_id = :id`,
    transaction,
    { id },
  );
}

async function seedHiap(transaction: Transaction) {
  const id = inventoryId(LAST_YEAR);
  await run(
    `INSERT INTO "HighImpactActionRanking" (id, locode, inventory_id, type, langs, status, is_bulk, user_id, created, last_updated)
     SELECT md5('zzperf-rank-' || t)::uuid, :locode, :id, t, ARRAY['en', 'es', 'pt'], 'SUCCESS', false, :user, now(), now()
     FROM unnest(ARRAY['mitigation', 'adaptation']) AS t`,
    transaction,
    { id, locode: LOCODE, user: IDS.user },
  );
  await run(
    `INSERT INTO "HighImpactActionRanked" (id, hia_ranking_id, lang, type, name, description, sectors, hazards, cobenefits,
                                           ghg_reduction_potential, cost_investment_needed, timeline_for_implementation,
                                           is_selected, action_id, rank, explanation, created, last_updated)
     SELECT md5('zzperf-ranked-' || t || l || n)::uuid, md5('zzperf-rank-' || t)::uuid, l,
            t::action_type_enum,
            'ZZ Perf ' || t || ' action ' || n || ' (' || l || ')',
            'Synthetic action description ' || n || ' used to give the dashboard widget a realistic payload size. '
              || repeat('Programme detail and delivery notes. ', 6),
            ARRAY['stationary_energy', 'transportation'], ARRAY['floods', 'heatwaves'],
            '{"air_quality": 1, "water_quality": 0, "habitat": 1, "cost_of_living": 0, "housing": 0, "mobility": 2, "stakeholder_engagement": 1}'::jsonb,
            '{"stationary_energy": "20-39", "transportation": "40-59", "waste": null, "ippu": null, "afolu": null}'::jsonb,
            'medium', '5-10 years', n <= 3, 'zzperf_' || t || '_' || lpad(n::text, 4, '0'), n,
            jsonb_build_object('explanations', jsonb_build_object(l, 'Synthetic ranking explanation ' || n || '. ' || repeat('Why this action fits the city. ', 5))),
            now(), now()
     FROM unnest(ARRAY['mitigation', 'adaptation']) AS t
     CROSS JOIN unnest(ARRAY['en', 'es', 'pt']) AS l
     CROSS JOIN generate_series(1, 20) AS n`,
    transaction,
  );
}

async function summarize() {
  const rows = (await db.sequelize!.query(
    `SELECT i.year, s.reference_number AS sector, s.sector_name,
            COUNT(DISTINCT iv.id)::int AS inventory_values, COUNT(av.id)::int AS activities
     FROM "Inventory" i
     JOIN "InventoryValue" iv ON iv.inventory_id = i.inventory_id
     JOIN "Sector" s ON s.sector_id = iv.sector_id
     LEFT JOIN "ActivityValue" av ON av.inventory_value_id = iv.id
     WHERE i.city_id = :city AND i.year >= ${LAST_YEAR - 1}
     GROUP BY i.year, s.reference_number, s.sector_name
     ORDER BY i.year DESC, s.reference_number`,
    { replacements: { city: IDS.populatedCity }, type: QueryTypes.SELECT },
  )) as Record<string, unknown>[];
  return {
    database: process.env.DATABASE_NAME,
    login: { email: EMAIL, password: PASSWORD },
    userId: IDS.user,
    organizationId: IDS.organization,
    projectId: IDS.project,
    themeKey: "violet_theme",
    populatedCity: {
      cityId: IDS.populatedCity,
      locode: LOCODE,
      inventoryYears: [FIRST_YEAR, LAST_YEAR],
      latestInventoryId: inventoryId(LAST_YEAR),
      mediumInventoryId: inventoryId(LAST_YEAR - 1),
    },
    emptyCity: { cityId: IDS.emptyCity },
    sectorShapes: rows,
  };
}

async function main() {
  env.loadEnvConfig(process.cwd());
  const database = process.env.DATABASE_NAME ?? "";
  if (!database.includes("perf")) {
    throw new Error(
      `Refusing to seed "${database}": the performance fixture only goes into a database whose name contains "perf".`,
    );
  }
  await db.initialize();
  try {
    await db.sequelize!.transaction(async (transaction) => {
      await resetFixture(transaction);
      await seedTenancy(transaction);
      await seedInventories(transaction);
      await seedActivities(transaction, LAST_YEAR, "I", HEAVY_PER_VALUE);
      await seedActivities(transaction, LAST_YEAR - 1, "I", MEDIUM_PER_VALUE);
      await seedActivities(transaction, LAST_YEAR, "II", 2, [
        "II.1.1",
        "II.1.2",
        "II.2.1",
        "II.3.1",
        "II.4.1",
        "II.5.1",
      ]);
      await seedHiap(transaction);
      await run(
        `UPDATE "User" SET default_city_id = :city, default_inventory_id = :inventory WHERE user_id = :user`,
        transaction,
        {
          city: IDS.populatedCity,
          inventory: inventoryId(LAST_YEAR),
          user: IDS.user,
        },
      );
    });
    await db.sequelize!.query("ANALYZE");
    const summary = await summarize();
    const json = JSON.stringify(summary, null, 2);
    if (process.env.PERF_FIXTURE_OUTPUT) {
      fs.writeFileSync(process.env.PERF_FIXTURE_OUTPUT, json + "\n");
    }
    process.stdout.write(json + "\n");
  } finally {
    await db.sequelize?.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error?.message}\n${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
