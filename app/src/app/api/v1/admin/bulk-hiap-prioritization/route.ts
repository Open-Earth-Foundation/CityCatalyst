/**
 * Bulk HIAP Prioritization API
 *
 * Processes High Impact Action Prioritization for multiple cities in batches.
 *
 * The check-hiap-jobs cron starts each next batch; its README covers the
 * status flow and monitoring. route.md next to this file covers failure
 * behaviour, scheduling and catalog repair.
 */
import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/util/api";
import { z } from "zod";
import createHttpError from "http-errors";
import { db } from "@/models";
import { BulkHiapPrioritizationService } from "@/backend/hiap/BulkHiapPrioritizationService";
import { logger } from "@/modules/shared";
import { ACTION_TYPES, LANGUAGES } from "@/util/types";
import UserService from "@/backend/UserService";

const bulkPrioritizationSchema = z.object({
  projectId: z.string().uuid(),
  year: z.number().int().min(2000).max(new Date().getFullYear()),
  actionType: z.enum(["mitigation", "adaptation"]),
  languages: z
    .array(z.nativeEnum(LANGUAGES))
    .min(1, "At least one language is required"),
});

/**
 * @swagger
 * /api/v1/admin/bulk-hiap-prioritization:
 *   get:
 *     tags:
 *       - admin
 *     operationId: getBulkHiapPrioritizationStatus
 *     summary: Get batch status for bulk HIAP prioritization
 *     description: >-
 *       Returns all rankings for the project and action type, across inventory
 *       years and single and bulk jobs, grouped by jobId. Every ranking without a
 *       jobId (queued or excluded) falls into one group with a null jobId. A group
 *       whose cities share one status reports it; differing statuses report MIXED.
 *     parameters:
 *       - in: query
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: actionType
 *         required: true
 *         schema:
 *           type: string
 *           enum: [mitigation, adaptation]
 *     responses:
 *       200:
 *         description: Batch status information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     batches:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           jobId:
 *                             type: string
 *                             nullable: true
 *                           status:
 *                             type: string
 *                             enum: [TO_DO, PENDING, SUCCESS, FAILURE, EXCLUDED, MIXED]
 *                           cityCount:
 *                             type: integer
 *                           cities:
 *                             type: array
 *                             items:
 *                               type: object
 *                               properties:
 *                                 locode:
 *                                   type: string
 *                                 inventoryId:
 *                                   type: string
 *                                 status:
 *                                   type: string
 *                                 errorMessage:
 *                                   type: string
 *                                   nullable: true
 *       400:
 *         description: projectId or actionType missing
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Not a global admin
 *       404:
 *         description: Project not found
 */
export const GET = apiHandler(
  async (req: NextRequest, { session, searchParams }) => {
    // Check authentication first
    if (!session) {
      throw new createHttpError.Unauthorized("Unauthorized");
    }

    // Then check authorization (admin-only endpoint)
    UserService.validateIsAdmin(session);

    const projectId = searchParams.projectId;
    const actionType = searchParams.actionType;

    if (!projectId || !actionType) {
      throw new createHttpError.BadRequest(
        "projectId and actionType are required",
      );
    }

    const project = await db.models.Project.findByPk(projectId);
    if (!project) {
      throw new createHttpError.NotFound("Project not found");
    }

    const batches = await BulkHiapPrioritizationService.getBatchStatus({
      projectId,
      actionType: actionType as ACTION_TYPES,
    });

    return NextResponse.json({ data: { batches } });
  },
);

/**
 * @swagger
 * /api/v1/admin/bulk-hiap-prioritization:
 *   post:
 *     tags:
 *       - admin
 *     operationId: startBulkHiapPrioritization
 *     summary: Start HIAP prioritization for all cities in a project
 *     description: >-
 *       Creates TO_DO rankings for every city in the project that has a locode and an
 *       inventory for the year, then submits the first batch of up to 100 cities
 *       before responding. The check-hiap-jobs cron starts later batches. When no city
 *       is eligible, returns 200 with totalCities and firstBatchSize both 0.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - projectId
 *               - year
 *               - actionType
 *               - languages
 *             properties:
 *               projectId:
 *                 type: string
 *                 format: uuid
 *               year:
 *                 type: integer
 *                 minimum: 2000
 *                 description: At most the current server year.
 *               actionType:
 *                 type: string
 *                 enum: [mitigation, adaptation]
 *               languages:
 *                 type: array
 *                 items:
 *                   type: string
 *                   enum: [en, es, pt, de, fr]
 *                 minItems: 1
 *     responses:
 *       200:
 *         description: Bulk prioritization started successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     totalCities:
 *                       type: integer
 *                     firstBatchSize:
 *                       type: integer
 *                     message:
 *                       type: string
 *       400:
 *         description: Invalid request parameters
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Not a global admin
 *       404:
 *         description: Project not found
 */
