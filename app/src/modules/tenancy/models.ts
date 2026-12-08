// Sequelize models owned by the `tenancy` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { City as _City } from "@/models/City";
import { CityUser as _CityUser } from "@/models/CityUser";
import { Organization as _Organization } from "@/models/Organization";
import { Project as _Project } from "@/models/Project";
import { User as _User } from "@/models/User";
import { CityInvite as _CityInvite } from "@/models/CityInvite";
import { OrganizationInvite as _OrganizationInvite } from "@/models/OrganizationInvite";
import { OrganizationAdmin as _OrganizationAdmin } from "@/models/OrganizationAdmin";
import { ProjectAdmin as _ProjectAdmin } from "@/models/ProjectAdmin";
import { ProjectInvite as _ProjectInvite } from "@/models/ProjectInvite";
import { Theme as _Theme } from "@/models/Theme";
import { Module as _Module } from "@/models/Module";
import { ProjectModules as _ProjectModules } from "@/models/ProjectModules";
import { PersonalAccessToken as _PersonalAccessToken } from "@/models/PersonalAccessToken";
import { ConsentRecord as _ConsentRecord } from "@/models/ConsentRecord";
import { RetentionActionLog as _RetentionActionLog } from "@/models/RetentionActionLog";
import type { IdentityModels } from "@/modules/identity/server";
import type { EventsModels } from "@/modules/events/server";

export function initTenancyModels(sequelize: Sequelize) {
  const City = _City.initModel(sequelize);
  const CityUser = _CityUser.initModel(sequelize);
  const Organization = _Organization.initModel(sequelize);
  const Project = _Project.initModel(sequelize);
  const User = _User.initModel(sequelize);
  const CityInvite = _CityInvite.initModel(sequelize);
  const OrganizationInvite = _OrganizationInvite.initModel(sequelize);
  const OrganizationAdmin = _OrganizationAdmin.initModel(sequelize);
  const ProjectAdmin = _ProjectAdmin.initModel(sequelize);
  const ProjectInvite = _ProjectInvite.initModel(sequelize);
  const Theme = _Theme.initModel(sequelize);
  const Module = _Module.initModel(sequelize);
  const ProjectModules = _ProjectModules.initModel(sequelize);
  const PersonalAccessToken = _PersonalAccessToken.initModel(sequelize);
  const ConsentRecord = _ConsentRecord.initModel(sequelize);
  const RetentionActionLog = _RetentionActionLog.initModel(sequelize);
  return {
    City,
    CityUser,
    Organization,
    Project,
    User,
    CityInvite,
    OrganizationInvite,
    OrganizationAdmin,
    ProjectAdmin,
    ProjectInvite,
    Theme,
    Module,
    ProjectModules,
    PersonalAccessToken,
    ConsentRecord,
    RetentionActionLog,
  };
}

export type TenancyModels = ReturnType<typeof initTenancyModels>;

