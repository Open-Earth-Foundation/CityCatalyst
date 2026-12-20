import { expect, it } from "@jest/globals";
import { createRequire } from "node:module";
import { resolve } from "node:path";

type Run = (queryInterface: {
  sequelize: { query: (sql: string) => Promise<void> };
}) => Promise<void>;

const migration = createRequire(import.meta.url)(
  resolve(process.cwd(), "migrations/20261208120000-add-read-path-indexes.cjs"),
) as { up: Run; down: Run };

async function statements(run: Run) {
  const sql: string[] = [];
  await run({ sequelize: { query: async (text) => void sql.push(text) } });
  return sql;
}

// CREATE INDEX CONCURRENTLY fails in a transaction or a multi-statement query,
// and a rerun after a partial failure needs the DROP before each CREATE.
it("creates and drops each read path index in its own statement", async () => {
  const definitions = [
    `idx_activity_value_inventory_value_id_created ON "ActivityValue" (inventory_value_id, created) INCLUDE (datasource_id, co2eq)`,
    `idx_gas_value_activity_value_id ON "GasValue" (activity_value_id)`,
    `idx_gas_value_inventory_value_id ON "GasValue" (inventory_value_id)`,
    `idx_data_source_emissions_factor_emissions_factor_id ON "DataSourceEmissionsFactor" (emissions_factor_id)`,
    `idx_version_inventory_id_entry_id_created ON "Version" (inventory_id, entry_id, created)`,
    `idx_version_previous_version_id ON "Version" (previous_version_id)`,
    `idx_emissions_factor_catalogue_lookup ON "EmissionsFactor" (methodology_name, gpc_reference_number) WHERE inventory_id IS NULL`,
  ];
  const drops = definitions.map(
    (definition) =>
      `DROP INDEX CONCURRENTLY IF EXISTS ${definition.split(" ")[0]};`,
  );

  expect(await statements(migration.up)).toEqual(
    definitions.flatMap((definition, i) => [
      drops[i],
      `CREATE INDEX CONCURRENTLY ${definition};`,
    ]),
  );
  expect(await statements(migration.down)).toEqual([...drops].reverse());
});
