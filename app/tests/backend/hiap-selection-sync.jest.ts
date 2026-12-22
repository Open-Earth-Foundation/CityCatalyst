import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { randomUUID } from "node:crypto";
import { db } from "@/models";
import { syncRankedActionSelectionsAcrossLanguages } from "@/backend/hiap/HiapService";
import { ACTION_TYPES, HighImpactActionRankingStatus } from "@/util/types";
import { setupTests } from "../helpers";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";

const OLD_TIMESTAMP = new Date("2020-01-01T00:00:00.000Z");

describe("syncRankedActionSelectionsAcrossLanguages", () => {
  let testData: TestData;
  let inventoryId: string;
  let rankingId: string;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    testData = await createTestData({ cityName: "HIAP Sync Test City" });
    const inventory = await db.models.Inventory.create({
      inventoryId: randomUUID(),
      cityId: testData.cityId,
      year: 2024,
    });
    inventoryId = inventory.inventoryId;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (rankingId) {
      await db.models.HighImpactActionRanked.destroy({
        where: { hiaRankingId: rankingId },
      });
      await db.models.HighImpactActionRanking.destroy({
        where: { id: rankingId },
      });
    }
  });

  afterAll(async () => {
    await db.models.Inventory.destroy({ where: { inventoryId } });
    await cleanupTestData(testData);
    if (db.sequelize) await db.sequelize.close();
  });

  async function createRanking(
    rows: { actionId: string; lang: string; isSelected: boolean }[],
  ) {
    rankingId = randomUUID();
    await db.models.HighImpactActionRanking.create({
      id: rankingId,
      inventoryId,
      locode: "XX-SYN",
      type: ACTION_TYPES.Mitigation,
      langs: ["en", "pt"],
      jobId: randomUUID(),
      status: HighImpactActionRankingStatus.SUCCESS,
      userId: testData.userId,
    });
    for (const [index, row] of rows.entries()) {
      await db.models.HighImpactActionRanked.create({
        id: randomUUID(),
        hiaRankingId: rankingId,
        actionId: row.actionId,
        rank: index + 1,
        explanation: { explanations: { en: "EN", pt: "PT" } },
        lang: row.lang,
        type: "mitigation",
        name: `${row.actionId} ${row.lang}`,
        isSelected: row.isSelected,
      });
    }
    // An old timestamp shows which rows a sync rewrote.
    await db.sequelize!.query(
      `UPDATE "HighImpactActionRanked" SET last_updated = :ts WHERE hia_ranking_id = :rankingId`,
      { replacements: { ts: OLD_TIMESTAMP, rankingId } },
    );
  }

  async function readRows() {
    const rows = await db.models.HighImpactActionRanked.findAll({
      where: { hiaRankingId: rankingId },
    });
    return Object.fromEntries(
      rows.map((row) => [
        `${row.actionId}:${row.lang}`,
        {
          isSelected: row.isSelected,
          rewritten:
            (row.get("last_updated") as Date).getTime() !==
            OLD_TIMESTAMP.getTime(),
        },
      ]),
    );
  }

  it("repairs drift by touching only the rows that disagree", async () => {
    await createRanking([
      { actionId: "a", lang: "en", isSelected: true },
      { actionId: "a", lang: "pt", isSelected: false },
      { actionId: "b", lang: "en", isSelected: false },
      { actionId: "b", lang: "pt", isSelected: false },
    ]);

    await syncRankedActionSelectionsAcrossLanguages(rankingId);

    expect(await readRows()).toEqual({
      "a:en": { isSelected: true, rewritten: false },
      "a:pt": { isSelected: true, rewritten: true },
      "b:en": { isSelected: false, rewritten: false },
      "b:pt": { isSelected: false, rewritten: false },
    });
  });

  it("writes nothing when the languages already agree", async () => {
    await createRanking([
      { actionId: "a", lang: "en", isSelected: true },
      { actionId: "a", lang: "pt", isSelected: true },
      { actionId: "b", lang: "en", isSelected: false },
      { actionId: "b", lang: "pt", isSelected: false },
    ]);
    const update = jest.spyOn(db.models.HighImpactActionRanked, "update");

    await syncRankedActionSelectionsAcrossLanguages(rankingId);

    expect(update).not.toHaveBeenCalled();
    expect(await readRows()).toEqual({
      "a:en": { isSelected: true, rewritten: false },
      "a:pt": { isSelected: true, rewritten: false },
      "b:en": { isSelected: false, rewritten: false },
      "b:pt": { isSelected: false, rewritten: false },
    });
  });

  it("writes nothing when no action is selected", async () => {
    await createRanking([
      { actionId: "a", lang: "en", isSelected: false },
      { actionId: "a", lang: "pt", isSelected: false },
    ]);
    const update = jest.spyOn(db.models.HighImpactActionRanked, "update");

    await syncRankedActionSelectionsAcrossLanguages(rankingId);

    expect(update).not.toHaveBeenCalled();
    expect(await readRows()).toEqual({
      "a:en": { isSelected: false, rewritten: false },
      "a:pt": { isSelected: false, rewritten: false },
    });
  });
});
