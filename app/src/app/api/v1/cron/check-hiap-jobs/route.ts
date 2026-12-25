import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/models";
import { logger } from "@/modules/shared";
import {
  HighImpactActionRankingStatus,
  ACTION_TYPES,
  LANGUAGES,
} from "@/util/types";
import { QueryTypes } from "sequelize";
import type { HighImpactActionRanking } from "@/models/HighImpactActionRanking";
import type { Inventory } from "@/models/Inventory";

// Most ticks find no PENDING or TO_DO rankings, so the HIAP services (S3,
// results, email and the Global API client) load only when there is work.
const loadHiapService = () => import("@/backend/hiap/HiapService");
const loadBulkHiapPrioritizationService = () =>
  import("@/backend/hiap/BulkHiapPrioritizationService");

/**
 * Cron job endpoint to check HIAP job statuses and start next batches
 * Should be called every minute by Kubernetes CronJob
 * 

 * Check pending jobs and save completed results. After a job completes, try
 * to start the next batch for its project. If the initial pending-job query
 * is empty, try the oldest queued project.
 * 
 * SECURITY: k8s/cc-ingress.yml is configured to return 403 for paths matching ^/api/v1/cron/,
 * but next.config.mjs also serves this handler at /api/cron/check-hiap-jobs and
 * /api/v0/cron/check-hiap-jobs, which that rule does not match, and in-cluster callers bypass
 * the ingress. The API key check below is therefore the real control: the handler requires
 * `Authorization: Bearer <CC_CRON_JOB_API_KEY>` and returns 401 when the header is missing,
 * the token is empty or wrong, or CC_CRON_JOB_API_KEY is not configured.
 * 
 * @swagger
 * /api/v1/cron/check-hiap-jobs:
 *   get:
 *     tags:
 *       - cron
 *     operationId: getCronCheckHiapJobs
 *     summary: Check pending HIAP jobs and continue batch processing
 *     description: |
 *       Checks pending HIAP prioritization jobs and saves completed results.
 *       When a job completes, the scheduler tries to start the next batch
 *       for the same project and action type.
 *       If the initial check finds no PENDING jobs system-wide, the scheduler
 *       tries to start one batch for the project and action type with the oldest TO_DO ranking.
 *     responses:
 *       200:
 *         description: Cron job completed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 checkedJobs:
 *                   type: number
 *                 completedJobs:
 *                   type: number
 *                 startedBatches:
 *                   type: number
 *       401:
 *         description: Missing, empty or invalid cron-job API key, or CC_CRON_JOB_API_KEY is not configured.
 */
