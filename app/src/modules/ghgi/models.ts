// Sequelize models owned by the `ghgi` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { ActivityData as _ActivityData } from "@/models/ActivityData";
import { ActivityValue as _ActivityValue } from "@/models/ActivityValue";
import { Catalogue as _Catalogue } from "@/models/Catalogue";
import { DataSourceI18n as _DataSource } from "@/models/DataSourceI18n";
import { DataSourceActivityData as _DataSourceActivityData } from "@/models/DataSourceActivityData";
import { DataSourceEmissionsFactor as _DataSourceEmissionsFactor } from "@/models/DataSourceEmissionsFactor";
import { DataSourceFormulaInput as _DataSourceFormulaInput } from "@/models/DataSourceFormulaInput";
import { DataSourceGHGs as _DataSourceGHGs } from "@/models/DataSourceGHGs";
import { DataSourceMethodology as _DataSourceMethodology } from "@/models/DataSourceMethodology";
import { DataSourceReportingLevel as _DataSourceReportingLevel } from "@/models/DataSourceReportingLevel";
import { DataSourceScope as _DataSourceScope } from "@/models/DataSourceScope";
import { EmissionsFactor as _EmissionsFactor } from "@/models/EmissionsFactor";
import { FormulaInput as _FormulaInput } from "@/models/FormulaInput";
import { GasValue as _GasValue } from "@/models/GasValue";
import { GasToCO2Eq as _GasToCO2Eq } from "@/models/GasToCO2Eq";
import { GDP as _GDP } from "@/models/GDP";
import { GHGs as _GHGs } from "@/models/GHGs";
import { Inventory as _Inventory } from "@/models/Inventory";
import { Methodology as _Methodology } from "@/models/Methodology";
import { Population as _Population } from "@/models/Population";
import { Publisher as _Publisher } from "@/models/Publisher";
import { ReportingLevel as _ReportingLevel } from "@/models/ReportingLevel";
import { Scope as _Scope } from "@/models/Scope";
import { Sector as _Sector } from "@/models/Sector";
import { SubCategory as _SubCategory } from "@/models/SubCategory";
import { InventoryValue as _InventoryValue } from "@/models/InventoryValue";
import { SubSector as _SubSector } from "@/models/SubSector";
import { SubSectorReportingLevel as _SubSectorReportingLevel } from "@/models/SubSectorReportingLevel";
import type { TenancyModels } from "@/modules/tenancy/server";
import type { RecordsModels } from "@/modules/records/server";

export function initGhgiModels(sequelize: Sequelize) {
  const ActivityData = _ActivityData.initModel(sequelize);
  const ActivityValue = _ActivityValue.initModel(sequelize);
  const Catalogue = _Catalogue.initModel(sequelize);
  const DataSource = _DataSource.initModel(sequelize);
  const DataSourceActivityData = _DataSourceActivityData.initModel(sequelize);
  const DataSourceEmissionsFactor =
    _DataSourceEmissionsFactor.initModel(sequelize);
  const DataSourceFormulaInput = _DataSourceFormulaInput.initModel(sequelize);
  const DataSourceGHGs = _DataSourceGHGs.initModel(sequelize);
  const DataSourceMethodology = _DataSourceMethodology.initModel(sequelize);
  const DataSourceReportingLevel =
    _DataSourceReportingLevel.initModel(sequelize);
  const DataSourceScope = _DataSourceScope.initModel(sequelize);
  const EmissionsFactor = _EmissionsFactor.initModel(sequelize);
  const FormulaInput = _FormulaInput.initModel(sequelize);
  const GasValue = _GasValue.initModel(sequelize);
  const GasToCO2Eq = _GasToCO2Eq.initModel(sequelize);
  const GDP = _GDP.initModel(sequelize);
  const GHGs = _GHGs.initModel(sequelize);
  const Inventory = _Inventory.initModel(sequelize);
  const Methodology = _Methodology.initModel(sequelize);
  const Population = _Population.initModel(sequelize);
  const Publisher = _Publisher.initModel(sequelize);
  const ReportingLevel = _ReportingLevel.initModel(sequelize);
  const Scope = _Scope.initModel(sequelize);
  const Sector = _Sector.initModel(sequelize);
  const SubCategory = _SubCategory.initModel(sequelize);
  const InventoryValue = _InventoryValue.initModel(sequelize);
  const SubSector = _SubSector.initModel(sequelize);
  const SubSectorReportingLevel = _SubSectorReportingLevel.initModel(sequelize);
  return {
    ActivityData,
    ActivityValue,
    Catalogue,
    DataSource,
    DataSourceActivityData,
    DataSourceEmissionsFactor,
    DataSourceFormulaInput,
    DataSourceGHGs,
    DataSourceMethodology,
    DataSourceReportingLevel,
    DataSourceScope,
    EmissionsFactor,
    FormulaInput,
    GasValue,
    GasToCO2Eq,
    GDP,
    GHGs,
    Inventory,
    Methodology,
    Population,
    Publisher,
    ReportingLevel,
    Scope,
    Sector,
    SubCategory,
    InventoryValue,
    SubSector,
    SubSectorReportingLevel,
  };
}

