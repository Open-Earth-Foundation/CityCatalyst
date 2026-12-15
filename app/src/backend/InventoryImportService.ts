import { db } from "@/models";
import {
  isRowOmittedFromTotal,
  type ECRFImportResult,
  type ECRFRowData,
} from "./ECRFImportService";
import VersionHistoryService from "./VersionHistoryService";
import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import type { Transaction } from "sequelize";
import { decimalToBigInt } from "@/util/big_int";
import { logger } from "@/modules/shared";
import {
  MANUAL_INPUT_HIERARCHY,
  type Methodology,
  type DirectMeasure,
  type ExtraField,
} from "@/util/form-schema";
import manageSubsectorsEn from "@/i18n/locales/en/manage-subsectors.json";
import { toCanonical } from "@/util/notation-keys";
import { FILE_IMPORT_SOURCE_TYPE } from "@/util/constants";
import {
  hasSignedNumericValue,
  parseNumericCell,
} from "@/util/parse-numeric-cell";
import { withIncomingSourceDocument } from "@/backend/ingest/source-document-ids";
import { excelRowNumber } from "@/util/excel-row-number";

/**
 * Total CO2e (tonnes) that importECRFData stores for a row: the file total when
 * present, otherwise the sum of CO2, CH4 and N2O when any gas is given.
 */
export function resolveImportedTotalCO2e(
  row: Pick<ECRFRowData, "co2" | "ch4" | "n2o" | "totalCO2e">,
): number | undefined {
  const co2Val = parseNumericCell(row.co2);
  const ch4Val = parseNumericCell(row.ch4);
  const n2oVal = parseNumericCell(row.n2o);
  const hasAnyGas =
    hasSignedNumericValue(co2Val) ||
    hasSignedNumericValue(ch4Val) ||
    hasSignedNumericValue(n2oVal);
  if (!hasAnyGas) {
    return parseNumericCell(row.totalCO2e);
  }
  const parsedTotal = parseNumericCell(row.totalCO2e);
  return hasSignedNumericValue(parsedTotal)
    ? parsedTotal
    : (co2Val ?? 0) + (ch4Val ?? 0) + (n2oVal ?? 0);
}

/**
 * Why importECRFData skips a row that passed validation, or null when it is
 * imported. Shared with the mapping preview so both always agree.
 */
export function importRowSkipReason(
  row: ECRFRowData,
): "unknown-notation-key" | "no-value-or-notation-key" | null {
  // Emission values take precedence over notation keys
  if (hasSignedNumericValue(resolveImportedTotalCO2e(row))) {
    return null;
  }
  if (row.notationKey) {
    return toCanonical(row.notationKey) ? null : "unknown-notation-key";
  }
  return "no-value-or-notation-key";
}

/** Inferred GPC rows must not replace a notation already stored for that ref. */
export function shouldSkipInferredNotationOverwrite(
  existingUnavailableReason?: string | null,
  refSource?: "document" | "inferred" | null,
): boolean {
  return Boolean(existingUnavailableReason) && refSource === "inferred";
}

/**
 * Mixed notation keys on one GPC ref (e.g. Nairobi IV.2: NE then NO).
 * First applied notation wins; later conflicting keys warn and do not overwrite.
 */
export function shouldSkipConflictingNotationOverwrite(
  existingUnavailableReason?: string | null,
  incomingUnavailableReason?: string | null,
): boolean {
  return (
    Boolean(existingUnavailableReason) &&
    Boolean(incomingUnavailableReason) &&
    existingUnavailableReason !== incomingUnavailableReason
  );
}

/** Options for import (e.g. PDF): default data source from file name. */
export type ImportECRFDataOptions = {
  /** When set (e.g. file name), used as activity data source when row does not provide one. */
  defaultActivityDataSource?: string;
  /** When set, every written value is recorded in version history under this user, so the import can be undone. */
  authorId?: string;
  /** Label for those versions, e.g. IMPORT_REPLACE_LABEL when the import replaces existing data. */
  versionLabel?: string;
  /** Outer transaction (e.g. shared with a replace); otherwise the import runs in its own. */
  transaction?: Transaction;
  /**
   * Pool document that created or added to the row. A later file that
   * accumulates into an existing GPC ref is appended to sourceDocumentIds.
   */
  sourceDocumentId?: string;
};

type RowOutcome = "imported" | "skipped";

/**
 * Map each distinct value of the file's data source column (e.g. "MEED-CL-2022")
 * to a DataSource row, reusing one an earlier import created with the same name.
 * Runs in the import transaction, before any row savepoint, so a failed row
 * cannot roll back a source that later rows reference.
 *
 * Only ActivityValues are linked: a datasource on the InventoryValue marks it as
 * connected third-party data (read-only activity tab, third-party progress).
 */
