import type { Sequelize } from "sequelize";
// The composition root for the package model registrations (CC-1312). It is
// the only code outside a package allowed to import a package's models.ts.
/* eslint-disable no-restricted-imports */
import {
  initIdentityModels,
  associateIdentityModels,
} from "@/modules/identity/models";
import {
  initEventsModels,
  associateEventsModels,
} from "@/modules/events/models";
import {
  initTenancyModels,
  associateTenancyModels,
} from "@/modules/tenancy/models";
import { initRegistryModels } from "@/modules/registry/models";
import {
  initRecordsModels,
  associateRecordsModels,
} from "@/modules/records/models";
import { initGhgiModels, associateGhgiModels } from "@/modules/ghgi/models";
import {
  initIngestionModels,
  associateIngestionModels,
} from "@/modules/ingestion/models";
import { initPlanModels, associatePlanModels } from "@/modules/plan/models";
/* eslint-enable no-restricted-imports */
import type {
  ActionPlanAttributes,
  ActionPlanCreationAttributes,
} from "./ActionPlan";
import { ActionPlan as _ActionPlan } from "./ActionPlan";
import type {
  ActivityValueAttributes,
  ActivityValueCreationAttributes,
} from "./ActivityValue";
import { ActivityValue as _ActivityValue } from "./ActivityValue";
import type {
  ActivityDataAttributes,
  ActivityDataCreationAttributes,
} from "./ActivityData";
import { ActivityData as _ActivityData } from "./ActivityData";
import type {
  CatalogueAttributes,
  CatalogueCreationAttributes,
} from "./Catalogue";
import { Catalogue as _Catalogue } from "./Catalogue";
import type { CityAttributes, CityCreationAttributes } from "./City";
import { City as _City } from "./City";
import type {
  CityUserAttributes,
  CityUserCreationAttributes,
} from "./CityUser";
import { CityUser as _CityUser } from "./CityUser";
import type {
  DataSourceI18nAttributes as DataSourceAttributes,
  DataSourceI18nCreationAttributes as DataSourceCreationAttributes,
} from "./DataSourceI18n";
import { DataSourceI18n as _DataSource } from "./DataSourceI18n";
import type {
  DataSourceActivityDataAttributes,
  DataSourceActivityDataCreationAttributes,
} from "./DataSourceActivityData";
import { DataSourceActivityData as _DataSourceActivityData } from "./DataSourceActivityData";
import type {
  DataSourceEmissionsFactorAttributes,
  DataSourceEmissionsFactorCreationAttributes,
} from "./DataSourceEmissionsFactor";
import { DataSourceEmissionsFactor as _DataSourceEmissionsFactor } from "./DataSourceEmissionsFactor";
import type {
  DataSourceFormulaInputAttributes,
  DataSourceFormulaInputCreationAttributes,
} from "./DataSourceFormulaInput";
import { DataSourceFormulaInput as _DataSourceFormulaInput } from "./DataSourceFormulaInput";
import type {
  DataSourceGHGsAttributes,
  DataSourceGHGsCreationAttributes,
} from "./DataSourceGHGs";
import { DataSourceGHGs as _DataSourceGHGs } from "./DataSourceGHGs";
import type {
  DataSourceMethodologyAttributes,
  DataSourceMethodologyCreationAttributes,
} from "./DataSourceMethodology";
import { DataSourceMethodology as _DataSourceMethodology } from "./DataSourceMethodology";
import type {
  DataSourceReportingLevelAttributes,
  DataSourceReportingLevelCreationAttributes,
} from "./DataSourceReportingLevel";
import { DataSourceReportingLevel as _DataSourceReportingLevel } from "./DataSourceReportingLevel";
import type {
  DataSourceScopeAttributes,
  DataSourceScopeCreationAttributes,
} from "./DataSourceScope";
import { DataSourceScope as _DataSourceScope } from "./DataSourceScope";
import type {
  EmissionsFactorAttributes,
  EmissionsFactorCreationAttributes,
} from "./EmissionsFactor";
import { EmissionsFactor as _EmissionsFactor } from "./EmissionsFactor";
import {
  FormulaInput as _FormulaInput,
  FormulaInputAttributes,
  FormulaInputCreationAttributes,
} from "@/models/FormulaInput";
import type {
  GasValueAttributes,
  GasValueCreationAttributes,
} from "./GasValue";
import { GasValue as _GasValue } from "./GasValue";
import type {
  GasToCO2EqAttributes,
  GasToCO2EqCreationAttributes,
} from "./GasToCO2Eq";
import { GasToCO2Eq as _GasToCO2Eq } from "./GasToCO2Eq";
import type { GDPAttributes, GDPCreationAttributes } from "./GDP";
import { GDP as _GDP } from "./GDP";
import type { GHGsAttributes, GHGsCreationAttributes } from "./GHGs";
import { GHGs as _GHGs } from "./GHGs";
import type {
  InventoryAttributes,
  InventoryCreationAttributes,
} from "./Inventory";
import { Inventory as _Inventory } from "./Inventory";
import type {
  ImportedInventoryFileAttributes,
  ImportedInventoryFileCreationAttributes,
} from "./ImportedInventoryFile";
import { ImportedInventoryFile as _ImportedInventoryFile } from "./ImportedInventoryFile";
import type {
  BulkInventoryImportJobAttributes,
  BulkInventoryImportJobCreationAttributes,
} from "./BulkInventoryImportJob";
import { BulkInventoryImportJob as _BulkInventoryImportJob } from "./BulkInventoryImportJob";
import type {
  BulkInventoryImportItemAttributes,
  BulkInventoryImportItemCreationAttributes,
} from "./BulkInventoryImportItem";
import { BulkInventoryImportItem as _BulkInventoryImportItem } from "./BulkInventoryImportItem";
import type {
  IngestJobAttributes,
  IngestJobCreationAttributes,
} from "./IngestJob";
import { IngestJob as _IngestJob } from "./IngestJob";
import type {
  IngestItemAttributes,
  IngestItemCreationAttributes,
} from "./IngestItem";
import { IngestItem as _IngestItem } from "./IngestItem";
import type {
  IngestDocumentAttributes,
  IngestDocumentCreationAttributes,
} from "./IngestDocument";
import { IngestDocument as _IngestDocument } from "./IngestDocument";
import type {
  PdfOcrJobAttributes,
  PdfOcrJobCreationAttributes,
} from "./PdfOcrJob";
import { PdfOcrJob as _PdfOcrJob } from "./PdfOcrJob";
import type {
  WebhookSubscriptionAttributes,
  WebhookSubscriptionCreationAttributes,
} from "./WebhookSubscription";
import { WebhookSubscription as _WebhookSubscription } from "./WebhookSubscription";
import type {
  WebhookDeliveryAttributes,
  WebhookDeliveryCreationAttributes,
} from "./WebhookDelivery";
import { WebhookDelivery as _WebhookDelivery } from "./WebhookDelivery";
import type {
  NativeInputCatalogAttributes,
  NativeInputCatalogCreationAttributes,
} from "./NativeInputCatalog";
import { NativeInputCatalog as _NativeInputCatalog } from "./NativeInputCatalog";
import type {
  ImportMappingFeedbackAttributes,
  ImportMappingFeedbackCreationAttributes,
} from "./ImportMappingFeedback";
import { ImportMappingFeedback as _ImportMappingFeedback } from "./ImportMappingFeedback";
import { MeedActionRanked as _MeedActionRanked } from "./MeedActionRanked";
import type {
  MeedActionRankedAttributes,
  MeedActionRankedCreationAttributes,
} from "./MeedActionRanked";
import { MeedActionRemoved as _MeedActionRemoved } from "./MeedActionRemoved";
import type {
  MeedActionRemovedAttributes,
  MeedActionRemovedCreationAttributes,
} from "./MeedActionRemoved";
import { MeedRanking as _MeedRanking } from "./MeedRanking";
import type {
  MeedRankingAttributes,
  MeedRankingCreationAttributes,
} from "./MeedRanking";
import type {
  MeedActionReportAttributes,
  MeedActionReportCreationAttributes,
} from "./MeedActionReport";
import { MeedActionReport as _MeedActionReport } from "./MeedActionReport";
import type {
  MeedRankSnapshotAttributes,
  MeedRankSnapshotCreationAttributes,
} from "./MeedRankSnapshot";
import { MeedRankSnapshot as _MeedRankSnapshot } from "./MeedRankSnapshot";
import type {
  MeedStateAttributes,
  MeedStateCreationAttributes,
} from "./MeedState";
import { MeedState as _MeedState } from "./MeedState";
import type {
  MethodologyAttributes,
  MethodologyCreationAttributes,
} from "./Methodology";
import { Methodology as _Methodology } from "./Methodology";
import type {
  PopulationAttributes,
  PopulationCreationAttributes,
} from "./Population";
import { Population as _Population } from "./Population";
import type {
  PublisherAttributes,
  PublisherCreationAttributes,
} from "./Publisher";
import { Publisher as _Publisher } from "./Publisher";
import type {
  ReportingLevelAttributes,
  ReportingLevelCreationAttributes,
} from "./ReportingLevel";
import { ReportingLevel as _ReportingLevel } from "./ReportingLevel";
import type { ScopeAttributes, ScopeCreationAttributes } from "./Scope";
import { Scope as _Scope } from "./Scope";
import type { SectorAttributes, SectorCreationAttributes } from "./Sector";
import { Sector as _Sector } from "./Sector";
import type {
  SubCategoryAttributes,
  SubCategoryCreationAttributes,
} from "./SubCategory";
import { SubCategory as _SubCategory } from "./SubCategory";
import type {
  InventoryValueAttributes,
  InventoryValueCreationAttributes,
} from "./InventoryValue";
import { InventoryValue as _InventoryValue } from "./InventoryValue";
import type {
  SubSectorAttributes,
  SubSectorCreationAttributes,
} from "./SubSector";
import { SubSector as _SubSector } from "./SubSector";
import type {
  SubSectorReportingLevelAttributes,
  SubSectorReportingLevelCreationAttributes,
} from "./SubSectorReportingLevel";
import { SubSectorReportingLevel as _SubSectorReportingLevel } from "./SubSectorReportingLevel";
import type { UserAttributes, UserCreationAttributes } from "./User";
import { User as _User } from "./User";
import type { VersionAttributes, VersionCreationAttributes } from "./Version";
import { Version as _Version } from "./Version";
import { UserFile as _UserFile } from "./UserFile";
import { CityInvite as _CityInvite } from "./CityInvite";
import {
  OrganizationInvite as _OrganizationInvite,
  OrganizationInviteAttributes,
  OrganizationInviteCreationAttributes,
} from "./OrganizationInvite";
import type {
  OrganizationAttributes,
  OrganizationCreationAttributes,
} from "./Organization";
import { Organization as _Organization } from "./Organization";
import type { ProjectAttributes, ProjectCreationAttributes } from "./Project";
import { Project as _Project } from "./Project";
import {
  OrganizationAdmin as _OrganizationAdmin,
  OrganizationAdminAttributes,
  OrganizationAdminCreationAttributes,
} from "@/models/OrganizationAdmin";
import {
  ProjectAdmin as _ProjectAdmin,
  ProjectAdminAttributes,
  ProjectAdminCreationAttributes,
} from "@/models/ProjectAdmin";
import {
  ProjectInvite as _ProjectInvite,
  ProjectInviteAttributes,
  ProjectInviteCreationAttributes,
} from "@/models/ProjectInvite";
import {
  Theme as _Theme,
  ThemeAttributes,
  ThemeCreationAttributes,
} from "@/models/Theme";
import type { ModuleAttributes, ModuleCreationAttributes } from "./Module";
import { Module as _Module } from "./Module";
import type {
  ProjectModulesAttributes,
  ProjectModulesCreationAttributes,
} from "./ProjectModules";
import { ProjectModules as _ProjectModules } from "./ProjectModules";
import {
  HighImpactActionRanking as _HighImpactActionRanking,
  HighImpactActionRankingAttributes,
  HighImpactActionRankingCreationAttributes,
} from "./HighImpactActionRanking";
import {
  HighImpactActionRanked as _HighImpactActionRanked,
  HighImpactActionRankedAttributes,
  HighImpactActionRankedCreationAttributes,
} from "./HighImpactActionRanked";
import {
  UnrankedActionSelection as _UnrankedActionSelection,
  UnrankedActionSelectionAttributes,
  UnrankedActionSelectionCreationAttributes,
} from "./UnrankedActionSelection";

