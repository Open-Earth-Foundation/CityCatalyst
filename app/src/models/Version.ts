import * as Sequelize from "sequelize";
import { DataTypes, Model, Optional } from "sequelize";
import type { Inventory, InventoryId } from "./Inventory";
import { User, UserId } from "./User";

export interface VersionAttributes {
  versionId: string;
  inventoryId?: string;
  /** Null once the author's account has been deleted. */
  authorId?: string | null;
  entryId?: string; // ID of the table entry that was changed
  previousVersionId?: string; // ID of the previous version entry of the same table entry
  table?: string;
  moduleName?: string;
  data?: Record<string, unknown>;
  isDeleted?: boolean;
  label?: string | null; // set by bulk operations, e.g. replacing the inventory from a file
  created?: Date;
  lastUpdated?: Date;
}

export type VersionPk = "versionId";
export type VersionId = Version[VersionPk];
export type VersionOptionalAttributes =
  | "inventoryId"
  | "authorId"
  | "entryId"
  | "previousVersionId"
  | "table"
  | "moduleName"
  | "data"
  | "isDeleted"
  | "label"
  | "created"
  | "lastUpdated";
export type VersionCreationAttributes = Optional<
  VersionAttributes,
  VersionOptionalAttributes
>;

export class Version
  extends Model<VersionAttributes, VersionCreationAttributes>
  implements Partial<VersionAttributes>
{
  declare versionId: string;
  declare inventoryId?: string;
  declare authorId?: string | null;
  declare entryId?: string; // ID of the table entry that was changed
  declare previousVersionId?: string; // ID of the previous version entry of the same table entry
  declare table?: string;
  declare moduleName?: string;
  declare data?: Record<string, unknown>;
  declare isDeleted?: boolean;
  declare label?: string | null;
  declare created?: Date;
  declare lastUpdated?: Date;

  // Version belongsTo Inventory via inventoryId
  declare inventory: Inventory;
  declare getInventory: Sequelize.BelongsToGetAssociationMixin<Inventory>;
  declare setInventory: Sequelize.BelongsToSetAssociationMixin<
    Inventory,
    InventoryId
  >;
  declare createInventory: Sequelize.BelongsToCreateAssociationMixin<Inventory>;

  // Version belongsTo User via authorId. Null once the author is deleted.
  declare author: User | null;
  declare getAuthor: Sequelize.BelongsToGetAssociationMixin<User>;
  declare setAuthor: Sequelize.BelongsToSetAssociationMixin<User, UserId>;

  // Version belongsTo Version via previousVersionId
  declare previousVersion: Version;
  declare getPreviousVersion: Sequelize.BelongsToGetAssociationMixin<Version>;
  declare setPreviousVersion: Sequelize.BelongsToSetAssociationMixin<
    Version,
    VersionId
  >;

  static initModel(sequelize: Sequelize.Sequelize): typeof Version {
    return Version.init(
      {
        versionId: {
          type: DataTypes.UUID,
          allowNull: false,
          primaryKey: true,
          field: "version_id",
        },
        inventoryId: {
          type: DataTypes.UUID,
          allowNull: false,
          references: {
            model: "Inventory",
            key: "inventory_id",
          },
          field: "inventory_id",
        },
        authorId: {
          type: DataTypes.UUID,
          allowNull: true,
          references: {
            model: "User",
            key: "user_id",
          },
          onDelete: "SET NULL",
          onUpdate: "CASCADE",
          field: "author_id",
        },
        entryId: {
          type: DataTypes.UUID,
          allowNull: false,
          field: "entry_id",
        },
        previousVersionId: {
          type: DataTypes.UUID,
          allowNull: true,
          references: {
            model: "Version",
            key: "version_id",
          },
          field: "previous_version_id",
        },
        table: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        moduleName: {
          type: DataTypes.STRING,
          allowNull: false,
          defaultValue: "ghgi",
          field: "module_name",
        },
        data: {
          type: DataTypes.JSONB,
          allowNull: false,
        },
        isDeleted: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          field: "is_deleted",
        },
        label: {
          type: DataTypes.STRING,
          allowNull: true,
        },
      },
      {
        sequelize,
        tableName: "Version",
        schema: "public",
        timestamps: true,
        createdAt: "created",
        updatedAt: "last_updated",
        indexes: [
          {
            name: "Version_pkey",
            unique: true,
            fields: [{ name: "version_id" }],
          },
          {
            name: "idx_version_inventory_id_entry_id_created",
            fields: [
              { name: "inventory_id" },
              { name: "entry_id" },
              { name: "created" },
            ],
          },
          {
            name: "idx_version_previous_version_id",
            fields: [{ name: "previous_version_id" }],
          },
        ],
      },
    );
  }
}
