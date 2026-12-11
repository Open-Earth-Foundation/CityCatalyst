// Sequelize models owned by the `records` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { Version as _Version } from "@/models/Version";
import type { TenancyModels } from "@/modules/tenancy/server";

export function initRecordsModels(sequelize: Sequelize) {
  const Version = _Version.initModel(sequelize);
  return { Version };
}

export type RecordsModels = ReturnType<typeof initRecordsModels>;

/** Associations whose models all belong to `records` or to packages it may import. */
export function associateRecordsModels(
  models: RecordsModels & TenancyModels,
): void {
  const { Version, User } = models;
  Version.belongsTo(User, {
    as: "author",
    foreignKey: "authorId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  User.hasMany(Version, {
    as: "versions",
    foreignKey: "authorId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  Version.belongsTo(Version, {
    as: "previousVersion",
    foreignKey: "previousVersionId",
  });
}