import {
  OAuthClient as _OAuthClient,
  OAuthClientAttributes,
  OAuthClientCreationAttributes,
  OAuthClientOptionalAttributes,
} from "./OAuthClient";
import {
  OAuthClientI18N as _OAuthClientI18N,
  OAuthClientI18NAttributes,
  OAuthClientI18NCreationAttributes,
  OAuthClientI18NOptionalAttributes,
} from "./OAuthClientI18N";

import { OAuthClientAuthz as _OAuthClientAuthz } from "./OAuthClientAuthz";
import {
  OAuthClientAuthzAttributes,
  OAuthClientAuthzCreationAttributes,
  OAuthClientAuthzOptionalAttributes,
} from "./OAuthClientAuthz";
import {
  AuthorizationCode as _AuthorizationCode,
  AuthorizationCodeAttributes,
  AuthorizationCodeCreationAttributes,
  AuthorizationCodeOptionalAttributes,
} from "./AuthorizationCode";
import {
  RefreshToken as _RefreshToken,
  RefreshTokenAttributes,
  RefreshTokenCreationAttributes,
  RefreshTokenOptionalAttributes,
} from "./RefreshToken";
import {
  PersonalAccessToken as _PersonalAccessToken,
  PersonalAccessTokenAttributes,
  PersonalAccessTokenCreationAttributes,
  PersonalAccessTokenOptionalAttributes,
} from "./PersonalAccessToken";
import {
  ConsentRecord as _ConsentRecord,
  ConsentRecordAttributes,
  ConsentRecordCreationAttributes,
} from "./ConsentRecord";
import {
  RetentionActionLog as _RetentionActionLog,
  RetentionActionLogAttributes,
  RetentionActionLogCreationAttributes,
} from "./RetentionActionLog";