async function resolveFileDataSourceIds(
  rows: ECRFRowData[],
  transaction: Transaction,
): Promise<Map<string, string>> {
  const names = new Set(
    rows
      .map((row) => row.activityDataSource?.trim())
      .filter((name): name is string => !!name),
  );
  const ids = new Map<string, string>();
  for (const name of names) {
    const existing = await db.models.DataSource.findOne({
      where: { datasourceName: name, sourceType: FILE_IMPORT_SOURCE_TYPE },
      attributes: ["datasourceId"],
      transaction,
    });
    const source =
      existing ??
      (await db.models.DataSource.create(
        {
          datasourceId: randomUUID(),
          datasourceName: name,
          sourceType: FILE_IMPORT_SOURCE_TYPE,
        },
        { transaction },
      ));
    ids.set(name, source.datasourceId);
  }
  return ids;
}

/**
 * Reverse map (value -> key) from manage-subsectors en locale.
 * Used to map unit values like "Tonnes (T)" to keys like "units-tonnes"
 * and activity type values like "Firewood" to keys like "fuel-type-firewood".
 * Loaded at module init so it works in container (no runtime filesystem read).
 */
const translationMap: Record<string, string> = (() => {
  const translations = manageSubsectorsEn as Record<string, string>;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(translations)) {
    const normalizedValue = value.toLowerCase().trim();
    out[normalizedValue] = key;
    out[value] = key;
  }
  return out;
})();

function loadTranslationMap(): Record<string, string> {
  return translationMap;
}

/**
 * Maps unit value from eCRF file to translation key
 * @param unitValue - Raw unit value from eCRF (e.g., "Tonnes (T)", "Liters (l)")
 * @returns Translation key (e.g., "units-tonnes", "units-liters") or original value if not found
 */
function mapUnitToTranslationKey(unitValue: string): string {
  if (!unitValue) {
    return unitValue;
  }

  const translations = loadTranslationMap();
  const normalized = unitValue.toLowerCase().trim();

  // Try exact match first
  if (translations[unitValue]) {
    return translations[unitValue];
  }

  // Try normalized match
  if (translations[normalized]) {
    return translations[normalized];
  }

  // If already a translation key, return as-is
  if (unitValue.startsWith("units-")) {
    return unitValue;
  }

  // Return original value if no mapping found
  return unitValue;
}

/**
 * Maps activity type value from eCRF file to schema key
 * @param activityTypeValue - Raw activity type value from eCRF (e.g., "Firewood", "Natural Gas")
 * @param methodology - Methodology object from schema
 * @param gpcRefNo - GPC reference number
 * @returns Schema key (e.g., "fuel-type-firewood", "fuel-type-natural-gas") or original value if not found
 */
function mapActivityTypeToSchemaKey(
  activityTypeValue: string,
  methodology: Methodology | DirectMeasure | undefined,
  gpcRefNo: string,
): string {
  if (!activityTypeValue || !methodology) {
    return activityTypeValue;
  }

  // Get the activityTypeField from methodology
  const activityTypeField = methodology.activityTypeField;
  if (!activityTypeField) {
    return activityTypeValue;
  }

  // Find the field definition in the schema
  const hierarchyEntry = MANUAL_INPUT_HIERARCHY[gpcRefNo];
  if (!hierarchyEntry) {
    return activityTypeValue;
  }

  // Look in methodology activities for the field definition
  let fieldOptions: string[] | undefined;

  if (
    "activities" in methodology &&
    methodology.activities?.[0]?.["extra-fields"]
  ) {
    const fieldDef = methodology.activities[0]["extra-fields"].find(
      (f: ExtraField) => f.id === activityTypeField && Array.isArray(f.options),
    );
    fieldOptions = fieldDef?.options as string[] | undefined;
  }

  // If not found in activities, check directMeasure extra-fields
  if (!fieldOptions && hierarchyEntry.directMeasure?.["extra-fields"]) {
    const fieldDef = hierarchyEntry.directMeasure["extra-fields"].find(
      (f: ExtraField) => f.id === activityTypeField && Array.isArray(f.options),
    );
    fieldOptions = fieldDef?.options as string[] | undefined;
  }

  // Use cached translation map to map values to keys
  if (!fieldOptions || fieldOptions.length === 0) {
    return activityTypeValue;
  }

  try {
    const translations = loadTranslationMap();
    const normalizedValue = activityTypeValue.toLowerCase().trim();

    // First, try direct reverse lookup (value -> key)
    const directMatch =
      translations[activityTypeValue] || translations[normalizedValue];
    if (directMatch && fieldOptions.includes(directMatch)) {
      return directMatch;
    }

    // Try to find a matching option key by checking translations
    for (const optionKey of fieldOptions) {
      const translatedValue = translations[optionKey];
      if (translatedValue) {
        const normalizedTranslated = translatedValue.toLowerCase().trim();
        // Check if the eCRF value matches the translated value
        if (
          normalizedTranslated === normalizedValue ||
          translatedValue === activityTypeValue
        ) {
          return optionKey;
        }
      }
      // Also check if the option key itself matches (already a key)
      if (optionKey.toLowerCase() === normalizedValue) {
        return optionKey;
      }
    }
  } catch (error) {
    logger.error(
      { err: error },
      "Failed to load translations for activity type mapping",
    );
  }

  // Return original value if no mapping found
  return activityTypeValue;
}

