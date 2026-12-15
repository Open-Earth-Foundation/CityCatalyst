"use strict";

// The activity form looks up catalogue factors (inventory_id IS NULL) by
// methodology and GPC reference number. Without an index that scanned every
// emissions factor, including the per-inventory copies saved with each
// activity, which grow with activity volume. The partial index leaves those
// copies out. methodology_name comes first because the lookup always filters
// on it, while the reference number is optional.
const INDEX_NAME = "idx_emissions_factor_catalogue_lookup";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    // Built concurrently so the nightly catalogue sync and activity saves
    // aren't blocked; that can't run in a transaction, hence the raw query.
    // A failed run can leave the index behind (INVALID if it died mid-build)
    // without recording the migration, so drop it first to let the rerun succeed.
    await queryInterface.sequelize.query(
      `DROP INDEX CONCURRENTLY IF EXISTS ${INDEX_NAME};`,
    );
    await queryInterface.sequelize.query(`
      CREATE INDEX CONCURRENTLY ${INDEX_NAME}
      ON "EmissionsFactor" (methodology_name, gpc_reference_number)
      WHERE inventory_id IS NULL;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      `DROP INDEX CONCURRENTLY IF EXISTS ${INDEX_NAME};`,
    );
  },
};
