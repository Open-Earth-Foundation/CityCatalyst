/**
 * @swagger
 * /api/v1/city/{city}/inventory/{inventory}/import:
 *   post:
 *     tags:
 *       - city
 *       - inventory
 *       - import
 *     operationId: postInventoryImport
 *     summary: Upload an external inventory file for import.
 *     description: Accepts multipart/form-data to upload an external inventory file (XLSX or CSV) for import into an existing inventory. Requires a signed-in session with access to the inventory. Returns the imported file metadata with status 'uploaded'.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Uploaded file metadata wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                       format: uuid
 *                     userId:
 *                       type: string
 *                       format: uuid
 *                     cityId:
 *                       type: string
 *                       format: uuid
 *                     inventoryId:
 *                       type: string
 *                       format: uuid
 *                     fileName:
 *                       type: string
 *                     fileType:
 *                       type: string
 *                       enum: [xlsx, csv]
 *                     fileSize:
 *                       type: integer
 *                     originalFileName:
 *                       type: string
 *                     importStatus:
 *                       type: string
 *                       enum: [uploaded, validating, mapping, approved, processing, completed, failed]
 *                     createdAt:
 *                       type: string
 *                       format: date-time
 *                     updatedAt:
 *                       type: string
 *                       format: date-time
 *       400:
 *         description: Invalid file or payload.
 *       404:
 *         description: Inventory not found.
 *       401:
 *         description: Unauthorized.
 */

import UserService from "@/backend/UserService";
import FileValidatorService from "@/backend/FileValidatorService";
import FileParserService from "@/backend/FileParserService";
import ECRFImportService from "@/backend/ECRFImportService";
import CirisLegacyImportService from "@/backend/ingest/CirisLegacyImportService";
import NiccdiesImportService, {
  extractNiccdiesInventory,
  niccdiesMappingPreview,
} from "@/backend/ingest/NiccdiesImportService";
import FormatAdapterService from "@/backend/FormatAdapterService";
import {
  extractCirisWorkbookTotalTonnes,
  extractCirisCityContext,
  extractCirisDifferingSectors,
  extractCirisInventorySourceMetadata,
  sumCirisEcrfImportedTonnes,
} from "@/backend/ciris-workbook";
import { isOmittedGPCReference } from "@/util/GHGI/reported-totals";
import InventoryFileStorageService, {
  isS3Configured,
} from "@/backend/InventoryFileStorageService";
import { syncGHGIImportedInventorySource } from "@/backend/GHGINativeInputCatalogService";
import { db } from "@/models";
import { apiHandler } from "@/util/api";
import { ImportStatusEnum } from "@/util/enums";
import createHttpError from "http-errors";
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { logger } from "@/modules/shared";

/** Quick response for tabular uploads; validation/processing runs in background. */
export const maxDuration = 30;

