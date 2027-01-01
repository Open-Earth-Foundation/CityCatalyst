// Sequelize models owned by the `ingestion` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { ImportedInventoryFile as _ImportedInventoryFile } from "@/models/ImportedInventoryFile";
import { BulkInventoryImportJob as _BulkInventoryImportJob } from "@/models/BulkInventoryImportJob";
import { BulkInventoryImportItem as _BulkInventoryImportItem } from "@/models/BulkInventoryImportItem";
import { IngestJob as _IngestJob } from "@/models/IngestJob";
import { IngestItem as _IngestItem } from "@/models/IngestItem";
import { IngestDocument as _IngestDocument } from "@/models/IngestDocument";
import { PdfOcrJob as _PdfOcrJob } from "@/models/PdfOcrJob";
import { PdfExtractionSubmission as _PdfExtractionSubmission } from "@/models/PdfExtractionSubmission";
import { PdfExtractionJob as _PdfExtractionJob } from "@/models/PdfExtractionJob";
import { PdfExtractionArtifact as _PdfExtractionArtifact } from "@/models/PdfExtractionArtifact";
import { ImportMappingFeedback as _ImportMappingFeedback } from "@/models/ImportMappingFeedback";
import { UserFile as _UserFile } from "@/models/UserFile";
import type { TenancyModels } from "@/modules/tenancy/server";
import type { RegistryModels } from "@/modules/registry/server";
import type { GhgiModels } from "@/modules/ghgi/server";

export function initIngestionModels(sequelize: Sequelize) {
  const ImportedInventoryFile = _ImportedInventoryFile.initModel(sequelize);
  const BulkInventoryImportJob = _BulkInventoryImportJob.initModel(sequelize);
  const BulkInventoryImportItem = _BulkInventoryImportItem.initModel(sequelize);
  const IngestJob = _IngestJob.initModel(sequelize);
  const IngestItem = _IngestItem.initModel(sequelize);
  const IngestDocument = _IngestDocument.initModel(sequelize);
  const PdfOcrJob = _PdfOcrJob.initModel(sequelize);
  const PdfExtractionSubmission = _PdfExtractionSubmission.initModel(sequelize);
  const PdfExtractionJob = _PdfExtractionJob.initModel(sequelize);
  const PdfExtractionArtifact = _PdfExtractionArtifact.initModel(sequelize);
  const ImportMappingFeedback = _ImportMappingFeedback.initModel(sequelize);
  const UserFile = _UserFile.initModel(sequelize);
  return {
    ImportedInventoryFile,
    BulkInventoryImportJob,
    BulkInventoryImportItem,
    IngestJob,
    IngestItem,
    IngestDocument,
    PdfOcrJob,
    PdfExtractionSubmission,
    PdfExtractionJob,
    PdfExtractionArtifact,
    ImportMappingFeedback,
    UserFile,
  };
}

export type IngestionModels = ReturnType<typeof initIngestionModels>;

/** Associations whose models all belong to `ingestion` or to packages it may import. */
export function associateIngestionModels(
  models: IngestionModels & TenancyModels & RegistryModels & GhgiModels,
): void {
  const {
    User,
    UserFile,
    City,
    ImportedInventoryFile,
    Inventory,
    BulkInventoryImportJob,
    Project,
    BulkInventoryImportItem,
    IngestJob,
    Organization,
    IngestItem,
    IngestDocument,
    NativeInputCatalog,
    ImportMappingFeedback,
  } = models;
  User.hasMany(UserFile, {
    foreignKey: "userId",
    as: "user",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  UserFile.belongsTo(User, {
    as: "userFiles",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  UserFile.belongsTo(City, {
    foreignKey: "cityId",
    as: "city",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  City.hasMany(UserFile, {
    foreignKey: "cityId",
    as: "userFiles",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  // Associations for ImportedInventoryFile
  ImportedInventoryFile.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  User.hasMany(ImportedInventoryFile, {
    as: "importedInventoryFiles",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  ImportedInventoryFile.belongsTo(City, {
    as: "city",
    foreignKey: "cityId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  City.hasMany(ImportedInventoryFile, {
    as: "importedInventoryFiles",
    foreignKey: "cityId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  ImportedInventoryFile.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  Inventory.hasOne(ImportedInventoryFile, {
    as: "importedInventoryFile",
    foreignKey: "inventoryId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportJob.belongsTo(Project, {
    as: "project",
    foreignKey: "projectId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  Project.hasMany(BulkInventoryImportJob, {
    as: "bulkInventoryImportJobs",
    foreignKey: "projectId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportJob.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  User.hasMany(BulkInventoryImportJob, {
    as: "bulkInventoryImportJobs",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportItem.belongsTo(BulkInventoryImportJob, {
    as: "job",
    foreignKey: "jobId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportJob.hasMany(BulkInventoryImportItem, {
    as: "items",
    foreignKey: "jobId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  IngestJob.belongsTo(Organization, {
    as: "organization",
    foreignKey: "organizationId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestJob.belongsTo(Project, {
    as: "project",
    foreignKey: "projectId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestJob.belongsTo(City, {
    as: "city",
    foreignKey: "cityId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestJob.belongsTo(User, {
    as: "uploadedBy",
    foreignKey: "uploadedByUserId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestItem.belongsTo(IngestJob, {
    as: "job",
    foreignKey: "jobId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  IngestJob.hasMany(IngestItem, {
    as: "items",
    foreignKey: "jobId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  IngestItem.belongsTo(City, {
    as: "targetCity",
    foreignKey: "targetCityId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestItem.belongsTo(Inventory, {
    as: "targetInventory",
    foreignKey: "targetInventoryId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestItem.belongsTo(User, {
    as: "reviewLockedBy",
    foreignKey: "reviewLockedByUserId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.belongsTo(Organization, {
    as: "organization",
    foreignKey: "organizationId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.belongsTo(Project, {
    as: "project",
    foreignKey: "projectId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.belongsTo(City, {
    as: "city",
    foreignKey: "cityId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.belongsTo(User, {
    as: "uploadedBy",
    foreignKey: "uploadedByUserId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.belongsTo(NativeInputCatalog, {
    as: "catalog",
    foreignKey: "catalogId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestItem.belongsTo(IngestDocument, {
    as: "document",
    foreignKey: "documentId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  IngestDocument.hasMany(IngestItem, {
    as: "items",
    foreignKey: "documentId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportItem.belongsTo(City, {
    as: "city",
    foreignKey: "cityId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportItem.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  BulkInventoryImportItem.belongsTo(ImportedInventoryFile, {
    as: "importedFile",
    foreignKey: "importedFileId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  ImportMappingFeedback.belongsTo(City, {
    as: "city",
    foreignKey: "cityId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  City.hasMany(ImportMappingFeedback, {
    as: "importMappingFeedbacks",
    foreignKey: "cityId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
}
