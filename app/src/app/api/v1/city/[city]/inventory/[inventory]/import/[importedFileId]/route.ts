/**
 * @swagger
 * /api/v1/city/{city}/inventory/{inventory}/import/{importedFileId}:
 *   get:
 *     tags:
 *       - city
 *       - inventory
 *       - import
 *     operationId: getInventoryImportStatus
 *     summary: Get import status and step-specific data for the 4-step import workflow.
 *     description: |
 *       Retrieves step-specific data for the 4-step import workflow:
 *       1. Upload file - Basic file information
 *       2. Validation results - Detected columns with interpretations
 *       3. Mapping columns - Column mapping interface data
 *       4. Review and confirm - Summary and final mapping preview
 *
 *       The response includes `currentStep` (1-4) indicating which step the user should be on based on the import status.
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
 *       - in: path
 *         name: importedFileId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: mappingOverrides
 *         required: false
 *         schema:
 *           type: string
 *         description: JSON-encoded mapping overrides, with the same shape as approval. Used to preview the current unsaved edits without persisting them.
 *     responses:
 *       200:
 *         description: Import file status and mappings.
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
 *                     importStatus:
 *                       type: string
 *                       enum: [uploaded, processing, waiting_for_approval, approved, importing, completed, failed]
 *                     currentStep:
 *                       type: integer
 *                       enum: [1, 2, 3, 4]
 *                       description: Current step in the 4-step workflow
 *                     pdfOcr:
 *                       type: object
 *                       nullable: true
 *                       description: Sanitized OCR status for PDF imports only.
 *                       properties:
 *                         status:
 *                           type: string
 *                           enum: [queued, running, succeeded, failed]
 *                         errorCode:
 *                           type: string
 *                         canRetry:
 *                           type: boolean
 *                     fileInfo:
 *                       type: object
 *                       description: Step 1 - Basic file information
 *                       properties:
 *                         fileName:
 *                           type: string
 *                         originalFileName:
 *                           type: string
 *                         fileType:
 *                           type: string
 *                           enum: [xlsx, csv]
 *                         fileSize:
 *                           type: integer
 *                     validationResults:
 *                       type: object
 *                       nullable: true
 *                       description: Step 2 - Validation results with detected columns
 *                       properties:
 *                         totalColumnsDetected:
 *                           type: integer
 *                         columns:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               columnName:
 *                                 type: string
 *                               interpretedAs:
 *                                 type: string
 *                                 nullable: true
 *                               status:
 *                                 type: string
 *                                 enum: [detected, manual]
 *                               exampleValue:
 *                                 type: string
 *                                 nullable: true
 *                         errors:
 *                           type: array
 *                           items:
 *                             type: string
 *                         warnings:
 *                           type: array
 *                           items:
 *                             type: string
 *                     columnMappings:
 *                       type: object
 *                       nullable: true
 *                       description: Step 3 - Column mapping data (same structure as validationResults)
 *                     reviewData:
 *                       type: object
 *                       nullable: true
 *                       description: Step 4 - Review and confirmation data
 *                       properties:
 *                         importSummary:
 *                           type: object
 *                           properties:
 *                             sourceFile:
 *                               type: string
 *                             formatDetected:
 *                               type: string
 *                             rowsFound:
 *                               type: integer
 *                             fieldsMapped:
 *                               type: integer
 *                         fieldMappings:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               sourceColumn:
 *                                 type: string
 *                               mappedField:
 *                                 type: string
 *                         mappingPreview:
 *                           type: object
 *                           description: Side-by-side comparison of eCRF rows with required GPC rows
 *                     inferredYearFromFile:
 *                       type: integer
 *                       nullable: true
 *                       description: |
 *                         Calendar year inferred from the uploaded file's tabular/eCRF data (first row with a year).
 *                         Omitted when processing has not run yet or no year could be inferred.
 *                         Clients may compare this with the inventory target year before continuing import.
 *                     rowsOutsideInventoryType:
 *                       type: array
 *                       items:
 *                         type: string
 *                       description: |
 *                         Distinct GPC reference numbers in the file that the inventory type does not
 *                         require (e.g. Scope 3 rows in GPC BASIC). They are still imported but do not
 *                         count toward completion. Empty unless the import is waiting for approval.
 *                     rowCount:
 *                       type: integer
 *                     processedRowCount:
 *                       type: integer
 *                     errorLog:
 *                       type: string
 *                       nullable: true
 *                     created:
 *                       type: string
 *                       format: date-time
 *                     lastUpdated:
 *                       type: string
 *                       format: date-time
 *                     completedAt:
 *                       type: string
 *                       format: date-time
 *                       nullable: true
 *       404:
 *         description: Import file not found.
 *       401:
 *         description: Unauthorized.
 */