export {
  _ActionPlan as ActionPlan,
  _ActivityData as ActivityData,
  _ActivityValue as ActivityValue,
  _Catalogue as Catalogue,
  _City as City,
  _CityUser as CityUser,
  _DataSource as DataSource,
  _DataSourceActivityData as DataSourceActivityData,
  _DataSourceEmissionsFactor as DataSourceEmissionsFactor,
  _DataSourceFormulaInput as DataSourceFormulaInput,
  _DataSourceMethodology as DataSourceMethodology,
  _DataSourceGHGs as DataSourceGHGs,
  _DataSourceReportingLevel as DataSourceReportingLevel,
  _DataSourceScope as DataSourceScope,
  _EmissionsFactor as EmissionsFactor,
  _FormulaInput as FormulaInput,
  _GasValue as GasValue,
  _GasToCO2Eq as GasToCO2Eq,
  _GDP as GDP,
  _GHGs as GHGs,
  _Inventory as Inventory,
  _ImportedInventoryFile as ImportedInventoryFile,
  _BulkInventoryImportJob as BulkInventoryImportJob,
  _BulkInventoryImportItem as BulkInventoryImportItem,
  _IngestJob as IngestJob,
  _IngestItem as IngestItem,
  _IngestDocument as IngestDocument,
  _PdfOcrJob as PdfOcrJob,
  _WebhookSubscription as WebhookSubscription,
  _WebhookDelivery as WebhookDelivery,
  _NativeInputCatalog as NativeInputCatalog,
  _ImportMappingFeedback as ImportMappingFeedback,
  _MeedActionRanked as MeedActionRanked,
  _MeedActionRemoved as MeedActionRemoved,
  _MeedRanking as MeedRanking,
  _MeedActionReport as MeedActionReport,
  _MeedRankSnapshot as MeedRankSnapshot,
  _MeedState as MeedState,
  _Methodology as Methodology,
  _Organization as Organization,
  _Project as Project,
  _Population as Population,
  _Publisher as Publisher,
  _ReportingLevel as ReportingLevel,
  _Scope as Scope,
  _Sector as Sector,
  _SubCategory as SubCategory,
  _InventoryValue as InventoryValue,
  _SubSector as SubSector,
  _SubSectorReportingLevel as SubSectorReportingLevel,
  _User as User,
  _Version as Version,
  _UserFile as UserFile,
  _CityInvite as CityInvite,
  _OrganizationInvite as OrganizationInvite,
  _OrganizationAdmin as OrganizationAdmin,
  _ProjectAdmin as ProjectAdmin,
  _ProjectInvite as ProjectInvite,
  _Theme as Theme,
  _HighImpactActionRanking as HighImpactActionRanking,
  _HighImpactActionRanked as HighImpactActionRanked,
  _UnrankedActionSelection as UnrankedActionSelection,
  _Module as Module,
  _ProjectModules as ProjectModules,
  _OAuthClient as OAuthClient,
  _OAuthClientI18N as OAuthClientI18N,
  _OAuthClientAuthz as OAuthClientAuthz,
  _AuthorizationCode as AuthorizationCode,
  _RefreshToken as RefreshToken,
  _PersonalAccessToken as PersonalAccessToken,
  _ConsentRecord as ConsentRecord,
  _RetentionActionLog as RetentionActionLog,
};