export async function GET(req: NextRequest) {
  // validate API key from Authorization header to only allow requests from cron job
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: { message: "Unauthorized, Authorization header missing" } },
      { status: 401 },
    );
  }
  const token = Buffer.from(authorization.replace("Bearer ", "").trim());
  const expectedToken = Buffer.from(process.env.CC_CRON_JOB_API_KEY ?? "");
  if (
    expectedToken.length === 0 ||
    token.length !== expectedToken.length ||
    !timingSafeEqual(token, expectedToken)
  ) {
    return NextResponse.json(
      { error: { message: "Unauthorized, API key invalid" } },
      { status: 401 },
    );
  }

  const startTime = Date.now();

  logger.info("🔄 Cron job STARTED: Checking HIAP jobs");

  try {
    // Ensure database is initialized
    if (!db.initialized) {
      await db.initialize();
    }

    if (!db.sequelize) {
      throw new Error("Database not initialized");
    }

    // Step 1: Query for PENDING rankings grouped by unique jobId
    // Use DISTINCT to get unique jobIds efficiently in the database
    const pendingJobs = await db.sequelize.query<{
      jobId: string;
      type: ACTION_TYPES;
      langs: string[];
      isBulk: boolean;
    }>(
      `
      SELECT DISTINCT ON ("job_id", "type") 
        "job_id" as "jobId",
        "type",
        "langs",
        "is_bulk" as "isBulk"
      FROM "public"."HighImpactActionRanking"
      WHERE "status" = :status
        AND "job_id" IS NOT NULL
      `,
      {
        replacements: { status: HighImpactActionRankingStatus.PENDING },
        type: QueryTypes.SELECT,
      },
    );

    logger.info(
      { pendingJobCount: pendingJobs.length },
      "Found pending HIAP jobs",
    );

    let completedJobs = 0;
    let startedBatches = 0;

    // Step 2: Check status for each unique jobId
    for (const job of pendingJobs) {
      // Loaded outside the per-job try so a load failure fails the tick
      // instead of marking the job's rankings as FAILURE.
      const { checkBulkActionRankingJob, checkSingleActionRankingJob } =
        await loadHiapService();
      const { BulkHiapPrioritizationService } =
        await loadBulkHiapPrioritizationService();
      try {
        const lang = job.langs[0] as LANGUAGES; // Get first language from array

        // Call appropriate function based on job type
        const isComplete = job.isBulk
          ? await checkBulkActionRankingJob(
              job.jobId,
              lang,
              job.type as ACTION_TYPES,
            )
          : await checkSingleActionRankingJob(
              job.jobId,
              lang,
              job.type as ACTION_TYPES,
            );

        if (isComplete) {
          completedJobs++;

          // Step 3: Get projectId from one of the rankings
          const ranking = await db.models.HighImpactActionRanking.findOne({
            where: { jobId: job.jobId },
            include: [
              {
                model: db.models.Inventory,
                as: "inventory",
                required: true,
                include: [
                  {
                    model: db.models.City,
                    as: "city",
                    required: true,
                    attributes: ["projectId"],
                  },
                ],
              },
            ],
          });

          const projectId = (
            ranking as
              (HighImpactActionRanking & { inventory: Inventory }) | null
          )?.inventory?.city?.projectId;
          if (projectId) {
            // Step 4: Start next batch for this project if there are TO_DO rankings
            const nextBatch =
              await BulkHiapPrioritizationService.startNextBatch(
                projectId,
                job.type as ACTION_TYPES,
              );

            if (nextBatch.started) {
              startedBatches++;
              logger.info(
                {
                  projectId,
                  actionType: job.type,
                  batchSize: nextBatch.batchSize,
                  taskId: nextBatch.taskId,
                },
                "Started next batch",
              );
            }
          }
        }
      } catch (error: unknown) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        logger.error(
          { jobId: job.jobId, error: errorMessage },
          "Error checking/processing HIAP job - marking as FAILURE",
        );

        // Mark all rankings with this jobId as FAILURE to unblock the queue
        try {
          await db.models.HighImpactActionRanking.update(
            {
              status: HighImpactActionRankingStatus.FAILURE,
              errorMessage: `Job check failed: ${errorMessage}`,
            },
            {
              where: {
                jobId: job.jobId,
                status: HighImpactActionRankingStatus.PENDING,
              },
            },
          );

          logger.info(
            { jobId: job.jobId },
            "Marked PENDING rankings as FAILURE due to job check error",
          );
          completedJobs++;
        } catch (updateError: unknown) {
          logger.error(
            {
              jobId: job.jobId,
              error:
                updateError instanceof Error
                  ? updateError.message
                  : String(updateError),
            },
            "Failed to mark rankings as FAILURE",
          );
        }

        // Continue with other jobs even if one fails
      }
    }

    // Step 2: Start ONE batch if no PENDING jobs exist system-wide
    if (pendingJobs.length === 0) {
      logger.info(
        "No PENDING jobs system-wide. Checking for TO_DO rankings to start next batch.",
      );

      // Find ONE project with TO_DO rankings (oldest first for fairness)
      const nextProject = await db.sequelize.query<{
        projectId: string;
        type: ACTION_TYPES;
        oldestCreated: Date;
      }>(
        `
        SELECT c.project_id as "projectId", 
               har.type,
               MIN(har.created) as "oldestCreated"
        FROM "public"."HighImpactActionRanking" har
        JOIN "public"."Inventory" inv ON har.inventory_id = inv.inventory_id
        JOIN "public"."City" c ON inv.city_id = c.city_id
        WHERE har.status = :todoStatus
        GROUP BY c.project_id, har.type
        ORDER BY MIN(har.created) ASC
        LIMIT 1
        `,
        {
          replacements: {
            todoStatus: HighImpactActionRankingStatus.TO_DO,
          },
          type: QueryTypes.SELECT,
        },
      );

      if (nextProject.length > 0) {
        const project = nextProject[0];
        const { BulkHiapPrioritizationService } =
          await loadBulkHiapPrioritizationService();
        try {
          const nextBatch = await BulkHiapPrioritizationService.startNextBatch(
            project.projectId,
            project.type,
          );

          if (nextBatch.started) {
            startedBatches++;
            logger.info(
              {
                projectId: project.projectId,
                actionType: project.type,
                batchSize: nextBatch.batchSize,
                taskId: nextBatch.taskId,
                oldestCreated: project.oldestCreated,
              },
              "Started next batch",
            );
          }
        } catch (error: unknown) {
          logger.error(
            {
              projectId: project.projectId,
              actionType: project.type,
              error: error instanceof Error ? error.message : String(error),
            },
            "Error starting batch",
          );
        }
      } else {
        logger.info("No TO_DO rankings found. All processing complete.");
      }
    } else {
      logger.info(
        {
          pendingJobCount: pendingJobs.length,
        },
        "PENDING jobs exist. Skipping Step 2 (enforce 1 batch at a time globally).",
      );
    }

    const duration = Date.now() - startTime;

    logger.info(
      {
        checkedJobs: pendingJobs.length,
        completedJobs,
        startedBatches,
        durationMs: duration,
      },
      "✅ Cron job FINISHED successfully",
    );

    return NextResponse.json({
      checkedJobs: pendingJobs.length,
      completedJobs,
      startedBatches,
      durationMs: duration,
    });
  } catch (error: unknown) {
    const duration = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error(
      {
        error: errorMessage,
        stack: error instanceof Error ? error.stack : undefined,
        durationMs: duration,
      },
      "❌ Cron job FINISHED with error",
    );
    return NextResponse.json(
      { error: "Internal server error - " + errorMessage },
      { status: 500 },
    );
  }
}
