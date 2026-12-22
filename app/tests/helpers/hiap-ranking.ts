import { jest } from "@jest/globals";
import { randomUUID } from "node:crypto";

import { db } from "@/models";
import { ACTION_TYPES } from "@/util/types";

export const hiapRankingIds = {
  [ACTION_TYPES.Mitigation]: "30000000-0000-4000-8000-000000000001",
  [ACTION_TYPES.Adaptation]: "30000000-0000-4000-8000-000000000002",
};

export function hiapRankedAction(
  actionId: string,
  type: ACTION_TYPES,
  rank: number,
  selected: boolean,
  details: Record<string, unknown> = {},
) {
  const attributes = {
    id: randomUUID(),
    hiaRankingId: hiapRankingIds[type],
    actionId,
    rank,
    explanation: { explanations: { en: `${actionId} explanation` } },
    lang: "en",
    type,
    name: actionId,
    isSelected: selected,
    ...details,
  };
  return { ...attributes, toJSON: () => attributes };
}

export function mockHiapReads(reads: {
  ranking: (type: ACTION_TYPES) => unknown;
  ranked: (type: ACTION_TYPES) => unknown[];
  unranked: (type: ACTION_TYPES) => unknown[];
}) {
  jest
    .spyOn(db.models.HighImpactActionRanking, "findOne")
    .mockImplementation(async (options: never) => {
      const { where } = options as { where: { type: ACTION_TYPES } };
      return reads.ranking(where.type) as never;
    });
  jest
    .spyOn(db.models.HighImpactActionRanked, "findAll")
    .mockImplementation(async (options: never) => {
      const { where } = options as { where: { hiaRankingId: string } };
      const type = (Object.keys(hiapRankingIds) as ACTION_TYPES[]).find(
        (key) => hiapRankingIds[key] === where.hiaRankingId,
      )!;
      return reads.ranked(type) as never;
    });
  jest
    .spyOn(db.models.UnrankedActionSelection, "findAll")
    .mockImplementation(async (options: never) => {
      const { where } = options as { where: { actionType: ACTION_TYPES } };
      return reads.unranked(where.actionType) as never;
    });
}