/** Run validation and optional eCRF processing for a tabular upload in the background (avoids timeout for large files e.g. CIRIS). */
async function runUploadProcessingInBackground(
  cityId: string,
  inventoryId: string,
  importedFileId: string,
): Promise<void> {
  const importedFile = await db.models.ImportedInventoryFile.findOne({
    where: { id: importedFileId, inventoryId, cityId },
  });
  if (
    !importedFile ||
    importedFile.importStatus !== ImportStatusEnum.PROCESSING
  ) {
    logger.warn(
      { importedFileId, inventoryId, cityId },
      "Upload background: file not found or not PROCESSING",
    );
    return;
  }

  const originalFileName =
    (importedFile.originalFileName as string) || "upload";
  const fileType = importedFile.fileType as "xlsx" | "csv";

  let buffer: Buffer;
  if (importedFile.s3Key) {
    try {
      buffer = await InventoryFileStorageService.getFileBuffer(
        importedFile.s3Key,
      );
    } catch (err) {
      logger.error(
        { err, importedFileId, s3Key: importedFile.s3Key },
        "Upload background: failed to fetch file from S3",
      );
      await importedFile.update({
        importStatus: ImportStatusEnum.FAILED,
        errorLog: "Could not retrieve uploaded file from storage.",
        lastUpdated: new Date(),
      });
      return;
    }
  } else if (importedFile.data && Buffer.isBuffer(importedFile.data)) {
    buffer = importedFile.data as Buffer;
  } else {
    logger.error(
      { importedFileId },
      "Upload background: neither s3Key nor data buffer found on importedFile",
    );
    await importedFile.update({
      importStatus: ImportStatusEnum.FAILED,
      errorLog: "File reference missing; please re-upload.",
      lastUpdated: new Date(),
    });
    return;
  }

  const file = new File([new Uint8Array(buffer)], originalFileName, {
    type: InventoryFileStorageService.mimeTypeForFileType(fileType),
  });

  const setFailed = async (message: string) => {
    await importedFile.update({
      importStatus: ImportStatusEnum.FAILED,
      errorLog: message,
      lastUpdated: new Date(),
    });
  };

  try {
    const validationResult =
      await FileValidatorService.validateFileStructure(file);
    const isTabular =
      validationResult.fileType === "xlsx" ||
      validationResult.fileType === "csv";
    if (!isTabular) {
      await setFailed(
        validationResult.errors?.length
          ? validationResult.errors.join("; ")
          : "File validation failed",
      );
      return;
    }

    // ── Adapter D (near-ecrf): direct deterministic mapping, no AI needed ──
    if (validationResult.adapterType === "near-ecrf") {
      const parsedData = await FileParserService.parseFile(buffer, fileType);
      // Fetch target year from the inventory so rows get annotated with the correct year
      const inventory = await db.models.Inventory.findOne({
        where: { inventoryId },
        attributes: ["year"],
      });
      const targetYear =
        inventory?.year != null && Number.isInteger(Number(inventory.year))
          ? Number(inventory.year)
          : undefined;
      const extracted = FormatAdapterService.extractNearEcrfRows(
        parsedData,
        targetYear,
      );
      const rows = extracted.rows;
      if (rows.length === 0) {
        await setFailed(
          extracted.warnings.join("; ") ||
            "Adapter D: no data rows could be extracted from this file",
        );
        return;
      }
      await importedFile.update({
        importStatus: ImportStatusEnum.WAITING_FOR_APPROVAL,
        validationResults: {
          errors: validationResult.errors,
          warnings: [
            ...(validationResult.warnings || []),
            ...extracted.warnings,
          ],
          detectedColumns: validationResult.detectedColumns,
          adapterType: "near-ecrf",
          isMultiCity: validationResult.isMultiCity ?? false,
          headerKey: validationResult.headerKey,
        },
        rowCount: rows.length,
        mappingConfiguration: { rows },
        lastUpdated: new Date(),
      });
      logger.info(
        {
          ingest: true,
          importedFileId: importedFile.id,
          rowCount: rows.length,
        },
        "[ingest] wizard upload is still ImportedInventoryFile / Adapter D. Spine logs start when you click confirm (approve).",
      );
      return;
    }

    // CIRIS without eCRF_3 must not fall through to AI Path B.
    if (
      validationResult.cirisWithoutEcrf &&
      !validationResult.isCIRISLegacy &&
      !validationResult.isC40ReportingTool
    ) {
      await setFailed(
        validationResult.errors?.length
          ? validationResult.errors.join("; ")
          : "This CIRIS workbook does not contain an eCRF_3 sheet",
      );
      return;
    }

    // ── Adapters A/B/C: normalize, then hand off to AI interpretation (Path B) ──
    // CIRIS with valid eCRF_3 stays on Path A (isCIRIS is a format flag only).
    const usePathB =
      !validationResult.isNICCDIES &&
      !validationResult.isCIRISLegacy &&
      !validationResult.isC40ReportingTool &&
      (!!validationResult.isBIOMATEC ||
        (!!validationResult.adapterType && !validationResult.isCIRIS) ||
        (!validationResult.isCIRIS &&
          !FileValidatorService.hasDistinctRequiredECRFColumns(
            validationResult.detectedColumns || {},
          )));

    // Path B: BIOMATEC, matched adapter, or non-eCRF tabular without distinct columns.
    if (usePathB) {
      await importedFile.update({
        importStatus: ImportStatusEnum.PENDING_AI_INTERPRETATION,
        validationResults: {
          errors: validationResult.errors,
          warnings: validationResult.warnings,
          detectedColumns: validationResult.detectedColumns,
          isCIRIS: validationResult.isCIRIS ?? false,
          isBIOMATEC: validationResult.isBIOMATEC ?? false,
          isNICCDIES: validationResult.isNICCDIES ?? false,
          adapterType: validationResult.adapterType,
          isMultiCity: validationResult.isMultiCity ?? false,
          headerKey: validationResult.headerKey,
        },
        lastUpdated: new Date(),
      });
      logger.info(
        {
          importedFileId: importedFile.id,
          adapterType: validationResult.adapterType,
          isCIRIS: validationResult.isCIRIS,
          isBIOMATEC: validationResult.isBIOMATEC,
        },
        "Tabular upload (Path B) validated, pending AI interpretation",
      );
      return;
    }

    // eCRF path: require valid structure
    if (!validationResult.isValid) {
      await setFailed(
        validationResult.errors?.length
          ? validationResult.errors.join("; ")
          : "File validation failed",
      );
      return;
    }

    const parsedData = await FileParserService.parseFile(buffer, fileType);
    const isNICCDIES =
      validationResult.isNICCDIES === true || parsedData.isNICCDIES === true;
    const isCIRISLegacy = validationResult.isCIRISLegacy === true;
    const isC40ReportingTool = validationResult.isC40ReportingTool === true;
    const importResult = isNICCDIES
      ? await NiccdiesImportService.process(parsedData)
      : isCIRISLegacy || isC40ReportingTool
        ? await CirisLegacyImportService.process(buffer)
        : await ECRFImportService.processECRFFile(
            parsedData,
            validationResult.detectedColumns || {},
          );

    const isCIRIS =
      validationResult.isCIRIS === true || parsedData.isCIRIS === true;
    let cirisWarnings: string[] = [];
    let extractionSummary:
      | {
          reportedTotals: Array<{
            label: string;
            value: number;
            year: number | null;
            scope: string | null;
            sector: string | null;
            subsector: string | null;
            level: "subtotal" | "total";
          }>;
          droppedRows: Record<string, never>;
          importedSum: number;
          yearAssumed: boolean;
          targetYear: number | null;
          source?: "ciris";
          differingSectors?: string[];
        }
      | undefined;
    if (isCIRIS) {
      const reportTotal = extractCirisWorkbookTotalTonnes(parsedData.sheets);
      const importedSum = sumCirisEcrfImportedTonnes(
        importResult.rows,
        isOmittedGPCReference,
      );
      const differingSectors = extractCirisDifferingSectors(
        parsedData.sheets,
        importResult.rows,
        isOmittedGPCReference,
      );
      extractionSummary = {
        reportedTotals:
          reportTotal != null && reportTotal > 0
            ? [
                {
                  label: "CIRIS Report total",
                  value: reportTotal,
                  year: null,
                  scope: null,
                  sector: null,
                  subsector: null,
                  level: "total" as const,
                },
              ]
            : [],
        droppedRows: {},
        importedSum,
        yearAssumed: false,
        targetYear: importResult.inferredYearFromFile ?? null,
        source: "ciris",
        ...(differingSectors.length > 0 ? { differingSectors } : {}),
      };
      if (
        reportTotal != null &&
        reportTotal > 0 &&
        Math.abs(importedSum - reportTotal) / Math.abs(reportTotal) > 0.01
      ) {
        cirisWarnings.push(
          `eCRF_3 import total (${importedSum.toLocaleString()} tCO2e) differs from the CIRIS Report total (${reportTotal.toLocaleString()} tCO2e)`,
        );
      }
    }
    const niccdies = isNICCDIES
      ? extractNiccdiesInventory(parsedData)
      : undefined;
    if (niccdies) {
      const importedSum = importResult.rows.reduce((sum, row) => {
        if (row.errors && row.errors.length > 0) return sum;
        if (row.notationKey) return sum;
        if (isOmittedGPCReference(row.gpcRefNo)) return sum;
        const value =
          typeof row.totalCO2e === "number" && Number.isFinite(row.totalCO2e)
            ? row.totalCO2e
            : 0;
        return sum + value;
      }, 0);
      if (niccdies.summaryTotalTonnes != null) {
        extractionSummary = {
          reportedTotals: [
            {
              label: "niccdies-summary-overall-total",
              value: niccdies.summaryTotalTonnes,
              year: niccdies.cityContext.inventoryYear ?? null,
              scope: null,
              sector: null,
              subsector: null,
              level: "total",
            },
          ],
          droppedRows: {},
          importedSum,
          yearAssumed: false,
          targetYear: importResult.inferredYearFromFile ?? null,
        };
      }
    }

    await importedFile.update({
      importStatus: ImportStatusEnum.WAITING_FOR_APPROVAL,
      validationResults: {
        errors: validationResult.errors,
        warnings: [
          ...(validationResult.warnings || []),
          ...importResult.warnings,
          ...cirisWarnings,
        ],
        detectedColumns: validationResult.detectedColumns,
        inferredYearFromFile: importResult.inferredYearFromFile,
        isCIRIS: isCIRIS || undefined,
        isCIRISLegacy: isCIRISLegacy || undefined,
        isC40ReportingTool: isC40ReportingTool || undefined,
        isNICCDIES: isNICCDIES || undefined,
        processingResults: {
          rowCount: importResult.rowCount,
          validRowCount: importResult.validRowCount,
          rowsSkippedEmptyEmissions: importResult.rowsSkippedEmptyEmissions,
          errors: importResult.errors,
          warnings: importResult.warnings,
        },
      },
      rowCount: importResult.rowCount,
      mappingConfiguration: {
        rows: importResult.rows.map((row) => ({
          gpcRefNo: row.gpcRefNo,
          sectorId: row.sectorId,
          subsectorId: row.subsectorId,
          subcategoryId: row.subcategoryId,
          scopeId: row.scopeId,
          hasErrors: !!row.errors && row.errors.length > 0,
          hasWarnings: !!row.warnings && row.warnings.length > 0,
        })),
        ...(extractionSummary ? { extractionSummary } : {}),
        ...(niccdies
          ? {
              niccdiesMappings: niccdiesMappingPreview(niccdies.rows),
              niccdiesInventoryYear:
                niccdies.cityContext.inventoryYear ??
                importResult.inferredYearFromFile ??
                null,
            }
          : {}),
        ...(isCIRIS
          ? {
              cityContext: extractCirisCityContext(parsedData.sheets),
              inventorySourceMetadata: extractCirisInventorySourceMetadata(
                parsedData.sheets,
              ),
            }
          : {}),
      },
      lastUpdated: new Date(),
    });
    logger.info(
      {
        ingest: true,
        importedFileId: importedFile.id,
        rowCount: importResult.rowCount,
      },
      "[ingest] wizard upload is still ImportedInventoryFile / eCRF parse. Spine logs start when you click confirm (approve).",
    );
  } catch (error) {
    logger.error(
      { err: error, importedFileId: importedFile.id },
      "Upload background processing failed",
    );
    await setFailed(error instanceof Error ? error.message : "Unknown error");
  }
}