export type {
  ActionPlanAttributes,
  ActionPlanCreationAttributes,
  ActivityDataAttributes,
  ActivityDataCreationAttributes,
  ActivityValueAttributes,
  ActivityValueCreationAttributes,
  CatalogueAttributes,
  CatalogueCreationAttributes,
  CityAttributes,
  CityCreationAttributes,
  CityUserAttributes,
  CityUserCreationAttributes,
  DataSourceAttributes,
  DataSourceCreationAttributes,
  DataSourceActivityDataAttributes,
  DataSourceActivityDataCreationAttributes,
  DataSourceEmissionsFactorAttributes,
  DataSourceEmissionsFactorCreationAttributes,
  DataSourceFormulaInputAttributes,
  DataSourceFormulaInputCreationAttributes,
  DataSourceGHGsAttributes,
  DataSourceGHGsCreationAttributes,
  DataSourceMethodologyAttributes,
  DataSourceMethodologyCreationAttributes,
  DataSourceReportingLevelAttributes,
  DataSourceReportingLevelCreationAttributes,
  DataSourceScopeAttributes,
  DataSourceScopeCreationAttributes,
  EmissionsFactorAttributes,
  EmissionsFactorCreationAttributes,
  GasValueAttributes,
  GasValueCreationAttributes,
  GasToCO2EqAttributes,
  GasToCO2EqCreationAttributes,
  GDPAttributes,
  GDPCreationAttributes,
  GHGsAttributes,
  GHGsCreationAttributes,
  InventoryAttributes,
  InventoryCreationAttributes,
  ImportedInventoryFileAttributes,
  ImportedInventoryFileCreationAttributes,
  BulkInventoryImportJobAttributes,
  BulkInventoryImportJobCreationAttributes,
  BulkInventoryImportItemAttributes,
  BulkInventoryImportItemCreationAttributes,
  IngestJobAttributes,
  IngestJobCreationAttributes,
  IngestItemAttributes,
  IngestItemCreationAttributes,
  IngestDocumentAttributes,
  IngestDocumentCreationAttributes,
  PdfOcrJobAttributes,
  PdfOcrJobCreationAttributes,
  WebhookSubscriptionAttributes,
  WebhookSubscriptionCreationAttributes,
  WebhookDeliveryAttributes,
  WebhookDeliveryCreationAttributes,
  NativeInputCatalogAttributes,
  NativeInputCatalogCreationAttributes,
  ImportMappingFeedbackAttributes,
  ImportMappingFeedbackCreationAttributes,
  MeedActionRankedAttributes,
  MeedActionRankedCreationAttributes,
  MeedActionRemovedAttributes,
  MeedActionRemovedCreationAttributes,
  MeedRankingAttributes,
  MeedRankingCreationAttributes,
  MeedActionReportAttributes,
  MeedActionReportCreationAttributes,
  MeedRankSnapshotAttributes,
  MeedRankSnapshotCreationAttributes,
  MeedStateAttributes,
  MeedStateCreationAttributes,
  MethodologyAttributes,
  MethodologyCreationAttributes,
  OrganizationAttributes,
  OrganizationCreationAttributes,
  OrganizationInviteAttributes,
  OrganizationInviteCreationAttributes,
  ProjectAttributes,
  ProjectCreationAttributes,
  PopulationAttributes,
  PopulationCreationAttributes,
  PublisherAttributes,
  PublisherCreationAttributes,
  ReportingLevelAttributes,
  ReportingLevelCreationAttributes,
  ScopeAttributes,
  ScopeCreationAttributes,
  SectorAttributes,
  SectorCreationAttributes,
  SubCategoryAttributes,
  SubCategoryCreationAttributes,
  InventoryValueAttributes,
  InventoryValueCreationAttributes,
  SubSectorAttributes,
  SubSectorCreationAttributes,
  SubSectorReportingLevelAttributes,
  SubSectorReportingLevelCreationAttributes,
  UserAttributes,
  UserCreationAttributes,
  VersionAttributes,
  VersionCreationAttributes,
  FormulaInputAttributes,
  FormulaInputCreationAttributes,
  OrganizationAdminAttributes,
  OrganizationAdminCreationAttributes,
  ProjectAdminAttributes,
  ProjectAdminCreationAttributes,
  ProjectInviteAttributes,
  ProjectInviteCreationAttributes,
  ThemeAttributes,
  ThemeCreationAttributes,
  HighImpactActionRankingAttributes,
  HighImpactActionRankingCreationAttributes,
  HighImpactActionRankedAttributes,
  HighImpactActionRankedCreationAttributes,
  UnrankedActionSelectionAttributes,
  UnrankedActionSelectionCreationAttributes,
  ModuleAttributes,
  ModuleCreationAttributes,
  ProjectModulesAttributes,
  ProjectModulesCreationAttributes,
  OAuthClientAttributes,
  OAuthClientCreationAttributes,
  OAuthClientOptionalAttributes,
  OAuthClientI18NAttributes,
  OAuthClientI18NCreationAttributes,
  OAuthClientI18NOptionalAttributes,
  OAuthClientAuthzAttributes,
  OAuthClientAuthzCreationAttributes,
  OAuthClientAuthzOptionalAttributes,
  AuthorizationCodeAttributes,
  AuthorizationCodeCreationAttributes,
  AuthorizationCodeOptionalAttributes,
  RefreshTokenAttributes,
  RefreshTokenCreationAttributes,
  RefreshTokenOptionalAttributes,
  PersonalAccessTokenAttributes,
  PersonalAccessTokenCreationAttributes,
  PersonalAccessTokenOptionalAttributes,
  ConsentRecordAttributes,
  ConsentRecordCreationAttributes,
  RetentionActionLogAttributes,
  RetentionActionLogCreationAttributes,
};

