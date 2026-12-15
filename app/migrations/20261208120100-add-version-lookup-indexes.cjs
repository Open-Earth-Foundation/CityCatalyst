"use strict";

// Every createVersion looks up the entry's previous version, and the version
// history lists an inventory's versions; both scanned the whole Version table,
// which keeps a JSONB snapshot of every change. Deleting versions (restore,
// inventory delete) also checked the previous_version_id self-reference with a
// full scan per deleted row.
const INDEXES = [
  {
    name: "idx_version_inventory_id_entry_id_created",
    definition: `"Version" (inventory_id, entry_id, created)`,
  },
  {
    name: "idx_version_previous_version_id",
    definition: `"Version" (previous_version_id)`,
  },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    // Concurrent builds don't block version writes. They can't run in a
    // transaction, so each index is its own raw query.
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