export type GhgiModels = ReturnType<typeof initGhgiModels>;

/** Associations whose models all belong to `ghgi` or to packages it may import. */
export function associateGhgiModels(
  models: GhgiModels & TenancyModels & RecordsModels,
): void {
  const {
    ActivityData,
    DataSource,
    DataSourceActivityData,
    GasValue,
    ActivityValue,
    InventoryValue,
    EmissionsFactor,
    DataSourceEmissionsFactor,
    FormulaInput,
    DataSourceFormulaInput,
    GHGs,
    DataSourceGHGs,
    Methodology,
    DataSourceMethodology,
    ReportingLevel,
    DataSourceReportingLevel,
    Scope,
    DataSourceScope,
    Sector,
    SubCategory,
    SubSector,
    SubSectorReportingLevel,
    User,
    Inventory,
    GDP,
    City,
    Population,
    Version,
    Publisher,
  } = models;
  ActivityData.belongsToMany(DataSource, {
    as: "datasourceIdDataSources",
    through: DataSourceActivityData,
    foreignKey: "activitydataId",
    otherKey: "datasourceId",
  });
  DataSource.belongsToMany(ActivityData, {
    as: "activitydataIdActivityData",
    through: DataSourceActivityData,
    foreignKey: "datasourceId",
    otherKey: "activitydataId",
  });
  GasValue.belongsTo(ActivityValue, {
    as: "activityValue",
    foreignKey: "activityValueId",
  });
  ActivityValue.hasMany(GasValue, {
    as: "gasValues",
    foreignKey: "activityValueId",
  });
  ActivityValue.belongsTo(DataSource, {
    as: "dataSource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(ActivityValue, {
    as: "activityValues",
    foreignKey: "datasourceId",
  });
  ActivityValue.belongsTo(InventoryValue, {
    as: "inventoryValue",
    foreignKey: "inventoryValueId",
  });
  InventoryValue.hasMany(ActivityValue, {
    as: "activityValues",
    foreignKey: "inventoryValueId",
  });
  DataSource.belongsToMany(EmissionsFactor, {
    as: "emissionsFactorIdEmissionsFactors",
    through: DataSourceEmissionsFactor,
    foreignKey: "datasourceId",
    otherKey: "emissionsFactorId",
  });
  DataSource.belongsToMany(FormulaInput, {
    as: "formulaInputIdFormulaInputs",
    through: DataSourceFormulaInput,
    foreignKey: "datasourceId",
    otherKey: "formulaInputId",
  });
  DataSource.belongsToMany(GHGs, {
    as: "ghgIdGhgs",
    through: DataSourceGHGs,
    foreignKey: "datasourceId",
    otherKey: "ghgId",
  });
  DataSource.belongsToMany(Methodology, {
    as: "methodologyIdMethodologies",
    through: DataSourceMethodology,
    foreignKey: "datasourceId",
    otherKey: "methodologyId",
  });
  DataSource.belongsToMany(ReportingLevel, {
    as: "reportinglevelIdReportingLevels",
    through: DataSourceReportingLevel,
    foreignKey: "datasourceId",
    otherKey: "reportinglevelId",
  });
  DataSource.belongsToMany(Scope, {
    as: "scopes",
    through: DataSourceScope,
    foreignKey: "datasourceId",
    otherKey: "scopeId",
  });
  DataSource.belongsTo(Sector, {
    as: "sector",
    foreignKey: "sectorId",
  });
  DataSource.belongsTo(SubCategory, {
    as: "subCategory",
    foreignKey: "subcategoryId",
  });
  DataSource.belongsTo(SubSector, {
    as: "subSector",
    foreignKey: "subsectorId",
  });
  InventoryValue.belongsTo(DataSource, {
    as: "dataSource",
    foreignKey: "datasourceId",
  });
  EmissionsFactor.belongsToMany(DataSource, {
    as: "dataSources",
    through: DataSourceEmissionsFactor,
    foreignKey: "emissionsFactorId",
    otherKey: "datasourceId",
  });
  GHGs.belongsToMany(DataSource, {
    as: "datasourceIdDataSourceDataSourceGhgs",
    through: DataSourceGHGs,
    foreignKey: "ghgId",
    otherKey: "datasourceId",
  });
  Methodology.belongsToMany(DataSource, {
    as: "datasourceIdDataSourceDataSourceMethodologies",
    through: DataSourceMethodology,
    foreignKey: "methodologyId",
    otherKey: "datasourceId",
  });
  ReportingLevel.belongsToMany(DataSource, {
    as: "datasourceIdDataSourceDataSourceReportingLevels",
    through: DataSourceReportingLevel,
    foreignKey: "reportinglevelId",
    otherKey: "datasourceId",
  });
  ReportingLevel.belongsToMany(SubSector, {
    as: "subsectorIdSubSectorSubSectorReportingLevels",
    through: SubSectorReportingLevel,
    foreignKey: "reportinglevelId",
    otherKey: "subsectorId",
  });
  Scope.belongsToMany(DataSource, {
    as: "dataSources",
    through: DataSourceScope,
    foreignKey: "scopeId",
    otherKey: "datasourceId",
  });
  Sector.hasMany(DataSource, {
    as: "dataSources",
    foreignKey: "sectorId",
  });
  SubCategory.hasMany(DataSource, {
    as: "dataSources",
    foreignKey: "subcategoryId",
  });
  SubSector.hasMany(DataSource, {
    as: "dataSources",
    foreignKey: "subsectorId",
  });
  SubSector.belongsToMany(ReportingLevel, {
    as: "reportinglevelIdReportingLevelSubSectorReportingLevels",
    through: SubSectorReportingLevel,
    foreignKey: "subsectorId",
    otherKey: "reportinglevelId",
  });
  SubSector.hasOne(Scope, {
    as: "scope",
    foreignKey: "scopeId",
  });
  DataSourceActivityData.belongsTo(ActivityData, {
    as: "activitydatum",
    foreignKey: "activitydataId",
  });
  ActivityData.hasMany(DataSourceActivityData, {
    as: "dataSourceActivityData",
    foreignKey: "activitydataId",
  });
  User.belongsTo(Inventory, {
    as: "defaultInventory",
    foreignKey: "defaultInventoryId",
  });
  GDP.belongsTo(City, { as: "city", foreignKey: "cityId" });
  City.hasMany(GDP, { as: "gdps", foreignKey: "cityId" });
  Inventory.belongsTo(City, { as: "city", foreignKey: "cityId" });
  City.hasMany(Inventory, { as: "inventories", foreignKey: "cityId" });
  Population.belongsTo(City, { as: "city", foreignKey: "cityId" });
  City.hasMany(Population, { as: "populations", foreignKey: "cityId" });
  DataSourceActivityData.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceActivityData, {
    as: "dataSourceActivityData",
    foreignKey: "datasourceId",
  });
  DataSourceEmissionsFactor.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceEmissionsFactor, {
    as: "dataSourceEmissionsFactors",
    foreignKey: "datasourceId",
  });
  DataSourceFormulaInput.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceFormulaInput, {
    as: "dataSourceFormulaInputs",
    foreignKey: "datasourceId",
  });
  DataSourceGHGs.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceGHGs, {
    as: "dataSourceGhgs",
    foreignKey: "datasourceId",
  });
  DataSourceMethodology.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceMethodology, {
    as: "dataSourceMethodologies",
    foreignKey: "datasourceId",
  });
  DataSourceReportingLevel.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceReportingLevel, {
    as: "dataSourceReportingLevels",
    foreignKey: "datasourceId",
  });
  DataSourceScope.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(DataSourceScope, {
    as: "dataSourceScopes",
    foreignKey: "datasourceId",
  });
  GDP.belongsTo(DataSource, { as: "datasource", foreignKey: "datasourceId" });
  DataSource.hasMany(GDP, { as: "gdps", foreignKey: "datasourceId" });
  Methodology.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(Methodology, {
    as: "methodologies",
    foreignKey: "datasourceId",
  });
  Population.belongsTo(DataSource, {
    as: "datasource",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(Population, {
    as: "populations",
    foreignKey: "datasourceId",
  });
  DataSource.hasMany(InventoryValue, {
    as: "inventoryValues",
    foreignKey: "datasourceId",
  });
  DataSourceEmissionsFactor.belongsTo(EmissionsFactor, {
    as: "emissionsFactor",
    foreignKey: "emissionsFactorId",
  });
  EmissionsFactor.hasMany(DataSourceEmissionsFactor, {
    as: "dataSourceEmissionsFactors",
    foreignKey: "emissionsFactorId",
  });
  DataSourceFormulaInput.belongsTo(FormulaInput, {
    as: "formulaInput",
    foreignKey: "formulaInputId",
  });
  FormulaInput.hasMany(DataSourceFormulaInput, {
    as: "dataSourceFormulaInput",
    foreignKey: "formulaInputId",
  });
  EmissionsFactor.belongsTo(Methodology, {
    as: "emissionsFactorMethodology",
    foreignKey: "methodologyId",
  });
  FormulaInput.belongsTo(Methodology, {
    as: "formulaValueMethodology",
    foreignKey: "methodologyId",
  });
  Methodology.hasMany(EmissionsFactor, {
    as: "emissionsFactors",
    foreignKey: "methodologyId",
  });
  Methodology.hasMany(FormulaInput, {
    as: "formulaValues",
    foreignKey: "methodologyId",
  });
  DataSourceGHGs.belongsTo(GHGs, { as: "ghg", foreignKey: "ghgId" });
  GHGs.hasMany(DataSourceGHGs, { as: "dataSourceGhgs", foreignKey: "ghgId" });
  InventoryValue.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(InventoryValue, {
    as: "inventoryValues",
    foreignKey: "inventoryId",
  });
  Version.belongsTo(Inventory, { as: "inventory", foreignKey: "inventoryId" });
  Inventory.hasMany(Version, { as: "versions", foreignKey: "inventoryId" });
  DataSourceMethodology.belongsTo(Methodology, {
    as: "methodology",
    foreignKey: "methodologyId",
  });
  Methodology.hasMany(DataSourceMethodology, {
    as: "dataSourceMethodologies",
    foreignKey: "methodologyId",
  });
  DataSource.belongsTo(Publisher, {
    as: "publisher",
    foreignKey: "publisherId",
  });
  Publisher.hasMany(DataSource, {
    as: "dataSources",
    foreignKey: "publisherId",
  });
  ActivityData.belongsTo(ReportingLevel, {
    as: "reportinglevel",
    foreignKey: "reportinglevelId",
  });
  ReportingLevel.hasMany(ActivityData, {
    as: "activityData",
    foreignKey: "reportinglevelId",
  });
  DataSourceReportingLevel.belongsTo(ReportingLevel, {
    as: "reportinglevel",
    foreignKey: "reportinglevelId",
  });
  ReportingLevel.hasMany(DataSourceReportingLevel, {
    as: "dataSourceReportingLevels",
    foreignKey: "reportinglevelId",
  });
  SubCategory.belongsTo(ReportingLevel, {
    as: "reportinglevel",
    foreignKey: "reportinglevelId",
  });
  ReportingLevel.hasMany(SubCategory, {
    as: "subCategories",
    foreignKey: "reportinglevelId",
  });
  SubSectorReportingLevel.belongsTo(ReportingLevel, {
    as: "reportinglevel",
    foreignKey: "reportinglevelId",
  });
  ReportingLevel.hasMany(SubSectorReportingLevel, {
    as: "subSectorReportingLevels",
    foreignKey: "reportinglevelId",
  });
  ActivityData.belongsTo(Scope, { as: "scope", foreignKey: "scopeId" });
  Scope.hasMany(ActivityData, { as: "activityData", foreignKey: "scopeId" });
  DataSourceScope.belongsTo(Scope, { as: "scope", foreignKey: "scopeId" });
  Scope.hasMany(DataSourceScope, {
    as: "dataSourceScopes",
    foreignKey: "scopeId",
  });
  SubCategory.belongsTo(Scope, { as: "scope", foreignKey: "scopeId" });
  Scope.hasMany(SubCategory, { as: "subCategories", foreignKey: "scopeId" });
  SubSector.belongsTo(Sector, { as: "sector", foreignKey: "sectorId" });
  Sector.hasMany(SubSector, { as: "subSectors", foreignKey: "sectorId" });
  InventoryValue.belongsTo(SubSector, {
    as: "subSector",
    foreignKey: "subSectorId",
  });
  SubSector.hasMany(InventoryValue, {
    as: "inventoryValues",
    foreignKey: "subSectorId",
  });
  InventoryValue.belongsTo(Sector, {
    as: "sector",
    foreignKey: "sectorId",
  });
  Sector.hasMany(InventoryValue, {
    as: "inventoryValues",
    foreignKey: "sectorId",
  });
  InventoryValue.belongsTo(SubCategory, {
    as: "subCategory",
    foreignKey: "subCategoryId",
  });
  SubCategory.hasMany(InventoryValue, {
    as: "inventoryValues",
    foreignKey: "subCategoryId",
  });
  ActivityData.belongsTo(SubCategory, {
    as: "subcategory",
    foreignKey: "subcategoryId",
  });
  SubCategory.hasMany(ActivityData, {
    as: "activityData",
    foreignKey: "subcategoryId",
  });
  SubCategory.belongsTo(SubSector, {
    as: "subsector",
    foreignKey: "subsectorId",
  });
  SubSector.hasMany(SubCategory, {
    as: "subCategories",
    foreignKey: "subsectorId",
  });
  SubSectorReportingLevel.belongsTo(SubSector, {
    as: "subsector",
    foreignKey: "subsectorId",
  });
  SubSector.hasMany(SubSectorReportingLevel, {
    as: "subSectorReportingLevels",
    foreignKey: "subsectorId",
  });
  GasValue.belongsTo(InventoryValue, {
    as: "inventoryValue",
    foreignKey: "inventoryValueId",
  });
  InventoryValue.hasMany(GasValue, {
    as: "gasValues",
    foreignKey: "inventoryValueId",
  });
  GasValue.belongsTo(EmissionsFactor, {
    as: "emissionsFactor",
    foreignKey: "emissionsFactorId",
  });
  EmissionsFactor.hasMany(GasValue, {
    as: "gasValues",
    foreignKey: "emissionsFactorId",
  });
  Inventory.hasMany(EmissionsFactor, {
    as: "emissionsFactors",
    foreignKey: "inventoryId",
  });
  EmissionsFactor.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
}
