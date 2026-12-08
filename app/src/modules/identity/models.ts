// Sequelize models owned by the `identity` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { OAuthClient as _OAuthClient } from "@/models/OAuthClient";
import { OAuthClientI18N as _OAuthClientI18N } from "@/models/OAuthClientI18N";
import { OAuthClientAuthz as _OAuthClientAuthz } from "@/models/OAuthClientAuthz";
import { AuthorizationCode as _AuthorizationCode } from "@/models/AuthorizationCode";
import { RefreshToken as _RefreshToken } from "@/models/RefreshToken";

export function initIdentityModels(sequelize: Sequelize) {
  const OAuthClient = _OAuthClient.initModel(sequelize);
  const OAuthClientI18N = _OAuthClientI18N.initModel(sequelize);
  const OAuthClientAuthz = _OAuthClientAuthz.initModel(sequelize);
  const AuthorizationCode = _AuthorizationCode.initModel(sequelize);
  const RefreshToken = _RefreshToken.initModel(sequelize);
  return {
    OAuthClient,
    OAuthClientI18N,
    OAuthClientAuthz,
    AuthorizationCode,
    RefreshToken,
  };
}

export type IdentityModels = ReturnType<typeof initIdentityModels>;

/** Associations whose models all belong to `identity` or to packages it may import. */
export function associateIdentityModels(models: IdentityModels): void {
  const { OAuthClient, OAuthClientI18N, OAuthClientAuthz } = models;
  OAuthClient.hasMany(OAuthClientI18N, { as: "i18n", foreignKey: "clientId" });
  OAuthClientAuthz.belongsTo(OAuthClient, {
    as: "client",
    foreignKey: "clientId",
    targetKey: "clientId",
    onDelete: "CASCADE",
    onUpdate: "CASCADE",
  });
}
