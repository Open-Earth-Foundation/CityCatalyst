import type { Sequelize } from "sequelize";
import { describe, expect, it, jest } from "@jest/globals";

import type {
  HIAPCatalogBackfillPage,
  HIAPCatalogBackfillPageOptions,
} from "@/backend/hiap/HiapNativeInputCatalogService";

import {
  acquireHIAPCatalogBackfillLock,
  parseHIAPCatalogBackfillConfig,
  releaseHIAPCatalogBackfillLock,
  runHIAPCatalogBackfill,
  type HIAPCatalogBackfillCheckpoint,
  type HIAPCatalogBackfillRunnerDeps,
} from "@/backend/hiap/HiapCatalogBackfillRunner";

const page = (
  overrides: Partial<HIAPCatalogBackfillPage> = {},
): HIAPCatalogBackfillPage => ({
  scanned: 1,
  repaired: 1,
  failed: 0,
  hasMore: false,
  nextCursor: null,
  ...overrides,
});

const config = { batchSize: 10, maxBatchesPerType: 1, dryRun: false };
const idle = () =>
  jest.fn().mockResolvedValue(page({ scanned: 0, repaired: 0 }));
const makeDeps = (
  overrides: Partial<HIAPCatalogBackfillRunnerDeps> = {},
): HIAPCatalogBackfillRunnerDeps => ({
  acquireLock: jest.fn().mockResolvedValue({ connectionId: "lock-1" }),
  releaseLock: jest.fn().mockResolvedValue(undefined),
  loadCheckpoint: jest.fn(),
  saveCheckpoint: jest.fn(),
  processRankingsPage: jest.fn(),
  processActionPlansPage: jest.fn(),
  processMeedRankingsPage: idle(),
  processMeedOutputPlansPage: idle(),
  ...overrides,
});

