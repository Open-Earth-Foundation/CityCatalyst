import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import FileParserService from "@/backend/FileParserService";
import FileValidatorService, {
  type ValidationResult,
} from "@/backend/FileValidatorService";
import FormatAdapterService from "@/backend/FormatAdapterService";
import ECRFImportService, {
  type ECRFImportResult,
} from "@/backend/ECRFImportService";
import CirisLegacyImportService from "@/backend/ingest/CirisLegacyImportService";
import NiccdiesImportService from "@/backend/ingest/NiccdiesImportService";
import InventoryImportService from "@/backend/InventoryImportService";
import InventoryReplaceService, {
  IMPORT_REPLACE_LABEL,
} from "@/backend/InventoryReplaceService";
import InventoryFileStorageService, {
  isS3Configured,
} from "@/backend/InventoryFileStorageService";
import { db } from "@/models";
import { ImportStatusEnum } from "@/util/enums";
import {
  syncGHGIImportedInventorySource,
  syncGHGIInventory,
} from "@/backend/GHGINativeInputCatalogService";
import { logger } from "@/modules/shared";
import { findPendingRows } from "@/backend/ImportRowPreviewService";

export class BulkInventoryImportAutoImportError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BulkInventoryImportAutoImportError";
  }
}

/** Bulk imports cannot resolve user decisions, so they must not bypass them. */
export function ensureBulkRowsNeedNoReview(result: ECRFImportResult): void {
  if (findPendingRows(result).length > 0) {
    throw new BulkInventoryImportAutoImportError(
      "review_required",
      "Rows require review before import",
    );
  }
}

export type BulkInventoryAcceptedKind =
  | "ecrf"
  | "near-ecrf"
  | "niccdies"
  | "ciris-legacy"
  | "c40-reporting-tool";

function extensionOf(filename: string): string {
  const i = filename.lastIndexOf(".");
  return i >= 0 ? filename.slice(i + 1).toLowerCase() : "";
}

export function fileTypeOf(
  filename: string,
): "xlsx" | "csv" | "pdf" | "unknown" {
  const ext = extensionOf(filename);
  if (ext === "xlsm" || ext === "xlsb" || ext === "xls") return "xlsx";
  if (ext === "xlsx" || ext === "csv" || ext === "pdf") return ext;
  return "unknown";
}

/**
 * Chile MEED CSVs (scoped header markers) and CRFFormat packs detect as Adapter D (near-ecrf).
 * Bulk import accepts Path A eCRF and Adapter D; everything that needs OpenAI is not_ecrf.
 */
export function classifyBulkInventoryFile(validation: ValidationResult): {
  kind: BulkInventoryAcceptedKind | "not_ecrf" | "multi_city";
  detectedType: string;
} {
  if (validation.fileType === "pdf") {
    return { kind: "not_ecrf", detectedType: "pdf" };
  }
  if (validation.isC40ReportingTool) {
    return { kind: "c40-reporting-tool", detectedType: "c40-reporting-tool" };
  }
  if (validation.isCIRISLegacy) {
    return {
      kind: "ciris-legacy",
      detectedType: validation.isCIRIS ? "ciris" : "ciris_without_ecrf",
    };
  }
  if (validation.cirisWithoutEcrf) {
    return { kind: "not_ecrf", detectedType: "ciris_without_ecrf" };
  }
  if (validation.isNICCDIES) {
    return { kind: "niccdies", detectedType: "niccdies" };
  }
  if (validation.isCIRIS === true) {
    return { kind: "ecrf", detectedType: "ciris" };
  }
  if (validation.isBIOMATEC) {
    return { kind: "not_ecrf", detectedType: "biomatec" };
  }
  if (validation.isMultiCity) {
    return { kind: "multi_city", detectedType: "multi_city" };
  }
  if (validation.adapterType === "near-ecrf") {
    return { kind: "near-ecrf", detectedType: "near-ecrf" };
  }
  if (validation.adapterType) {
    return { kind: "not_ecrf", detectedType: validation.adapterType };
  }
  if (
    FileValidatorService.hasDistinctRequiredECRFColumns(
      validation.detectedColumns,
    )
  ) {
    return { kind: "ecrf", detectedType: "ecrf" };
  }
  return { kind: "not_ecrf", detectedType: "unknown" };
}

