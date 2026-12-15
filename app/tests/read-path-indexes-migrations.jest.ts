import { describe, expect, it } from "@jest/globals";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const loadCjs = createRequire(import.meta.url);

type Migration = {
  up: (queryInterface: QueryInterfaceStub) => Promise<void>;
  down: (queryInterface: QueryInterfaceStub) => Promise<void>;
};
type QueryInterfaceStub = {
  sequelize: { query: (sql: string) => Promise<void> };
};

async function run(file: string) {
  const migration = loadCjs(
    resolve(process.cwd(), "migrations", file),
  ) as Migration;
  const up: string[] = [];
  const down: string[] = [];
  await migration.up({
    sequelize: { query: async (sql: string) => void up.push(sql) },
  });
  await migration.down({
    sequelize: { query: async (sql: string) => void down.push(sql) },
  });
  return { up, down };
}

// CREATE INDEX CONCURRENTLY fails inside a transaction or a multi-statement
// query, so each index must be its own statement. Each CREATE is preceded by a
// DROP of the same index so a rerun after a partial failure succeeds.
function expectOneConcurrentIndexPerStatement(statements: string[]) {
  expect(statements.length % 2).toBe(0);
  for (let i = 0; i < statements.length; i += 2) {
    const drop = statements[i];
    const create = statements[i + 1];
    const name = create.match(/CREATE INDEX CONCURRENTLY (\w+)/)?.[1];
    expect(name).toBeDefined();
    expect(drop).toBe(`DROP INDEX CONCURRENTLY IF EXISTS ${name};`);
    expect(create).not.toContain("IF NOT EXISTS");
    for (const sql of [drop, create]) {
      expect(
        sql
          .trim()
          .split(";")
          .filter((s) => s.trim()),
      ).toHaveLength(1);
    }
  }
}

const creates = (statements: string[]) =>
  statements.filter((sql) => sql.includes("CREATE INDEX"));

describe("read path index migrations", () => {
  it("indexes the activity and gas value foreign keys", async () => {
    const { up, down } = await run(
      "20261208120000-add-activity-value-and-gas-value-indexes.cjs",
    );

    expectOneConcurrentIndexPerStatement(up);
    expect(creates(up)).toEqual([
      expect.stringContaining(
        `idx_activity_value_inventory_value_id_created ON "ActivityValue" (inventory_value_id, created) INCLUDE (datasource_id, co2eq)`,
      ),
      expect.stringContaining(
        `idx_gas_value_activity_value_id ON "GasValue" (activity_value_id)`,
      ),
      expect.stringContaining(
        `idx_gas_value_inventory_value_id ON "GasValue" (inventory_value_id)`,
      ),
      expect.stringContaining(
        `idx_data_source_emissions_factor_emissions_factor_id ON "DataSourceEmissionsFactor" (emissions_factor_id)`,
      ),
    ]);
    expect(down).toEqual([
      "DROP INDEX CONCURRENTLY IF EXISTS idx_data_source_emissions_factor_emissions_factor_id;",
      "DROP INDEX CONCURRENTLY IF EXISTS idx_gas_value_inventory_value_id;",
      "DROP INDEX CONCURRENTLY IF EXISTS idx_gas_value_activity_value_id;",
      "DROP INDEX CONCURRENTLY IF EXISTS idx_activity_value_inventory_value_id_created;",
    ]);
  });

  it("indexes the version lookups", async () => {
    const { up, down } = await run(
      "20261208120100-add-version-lookup-indexes.cjs",
    );

    expectOneConcurrentIndexPerStatement(up);
    expect(creates(up)).toEqual([
      expect.stringContaining(
        `idx_version_inventory_id_entry_id_created ON "Version" (inventory_id, entry_id, created)`,
      ),
      expect.stringContaining(
        `idx_version_previous_version_id ON "Version" (previous_version_id)`,
      ),
    ]);
    expect(down).toEqual([
      "DROP INDEX CONCURRENTLY IF EXISTS idx_version_previous_version_id;",
      "DROP INDEX CONCURRENTLY IF EXISTS idx_version_inventory_id_entry_id_created;",
    ]);
  });

  it("adds a partial index for the emissions factor catalogue lookup", async () => {
    const { up, down } = await run(
      "20261208120200-add-emissions-factor-catalogue-lookup-index.cjs",
    );

    expectOneConcurrentIndexPerStatement(up);
    expect(up).toHaveLength(2);
    expect(up[1]).toContain("idx_emissions_factor_catalogue_lookup");
    expect(up[1]).toContain(
      `"EmissionsFactor" (methodology_name, gpc_reference_number)`,
    );
    expect(up[1]).toContain("WHERE inventory_id IS NULL");
    expect(down).toEqual([
      "DROP INDEX CONCURRENTLY IF EXISTS idx_emissions_factor_catalogue_lookup;",
    ]);
  });
});