import { uploadedByOrOrphaned } from "@/models/ImportedInventoryFile";
import UserService from "@/backend/UserService";
import PopulationService from "@/backend/PopulationService";
import ImportMappingService from "@/backend/ImportMappingService";
import { buildImportResult } from "@/backend/ImportResultBuilder";
import { previewImportRows } from "@/backend/ImportRowPreviewService";
import InventoryFileStorageService from "@/backend/InventoryFileStorageService";
import FileParserService from "@/backend/FileParserService";
import { isCirisIgnorableHeader } from "@/backend/ciris-workbook";
import CirisLegacyImportService, {
  cirisLegacyColumnMappings,
} from "@/backend/ingest/CirisLegacyImportService";
import { niccdiesGpcChoices } from "@/backend/ingest/niccdies-mapping";
import {
  extractNiccdiesInventory,
  niccdiesMappingPreview,
  type NiccdiesMappingPreviewRow,
} from "@/backend/ingest/NiccdiesImportService";
import { countRowsWithEmptyEmissionCells } from "@/util/empty-emission-rows";
import {
  exampleValuesFromRecord,
  exampleValuesFromSingleRow,
} from "@/util/example-values-from-source-row";
import { inferInventoryYearFromSheets } from "@/util/infer-inventory-year";
import FileValidatorService from "@/backend/FileValidatorService";
import {
  syncGHGIImportedInventorySource,
  syncGHGIInventory,
} from "@/backend/GHGINativeInputCatalogService";
import { getInventoryPdfOcrStatus } from "@/backend/PdfOcrService";
import { logger } from "@/modules/shared";
import { db } from "@/models";
import { apiHandler } from "@/util/api";
import { ImportStatusEnum } from "@/util/enums";
import createHttpError from "http-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

/** PDF extraction column definitions (key = extracted field, label = display in mapping UI). Add or reorder here to support new columns. */
const PDF_IMPORT_FIELD_DEFS: Array<{ key: string; label: string }> = [
  { key: "year", label: "Year" },
  { key: "gpcRefNo", label: "GPC Reference Number" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "scope", label: "Scope" },
  { key: "totalCO2e", label: "Total CO2e" },
  { key: "co2", label: "CO2" },
  { key: "ch4", label: "CH4" },
  { key: "n2o", label: "N2O" },
  { key: "source", label: "Document Source / Location" },
  { key: "methodology", label: "Activity data - Description and Methodology" },
  { key: "activityAmount", label: "Activity Amount" },
  { key: "activityUnit", label: "Activity Unit" },
  { key: "activityType", label: "Activity Type / Fuel Type" },
  { key: "activityDataSource", label: "Activity Data Source" },
  { key: "activityDataQuality", label: "Activity Data Quality" },
];

/** Column names to hide from validation/mapping UI (not required for import). */
const EXCLUDED_COLUMN_NAMES = [
  "GHGs (metric tonnes CO2e) - Biogenic CO2",
  "Activity data conversion - original activity",
  "Activity data conversion - original unit",
  "Activity data conversion - conversion value",
  "Activity data conversion - override used?",
  "Emission factor - Biogenic CO2",
  "Oxidation factor",
  "Emission factor - Oxidation factor",
  "Emission factor - Year",
  "Emission factor - Data Quality",
  "Emission factor - Scale",
  "Emission factor - Description",
  "Emission factor - Source",
].map((s) => s.toLowerCase().trim());

type DetectedColumnRow = {
  columnName: string;
  interpretedAs: string | null;
  status: "detected" | "manual";
  exampleValue: string | null;
};