describe("HIAP catalog backfill runner", () => {
  it("parses bounded batch settings and dry-run mode", () => {
    expect(
      parseHIAPCatalogBackfillConfig({
        HIAP_CATALOG_BACKFILL_BATCH_SIZE: "40",
        HIAP_CATALOG_BACKFILL_MAX_BATCHES: "3",
        HIAP_CATALOG_BACKFILL_DRY_RUN: "true",
      }),
    ).toEqual({ batchSize: 40, maxBatchesPerType: 3, dryRun: true });
  });

  it("resumes each catalog type from its checkpoint and persists completion", async () => {
    const rankingPages: HIAPCatalogBackfillPageOptions[] = [];
    const actionPlanPages: HIAPCatalogBackfillPageOptions[] = [];
    const savedCheckpoints: HIAPCatalogBackfillCheckpoint[] = [];
    const initialCheckpoint: HIAPCatalogBackfillCheckpoint = {
      rankings: {
        cursor: { created: "2026-01-01T00:00:00.000Z", id: "r-0" },
        completed: false,
      },
      actionPlans: { cursor: null, completed: false },
      meedRankings: { cursor: null, completed: false },
      meedOutputPlans: { cursor: null, completed: false },
    };
    const deps = makeDeps({
      loadCheckpoint: jest.fn().mockResolvedValue(initialCheckpoint),
      saveCheckpoint: jest.fn(async (checkpoint) => {
        savedCheckpoints.push(checkpoint);
      }),
      processRankingsPage: jest.fn(async (options) => {
        rankingPages.push(options);
        return page({ scanned: 2, repaired: 2 });
      }),
      processActionPlansPage: jest.fn(async (options) => {
        actionPlanPages.push(options);
        return page({ scanned: 3, repaired: 3 });
      }),
      processMeedRankingsPage: jest
        .fn()
        .mockResolvedValue(page({ scanned: 4, repaired: 4 })),
      processMeedOutputPlansPage: jest
        .fn()
        .mockResolvedValue(page({ scanned: 5, repaired: 5 })),
    });

    await expect(runHIAPCatalogBackfill(config, deps)).resolves.toEqual({
      skipped: false,
      pages: 4,
      rankings: { scanned: 2, repaired: 2, failed: 0 },
      actionPlans: { scanned: 3, repaired: 3, failed: 0 },
      meedRankings: { scanned: 4, repaired: 4, failed: 0 },
      meedOutputPlans: { scanned: 5, repaired: 5, failed: 0 },
    });
    expect(rankingPages).toEqual([
      {
        limit: 10,
        dryRun: false,
        cursor: { created: "2026-01-01T00:00:00.000Z", id: "r-0" },
      },
    ]);
    expect(actionPlanPages).toEqual([
      { limit: 10, dryRun: false, cursor: undefined },
    ]);
    expect(savedCheckpoints.at(-1)).toEqual({
      rankings: { cursor: null, completed: true },
      actionPlans: { cursor: null, completed: true },
      meedRankings: { cursor: null, completed: false },
      meedOutputPlans: { cursor: null, completed: false },
    });
  });

  it("does not persist checkpoints during a dry run", async () => {
    const deps = makeDeps({
      processRankingsPage: jest.fn().mockResolvedValue(page()),
      processActionPlansPage: jest.fn().mockResolvedValue(page()),
      processMeedRankingsPage: jest.fn().mockResolvedValue(page()),
      processMeedOutputPlansPage: jest.fn().mockResolvedValue(page()),
    });

    await expect(
      runHIAPCatalogBackfill(
        { batchSize: 10, maxBatchesPerType: 1, dryRun: true },
        deps,
      ),
    ).resolves.toMatchObject({ skipped: false, pages: 4 });

    expect(deps.loadCheckpoint).not.toHaveBeenCalled();
    expect(deps.saveCheckpoint).not.toHaveBeenCalled();
  });

  it("keeps a failed page resumable instead of advancing past it", async () => {
    const savedCheckpoints: HIAPCatalogBackfillCheckpoint[] = [];
    const deps = makeDeps({
      loadCheckpoint: jest.fn().mockResolvedValue({
        rankings: { cursor: null, completed: false },
        actionPlans: { cursor: null, completed: true },
        meedRankings: { cursor: null, completed: true },
        meedOutputPlans: { cursor: null, completed: true },
      }),
      saveCheckpoint: jest.fn(async (checkpoint) => {
        savedCheckpoints.push(checkpoint);
      }),
      processRankingsPage: jest.fn().mockResolvedValue(
        page({
          failed: 1,
          hasMore: true,
          nextCursor: { created: "2026-01-01T00:00:00.000Z", id: "r-1" },
        }),
      ),
    });

    await expect(runHIAPCatalogBackfill(config, deps)).resolves.toMatchObject({
      skipped: false,
      rankings: { failed: 1 },
      actionPlans: { scanned: 0, repaired: 0, failed: 0 },
      meedRankings: { scanned: 0, repaired: 0, failed: 0 },
      meedOutputPlans: { scanned: 0, repaired: 0, failed: 0 },
    });
    expect(savedCheckpoints.at(-1)).toEqual({
      rankings: { cursor: null, completed: false },
      actionPlans: { cursor: null, completed: true },
      meedRankings: { cursor: null, completed: false },
      meedOutputPlans: { cursor: null, completed: false },
    });
  });

  it("does not process or release a lock it did not acquire", async () => {
    const deps = makeDeps({
      acquireLock: jest.fn().mockResolvedValue(null),
    });

    await expect(runHIAPCatalogBackfill(config, deps)).resolves.toEqual({
      skipped: true,
      pages: 0,
    });
    expect(deps.loadCheckpoint).not.toHaveBeenCalled();
    expect(deps.processRankingsPage).not.toHaveBeenCalled();
    expect(deps.processActionPlansPage).not.toHaveBeenCalled();
    expect(deps.releaseLock).not.toHaveBeenCalled();
  });

  it("uses one dedicated connection for lock acquisition and release", async () => {
    const firstConnection = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ locked: true }] })
        .mockResolvedValueOnce({ rows: [{ unlocked: true }] }),
    };
    const secondConnection = {
      query: jest.fn().mockResolvedValue({ rows: [{ locked: false }] }),
    };
    const connectionManager = {
      getConnection: jest
        .fn()
        .mockResolvedValueOnce(firstConnection)
        .mockResolvedValueOnce(secondConnection),
      releaseConnection: jest.fn(),
    };
    const sequelize = { connectionManager } as unknown as Sequelize;

    const firstLease = await acquireHIAPCatalogBackfillLock(sequelize);
    const secondLease = await acquireHIAPCatalogBackfillLock(sequelize);

    expect(firstLease?.connection).toBe(firstConnection);
    expect(secondLease).toBeNull();
    expect(connectionManager.releaseConnection).toHaveBeenCalledWith(
      secondConnection,
    );

    await releaseHIAPCatalogBackfillLock(firstLease!);

    expect(firstConnection.query).toHaveBeenLastCalledWith(
      "SELECT pg_advisory_unlock(hashtext($1))",
      ["citycatalyst:hiap-catalog-backfill"],
    );
    expect(connectionManager.releaseConnection).toHaveBeenLastCalledWith(
      firstConnection,
    );
  });

  it("processes MEED rankings through the bounded checkpoint runner", async () => {
    const processMeedRankingsPage = jest
      .fn()
      .mockResolvedValue(page({ scanned: 4, repaired: 3 }));
    const deps = makeDeps({
      loadCheckpoint: jest.fn().mockResolvedValue({
        rankings: { cursor: null, completed: true },
        actionPlans: { cursor: null, completed: true },
        meedRankings: { cursor: null, completed: false },
        meedOutputPlans: { cursor: null, completed: true },
      }),
      processMeedRankingsPage,
    });

    await expect(runHIAPCatalogBackfill(config, deps)).resolves.toMatchObject({
      skipped: false,
      pages: 2,
      meedRankings: { scanned: 4, repaired: 3, failed: 0 },
    });
    expect(processMeedRankingsPage).toHaveBeenCalledWith({
      limit: 10,
      dryRun: false,
      cursor: undefined,
    });
  });

  it("keeps MEED backfill continuous after a completed checkpoint", async () => {
    const meedCursor = {
      created: "2026-01-01T00:00:00.000Z",
      id: "ranking-b",
    };
    const newRankingCursor = {
      created: "2026-01-02T00:00:00.000Z",
      id: "ranking-c",
    };
    const savedCheckpoints: HIAPCatalogBackfillCheckpoint[] = [];
    const deps = makeDeps({
      loadCheckpoint: jest.fn().mockResolvedValue({
        rankings: { cursor: null, completed: true },
        actionPlans: { cursor: null, completed: true },
        meedRankings: { cursor: meedCursor, completed: true },
        meedOutputPlans: { cursor: null, completed: true },
      }),
      saveCheckpoint: jest.fn(async (checkpoint) => {
        savedCheckpoints.push(checkpoint);
      }),
      processMeedRankingsPage: jest.fn().mockResolvedValue(
        page({
          scanned: 1,
          repaired: 1,
          nextCursor: newRankingCursor,
        }),
      ),
    });

    await runHIAPCatalogBackfill(config, deps);

    expect(deps.processMeedRankingsPage).toHaveBeenCalledWith({
      limit: 10,
      dryRun: false,
      cursor: meedCursor,
    });
    expect(savedCheckpoints.at(-1)?.meedRankings).toEqual({
      cursor: newRankingCursor,
      completed: false,
    });
  });

  it("retries a failed MEED registration from the previous cursor", async () => {
    const previousCursor = {
      created: "2026-01-01T00:00:00.000Z",
      id: "ranking-b",
    };
    const failedRankingCursor = {
      created: "2026-01-02T00:00:00.000Z",
      id: "ranking-c",
    };
    let checkpoint: HIAPCatalogBackfillCheckpoint = {
      rankings: { cursor: null, completed: true },
      actionPlans: { cursor: null, completed: true },
      meedRankings: { cursor: previousCursor, completed: true },
      meedOutputPlans: { cursor: null, completed: true },
    };
    const meedPages = [
      page({
        repaired: 0,
        failed: 1,
        nextCursor: failedRankingCursor,
      }),
      page({
        repaired: 1,
        nextCursor: failedRankingCursor,
      }),
    ];
    const processMeedRankingsPage = jest
      .fn()
      .mockImplementation(async () => meedPages.shift());
    const deps = makeDeps({
      loadCheckpoint: jest.fn(async () => checkpoint),
      saveCheckpoint: jest.fn(async (nextCheckpoint) => {
        checkpoint = nextCheckpoint;
      }),
      processMeedRankingsPage,
    });

    await runHIAPCatalogBackfill(config, deps);
    await runHIAPCatalogBackfill(config, deps);

    expect(processMeedRankingsPage).toHaveBeenNthCalledWith(1, {
      limit: 10,
      dryRun: false,
      cursor: previousCursor,
    });
    expect(processMeedRankingsPage).toHaveBeenNthCalledWith(2, {
      limit: 10,
      dryRun: false,
      cursor: previousCursor,
    });
    expect(checkpoint.meedRankings).toEqual({
      cursor: failedRankingCursor,
      completed: false,
    });
  });

  it("advances the output-plan cursor past a permanently failing row", async () => {
    const failedCursor = {
      created: "2026-01-02T00:00:00.000Z",
      id: "report-bad",
    };
    const laterCursor = {
      created: "2026-01-03T00:00:00.000Z",
      id: "report-later",
    };
    let checkpoint: HIAPCatalogBackfillCheckpoint = {
      rankings: { cursor: null, completed: true },
      actionPlans: { cursor: null, completed: true },
      meedRankings: { cursor: null, completed: true },
      meedOutputPlans: { cursor: null, completed: false },
    };
    const pages = [
      page({
        repaired: 0,
        failed: 1,
        hasMore: true,
        nextCursor: failedCursor,
      }),
      page({ repaired: 1, nextCursor: laterCursor }),
    ];
    const processMeedOutputPlansPage = jest
      .fn()
      .mockImplementation(async () => pages.shift());
    const deps = makeDeps({
      loadCheckpoint: jest.fn(async () => checkpoint),
      saveCheckpoint: jest.fn(async (next) => {
        checkpoint = next;
      }),
      processMeedOutputPlansPage,
    });

    await runHIAPCatalogBackfill(
      { batchSize: 1, maxBatchesPerType: 2, dryRun: false },
      deps,
    );

    expect(processMeedOutputPlansPage).toHaveBeenNthCalledWith(2, {
      limit: 1,
      dryRun: false,
      cursor: failedCursor,
    });
    expect(checkpoint.meedOutputPlans).toEqual({
      cursor: laterCursor,
      completed: false,
    });
  });

  it("processes MEED output plans after rankings", async () => {
    const processMeedOutputPlansPage = jest
      .fn()
      .mockResolvedValue(page({ scanned: 2, repaired: 2 }));
    const deps = makeDeps({
      loadCheckpoint: jest.fn().mockResolvedValue({
        rankings: { cursor: null, completed: true },
        actionPlans: { cursor: null, completed: true },
        meedRankings: { cursor: null, completed: true },
        meedOutputPlans: { cursor: null, completed: false },
      }),
      processMeedOutputPlansPage,
    });

    await expect(runHIAPCatalogBackfill(config, deps)).resolves.toMatchObject({
      skipped: false,
      meedOutputPlans: { scanned: 2, repaired: 2, failed: 0 },
    });
    expect(processMeedOutputPlansPage).toHaveBeenCalledWith({
      limit: 10,
      dryRun: false,
      cursor: undefined,
    });
  });
});