/**
 * Maps methodology name from eCRF file to methodology ID from schema
 * @param methodologyName - Methodology name from eCRF (e.g., "Fuel Consumption", "Energy Consumption")
 * @param gpcRefNo - GPC reference number (e.g., "I.1.1")
 * @returns Methodology ID from schema or undefined if not found
 */
function mapMethodologyToSchema(
  methodologyName: string | undefined,
  gpcRefNo: string,
): string | undefined {
  if (!methodologyName) {
    return undefined;
  }

  const hierarchyEntry = MANUAL_INPUT_HIERARCHY[gpcRefNo];
  if (!hierarchyEntry?.methodologies) {
    return undefined;
  }

  // Normalize methodology name for matching
  const normalizedName = methodologyName.toLowerCase().trim();

  // Try to find matching methodology
  // Match based on keywords in methodology ID or common patterns
  for (const methodology of hierarchyEntry.methodologies) {
    if (methodology.disabled) {
      continue;
    }

    const methodologyId = methodology.id.toLowerCase();

    // Check for common patterns
    // "Fuel Consumption" -> "fuel-combustion-*-methodology" or a fuel-sales methodology
    if (
      normalizedName.includes("fuel") &&
      (methodologyId.includes("fuel-combustion") ||
        methodologyId.includes("fuel-sales"))
    ) {
      return methodology.id;
    }

    // "Energy Consumption" -> "energy-consumption-*-methodology"
    if (
      normalizedName.includes("energy") &&
      methodologyId.includes("energy-consumption")
    ) {
      return methodology.id;
    }

    // "Direct Measure" -> directMeasure methodology
    if (
      normalizedName.includes("direct") &&
      normalizedName.includes("measure")
    ) {
      // Return directMeasure if available
      return hierarchyEntry.directMeasure?.id;
    }

    // Try exact match on methodology ID (without -methodology suffix)
    const idWithoutSuffix = methodologyId.replace(/-methodology$/, "");
    const nameWords = normalizedName.split(/\s+/);
    const allWordsMatch = nameWords.every((word) =>
      idWithoutSuffix.includes(word),
    );

    if (allWordsMatch && nameWords.length > 0) {
      return methodology.id;
    }
  }

  return undefined;
}

export interface ImportSummary {
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  errors: string[];
  warnings: string[];
}

/**
 * Inventory Import Service
 * Populates inventory with imported eCRF data
 */
export default class InventoryImportService {
  /**
   * Import eCRF data into inventory
   * @param inventoryId - Inventory ID to import into
   * @param importResult - Processed eCRF import result
   * @param options - Optional defaults (e.g. defaultActivityDataSource from file name)
   * @returns ImportSummary with import statistics
   */
  public static async importECRFData(
    inventoryId: string,
    importResult: ECRFImportResult,
    options?: ImportECRFDataOptions,
  ): Promise<ImportSummary> {
    if (options?.transaction) {
      return InventoryImportService.importRows(
        inventoryId,
        importResult,
        options,
        options.transaction,
      );
    }
    return db.sequelize!.transaction((transaction) =>
      InventoryImportService.importRows(
        inventoryId,
        importResult,
        options,
        transaction,
      ),
    );
  }