export function initModels(sequelize: Sequelize) {
  // Each package registers its own models, then its associations, in dependency
  // order: a package's associations may use models of the packages it imports.
  const models = {
    ...initIdentityModels(sequelize),
    ...initEventsModels(sequelize),
    ...initTenancyModels(sequelize),
    ...initRegistryModels(sequelize),
    ...initRecordsModels(sequelize),
    ...initGhgiModels(sequelize),
    ...initIngestionModels(sequelize),
    ...initPlanModels(sequelize),
  };
  associateIdentityModels(models);
  associateEventsModels(models);
  associateTenancyModels(models);
  associateRecordsModels(models);
  associateGhgiModels(models);
  associateIngestionModels(models);
  associatePlanModels(models);

  return {
    ActionPlan: models.ActionPlan,
    ActivityData: models.ActivityData,
    ActivityValue: models.ActivityValue,
    Catalogue: models.Catalogue,
    City: models.City,
    CityUser: models.CityUser,
    DataSource: models.DataSource,
    DataSourceActivityData: models.DataSourceActivityData,
    DataSourceEmissionsFactor: models.DataSourceEmissionsFactor,
    DataSourceFormulaInput: models.DataSourceFormulaInput,
    DataSourceGHGs: models.DataSourceGHGs,
    DataSourceMethodology: models.DataSourceMethodology,
    DataSourceReportingLevel: models.DataSourceReportingLevel,
    DataSourceScope: models.DataSourceScope,
    EmissionsFactor: models.EmissionsFactor,
    GasValue: models.GasValue,
    GasToCO2Eq: models.GasToCO2Eq,
    GDP: models.GDP,
    GHGs: models.GHGs,
    Inventory: models.Inventory,
    ImportedInventoryFile: models.ImportedInventoryFile,
    BulkInventoryImportJob: models.BulkInventoryImportJob,
    BulkInventoryImportItem: models.BulkInventoryImportItem,
    IngestJob: models.IngestJob,
    IngestItem: models.IngestItem,
    IngestDocument: models.IngestDocument,
    PdfOcrJob: models.PdfOcrJob,
    WebhookSubscription: models.WebhookSubscription,
    WebhookDelivery: models.WebhookDelivery,
    NativeInputCatalog: models.NativeInputCatalog,
    ImportMappingFeedback: models.ImportMappingFeedback,
    MeedActionRanked: models.MeedActionRanked,
    MeedActionRemoved: models.MeedActionRemoved,
    MeedRanking: models.MeedRanking,
    MeedActionReport: models.MeedActionReport,
    MeedRankSnapshot: models.MeedRankSnapshot,
    MeedState: models.MeedState,
    Methodology: models.Methodology,
    Organization: models.Organization,
    Project: models.Project,
    Population: models.Population,
    Publisher: models.Publisher,
    ReportingLevel: models.ReportingLevel,
    Scope: models.Scope,
    Sector: models.Sector,
    SubCategory: models.SubCategory,
    InventoryValue: models.InventoryValue,
    SubSector: models.SubSector,
    SubSectorReportingLevel: models.SubSectorReportingLevel,
    User: models.User,
    Version: models.Version,
    UserFile: models.UserFile,
    CityInvite: models.CityInvite,
    OrganizationInvite: models.OrganizationInvite,
    FormulaInput: models.FormulaInput,
    OrganizationAdmin: models.OrganizationAdmin,
    ProjectAdmin: models.ProjectAdmin,
    ProjectInvite: models.ProjectInvite,
    Theme: models.Theme,
    HighImpactActionRanking: models.HighImpactActionRankingModel,
    HighImpactActionRanked: models.HighImpactActionRankedModel,
    UnrankedActionSelection: models.UnrankedActionSelectionModel,
    Module: models.Module,
    ProjectModules: models.ProjectModules,
    OAuthClient: models.OAuthClient,
    OAuthClientI18N: models.OAuthClientI18N,
    OAuthClientAuthz: models.OAuthClientAuthz,
    AuthorizationCode: models.AuthorizationCode,
    RefreshToken: models.RefreshToken,
    PersonalAccessToken: models.PersonalAccessToken,
    ConsentRecord: models.ConsentRecord,
    RetentionActionLog: models.RetentionActionLog,
  };
}