/** Associations whose models all belong to `tenancy` or to packages it may import. */
export function associateTenancyModels(
  models: TenancyModels & IdentityModels & EventsModels,
): void {
  const {
    User,
    City,
    CityUser,
    CityInvite,
    OrganizationInvite,
    Organization,
    Theme,
    WebhookSubscription,
    Project,
    OrganizationAdmin,
    ProjectAdmin,
    ProjectInvite,
    ProjectModules,
    Module,
    OAuthClientAuthz,
    PersonalAccessToken,
    ConsentRecord,
  } = models;
  User.belongsTo(City, { as: "defaultCity", foreignKey: "defaultCityId" });
  City.hasMany(User, {
    as: "usersWithDefaultCity",
    foreignKey: "defaultCityId",
  });
  User.belongsToMany(City, {
    through: CityUser,
    as: "cities",
    foreignKey: "userId",
    otherKey: "cityId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  CityInvite.belongsTo(User, {
    foreignKey: "userId",
    as: "user",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  CityInvite.belongsTo(City, {
    foreignKey: "cityId",
    as: "city",
  });
  CityInvite.belongsTo(User, {
    foreignKey: "invitingUserId",
    as: "invitingUser",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  City.hasMany(CityInvite, {
    foreignKey: "cityId",
    as: "cityInvites",
  });
  User.hasMany(OrganizationInvite, {
    foreignKey: "userId",
    as: "organizationInvites",
  });
  OrganizationInvite.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  City.belongsToMany(User, {
    through: CityUser,
    as: "users",
    foreignKey: "cityId",
    otherKey: "userId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  City.hasMany(CityInvite, { as: "cityInvite", foreignKey: "cityId" });
  CityInvite.belongsTo(City, { as: "cityInvites", foreignKey: "cityId" });
  Organization.hasMany(OrganizationInvite, {
    as: "organizationInvite",
    foreignKey: "organizationId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  Organization.belongsTo(Theme, {
    as: "theme",
    foreignKey: "themeId",
  });
  Theme.hasMany(Organization, {
    as: "organization",
    foreignKey: "themeId",
  });
  OrganizationInvite.belongsTo(Organization, {
    as: "organizationInvites",
    foreignKey: "organizationId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  WebhookSubscription.belongsTo(Organization, {
    as: "organization",
    foreignKey: "organizationId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  Organization.hasMany(WebhookSubscription, {
    as: "webhookSubscriptions",
    foreignKey: "organizationId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  WebhookSubscription.belongsTo(User, {
    as: "creator",
    foreignKey: "createdBy",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  User.hasMany(WebhookSubscription, {
    as: "createdWebhookSubscriptions",
    foreignKey: "createdBy",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  Organization.hasMany(Project, {
    as: "projects",
    foreignKey: "organizationId",
  });
  Project.belongsTo(Organization, {
    as: "organization",
    foreignKey: "organizationId",
  });
  Project.hasMany(City, { as: "cities", foreignKey: "projectId" });
  City.belongsTo(Project, { as: "project", foreignKey: "projectId" });
  OrganizationAdmin.belongsTo(Organization, {
    as: "organization",
    foreignKey: "organizationId",
  });
  Organization.hasMany(OrganizationAdmin, {
    as: "organizationAdmins",
    foreignKey: "organizationId",
  });
  OrganizationAdmin.belongsTo(User, { as: "user", foreignKey: "userId" });
  User.hasOne(OrganizationAdmin, {
    as: "organizationAdmin",
    foreignKey: "userId",
  });
  ProjectAdmin.belongsTo(Project, { as: "project", foreignKey: "projectId" });
  Project.hasMany(ProjectAdmin, {
    as: "projectAdmins",
    foreignKey: "projectId",
  });
  User.hasMany(ProjectAdmin, { as: "projectAdmin", foreignKey: "userId" });
  ProjectAdmin.belongsTo(User, { as: "user", foreignKey: "userId" });
  CityUser.belongsTo(City, { as: "city", foreignKey: "cityId" });
  CityUser.belongsTo(User, { as: "user", foreignKey: "userId" });
  ProjectInvite.belongsTo(User, {
    foreignKey: "userId",
    as: "user",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  ProjectInvite.belongsTo(Project, {
    foreignKey: "projectId",
    as: "project",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  Project.hasMany(ProjectInvite, {
    foreignKey: "projectId",
    as: "projectInvites",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  User.hasMany(ProjectInvite, {
    foreignKey: "userId",
    as: "projectInvites",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  ProjectModules.belongsTo(Project, {
    as: "project",
    foreignKey: "project_id",
  });
  Project.hasMany(ProjectModules, {
    as: "projectModules",
    foreignKey: "project_id",
  });
  ProjectModules.belongsTo(Module, {
    as: "module",
    foreignKey: "module_id",
  });
  Module.hasMany(ProjectModules, {
    as: "projectModules",
    foreignKey: "module_id",
  });
  OAuthClientAuthz.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    targetKey: "userId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  // PersonalAccessToken associations
  PersonalAccessToken.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    targetKey: "userId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  User.hasMany(PersonalAccessToken, {
    as: "personalAccessTokens",
    foreignKey: "userId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
  ConsentRecord.belongsTo(User, {
    as: "user",
    foreignKey: "userId",
    onDelete: "SET NULL",
    onUpdate: "CASCADE",
  });
  User.hasMany(ConsentRecord, {
    as: "consentRecords",
    foreignKey: "userId",
  });
}