export async function buildBulkInventoryImportResult(args: {
  kind: BulkInventoryAcceptedKind;
  buffer: Buffer;
  fileType: "xlsx" | "csv";
  validation: ValidationResult;
  inventoryYear?: number | null;
}): Promise<ECRFImportResult> {
  const parsed = await FileParserService.parseFile(args.buffer, args.fileType);
  if (args.kind === "ciris-legacy" || args.kind === "c40-reporting-tool") {
    return CirisLegacyImportService.process(args.buffer);
  }
  if (args.kind === "niccdies") {
    return NiccdiesImportService.process(parsed);
  }
  if (args.kind === "near-ecrf") {
    const extracted = FormatAdapterService.extractNearEcrfRows(
      parsed,
      args.inventoryYear ?? undefined,
    );
    if (extracted.rows.length === 0) {
      throw new BulkInventoryImportAutoImportError(
        "empty_file",
        extracted.warnings.join("; ") ||
          "Adapter D: no data rows could be extracted from this file",
      );
    }
    const importResult = await ECRFImportService.fromExtractedRows(
      extracted.rows,
    );
    importResult.requiresReferenceReview = true;
    return {
      ...importResult,
      warnings: [...extracted.warnings, ...importResult.warnings],
    };
  }
  return ECRFImportService.processECRFFile(
    parsed,
    args.validation.detectedColumns || {},
  );
}

export interface AutoImportInventoryFileInput {
  buffer: Buffer;
  originalFileName: string;
  cityId?: string;
  inventoryId?: string;
  userId: string;
  replaceExisting?: boolean;
  dryRun?: boolean;
}

export interface AutoImportInventoryFileResult {
  importedFileId: string | null;
  importedRows: number;
  skippedRows: number;
  warnings: string[];
  kind: BulkInventoryAcceptedKind;
  contentDigest: string;
  dryRun: boolean;
}

/**
 * Validate + parse + auto-approve eCRF / near-ecrf into an inventory.
 * Does not call OpenAI. Used by the bulk import worker.
 */
