// Sequelize models owned by the `plan` package (CC-1312). src/models/init-models.ts
// calls these in dependency order; nothing else should import this file.
import type { Sequelize } from "sequelize";
import { ActionPlan as _ActionPlan } from "@/models/ActionPlan";
import { MeedActionRanked as _MeedActionRanked } from "@/models/MeedActionRanked";
import { MeedActionRemoved as _MeedActionRemoved } from "@/models/MeedActionRemoved";
import { MeedRanking as _MeedRanking } from "@/models/MeedRanking";
import { MeedActionReport as _MeedActionReport } from "@/models/MeedActionReport";
import { MeedRankSnapshot as _MeedRankSnapshot } from "@/models/MeedRankSnapshot";
import { MeedState as _MeedState } from "@/models/MeedState";
import { HighImpactActionRanking as _HighImpactActionRanking } from "@/models/HighImpactActionRanking";
import { HighImpactActionRanked as _HighImpactActionRanked } from "@/models/HighImpactActionRanked";
import { UnrankedActionSelection as _UnrankedActionSelection } from "@/models/UnrankedActionSelection";
import type { GhgiModels } from "@/modules/ghgi/server";

export function initPlanModels(sequelize: Sequelize) {
  const ActionPlan = _ActionPlan.initModel(sequelize);
  const MeedActionRanked = _MeedActionRanked.initModel(sequelize);
  const MeedActionRemoved = _MeedActionRemoved.initModel(sequelize);
  const MeedRanking = _MeedRanking.initModel(sequelize);
  const MeedActionReport = _MeedActionReport.initModel(sequelize);
  const MeedRankSnapshot = _MeedRankSnapshot.initModel(sequelize);
  const MeedState = _MeedState.initModel(sequelize);
  const HighImpactActionRankingModel =
    _HighImpactActionRanking.initModel(sequelize);
  const HighImpactActionRankedModel =
    _HighImpactActionRanked.initModel(sequelize);
  const UnrankedActionSelectionModel =
    _UnrankedActionSelection.initModel(sequelize);
  return {
    ActionPlan,
    MeedActionRanked,
    MeedActionRemoved,
    MeedRanking,
    MeedActionReport,
    MeedRankSnapshot,
    MeedState,
    HighImpactActionRankingModel,
    HighImpactActionRankedModel,
    UnrankedActionSelectionModel,
  };
}

export type PlanModels = ReturnType<typeof initPlanModels>;

/** Associations whose models all belong to `plan` or to packages it may import. */
export function associatePlanModels(models: PlanModels & GhgiModels): void {
  const {
    ActionPlan,
    HighImpactActionRankedModel,
    HighImpactActionRankingModel,
    Inventory,
    MeedRanking,
    MeedActionRanked,
    MeedActionRemoved,
    MeedActionReport,
    MeedRankSnapshot,
    MeedState,
    UnrankedActionSelectionModel,
  } = models;
  ActionPlan.belongsTo(HighImpactActionRankedModel, {
    foreignKey: "highImpactActionRankedId",
    as: "highImpactActionRanked",
  });
  // Associations for HighImpactActionRanking and HighImpactActionRanked
  HighImpactActionRankingModel.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(HighImpactActionRankingModel, {
    as: "highImpactActionRankings",
    foreignKey: "inventoryId",
  });
  HighImpactActionRankedModel.belongsTo(HighImpactActionRankingModel, {
    as: "highImpactActionRanking",
    foreignKey: "hiaRankingId",
  });
  HighImpactActionRankingModel.hasMany(HighImpactActionRankedModel, {
    as: "highImpactActionRanked",
    foreignKey: "hiaRankingId",
  });
  // Associations for MeedActionRanked and MeedActionRemoved
  MeedRanking.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedRanking, {
    as: "meedRankings",
    foreignKey: "inventoryId",
  });
  MeedRanking.hasMany(MeedActionRanked, {
    as: "meedActionRanked",
    foreignKey: "rankingId",
  });
  MeedRanking.hasMany(MeedActionRemoved, {
    as: "meedActionRemoved",
    foreignKey: "rankingId",
  });
  MeedActionRanked.belongsTo(MeedRanking, {
    as: "meedRanking",
    foreignKey: "rankingId",
  });
  MeedActionRemoved.belongsTo(MeedRanking, {
    as: "meedRanking",
    foreignKey: "rankingId",
  });
  MeedActionRanked.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedActionRanked, {
    as: "meedActionRankeds",
    foreignKey: "inventoryId",
  });
  MeedActionRemoved.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedActionRemoved, {
    as: "meedActionRemoveds",
    foreignKey: "inventoryId",
  });
  // Associations for MeedActionReport, MeedRankSnapshot and MeedState
  MeedActionReport.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedActionReport, {
    as: "meedActionReports",
    foreignKey: "inventoryId",
  });
  MeedRankSnapshot.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedRankSnapshot, {
    as: "meedRankSnapshots",
    foreignKey: "inventoryId",
  });
  MeedState.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(MeedState, {
    as: "meedStates",
    foreignKey: "inventoryId",
  });
  // Associations for UnrankedActionSelection
  UnrankedActionSelectionModel.belongsTo(Inventory, {
    as: "inventory",
    foreignKey: "inventoryId",
  });
  Inventory.hasMany(UnrankedActionSelectionModel, {
    as: "unrankedActionSelections",
    foreignKey: "inventoryId",
  });
}
