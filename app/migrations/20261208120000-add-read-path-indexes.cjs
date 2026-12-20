"use strict";

// These lookups scanned whole tables because only the primary keys were indexed.
const INDEXES = [
  {
    // The INCLUDE columns let the results summary (SUM(co2eq) and the earliest
    // cited datasource_id per inventory value) read the index alone.
    name: "idx_activity_value_inventory_value_id_created",
    definition: `"ActivityValue" (inventory_value_id, created) INCLUDE (datasource_id, co2eq)`,
  },
  {
    name: "idx_gas_value_activity_value_id",
    definition: `"GasValue" (activity_value_id)`,
  },
  {
    name: "idx_gas_value_inventory_value_id",
    definition: `"GasValue" (inventory_value_id)`,
  },
  {
    // The primary key leads with datasource_id, so it can't serve the join
    // from an emissions factor to its data sources.
    name: "idx_data_source_emissions_factor_emissions_factor_id",
    definition: `"DataSourceEmissionsFactor" (emissions_factor_id)`,
  },
  {
    // createVersion looks up the entry's previous version on every change.
    name: "idx_version_inventory_id_entry_id_created",
    definition: `"Version" (inventory_id, entry_id, created)`,
  },
  {
    // Deleting a version checks this self-reference once per deleted row.
    name: "idx_version_previous_version_id",
    definition: `"Version" (previous_version_id)`,
  },
  {
    // Partial, to leave out the per-inventory copies saved with each activity.
    // methodology_name comes first because the reference number is optional.
    name: "idx_emissions_factor_catalogue_lookup",
    definition: `"EmissionsFactor" (methodology_name, gpc_reference_number) WHERE inventory_id IS NULL`,
  },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    // Concurrent builds don't block writes to these populated tables. They
    // can't run in a transaction, so each index is its own raw query.
    // A failed run leaves the indexes it built (valid, or INVALID if it died
    // mid-build) without recording the migration, so drop each one before
    // creating it to let the rerun succeed.
    for (const { name, definition } of INDEXES) {
      await queryInterface.sequelize.query(
        `DROP INDEX CONCURRENTLY IF EXISTS ${name};`,
      );
      await queryInterface.sequelize.query(
        `CREATE INDEX CONCURRENTLY ${name} ON ${definition};`,
      );
    }
  },

  async down(queryInterface) {
    for (const { name } of [...INDEXES].reverse()) {
      await queryInterface.sequelize.query(
        `DROP INDEX CONCURRENTLY IF EXISTS ${name};`,
      );
    }
  },
};