export const POST = apiHandler(async (req: NextRequest, { session }) => {
  // Check authentication first
  if (!session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  // Then check authorization (admin-only endpoint)
  UserService.validateIsAdmin(session);

  const body = await req.json();
  const { projectId, year, actionType, languages } =
    bulkPrioritizationSchema.parse(body);

  // Verify project exists
  const project = await db.models.Project.findByPk(projectId);
  if (!project) {
    throw new createHttpError.NotFound("Project not found");
  }

  logger.info(
    { projectId, year, actionType, languages },
    "Starting bulk HIAP prioritization request",
  );

  try {
    // Create ranking records and start async processing
    const result =
      await BulkHiapPrioritizationService.startBulkPrioritizationAsync({
        projectId,
        year,
        actionType: actionType as ACTION_TYPES,
        languages: languages as LANGUAGES[],
      });

    return NextResponse.json({
      data: {
        totalCities: result.totalCities,
        firstBatchSize: result.firstBatchSize,
        message:
          "First batch started. Cron job will process remaining batches automatically.",
      },
    });
  } catch (error) {
    logger.error(
      { error, projectId, year, actionType },
      "Failed to start bulk HIAP prioritization",
    );
    throw error;
  }
});

const retrySchema = z.object({
  projectId: z.string().uuid(),
  actionType: z.enum(["mitigation", "adaptation"]),
  jobIds: z.array(z.string()).optional(),
  excludedCityLocodes: z.array(z.string()).optional(),
});

/**
 * @swagger
 * /api/v1/admin/bulk-hiap-prioritization:
 *   patch:
 *     tags:
 *       - admin
 *     operationId: retryBulkHiapPrioritization
 *     summary: Retry failed HIAP prioritization batches
 *     description: >-
 *       Resets FAILURE rankings to TO_DO with no jobId so the cron job can reprocess
 *       them. FAILURE rankings whose locode is in excludedCityLocodes become EXCLUDED with the
 *       message "City excluded from retry - caused batch failure". Returns 200 with
 *       zero counts when nothing matches.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - projectId
 *               - actionType
 *             properties:
 *               projectId:
 *                 type: string
 *                 format: uuid
 *               actionType:
 *                 type: string
 *                 enum: [mitigation, adaptation]
 *               jobIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Optional - specific job IDs to retry. If not provided, retries all failed jobs.
 *               excludedCityLocodes:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Optional - city locodes to exclude from retry. Useful when specific cities cause batch failures.
 *     responses:
 *       200:
 *         description: Failed batches reset successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     retriedCount:
 *                       type: integer
 *                       description: Number of rankings reset to TO_DO
 *                     excludedCount:
 *                       type: integer
 *                       description: Number of cities excluded from retry
 *       400:
 *         description: Invalid request parameters
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Not a global admin
 *       404:
 *         description: Project not found
 */
export const PATCH = apiHandler(async (req: NextRequest, { session }) => {
  // Check authentication first
  if (!session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  // Then check authorization (admin-only endpoint)
  UserService.validateIsAdmin(session);

  const body = await req.json();
  const { projectId, actionType, jobIds, excludedCityLocodes } =
    retrySchema.parse(body);

  // Verify project exists
  const project = await db.models.Project.findByPk(projectId);
  if (!project) {
    throw new createHttpError.NotFound("Project not found");
  }

  logger.info(
    { projectId, actionType, jobIds, excludedCityLocodes },
    "Retrying failed HIAP prioritization batches",
  );

  const result = await BulkHiapPrioritizationService.retryFailedBatches({
    projectId,
    actionType: actionType as ACTION_TYPES,
    jobIds,
    excludedCityLocodes,
  });

  return NextResponse.json({
    data: {
      retriedCount: result.retriedCount,
      excludedCount: result.excludedCount,
    },
  });
});

const unexcludeSchema = z.object({
  projectId: z.string().uuid(),
  actionType: z.enum(["mitigation", "adaptation"]),
  cityLocodes: z
    .array(z.string())
    .min(1, "At least one city must be specified"),
});

/**
 * @swagger
 * /api/v1/admin/bulk-hiap-prioritization:
 *   put:
 *     tags:
 *       - admin
 *     operationId: unexcludeHiapCities
 *     summary: Un-exclude cities from HIAP prioritization
 *     description: Moves excluded cities back to TO_DO status so they can be retried
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - projectId
 *               - actionType
 *               - cityLocodes
 *             properties:
 *               projectId:
 *                 type: string
 *                 format: uuid
 *               actionType:
 *                 type: string
 *                 enum: [mitigation, adaptation]
 *               cityLocodes:
 *                 type: array
 *                 items:
 *                   type: string
 *                 minItems: 1
 *                 description: City locodes to un-exclude and move back to TO_DO
 *     responses:
 *       200:
 *         description: Cities un-excluded successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     unexcludedCount:
 *                       type: integer
 *                       description: Number of cities moved from EXCLUDED to TO_DO
 *       400:
 *         description: Invalid request parameters
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Not a global admin
 *       404:
 *         description: Project not found
 */
export const PUT = apiHandler(async (req: NextRequest, { session }) => {
  // Check authentication first
  if (!session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  // Then check authorization (admin-only endpoint)
  UserService.validateIsAdmin(session);

  const body = await req.json();
  const { projectId, actionType, cityLocodes } = unexcludeSchema.parse(body);

  // Verify project exists
  const project = await db.models.Project.findByPk(projectId);
  if (!project) {
    throw new createHttpError.NotFound("Project not found");
  }

  logger.info(
    { projectId, actionType, cityLocodes },
    "Un-excluding cities from HIAP prioritization",
  );

  const result = await BulkHiapPrioritizationService.unexcludeCities({
    projectId,
    actionType: actionType as ACTION_TYPES,
    cityLocodes,
  });

  return NextResponse.json({
    data: {
      unexcludedCount: result.unexcludedCount,
    },
  });
});
