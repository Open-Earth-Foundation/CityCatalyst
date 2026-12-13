// Sequelize models owned by the `registry` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { NativeInputCatalog as _NativeInputCatalog } from "@/models/NativeInputCatalog";

export function initRegistryModels(sequelize: Sequelize) {
  const NativeInputCatalog = _NativeInputCatalog.initModel(sequelize);
  return { NativeInputCatalog };
}

export type RegistryModels = ReturnType<typeof initRegistryModels>;