export const POST = apiHandler(
  async (req: NextRequest, { session, params }) => {
    if (!session) {
      throw new createHttpError.Unauthorized("Not signed in");
    }

    const cityId = z.string().uuid().parse(params.city);
    const inventoryId = z.string().uuid().parse(params.inventory);

    await UserService.findUserInventory(inventoryId, session);

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new createHttpError.BadRequest(
        `File too large. Maximum allowed size is ${FileValidatorService.MAX_FILE_SIZE_MB}MB. Please reduce the file size and try again.`,
      );
    }
    const file = formData?.get("file") as unknown as File;

    if (!file) {
      throw new createHttpError.BadRequest(
        "File not found. Please provide a file to upload.",
      );
    }

    const basicValidation = FileValidatorService.validateFile(file);
    if (!basicValidation.isValid || !basicValidation.fileType) {
      throw new createHttpError.BadRequest(
        basicValidation.errors?.length
          ? basicValidation.errors.join(", ")
          : "File validation failed",
      );
    }

    const isPdf = basicValidation.fileType === "pdf";
    const isTabular =
      basicValidation.fileType === "xlsx" || basicValidation.fileType === "csv";

    if (isPdf && !isS3Configured()) {
      throw new createHttpError.ServiceUnavailable(
        "PDF uploads require S3-backed storage for OCR",
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const originalFileName = file.name;
    const fileName = `${randomUUID()}-${originalFileName}`;
    const mimeType = InventoryFileStorageService.mimeTypeForFileType(
      basicValidation.fileType as "csv" | "xlsx" | "pdf",
    );

    // Upload to S3 when configured; fall back to BYTEA for local dev.
    let s3Key: string | undefined;
    let dataBuffer: Buffer | undefined;

    if (isS3Configured()) {
      try {
        s3Key = await InventoryFileStorageService.uploadFile(
          buffer,
          cityId,
          inventoryId,
          fileName,
          mimeType,
        );
      } catch (err) {
        logger.error(
          { err, cityId, inventoryId, fileName },
          "Failed to upload file to S3",
        );
        throw new createHttpError.InternalServerError(
          "Failed to store uploaded file. Please try again.",
        );
      }
    } else {
      logger.warn(
        { cityId, inventoryId, fileName },
        "AWS_FILE_UPLOAD_S3_BUCKET_ID not set — storing file as BYTEA (dev fallback)",
      );
      dataBuffer = buffer;
    }

    if (isPdf) {
      const importedFile = await db.models.ImportedInventoryFile.create({
        id: randomUUID(),
        userId: session.user.id,
        cityId,
        inventoryId,
        fileName,
        fileType: basicValidation.fileType,
        fileSize: basicValidation.fileSize!,
        contentDigest: createHash("sha256").update(buffer).digest("hex"),
        s3Key,
        data: dataBuffer,
        originalFileName,
        importStatus: ImportStatusEnum.PENDING_AI_EXTRACTION,
        validationResults: {
          errors: basicValidation.errors,
          warnings: basicValidation.warnings,
        },
      });
      await syncGHGIImportedInventorySource(
        importedFile,
        createHash("sha256").update(buffer).digest("hex"),
      );
      logger.info(
        {
          importedFileId: importedFile.id,
          storageMode: s3Key ? "s3" : "bytea",
        },
        "PDF uploaded, pending AI extraction",
      );
      return NextResponse.json(
        {
          data: {
            accepted: true,
            id: importedFile.id,
            message:
              "Upload accepted; poll GET import status until importStatus is pending_ai_extraction, pending_ai_interpretation, waiting_for_approval, or failed.",
          },
        },
        { status: 202 },
      );
    }

    if (isTabular) {
      const importedFile = await db.models.ImportedInventoryFile.create({
        id: randomUUID(),
        userId: session.user.id,
        cityId,
        inventoryId,
        fileName,
        fileType: basicValidation.fileType,
        fileSize: basicValidation.fileSize!,
        contentDigest: createHash("sha256").update(buffer).digest("hex"),
        s3Key,
        data: dataBuffer,
        originalFileName,
        importStatus: ImportStatusEnum.PROCESSING,
        validationResults: null,
      });
      await syncGHGIImportedInventorySource(
        importedFile,
        createHash("sha256").update(buffer).digest("hex"),
      );
      runUploadProcessingInBackground(
        cityId,
        inventoryId,
        importedFile.id,
      ).catch((err) =>
        logger.error(
          { err, importedFileId: importedFile.id },
          "Upload background failed",
        ),
      );
      return NextResponse.json(
        {
          data: {
            accepted: true,
            id: importedFile.id,
            message:
              "Upload accepted; poll GET import status until importStatus is pending_ai_interpretation, waiting_for_approval, or failed.",
          },
        },
        { status: 202 },
      );
    }

    throw new createHttpError.BadRequest("Unsupported file type");
  },
);
