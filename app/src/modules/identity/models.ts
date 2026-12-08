// Sequelize models owned by the `identity` package (CC-1312).
// CC-1283: OAuth AS tables live in core-identity-service; nothing to register here.
import type { Sequelize } from "sequelize";

export function initIdentityModels(_sequelize: Sequelize) {
  return {};
}

export type IdentityModels = ReturnType<typeof initIdentityModels>;

export function associateIdentityModels(_models: IdentityModels): void {
  // no-op — AS models removed in CC-1283
}