/** Fallback when the file buffer is unavailable but column indices were stored at upload. */
function columnsFromStoredDetection(
  detectedColumns: Record<string, number>,
  gpcFieldNames: Record<string, string>,
): DetectedColumnRow[] {
  return Object.keys(detectedColumns).map((key) => ({
    columnName: gpcFieldNames[key] ?? key,
    interpretedAs: gpcFieldNames[key] ?? key,
    status: "detected" as const,
    exampleValue: "-",
  }));
}

export const GET = apiHandler(async (req: NextRequest, { session, params }) => {
  if (!session) {
    throw new createHttpError.Unauthorized("Not signed in");
  }

  const cityId = z.string().uuid().parse(params.city);
  const inventoryId = z.string().uuid().parse(params.inventory);
  const importedFileId = z.string().uuid().parse(params.importedFileId);

  // Validate user access to inventory
  await UserService.findUserInventory(inventoryId, session);

  // Find the imported file
  const importedFile = await db.models.ImportedInventoryFile.findOne({
    where: {
      id: importedFileId,
      inventoryId,
      cityId,
      userId: uploadedByOrOrphaned(session.user.id),
    },
  });

  if (!importedFile) {
    throw new createHttpError.NotFound(
      "Imported file not found or access denied",
    );
  }

  await syncGHGIImportedInventorySource(importedFile);
  if (importedFile.importStatus === "completed") {
    await syncGHGIInventory(importedFile);
  }

  // Get the inventory to determine required GPC rows
  const inventory = await db.models.Inventory.findOne({
    where: { inventoryId: inventoryId },
  });

  if (!inventory) {
    throw new createHttpError.NotFound("Inventory not found");
  }

  const isNICCDIES =
    (importedFile.validationResults as { isNICCDIES?: boolean } | null)
      ?.isNICCDIES === true;
  const isCIRISLegacy =
    (importedFile.validationResults as { isCIRISLegacy?: boolean } | null)
      ?.isCIRISLegacy === true;
  const isC40ReportingTool =
    (importedFile.validationResults as { isC40ReportingTool?: boolean } | null)
      ?.isC40ReportingTool === true;
  const isSectorTabPathA = isCIRISLegacy || isC40ReportingTool;

  // Determine current step based on import status
  let currentStep: 1 | 2 | 3 | 4 = 1;
  if (importedFile.importStatus === "processing") {
    currentStep = 2; // Validation results
  } else if (importedFile.importStatus === "waiting_for_approval") {
    currentStep = 3; // Mapping columns (or 4 for review, determined by presence of mapping overrides)
    // If mappingConfiguration has user mappings, we're on step 4
    if (
      importedFile.mappingConfiguration?.userMappings ||
      importedFile.mappingConfiguration?.mappingsApplied
    ) {
      currentStep = 4; // Review and confirm
    }
  }

  // Map of detected column keys to GPC field names (display labels). Shared across steps.
  const gpcFieldNames: Record<string, string> = {
    gpcRefNo: "GPC Reference Number",
    sector: "Sector",
    subsector: "Subsector",
    scope: "Scope",
    year: "Year",
    co2: "CO2",
    ch4: "CH4",
    n2o: "N2O",
    totalCO2e: "Total CO2e",
    notationKey: "Notation Key",
    activityType: "Activity Type / Fuel Type",
    activityAmount: "Activity Amount",
    activityUnit: "Activity Unit",
    methodology: "Activity data - Description and Methodology",
    activityDataSource: "Activity Data Source",
    activityDataQuality: "Activity Data Quality",
    emissionFactorSource: "Emission Factor Source",
    emissionFactorDescription: "Emission Factor Description",
    emissionFactorUnit: "Emission Factor - Unit",
    emissionFactorCO2: "Emission Factor - CO2",
    emissionFactorCH4: "Emission Factor - CH4",
    emissionFactorN2O: "Emission Factor - N2O",
    emissionFactorTotalCO2e: "Emission Factor - Total CO2e",
  };

  const requiredMappings = [
    "gpcRefNo",
    "sector",
    "subsector",
    "scope",
    "year",
    "co2",
    "ch4",
    "n2o",
    "totalCO2e",
    "notationKey",
    "activityType",
    "activityAmount",
    "activityUnit",
    "methodology",
    "activityDataSource",
    "activityDataQuality",
    "emissionFactorSource",
    "emissionFactorDescription",
    "emissionFactorUnit",
    "emissionFactorCO2",
    "emissionFactorCH4",
    "emissionFactorN2O",
    "emissionFactorTotalCO2e",
  ].map((key) => ({ key, label: gpcFieldNames[key] ?? key }));

  const isExcludedColumn = (header: string) => {
    const n = header.toLowerCase().trim();
    return (
      EXCLUDED_COLUMN_NAMES.some((e) => n === e) ||
      isCirisIgnorableHeader(header)
    );
  };

  // Step 2: Validation Results - Get detected columns (xlsx/csv) or extracted rows (PDF)
  let validationStepData = null;
  let parsedSheets: { headers: string[]; rows: Record<string, unknown>[] }[] =
    [];
  const pdfExtractedRows = Array.isArray(
    importedFile.mappingConfiguration?.rows,
  )
    ? (importedFile.mappingConfiguration.rows as Record<string, unknown>[])
    : [];

  if (currentStep >= 2) {
    const keyValueShaped =
      (importedFile.mappingConfiguration as { keyValueShaped?: boolean })
        ?.keyValueShaped === true;
    const useExtractedRowsDisplay =
      (importedFile.fileType === "pdf" || keyValueShaped) &&
      pdfExtractedRows.length > 0;
    if (useExtractedRowsDisplay) {
      // PDF or key-value shaped: use row keys as Field Name; label = Interpreted As / Map To
      const first = (pdfExtractedRows[0] as Record<string, unknown>) || {};
      const examples = exampleValuesFromRecord(
        first,
        PDF_IMPORT_FIELD_DEFS.map(({ key }) => key),
      );
      const detectedColumnsList = PDF_IMPORT_FIELD_DEFS.map(
        ({ key, label }) => {
          return {
            columnName: key,
            interpretedAs: label,
            status: "detected" as const,
            exampleValue: examples[key] || "-",
          };
        },
      );
      validationStepData = {
        totalColumnsDetected: detectedColumnsList.length,
        columns: detectedColumnsList,
        requiredMappings,
        errors: importedFile.validationResults?.errors || [],
        warnings: importedFile.validationResults?.warnings || [],
      };
    } else if (importedFile.validationResults?.detectedColumns) {
      let detectedColumnsList: DetectedColumnRow[] = [];
      const storedDetectedColumns = importedFile.validationResults
        .detectedColumns as Record<string, number>;

      const fileBuffer =
        await InventoryFileStorageService.resolveImportedFileBuffer(
          importedFile,
        );

      if (
        fileBuffer &&
        (importedFile.fileType === "xlsx" || importedFile.fileType === "csv")
      ) {
        try {
          // Parse file to get actual headers and sample values (xlsx/csv only; PDF uses extracted rows)
          const parsedData = await FileParserService.parseFile(
            fileBuffer,
            importedFile.fileType,
          );
          parsedSheets = parsedData.sheets;

          if (parsedData.primarySheet) {
            const headers = parsedData.primarySheet.headers;
            const rows = parsedData.primarySheet.rows || [];
            const { values: exampleValues } = exampleValuesFromSingleRow(
              headers,
              rows,
            );

            // Re-run detection live so fixes to aliases are immediately reflected
            // without needing to re-upload the file.
            const liveDetectedColumns =
              FileValidatorService.detectRequiredColumns(headers);

            // Build detected columns list (exclude non-required / duplicate headers)
            const seenColumnNames = new Set<string>();
            for (const header of headers) {
              if (!header || isExcludedColumn(header)) continue;
              if (seenColumnNames.has(header)) continue;
              seenColumnNames.add(header);

              // Find which GPC field this column maps to (live detection)
              let interpretedAs: string | null = null;
              let status: "detected" | "manual" = "manual";

              for (const [key, index] of Object.entries(liveDetectedColumns)) {
                if (headers[Number(index)] === header) {
                  interpretedAs = gpcFieldNames[key] || key;
                  status = "detected";
                  break;
                }
              }

              detectedColumnsList.push({
                columnName: header,
                interpretedAs,
                status,
                exampleValue: exampleValues[header],
              });
            }
          }
        } catch (error) {
          logger.error(
            { err: error, importedFileId },
            "Failed to parse file for validation step",
          );
        }
      }

      if (detectedColumnsList.length === 0) {
        detectedColumnsList = columnsFromStoredDetection(
          storedDetectedColumns,
          gpcFieldNames,
        );
      }

      validationStepData = {
        totalColumnsDetected: detectedColumnsList.length,
        columns: detectedColumnsList,
        requiredMappings,
        errors: importedFile.validationResults?.errors || [],
        warnings: importedFile.validationResults?.warnings || [],
      };
    } else if (isSectorTabPathA) {
      const fileBuffer =
        await InventoryFileStorageService.resolveImportedFileBuffer(
          importedFile,
        );
      const extracted = fileBuffer
        ? await CirisLegacyImportService.extractRows(fileBuffer)
        : { rows: [] };
      const columns = cirisLegacyColumnMappings(extracted.rows);
      validationStepData = {
        totalColumnsDetected: columns.length,
        columns,
        requiredMappings,
        errors: importedFile.validationResults?.errors || [],
        warnings: importedFile.validationResults?.warnings || [],
      };
    }
  }

  // Step 3: Column Mapping - Get columns (xlsx/csv) or extracted rows (PDF / Path B keyValueShaped)
  let columnMappingStepData = null;
  if (currentStep >= 3) {
    const keyValueShaped =
      (importedFile.mappingConfiguration as { keyValueShaped?: boolean })
        ?.keyValueShaped === true;
    if (
      (importedFile.fileType === "pdf" || keyValueShaped) &&
      pdfExtractedRows.length > 0
    ) {
      columnMappingStepData = validationStepData;
    } else if (importedFile.validationResults?.detectedColumns) {
      columnMappingStepData = validationStepData;
    } else if (isSectorTabPathA) {
      columnMappingStepData = validationStepData;
    }
  }

  let niccdiesMappings: NiccdiesMappingPreviewRow[] = [];
  if (isNICCDIES) {
    niccdiesMappings =
      (
        importedFile.mappingConfiguration as {
          niccdiesMappings?: NiccdiesMappingPreviewRow[];
        } | null
      )?.niccdiesMappings ?? [];
    if (
      niccdiesMappings.length === 0 &&
      (importedFile.fileType === "xlsx" || importedFile.fileType === "csv")
    ) {
      const niccdiesBuffer =
        await InventoryFileStorageService.resolveImportedFileBuffer(
          importedFile,
        );
      if (niccdiesBuffer) {
        const parsed = await FileParserService.parseFile(
          niccdiesBuffer,
          importedFile.fileType,
        );
        niccdiesMappings = niccdiesMappingPreview(
          extractNiccdiesInventory(parsed).rows,
        );
      }
    }
  }

  // Step 4: Review and Confirm - Generate mapping preview and summary
  let reviewStepData = null;

  if (
    importedFile.importStatus === "waiting_for_approval" &&
    (currentStep === 4 || isNICCDIES || isSectorTabPathA)
  ) {
    try {
      const keyValueShapedReview =
        (importedFile.mappingConfiguration as { keyValueShaped?: boolean })
          ?.keyValueShaped === true;
      // Path C: PDF with AI-extracted rows. Path B: keyValueShaped (tabular AI reshape) – use stored rows for summary
      if (
        (importedFile.fileType === "pdf" || keyValueShapedReview) &&
        pdfExtractedRows.length > 0
      ) {
        reviewStepData = {
          importSummary: {
            sourceFile: importedFile.originalFileName,
            formatDetected:
              importedFile.fileType === "pdf"
                ? "PDF"
                : importedFile.fileType.toUpperCase(),
            rowsFound: pdfExtractedRows.length,
            fieldsMapped: PDF_IMPORT_FIELD_DEFS.length,
          },
          fieldMappings: PDF_IMPORT_FIELD_DEFS.map(({ key, label }) => ({
            sourceColumn: key,
            mappedField: label,
          })),
          mappingPreview: null,
          extractedRows: pdfExtractedRows,
        };
      } else if (importedFile.validationResults?.detectedColumns) {
        const reviewBuffer =
          await InventoryFileStorageService.resolveImportedFileBuffer(
            importedFile,
          );
        if (!reviewBuffer) {
          throw new Error("Imported file buffer not available for review step");
        }
        // xlsx/csv: Parse the file and create mapping preview
        const parsedData = await FileParserService.parseFile(
          reviewBuffer,
          importedFile.fileType,
        );

        const mappingPreview = await ImportMappingService.createMappingPreview(
          inventory,
          parsedData,
          importedFile.validationResults?.detectedColumns as Record<
            string,
            number
          >,
        );

        const fieldMappings: Array<{
          sourceColumn: string;
          mappedField: string;
          sampleValue?: string | null;
        }> = [];

        if (validationStepData?.columns) {
          for (const col of validationStepData.columns) {
            if (col.interpretedAs) {
              fieldMappings.push({
                sourceColumn: col.columnName,
                mappedField: col.interpretedAs,
                sampleValue: col.exampleValue || null,
              });
            }
          }
        }

        const detectedColumns = (importedFile.validationResults
          ?.detectedColumns ?? {}) as Record<string, number | undefined>;
        const sheet = parsedData.primarySheet;

        reviewStepData = {
          importSummary: {
            sourceFile: importedFile.originalFileName,
            formatDetected: importedFile.fileType.toUpperCase(),
            rowsFound: sheet?.rows.length || importedFile.rowCount || 0,
            fieldsMapped: fieldMappings.length,
            rowsSkippedEmptyEmissions: sheet
              ? countRowsWithEmptyEmissionCells(
                  sheet.headers,
                  sheet.rows,
                  detectedColumns,
                )
              : 0,
          },
          fieldMappings,
          mappingPreview,
        };
      } else if (isNICCDIES) {
        const niccdiesExtraction = (
          importedFile.mappingConfiguration as {
            extractionSummary?: {
              reportedTotals?: Array<{ value?: number; level?: string }>;
              importedSum?: number;
            };
          } | null
        )?.extractionSummary;
        const niccdiesFileTotal =
          niccdiesExtraction?.reportedTotals?.find(
            (total) => total.level === "total" && typeof total.value === "number",
          )?.value ??
          niccdiesExtraction?.importedSum ??
          niccdiesMappings.reduce((sum, row) => sum + row.value, 0);
        reviewStepData = {
          importSummary: {
            sourceFile: importedFile.originalFileName,
            formatDetected: "NICCDIES",
            rowsFound: niccdiesMappings.length,
            fieldsMapped: niccdiesMappings.filter((row) => row.gpcRef).length,
            totalCO2e: niccdiesFileTotal,
          },
          fieldMappings: niccdiesMappings.map((row) => ({
            sourceColumn: row.sourceLabel,
            mappedField: row.gpcRef ?? "",
            sampleValue: String(row.value),
          })),
          mappingPreview: null,
        };
      } else if (isSectorTabPathA) {
        const columns = validationStepData?.columns ?? [];
        const processing = (
          importedFile.validationResults as {
            processingResults?: { validRowCount?: number; rowCount?: number };
          } | null
        )?.processingResults;
        reviewStepData = {
          importSummary: {
            sourceFile: importedFile.originalFileName,
            formatDetected: isC40ReportingTool
              ? "C40 reporting tool"
              : "CIRIS 2.0–2.4",
            rowsFound: processing?.rowCount ?? importedFile.rowCount ?? 0,
            fieldsMapped: columns.filter((col) => col.interpretedAs).length,
          },
          fieldMappings: columns
            .filter((col) => col.interpretedAs)
            .map((col) => ({
              sourceColumn: col.columnName,
              mappedField: col.interpretedAs ?? "",
              sampleValue: col.exampleValue ?? null,
            })),
          mappingPreview: null,
        };
      }
    } catch (error) {
      console.error("Failed to generate review step data:", error);
    }
  }

  // Rows the inventory type will not count (e.g. Scope 3 in GPC BASIC), so the
  // review step can offer switching to GPC BASIC+ before approval.
  let rowsOutsideInventoryType: string[] = [];
  if (importedFile.importStatus === ImportStatusEnum.WAITING_FOR_APPROVAL) {
    const overridesParam = req.nextUrl.searchParams.get("mappingOverrides");
    const mappingOverrides = overridesParam
      ? z.record(z.unknown()).parse(JSON.parse(overridesParam))
      : (importedFile.mappingConfiguration?.overrides as
          Record<string, unknown> | undefined);
    const { importResult } = await buildImportResult(
      importedFile,
      mappingOverrides,
    );
    const preview = await previewImportRows(
      importResult,
      inventory.inventoryType,
    );
    rowsOutsideInventoryType = [
      ...new Set(
        preview.rows
          .filter(
            (row) =>
              row.status === "not-counted" &&
              row.issue === "outside-inventory-type",
          )
          .map((row) => row.gpcRefNo)
          .filter((ref): ref is string => ref !== null),
      ),
    ];
  }

  const legacyValidation = importedFile.validationResults as {
    inferredYearFromFile?: number;
  } | null;
  const storedNiccdiesYear = (
    importedFile.mappingConfiguration as {
      niccdiesInventoryYear?: number | null;
    } | null
  )?.niccdiesInventoryYear;
  let inferredYearFromFile =
    legacyValidation?.inferredYearFromFile ??
    (typeof storedNiccdiesYear === "number" ? storedNiccdiesYear : undefined) ??
    inferInventoryYearFromSheets(parsedSheets);
  if (isNICCDIES) {
    const niccdiesYear =
      inferredYearFromFile ??
      niccdiesMappings.find((row) => row.year != null)?.year ??
      undefined;
    if (niccdiesYear != null) {
      inferredYearFromFile = niccdiesYear;
      niccdiesMappings = niccdiesMappings.map((row) => ({
        ...row,
        year: row.year ?? niccdiesYear,
      }));
    }
  }
  const pdfOcr =
    importedFile.fileType === "pdf"
      ? await getInventoryPdfOcrStatus(
          importedFile.id,
          importedFile.importStatus,
        )
      : null;

  // City master data for CIRIS review compare (file values stay on cityContext).
  let cityMasterData: {
    areaKm2: number | null;
    population: number | null;
    populationYear: number | null;
  } = { areaKm2: null, population: null, populationYear: null };
  try {
    if (db.models.City?.findByPk) {
      const city = await db.models.City.findByPk(cityId, {
        attributes: ["cityId", "area"],
      });
      const cityPopulation = inventory.year
        ? await PopulationService.getPopulationDataForCityYear(
            cityId,
            inventory.year,
          )
        : await PopulationService.getMostRecentPopulationDataForCity(cityId);
      cityMasterData = {
        areaKm2: city?.area ?? null,
        population: cityPopulation.population ?? null,
        populationYear: cityPopulation.year ?? null,
      };
    }
  } catch (err) {
    logger.warn(
      { err, cityId, inventoryId },
      "Failed to load city master data for import review",
    );
  }

  // Return response structured by step
  return NextResponse.json({
    data: {
      id: importedFile.id,
      importStatus: importedFile.importStatus,
      isNICCDIES: isNICCDIES || undefined,
      isCIRISLegacy: isCIRISLegacy || undefined,
      isC40ReportingTool: isC40ReportingTool || undefined,
      niccdiesMappings: isNICCDIES ? niccdiesMappings : undefined,
      niccdiesGpcChoices: isNICCDIES ? niccdiesGpcChoices() : undefined,
      ...(pdfOcr ? { pdfOcr } : {}),
      currentStep,
      // Step 1: Upload (basic file info)
      fileInfo: {
        fileName: importedFile.fileName,
        originalFileName: importedFile.originalFileName,
        fileType: importedFile.fileType,
        fileSize: importedFile.fileSize,
      },
      // Step 2: Validation Results
      validationResults: validationStepData,
      // Step 3: Column Mapping
      columnMappings: columnMappingStepData,
      // Step 4: Review and Confirm
      reviewData: reviewStepData,
      // Year inferred from file data (eCRF); used for target-year mismatch check
      inferredYearFromFile,
      rowsOutsideInventoryType,
      cityMasterData,
      // Legacy fields (for backwards compatibility)
      rowCount: importedFile.rowCount,
      processedRowCount: importedFile.processedRowCount,
      validationResults_legacy: importedFile.validationResults,
      mappingConfiguration: importedFile.mappingConfiguration,
      reviewHistory: importedFile.reviewHistory,
      errorLog: importedFile.errorLog,
      created: importedFile.created,
      lastUpdated: importedFile.lastUpdated,
      completedAt: importedFile.completedAt,
    },
  });
});