export class InventoryFileAutoImportService {
  static async importFile(
    input: AutoImportInventoryFileInput,
  ): Promise<AutoImportInventoryFileResult> {
    const originalFileName = basename(
      input.originalFileName.replace(/\\/g, "/"),
    );
    const fileType = fileTypeOf(originalFileName);
    if (fileType === "unknown" || fileType === "pdf") {
      throw new BulkInventoryImportAutoImportError(
        "not_ecrf",
        `Unsupported inventory format: ${fileType === "pdf" ? "pdf" : "unknown"}`,
      );
    }

    const file = new File([new Uint8Array(input.buffer)], originalFileName, {
      type: InventoryFileStorageService.mimeTypeForFileType(fileType),
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    const classified = classifyBulkInventoryFile(validation);
    if (classified.kind === "not_ecrf" || classified.kind === "multi_city") {
      throw new BulkInventoryImportAutoImportError(
        classified.kind === "multi_city" ? "multi_city" : "not_ecrf",
        classified.kind === "multi_city"
          ? "File contains data for multiple cities"
          : `not_ecrf:${classified.detectedType}`,
      );
    }

    if (!input.dryRun && (!input.cityId || !input.inventoryId)) {
      throw new BulkInventoryImportAutoImportError(
        "missing_inventory",
        "Item is not matched to a city and inventory",
      );
    }

    const inventory = input.inventoryId
      ? await db.models.Inventory.findByPk(input.inventoryId, {
          attributes: ["inventoryId", "year"],
        })
      : null;
    if (input.inventoryId && !inventory) {
      throw new BulkInventoryImportAutoImportError(
        "missing_inventory",
        "Matched inventory was not found",
      );
    }

    const importResult = await buildBulkInventoryImportResult({
      kind: classified.kind,
      buffer: input.buffer,
      fileType,
      validation,
      inventoryYear: inventory?.year,
    });
    ensureBulkRowsNeedNoReview(importResult);

    const warnings = [...(validation.warnings || []), ...importResult.warnings];
    if (
      importResult.inferredYearFromFile != null &&
      inventory?.year != null &&
      importResult.inferredYearFromFile !== inventory.year
    ) {
      warnings.push("year_mismatch");
    }

    if (importResult.validRowCount === 0) {
      throw new BulkInventoryImportAutoImportError(
        "empty_file",
        importResult.errors.join("; ") || "No valid eCRF rows to import",
      );
    }

    const contentDigest = createHash("sha256")
      .update(input.buffer)
      .digest("hex");

    // Same file bytes already imported: skip unless the admin asked to replace.
    const already = input.inventoryId
      ? await db.models.ImportedInventoryFile.findOne({
          where: {
            inventoryId: input.inventoryId,
            contentDigest,
            importStatus: ImportStatusEnum.COMPLETED,
          },
        })
      : null;
    if (already && !input.replaceExisting) {
      logger.info(
        {
          inventoryId: input.inventoryId,
          importedFileId: already.id,
          replaceExisting: input.replaceExisting ?? false,
        },
        "Skipping bulk import: same content digest already completed",
      );
      return {
        importedFileId: already.id,
        importedRows: 0,
        skippedRows: importResult.rowCount,
        warnings: [...warnings, "already_imported"],
        kind: classified.kind,
        contentDigest,
        dryRun: Boolean(input.dryRun),
      };
    }
    if (already && input.replaceExisting) {
      logger.info(
        {
          inventoryId: input.inventoryId,
          importedFileId: already.id,
        },
        "Replacing prior import with matching content digest",
      );
    }

    if (input.dryRun) {
      return {
        importedFileId: null,
        importedRows: 0,
        skippedRows: 0,
        warnings: [...warnings, "dry_run"],
        kind: classified.kind,
        contentDigest,
        dryRun: true,
      };
    }

    const cityId = input.cityId;
    const inventoryId = input.inventoryId;
    if (!cityId || !inventoryId) {
      throw new BulkInventoryImportAutoImportError(
        "missing_inventory",
        "Item is not matched to a city and inventory",
      );
    }

    let existingForInventory = await db.models.ImportedInventoryFile.findOne({
      where: {
        inventoryId,
        importStatus: ImportStatusEnum.COMPLETED,
      },
    });
    if (existingForInventory && !input.replaceExisting) {
      throw new BulkInventoryImportAutoImportError(
        "already_imported",
        "Inventory already has a completed import; re-run with replaceExisting to overwrite",
      );
    }
    let replacing = !!existingForInventory && !!input.replaceExisting;

    const storedName = `${randomUUID()}-${originalFileName}`;
    const mimeType = InventoryFileStorageService.mimeTypeForFileType(fileType);
    let s3Key: string | undefined;
    let data: Buffer | undefined;
    if (isS3Configured()) {
      s3Key = await InventoryFileStorageService.uploadFile(
        input.buffer,
        cityId,
        inventoryId,
        storedName,
        mimeType,
      );
    } else {
      data = input.buffer;
    }

    let importedFile: InstanceType<typeof db.models.ImportedInventoryFile>;
    try {
      importedFile = await db.sequelize!.transaction(async (transaction) => {
        const lockedInventory = await db.models.Inventory.findByPk(
          inventoryId,
          { transaction, lock: transaction.LOCK.UPDATE },
        );
        if (!lockedInventory)
          throw new BulkInventoryImportAutoImportError(
            "missing_inventory",
            "Matched inventory was not found",
          );
        const active = await db.models.ImportedInventoryFile.count({
          where: { inventoryId, importStatus: ImportStatusEnum.IMPORTING },
          transaction,
        });
        // A file stuck in `importing` blocks the inventory until an operator
        // marks it failed; see docs/import-stuck-importing-runbook.md.
        if (active)
          throw new BulkInventoryImportAutoImportError(
            "import_in_progress",
            "Another import is already processing for this inventory",
          );
        existingForInventory = await db.models.ImportedInventoryFile.findOne({
          where: { inventoryId, importStatus: ImportStatusEnum.COMPLETED },
          transaction,
        });
        if (existingForInventory && !input.replaceExisting)
          throw new BulkInventoryImportAutoImportError(
            "already_imported",
            "Inventory already has a completed import; re-run with replaceExisting to overwrite",
          );
        replacing = !!existingForInventory && !!input.replaceExisting;
        return db.models.ImportedInventoryFile.create(
          {
            id: randomUUID(),
            userId: input.userId,
            cityId,
            inventoryId,
            fileName: storedName,
            fileType,
            fileSize: input.buffer.length,
            contentDigest,
            s3Key: s3Key ?? null,
            data: data ?? null,
            originalFileName,
            importStatus: ImportStatusEnum.IMPORTING,
            validationResults: {
              errors: validation.errors,
              warnings,
              detectedColumns: validation.detectedColumns,
              adapterType:
                classified.kind === "near-ecrf" ? "near-ecrf" : undefined,
              isNICCDIES:
                classified.kind === "niccdies" ? true : undefined,
              isCIRISLegacy:
                classified.kind === "ciris-legacy" ? true : undefined,
              isC40ReportingTool:
                classified.kind === "c40-reporting-tool" ? true : undefined,
              inferredYearFromFile: importResult.inferredYearFromFile,
            },
            rowCount: importResult.rowCount,
          },
          { transaction },
        );
      });
    } catch (error) {
      // Only the object created by this attempt may be removed on a failed claim.
      if (s3Key) {
        try {
          await InventoryFileStorageService.deleteFile(s3Key);
        } catch (cleanupError) {
          logger.warn(
            { err: cleanupError, s3Key },
            "Failed to remove upload after an import claim failed",
          );
        }
      }
      throw error;
    }

    await syncGHGIImportedInventorySource(importedFile, contentDigest);

    // Replace, import and both status updates share one transaction; the
    // replaced data stays restorable from the inventory's version history.
    // Neither the superseded old file nor this file's COMPLETED status can
    // disagree with whether the data change committed.
    const { summary } = await db
      .sequelize!.transaction(async (transaction) => {
        const replacedData = replacing
          ? await InventoryReplaceService.replaceInventoryValues(
              inventoryId,
              input.userId,
              transaction,
            )
          : null;
        const didReplace = !!replacedData?.restoreVersionId;
        // Version rows only when replacing (nothing to restore on a first import)
        const summary = await InventoryImportService.importECRFData(
          inventoryId,
          importResult,
          {
            defaultActivityDataSource: originalFileName,
            authorId: didReplace ? input.userId : undefined,
            versionLabel: didReplace ? IMPORT_REPLACE_LABEL : undefined,
            transaction,
          },
        );
        if (summary.errors.length > 0) {
          throw new BulkInventoryImportAutoImportError(
            "import_failed",
            `Could not import all rows: ${summary.errors.join("; ")}`,
          );
        }
        if (didReplace && summary.importedRows === 0) {
          throw new BulkInventoryImportAutoImportError(
            "no_rows_imported",
            "No rows could be imported, so the existing inventory data was kept",
          );
        }
        // replacing already implies existingForInventory is set
        if (replacing) {
          await existingForInventory!.update(
            {
              importStatus: ImportStatusEnum.FAILED,
              errorLog: "Superseded by a later bulk inventory import",
              lastUpdated: new Date(),
            },
            { transaction },
          );
        }
        await importedFile.update(
          {
            importStatus: ImportStatusEnum.COMPLETED,
            processedRowCount: summary.importedRows,
            completedAt: new Date(),
            lastUpdated: new Date(),
            validationResults: {
              ...(importedFile.validationResults as object),
              importSummary: { ...summary, replacedData },
            },
          },
          { transaction },
        );
        return { summary };
      })
      .catch(async (error: unknown) => {
        await db.models.ImportedInventoryFile.update(
          {
            importStatus: ImportStatusEnum.FAILED,
            errorLog: error instanceof Error ? error.message : "Unknown error",
            lastUpdated: new Date(),
          },
          {
            where: {
              id: importedFile.id,
              importStatus: ImportStatusEnum.IMPORTING,
            },
          },
        );
        throw error;
      });

    // Best-effort: catalog sync logs and swallows its own errors.
    await syncGHGIInventory(importedFile);

    return {
      importedFileId: importedFile.id,
      importedRows: summary.importedRows,
      skippedRows: summary.skippedRows,
      warnings,
      kind: classified.kind,
      contentDigest,
      dryRun: false,
    };
  }
}
