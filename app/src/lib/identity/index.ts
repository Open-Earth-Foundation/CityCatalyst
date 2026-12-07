/** Identity RP helpers — config, provisioning, and logout URL building. */
export {
  getIdentityServerConfig,
  isIdentityLoginEnabledServer,
  getIdentityPublicConfig,
  isIdentityLoginEnabledClient,
  buildIdentityEndSessionUrl,
} from "./config";

export {
  ensureLocalUserFromOidc,
  type OidcProfileClaims,
} from "./user";