  private static async importRows(
    inventoryId: string,
    importResult: ECRFImportResult,
    options: ImportECRFDataOptions | undefined,
    transaction: Transaction,
  ): Promise<ImportSummary> {
    const errors: string[] = [];
    const warnings: string[] = [];
    let importedRows = 0;
    let skippedRows = 0;

    const recordVersion = async (
      table: string,
      entry: { id: string; toJSON(): object },
      rowTransaction: Transaction,
      isDeleted: boolean = false,
    ) => {
      if (!options?.authorId) return;
      await VersionHistoryService.createVersion(
        inventoryId,
        table,
        entry.id,
        options.authorId,
        entry.toJSON(),
        isDeleted,
        rowTransaction,
        "ghgi",
        { label: options.versionLabel },
      );
    };

    // Set inventory year from file when missing (year column mapped as "Year")
    const inventory = await db.models.Inventory.findByPk(inventoryId, {
      transaction,
    });
    if (
      inventory &&
      inventory.year == null &&
      importResult.inferredYearFromFile != null
    ) {
      await inventory.update(
        { year: importResult.inferredYearFromFile },
        { transaction },
      );
      logger.info(
        {
          inventoryId,
          year: importResult.inferredYearFromFile,
        },
        "Set inventory year from imported file",
      );
    }

    // Filter to only valid rows (no errors). Unresolved rows used to disappear here.
    const validRows = importResult.rows.filter(
      (row) => !row.errors || row.errors.length === 0,
    );
    for (const row of importResult.rows) {
      if (!row.errors?.length) continue;
      skippedRows++;
      for (const message of row.errors) {
        warnings.push(
          `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: ${message}`,
        );
      }
    }

    if (validRows.length === 0) {
      errors.push("No valid rows to import");
      errors.push(...warnings);
      return {
        totalRows: importResult.rowCount,
        importedRows: 0,
        skippedRows: importResult.rowCount,
        errors,
        warnings,
      };
    }

    const fileDataSourceIds = await resolveFileDataSourceIds(
      validRows,
      transaction,
    );

    // Process each valid row
    for (const row of validRows) {
      const rowWarnings: string[] = [];
      const fileDataSourceId = row.activityDataSource?.trim()
        ? fileDataSourceIds.get(row.activityDataSource.trim())
        : undefined;
      try {
        // Savepoint per row: a failed row is rolled back and skipped without
        // aborting the transaction the rest of the import runs in.
        const outcome = await db.sequelize!.transaction(
          { transaction },
          async (rowTransaction): Promise<RowOutcome> => {
            // Check if inventory value already exists for this GPC reference
            const existingValue = await db.models.InventoryValue.findOne({
              where: {
                inventoryId,
                gpcReferenceNumber: row.gpcRefNo,
              },
              transaction: rowTransaction,
            });

            // If any of CO2, CH4, N2O exist: store totalCO2e and gas values together.
            // Otherwise: store only totalCO2e (no per-gas storage).
            const co2Val = parseNumericCell(row.co2);
            const ch4Val = parseNumericCell(row.ch4);
            const n2oVal = parseNumericCell(row.n2o);
            const hasAnyGas =
              hasSignedNumericValue(co2Val) ||
              hasSignedNumericValue(ch4Val) ||
              hasSignedNumericValue(n2oVal);

            const totalCO2e = resolveImportedTotalCO2e(row);
            if (hasAnyGas) {
              console.log(
                `[Import] GPC ${row.gpcRefNo} - Storing totalCO2e and gas values: totalCO2e=${totalCO2e}, CO2=${co2Val ?? "-"}, CH4=${ch4Val ?? "-"}, N2O=${n2oVal ?? "-"}`,
              );
            } else {
              console.log(
                `[Import] GPC ${row.gpcRefNo} - Storing totalCO2e only (no gas values): ${totalCO2e}`,
              );
            }

            // Priority: Emission values take precedence over notation keys
            // Only use notation keys if there are NO emission values
            // (negative totalCO2e is a valid value, e.g. emissions sinks/removals)
            if (hasSignedNumericValue(totalCO2e)) {
              console.log(
                `[Import] GPC ${row.gpcRefNo} - Storing emissions: totalCO2e=${totalCO2e} tonnes -> ${new Decimal(totalCO2e).mul(1000)} kg`,
              );
              // Handle rows with emission values (ignore notation keys if emissions exist)
              // Convert metric tonnes to the unit used in database (kilograms)
              // eCRF files use metric tonnes, database stores as bigint (kilograms)
              // 1 metric tonne = 1000 kilograms
              const co2eqKilograms = new Decimal(totalCO2e).mul(1000);
              const co2eqBigInt = decimalToBigInt(co2eqKilograms);

              // Map methodology from eCRF to schema methodology ID
              const mappedMethodology = mapMethodologyToSchema(
                row.methodology,
                row.gpcRefNo,
              );

              // Get hierarchy entry for field mapping
              const hierarchyEntry = MANUAL_INPUT_HIERARCHY[row.gpcRefNo];

              // Default to Direct Measure when methodology is missing or not mapped
              const resolvedMethodology =
                mappedMethodology ||
                (row.methodology?.toLowerCase().includes("direct") &&
                row.methodology?.toLowerCase().includes("measure")
                  ? hierarchyEntry?.directMeasure?.id
                  : hierarchyEntry?.directMeasure?.id) ||
                row.methodology ||
                hierarchyEntry?.directMeasure?.id;

              // Normalize: when the resolved methodology is a directMeasure variant,
              // store "direct-measure" so the frontend lookup (which normalizes IDs
              // containing "direct-measure" to just "direct-measure") can find the match.
              const finalMethodology = resolvedMethodology?.includes(
                "direct-measure",
              )
                ? "direct-measure"
                : resolvedMethodology;

              // One value has one omitFromTotal: rows that disagree are held
              // in the review (merge-total-inclusion-mixed), never merged.
              // The reference rule applies to both sides, so a value stored
              // unflagged before that rule still merges with its new rows.
              const rowOmittedFromTotal = isRowOmittedFromTotal(row);
              if (
                existingValue?.co2eq != null &&
                isRowOmittedFromTotal({
                  gpcRefNo: row.gpcRefNo,
                  omitFromTotal: existingValue.omitFromTotal,
                }) !== rowOmittedFromTotal
              ) {
                throw new Error(
                  `${row.gpcRefNo} has rows counted in the total and rows left out of it; they cannot be merged into one value`,
                );
              }
              let inventoryValue;
              if (existingValue) {
                // Accumulate co2eq when multiple rows share the same GPC reference
                const accumulatedCo2eq =
                  existingValue.co2eq != null
                    ? BigInt(existingValue.co2eq) + co2eqBigInt
                    : co2eqBigInt;
                // Update existing value with emissions. null clears a notation key
                // that an earlier row stored for this same GPC reference.
                inventoryValue = await existingValue.update(
                  {
                    co2eq: accumulatedCo2eq,
                    // Merged rows agree on the flag (checked above); this
                    // also corrects a stale stored flag, and a notation key
                    // stored first takes the row's flag.
                    omitFromTotal: rowOmittedFromTotal,
                    co2eqYears: 100, // Default value
                    unavailableReason: null,
                    unavailableExplanation: null,
                    inputMethodology:
                      finalMethodology || existingValue.inputMethodology,
                    sectorId: row.sectorId,
                    subSectorId: row.subsectorId,
                    subCategoryId: row.subcategoryId ?? undefined,
                    lastUpdated: new Date(),
                    ...(options?.sourceDocumentId
                      ? withIncomingSourceDocument(
                          existingValue,
                          options.sourceDocumentId,
                        )
                      : {}),
                  },
                  { transaction: rowTransaction },
                );
              } else {
                // Create new inventory value with emissions
                inventoryValue = await db.models.InventoryValue.create(
                  {
                    id: randomUUID(),
                    inventoryId,
                    gpcReferenceNumber: row.gpcRefNo,
                    sectorId: row.sectorId,
                    subSectorId: row.subsectorId,
                    subCategoryId: row.subcategoryId ?? undefined,
                    co2eq: co2eqBigInt,
                    co2eqYears: 100, // Default value
                    omitFromTotal: rowOmittedFromTotal,
                    inputMethodology: finalMethodology,
                    lastUpdated: new Date(),
                    ...(options?.sourceDocumentId
                      ? withIncomingSourceDocument({}, options.sourceDocumentId)
                      : {}),
                  },
                  { transaction: rowTransaction },
                );
              }
              await recordVersion(
                "InventoryValue",
                inventoryValue,
                rowTransaction,
              );

              // Sync per-gas storage: store CO2, CH4, N2O as GasValues when present; otherwise clear any existing.
              const existingGasValues = await db.models.GasValue.findAll({
                where: { inventoryValueId: inventoryValue.id },
                transaction: rowTransaction,
              });
              for (const gv of existingGasValues) {
                await gv.destroy({ transaction: rowTransaction });
                await recordVersion("GasValue", gv, rowTransaction, true);
              }
              if (
                hasAnyGas &&
                (typeof co2Val === "number" ||
                  typeof ch4Val === "number" ||
                  typeof n2oVal === "number")
              ) {
                const toKg = (t: number) =>
                  decimalToBigInt(new Decimal(t).mul(1000));
                const gases: { gas: "CO2" | "CH4" | "N2O"; val: number }[] = [];
                if (typeof co2Val === "number" && !isNaN(co2Val)) {
                  gases.push({ gas: "CO2", val: co2Val });
                }
                if (typeof ch4Val === "number" && !isNaN(ch4Val)) {
                  gases.push({ gas: "CH4", val: ch4Val });
                }
                if (typeof n2oVal === "number" && !isNaN(n2oVal)) {
                  gases.push({ gas: "N2O", val: n2oVal });
                }
                for (const { gas, val } of gases) {
                  const gasValue = await db.models.GasValue.create(
                    {
                      id: randomUUID(),
                      inventoryValueId: inventoryValue.id,
                      gas,
                      gasAmount: toKg(val),
                    },
                    { transaction: rowTransaction },
                  );
                  await recordVersion("GasValue", gasValue, rowTransaction);
                }
              }

              // Create ActivityValue when activity/EF metadata or gases need exact tonnes kept (CC-1406).
              if (
                row.activityAmount != null ||
                row.activityType ||
                row.activityUnit ||
                row.activityDataSource ||
                row.activityDataQuality ||
                row.emissionFactorSource ||
                row.emissionFactorDescription ||
                row.emissionFactorUnit ||
                row.emissionFactorYear != null ||
                row.emissionFactorCO2 != null ||
                row.emissionFactorCH4 != null ||
                row.emissionFactorN2O != null ||
                row.emissionFactorTotalCO2e != null ||
                row.emissionFactorQuality ||
                hasAnyGas ||
                hasSignedNumericValue(totalCO2e) ||
                options?.defaultActivityDataSource
              ) {
                try {
                  // Get schema for this GPC reference to map fields correctly
                  const hierarchyEntryForActivity =
                    MANUAL_INPUT_HIERARCHY[row.gpcRefNo];

                  // Get the methodology to determine field mappings
                  const methodology = mappedMethodology
                    ? hierarchyEntryForActivity?.methodologies?.find(
                        (m) => m.id === mappedMethodology,
                      )
                    : hierarchyEntryForActivity?.directMeasure;

                  // Get the activity from the methodology
                  // For Methodology, check activities array; for DirectMeasure, use activityUnitsField
                  let activityTitle: string;
                  let activityId: string | undefined;

                  if (
                    methodology &&
                    "activities" in methodology &&
                    methodology.activities?.[0]
                  ) {
                    const activity = methodology.activities[0];
                    activityTitle =
                      activity["activity-title"] || "activity-value";
                    activityId = activity.id;
                  } else if (methodology?.activityUnitsField) {
                    activityTitle = `activity-${methodology.activityUnitsField}`;
                    activityId = undefined;
                  } else {
                    activityTitle = "activity-value";
                    activityId = undefined;
                  }

                  // Get group-by field and its default value (exclusive option) if available
                  let groupByField: string | undefined;
                  let groupByDefaultValue: string | undefined;

                  if (
                    methodology &&
                    "activities" in methodology &&
                    methodology.activities?.[0]
                  ) {
                    // Methodology with activities array: read from activities[0]
                    const activity = methodology.activities[0];
                    groupByField = activity["group-by"];

                    // Find the exclusive option for the group-by field
                    if (groupByField && activity["extra-fields"]) {
                      const groupByFieldDef = activity["extra-fields"].find(
                        (f) => f.id === groupByField && f.exclusive,
                      );
                      if (groupByFieldDef?.exclusive) {
                        groupByDefaultValue = groupByFieldDef.exclusive;
                      }
                    }
                  } else if (methodology && "group-by" in methodology) {
                    // DirectMeasure: group-by and extra-fields are at the top level
                    groupByField = methodology["group-by"];

                    if (groupByField && methodology["extra-fields"]) {
                      const groupByFieldDef = methodology["extra-fields"].find(
                        (f) => f.id === groupByField && f.exclusive,
                      );
                      if (groupByFieldDef?.exclusive) {
                        groupByDefaultValue = groupByFieldDef.exclusive;
                      }
                    }
                  }

                  // Build activityData JSONB object using schema mapping
                  const activityData: Record<
                    string,
                    string | number | string[]
                  > = {};

                  // Map activity amount using activityTitle from schema
                  if (row.activityAmount !== undefined) {
                    activityData[activityTitle] = row.activityAmount.toString();
                  }

                  if (row.activityUnit) {
                    // Map unit to translation key (e.g., "Kilograms (kg)" -> "units-kilograms")
                    const mappedUnit = mapUnitToTranslationKey(
                      row.activityUnit,
                    );
                    const unitFieldName = `${activityTitle}-unit`;
                    activityData[unitFieldName] = mappedUnit;
                  }

                  // Map activity type using activityTypeField from schema
                  if (row.activityType && methodology?.activityTypeField) {
                    // Map activity type to schema key (e.g., "Firewood" -> "fuel-type-firewood")
                    const mappedActivityType = mapActivityTypeToSchemaKey(
                      row.activityType,
                      methodology,
                      row.gpcRefNo,
                    );
                    activityData[methodology.activityTypeField] =
                      mappedActivityType;
                  } else if (row.activityType) {
                    // Fallback if no schema mapping - still try to map it
                    const mappedActivityType = mapActivityTypeToSchemaKey(
                      row.activityType,
                      methodology,
                      row.gpcRefNo,
                    );
                    activityData["activity-type"] = mappedActivityType;
                  }

                  // Store data source in activityData (frontend reads from here); default from file when provided
                  const dataSource =
                    row.activityDataSource?.trim() ||
                    options?.defaultActivityDataSource?.trim();
                  if (dataSource) {
                    let sourceFieldName = "data-source";
                    if (
                      methodology &&
                      "extra-fields" in methodology &&
                      methodology["extra-fields"]
                    ) {
                      const methodSourceField = methodology[
                        "extra-fields"
                      ].find(
                        (f) => f.id.includes("-source") && f.type === "text",
                      );
                      if (methodSourceField) {
                        sourceFieldName = methodSourceField.id;
                      }
                    }
                    activityData[sourceFieldName] = dataSource;
                  }

                  // Store gas amounts in activityData for Direct Measure UI (co2_amount, ch4_amount, n2o_amount; units-tonnes)
                  if (typeof co2Val === "number" && !isNaN(co2Val)) {
                    activityData.co2_amount = co2Val;
                    activityData.co2_unit = "units-tonnes";
                  }
                  if (typeof ch4Val === "number" && !isNaN(ch4Val)) {
                    activityData.ch4_amount = ch4Val;
                    activityData.ch4_unit = "units-tonnes";
                  }
                  if (typeof n2oVal === "number" && !isNaN(n2oVal)) {
                    activityData.n2o_amount = n2oVal;
                    activityData.n2o_unit = "units-tonnes";
                  }

                  console.log(
                    `[Import] GPC ${row.gpcRefNo} - activityData gas storage: co2_amount=${activityData.co2_amount ?? "-"}, ch4_amount=${activityData.ch4_amount ?? "-"}, n2o_amount=${activityData.n2o_amount ?? "-"}, hasAnyGas=${hasAnyGas}, totalCO2e=${totalCO2e ?? "-"}`,
                  );

                  // Set group-by field so the UI can show sector→subsector→activity: use exclusive default when available, else use activityType so the accordion title is not "undefined"
                  if (groupByField) {
                    if (groupByDefaultValue) {
                      activityData[groupByField] = groupByDefaultValue;
                    } else {
                      const activityLabel =
                        row.activityType?.trim() || "Uncategorized";
                      activityData[groupByField] = activityLabel;
                    }
                  }

                  // Build metadata JSONB object
                  const metadata: Record<string, string | number | string[]> =
                    {};

                  // Set activityId from schema
                  if (activityId) {
                    metadata.activityId = activityId;
                  }

                  // Set activity title for metadata (used for display) - MUST match the key used in activityData
                  metadata.activityTitle = activityTitle;

                  // File labels for eCRF export (do not replace with schema defaults).
                  if (row.activityType?.trim()) {
                    metadata.ecrfActivityType = row.activityType.trim();
                  }
                  if (row.methodology?.trim()) {
                    metadata.ecrfMethodology = row.methodology.trim();
                  }
                  if (row.activityUnit?.trim()) {
                    metadata.ecrfActivityUnit = row.activityUnit.trim();
                  }

                  // Store data source in metadata as sourceExplanation (for export/other purposes)
                  if (dataSource) {
                    metadata.sourceExplanation = dataSource;
                  }

                  // Default data quality to low when not provided
                  metadata.dataQuality =
                    row.activityDataQuality?.trim() || "low";

                  if (row.emissionFactorSource) {
                    metadata.emissionFactorName = row.emissionFactorSource;
                  }

                  if (row.emissionFactorDescription) {
                    metadata.emissionFactorTypeReference =
                      row.emissionFactorDescription;
                  }

                  if (row.emissionFactorUnit) {
                    metadata.emissionFactorUnit = row.emissionFactorUnit;
                  }

                  if (row.emissionFactorYear != null) {
                    metadata.emissionFactorYear = row.emissionFactorYear;
                  }

                  if (row.emissionFactorCO2 != null) {
                    metadata.emissionFactorCO2 = row.emissionFactorCO2;
                  }
                  if (row.emissionFactorCH4 != null) {
                    metadata.emissionFactorCH4 = row.emissionFactorCH4;
                  }
                  if (row.emissionFactorN2O != null) {
                    metadata.emissionFactorN2O = row.emissionFactorN2O;
                  }
                  if (row.emissionFactorTotalCO2e != null) {
                    metadata.emissionFactorTotalCO2e =
                      row.emissionFactorTotalCO2e;
                  }
                  if (row.emissionFactorQuality?.trim()) {
                    metadata.emissionFactorQuality =
                      row.emissionFactorQuality.trim();
                  }
                  // Exact tonnes for export (bigint kg alone truncates sub-kg fractions).
                  if (hasSignedNumericValue(totalCO2e)) {
                    metadata.ecrfTotalCO2e = totalCO2e;
                  }
                  if (typeof co2Val === "number" && !isNaN(co2Val)) {
                    metadata.ecrfCo2 = co2Val;
                  }
                  if (typeof ch4Val === "number" && !isNaN(ch4Val)) {
                    metadata.ecrfCh4 = ch4Val;
                  }
                  if (typeof n2oVal === "number" && !isNaN(n2oVal)) {
                    metadata.ecrfN2o = n2oVal;
                  }

                  // emissionFactorType is a UUID field that we don't have in eCRF files
                  // Setting as empty string as per the example structure
                  metadata.emissionFactorType = "";

                  // Convert activity CO2e to kilograms (if available)
                  // (negative totalCO2e is a valid value, e.g. emissions sinks/removals)
                  const activityCO2eq = hasSignedNumericValue(totalCO2e)
                    ? decimalToBigInt(new Decimal(totalCO2e).mul(1000))
                    : undefined;

                  // Own savepoint: a failed activity only drops the activity, not the row's emissions
                  await db.sequelize!.transaction(
                    { transaction: rowTransaction },
                    async (activityTransaction) => {
                      const activityValue =
                        await db.models.ActivityValue.create(
                          {
                            id: randomUUID(),
                            inventoryValueId: inventoryValue.id,
                            datasourceId: fileDataSourceId,
                            co2eq: activityCO2eq,
                            co2eqYears: 100,
                            activityData:
                              Object.keys(activityData).length > 0
                                ? activityData
                                : undefined,
                            metadata:
                              Object.keys(metadata).length > 0
                                ? metadata
                                : undefined,
                            lastUpdated: new Date(),
                          },
                          { transaction: activityTransaction },
                        );
                      await recordVersion(
                        "ActivityValue",
                        activityValue,
                        activityTransaction,
                      );
                    },
                  );
                } catch (activityError) {
                  rowWarnings.push(
                    `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Failed to create activity value: ${activityError instanceof Error ? activityError.message : "Unknown error"}`,
                  );
                  logger.error(
                    {
                      err: activityError,
                      rowIndex: row.rowIndex,
                      gpcRefNo: row.gpcRefNo,
                    },
                    "Failed to create activity value",
                  );
                }
              }
            } else if (row.notationKey) {
              console.log(
                `[Import] GPC ${row.gpcRefNo} - Processing notation key: "${row.notationKey}"`,
              );
              // Accept short, kebab, or legacy reason-* spellings → canonical kebab
              const unavailableReason = toCanonical(row.notationKey);
              console.log(
                `[Import] GPC ${row.gpcRefNo} - Mapped notation key "${row.notationKey}" -> "${unavailableReason}"`,
              );

              if (!unavailableReason) {
                rowWarnings.push(
                  `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Unknown notation key "${row.notationKey}", skipping`,
                );
                return "skipped";
              }

              // A later NE/NO/IE row must not hide activity data already stored for this ref.
              if (existingValue?.co2eq != null) {
                rowWarnings.push(
                  `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Notation key "${row.notationKey}" was not applied because ${row.gpcRefNo} already has emissions`,
                );
                return "skipped";
              }

              // CIRIS energy-generation lines with no GPC were inferred onto I.4.1
              // and overwrote a stated NO/IE. Only a row that named the GPC may
              // replace an existing notation.
              if (
                shouldSkipInferredNotationOverwrite(
                  existingValue?.unavailableReason,
                  row.review?.refSource,
                )
              ) {
                rowWarnings.push(
                  `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Notation key "${row.notationKey}" was not applied because ${row.gpcRefNo} already has a notation from a stated GPC row`,
                );
                return "skipped";
              }

              // CC-1406: first notation on a ref wins when later rows mix NE/NO/IE.
              if (
                shouldSkipConflictingNotationOverwrite(
                  existingValue?.unavailableReason,
                  unavailableReason,
                )
              ) {
                rowWarnings.push(
                  `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Notation key "${row.notationKey}" was not applied because ${row.gpcRefNo} already has notation "${existingValue?.unavailableReason}" (first notation wins)`,
                );
                return "skipped";
              }

              const unavailableExplanation =
                row.notationExplanation?.trim() ||
                `Imported from eCRF file with notation key: ${row.notationKey}`;

              const notationValue = existingValue
                ? await existingValue.update(
                    {
                      unavailableReason,
                      unavailableExplanation,
                      sectorId: row.sectorId,
                      subSectorId: row.subsectorId,
                      subCategoryId: row.subcategoryId ?? undefined,
                      lastUpdated: new Date(),
                      ...(options?.sourceDocumentId
                        ? withIncomingSourceDocument(
                            existingValue,
                            options.sourceDocumentId,
                          )
                        : {}),
                    },
                    { transaction: rowTransaction },
                  )
                : // Create new inventory value with notation key
                  await db.models.InventoryValue.create(
                    {
                      id: randomUUID(),
                      inventoryId,
                      gpcReferenceNumber: row.gpcRefNo,
                      sectorId: row.sectorId,
                      subSectorId: row.subsectorId,
                      subCategoryId: row.subcategoryId ?? undefined,
                      unavailableReason,
                      unavailableExplanation,
                      lastUpdated: new Date(),
                      ...(options?.sourceDocumentId
                        ? withIncomingSourceDocument(
                            {},
                            options.sourceDocumentId,
                          )
                        : {}),
                    },
                    { transaction: rowTransaction },
                  );
              await recordVersion(
                "InventoryValue",
                notationValue,
                rowTransaction,
              );

              // CC-1406: keep AD source/quality on notation-only CIRIS rows.
              if (row.activityDataSource || row.activityDataQuality) {
                const notationMeta: Record<string, string> = {
                  activityTitle: "notation-key",
                };
                if (row.activityDataSource?.trim()) {
                  notationMeta.sourceExplanation = row.activityDataSource.trim();
                }
                if (row.activityDataQuality?.trim()) {
                  notationMeta.dataQuality = row.activityDataQuality.trim();
                }
                const notationActivity = await db.models.ActivityValue.create(
                  {
                    id: randomUUID(),
                    inventoryValueId: notationValue.id,
                    metadata: notationMeta,
                    lastUpdated: new Date(),
                  },
                  { transaction: rowTransaction },
                );
                await recordVersion(
                  "ActivityValue",
                  notationActivity,
                  rowTransaction,
                );
              }
            } else {
              // Skip rows with no emission values and no notation key
              rowWarnings.push(
                `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: Skipped - no emission values or notation key`,
              );
              return "skipped";
            }
            return "imported";
          },
        );
        warnings.push(...rowWarnings);
        if (outcome === "imported") {
          importedRows++;
        } else {
          skippedRows++;
        }
      } catch (error) {
        errors.push(
          `Row ${excelRowNumber(row.rowIndex, row.sourceRowNumber)}: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
        skippedRows++;
        logger.error(
          { err: error, rowIndex: row.rowIndex, gpcRefNo: row.gpcRefNo },
          "Failed to import row",
        );
      }
    }

    return {
      totalRows: importResult.rowCount,
      importedRows,
      skippedRows,
      errors,
      warnings: [...importResult.warnings, ...warnings],
    };
  }
}
