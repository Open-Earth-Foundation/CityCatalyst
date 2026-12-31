import createHttpError from "http-errors";

import { isC40ReportingToolWorkbook } from "@/backend/c40-workbook";
import {
  cirisMissingEcrf3,
  cirisHasLegacySectorSheets,
  isCirisSheetList,
} from "@/backend/ciris-workbook";
import { isNiccdiesSheetList } from "@/backend/ingest/niccdies-workbook";
import FileParserService, {
  type ParsedFileData,
} from "@/backend/FileParserService";
import FormatAdapterService, {
  type AdapterType,
} from "@/backend/FormatAdapterService";
import {
  INVENTORY_IMPORT_MAX_FILE_SIZE_BYTES,
  INVENTORY_IMPORT_MAX_FILE_SIZE_MB,
} from "@/backend/inventory-import-file-limits";

export const MAX_FILE_SIZE_MB = INVENTORY_IMPORT_MAX_FILE_SIZE_MB;
export const MAX_FILE_SIZE = INVENTORY_IMPORT_MAX_FILE_SIZE_BYTES;

// Stored/parsed kinds (xlsm uploads normalize to xlsx).
export const ACCEPTED_FILE_FORMATS = ["xlsx", "csv", "pdf"] as const;
/** Extensions accepted on upload; .xlsm/.xlsb/.xls are treated as xlsx for parse/storage. */
export const ACCEPTED_UPLOAD_EXTENSIONS = [
  "xlsx",
  "xlsm",
  "xlsb",
  "xls",
  "csv",
  "pdf",
] as const;

export type AcceptedFileFormat = (typeof ACCEPTED_FILE_FORMATS)[number];

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  fileType?: AcceptedFileFormat;
  fileSize?: number;
  detectedColumns?: Record<string, number>; // Column name -> index mapping
  /**
   * True when file is CIRIS (CDP) format with eCRF_3. Import uses deterministic
   * Path A; the flag still drives selective parse, Report reconcile, and column ignore.
   */
  isCIRIS?: boolean;
  /** CIRIS-like workbook with no eCRF_3 tab (e.g. older packs). */
  cirisWithoutEcrf?: boolean;
  /** CIRIS read from its I–VI sector tabs. With isCIRIS it is 2.5+, which also has eCRF_3. */
  isCIRISLegacy?: boolean;
  /** C40 GPC reporting tool: Table A/B + I–VI activity tabs. */
  isC40ReportingTool?: boolean;
  /** True when file is BIOMATEC format (Spanish multi-sector Excel). */
  isBIOMATEC?: boolean;
  /** True when file is a NICCDIES GHG Local workbook. Path A, not AI. */
  isNICCDIES?: boolean;
  /** Which format adapter family was detected for this file, if any. */
  adapterType?: AdapterType;
  /** True when the file contains data for multiple cities/organizations. */
  isMultiCity?: boolean;
  /**
   * Stable lookup key derived from the file's column headers.
   * Plain sorted pipe-joined normalised string — readable and debuggable.
   * e.g. "department|ghg_emissions|protocol|sector|source|year"
   * Present for all tabular files (xlsx/csv); absent for PDFs.
   */
  headerKey?: string;
}

/**
 * File Validator Service for inventory import files
 * Validates file type, size, and basic structure requirements
 */
export default class FileValidatorService {
  public static readonly MAX_FILE_SIZE_MB = MAX_FILE_SIZE_MB;

  /**
   * Validate file type
   * @param file - File object to validate
   * @returns true if file type is accepted, throws error otherwise
   */
  public static validateFileType(file: File): AcceptedFileFormat {
    // GHGI wizard allowlists xlsx/xlsm/xlsb/xls/csv/pdf. Core ingest uses
    // detectCoarseFileKind (CC-959) for pdf|xlsx|csv|md|zip|unknown.
    const fileExtension = file.name.split(".").pop()?.toLowerCase();

    if (!fileExtension) {
      throw new createHttpError.BadRequest(
        "File must have an extension. Accepted formats are: " +
          ACCEPTED_UPLOAD_EXTENSIONS.join(", "),
      );
    }

    if (
      !(ACCEPTED_UPLOAD_EXTENSIONS as readonly string[]).includes(fileExtension)
    ) {
      throw new createHttpError.BadRequest(
        `Invalid file type. Accepted formats are: ${ACCEPTED_UPLOAD_EXTENSIONS.join(", ")}`,
      );
    }

    // CIRIS templates ship as .xlsm; older packs as .xlsb or .xls.
    // All of them are parsed as xlsx.
    if (["xlsm", "xlsb", "xls"].includes(fileExtension)) {
      return "xlsx";
    }
    return fileExtension as AcceptedFileFormat;
  }

  /**
   * Validate file size
   * @param file - File object to validate
   * @returns true if file size is within limit, throws error otherwise
   */
  public static validateFileSize(file: File): boolean {
    if (file.size > MAX_FILE_SIZE) {
      throw new createHttpError.BadRequest(
        `File too large. Maximum allowed size is ${MAX_FILE_SIZE_MB}MB.`,
      );
    }

    if (file.size === 0) {
      throw new createHttpError.BadRequest("File cannot be empty");
    }

    return true;
  }

  /**
   * Validate file (type and size)
   * @param file - File object to validate
   * @returns ValidationResult with validation status and details
   */
  public static validateFile(file: File): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    let fileType: AcceptedFileFormat | undefined;
    let fileSize: number | undefined;

    try {
      fileType = this.validateFileType(file);
    } catch (error) {
      if (error instanceof createHttpError.HttpError) {
        errors.push(error.message);
      } else {
        errors.push("Invalid file type");
      }
    }

    try {
      this.validateFileSize(file);
      fileSize = file.size;
    } catch (error) {
      if (error instanceof createHttpError.HttpError) {
        errors.push(error.message);
      } else {
        errors.push("Invalid file size");
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
      fileType,
      fileSize,
    };
  }

  /**
   * Validate file structure (GPC/eCRF structure requirements)
   * @param file - File object to validate
   * @returns ValidationResult with structure validation details
   */
  public static async validateFileStructure(
    file: File,
  ): Promise<ValidationResult> {
    // Basic validation first
    const basicValidation = this.validateFile(file);

    if (!basicValidation.isValid || !basicValidation.fileType) {
      return basicValidation;
    }

    // PDF (Path C): no eCRF structure validation; accept for AI extraction only
    if (basicValidation.fileType === "pdf") {
      return {
        isValid: true,
        errors: [],
        warnings: [],
        fileType: "pdf",
        fileSize: basicValidation.fileSize,
      };
    }

    const errors: string[] = [...basicValidation.errors];
    const warnings: string[] = [...basicValidation.warnings];
    const detectedColumns: Record<string, number> = {};
    let isCIRIS = false;
    let cirisWithoutEcrf = false;
    let isCIRISLegacy = false;
    let isC40ReportingTool = false;
    let isBIOMATEC = false;
    let isNICCDIES = false;
    let adapterType: AdapterType | undefined;
    let isMultiCity: boolean | undefined;
    let headerKey: string | undefined;

    try {
      // Convert file to buffer
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);

      // Parse the file (CIRIS selectively loads eCRF_3 + Report)
      const parsedData = await FileParserService.parseFile(
        buffer,
        basicValidation.fileType,
      );

      if (parsedData.fileType === "xlsx") {
        const sourceNames =
          parsedData.sourceSheetNames ?? parsedData.sheets.map((s) => s.name);
        isNICCDIES =
          parsedData.isNICCDIES === true ||
          this.isNICCDIESFormat(parsedData) ||
          isNiccdiesSheetList(sourceNames);
        isC40ReportingTool =
          !isNICCDIES &&
          (parsedData.isC40ReportingTool === true ||
            isC40ReportingToolWorkbook(sourceNames));
        cirisWithoutEcrf =
          !isNICCDIES && !isC40ReportingTool && cirisMissingEcrf3(sourceNames);
        isCIRIS =
          !isNICCDIES &&
          !isC40ReportingTool &&
          !cirisWithoutEcrf &&
          (parsedData.isCIRIS === true ||
            this.isCIRISFormat(parsedData) ||
            isCirisSheetList(sourceNames));
        // CIRIS 2.5+ is read from its sector tabs too, not from eCRF_3.
        isCIRISLegacy =
          (cirisWithoutEcrf || isCIRIS) &&
          cirisHasLegacySectorSheets(sourceNames);
        if (cirisWithoutEcrf && !isCIRISLegacy) {
          isCIRIS = false;
          errors.push(
            "This CIRIS workbook does not contain an eCRF_3 sheet. Only CIRIS files with eCRF_3 are supported for deterministic import.",
          );
        } else if (
          !isCIRIS &&
          !isCIRISLegacy &&
          !isC40ReportingTool &&
          !isNICCDIES
        ) {
          isBIOMATEC = this.isBIOMATECFormat(parsedData);
        }
      }

      // Format adapter detection (runs for non-CIRIS, non-BIOMATEC files only)
      if (
        !isCIRIS &&
        !cirisWithoutEcrf &&
        !isCIRISLegacy &&
        !isC40ReportingTool &&
        !isBIOMATEC &&
        !isNICCDIES
      ) {
        const adapterDetection = FormatAdapterService.detect(parsedData);
        if (adapterDetection.adapterType) {
          adapterType = adapterDetection.adapterType;
        }
        if (adapterDetection.isMultiCity) {
          isMultiCity = true;
          warnings.push(...adapterDetection.warnings);
        }
      }

      // Validate structure based on file type (skip eCRF checks when CIRIS has no eCRF_3)
      if (
        parsedData.fileType === "xlsx" &&
        !cirisWithoutEcrf &&
        !isCIRISLegacy &&
        !isC40ReportingTool &&
        !isNICCDIES
      ) {
        const structureValidation = this.validateECRFStructure(parsedData);
        errors.push(...structureValidation.errors);
        warnings.push(...structureValidation.warnings);
      } else if (parsedData.fileType === "csv") {
        const structureValidation = this.validateCSVStructure(parsedData);
        errors.push(...structureValidation.errors);
        warnings.push(...structureValidation.warnings);
      }

      // Compute header key for all tabular files (used by feedback loop)
      if (parsedData.primarySheet) {
        headerKey = FormatAdapterService.headerKey(
          parsedData.primarySheet.headers,
        );
      }

      // Detect and map required columns
      if (
        parsedData.primarySheet &&
        !cirisWithoutEcrf &&
        !isCIRISLegacy &&
        !isC40ReportingTool &&
        !isNICCDIES
      ) {
        const columnMapping = this.detectRequiredColumns(
          parsedData.primarySheet.headers,
        );
        Object.assign(detectedColumns, columnMapping);
      }
    } catch (error) {
      errors.push(
        `Failed to parse file structure: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
      fileType: basicValidation.fileType,
      fileSize: basicValidation.fileSize,
      detectedColumns:
        Object.keys(detectedColumns).length > 0 ? detectedColumns : undefined,
      isCIRIS: isCIRIS || undefined,
      cirisWithoutEcrf: cirisWithoutEcrf || undefined,
      isCIRISLegacy: isCIRISLegacy || undefined,
      isC40ReportingTool: isC40ReportingTool || undefined,
      isBIOMATEC: isBIOMATEC || undefined,
      isNICCDIES: isNICCDIES || undefined,
      adapterType,
      isMultiCity: isMultiCity || undefined,
      headerKey,
    };
  }

  /**
   * Detect BIOMATEC format: XLSX with Spanish-named sector sheets (2.1 Energia, 2.2 Transporte, etc.)
   * BIOMATEC files use Path B with a specialized BIOMATEC AI prompt.
   */
  public static isBIOMATECFormat(parsedData: ParsedFileData): boolean {
    if (!parsedData.sheets?.length || parsedData.fileType !== "xlsx") {
      return false;
    }
    const BIOMATEC_SHEET_PREFIXES = ["2.1", "2.2", "2.3", "2.4", "2.5"];
    const normalizeSheetName = (name: string) =>
      name.toLowerCase().replace(/\s+/g, " ").trim();
    const matchCount = parsedData.sheets.filter((s) =>
      BIOMATEC_SHEET_PREFIXES.some((prefix) =>
        normalizeSheetName(s.name).startsWith(prefix),
      ),
    ).length;
    return matchCount >= 2;
  }

  /**
   * Detect CIRIS (CDP) format: XLSX/XLSM with eCRF_3 plus CIRIS helper sheets.
   * After selective parse only eCRF_3 + Report may remain — still treat as CIRIS.
   */
  public static isNICCDIESFormat(parsedData: ParsedFileData): boolean {
    if (parsedData.isNICCDIES) return true;
    if (parsedData.fileType !== "xlsx") return false;
    const names =
      parsedData.sourceSheetNames ??
      parsedData.sheets?.map((s) => s.name) ??
      [];
    if (names.length === 0) return false;
    return isNiccdiesSheetList(names);
  }

  public static isCIRISFormat(parsedData: ParsedFileData): boolean {
    if (parsedData.isCIRIS) return true;
    if (parsedData.fileType !== "xlsx") return false;
    const names =
      parsedData.sourceSheetNames ??
      parsedData.sheets?.map((s) => s.name) ??
      [];
    if (names.length === 0) return false;
    return isCirisSheetList(names);
  }

  /**
   * Returns true only when required eCRF identity columns (gpcRefNo, sector, subsector, scope)
   * map to at least 2 distinct column indices. Used to avoid treating non-eCRF files (e.g. one
   * "Sector and scope (GPC reference number)" column satisfying multiple checks) as eCRF.
   */
  public static hasDistinctRequiredECRFColumns(
    detectedColumns: Record<string, number> | undefined,
  ): boolean {
    if (!detectedColumns || Object.keys(detectedColumns).length === 0) {
      return false;
    }
    const requiredKeys = ["gpcRefNo", "sector", "subsector", "scope"] as const;
    const indices = new Set<number>();
    for (const key of requiredKeys) {
      if (key in detectedColumns && typeof detectedColumns[key] === "number") {
        indices.add(detectedColumns[key]);
      }
    }
    return indices.size >= 2;
  }

  /**
   * Validate eCRF XLSX file structure
   * @param parsedData - Parsed file data
   * @returns Object with errors and warnings arrays
   */
  private static validateECRFStructure(
    parsedData: Awaited<ReturnType<typeof FileParserService.parseFile>>,
  ): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Check if primary sheet (eCRF_3) exists
    if (!parsedData.primarySheet) {
      errors.push("File does not contain a data sheet");
      return { errors, warnings };
    }

    const sheet = parsedData.primarySheet;

    // Check if sheet has data
    if (sheet.rows.length === 0) {
      errors.push("Data sheet is empty");
    }

    // GPC ref no is required OR sector + subsector (to resolve ref from reference table)
    const gpcRefFound =
      FileParserService.detectColumn(sheet.headers, [
        "gpc_ref_no",
        "gpc_ref",
        "GPC ref. no.",
        "gpc ref",
        "gpc ref no",
        "reference number",
        "gpc reference",
      ]) !== -1;
    const sectorFound =
      FileParserService.detectColumn(sheet.headers, [
        "CRF - Sector",
        "sector",
        "crf sector",
      ]) !== -1;
    const subsectorFound =
      FileParserService.detectColumn(sheet.headers, [
        "CRF - Sub-sector",
        "subsector",
        "sub-sector",
        "crf sub-sector",
      ]) !== -1;
    const scopeFound =
      FileParserService.detectColumn(sheet.headers, ["scope"]) !== -1;

    if (!scopeFound) {
      errors.push("Required column not found: Scope (or similar: scope)");
    }
    if (!gpcRefFound && (!sectorFound || !subsectorFound)) {
      errors.push(
        "Either GPC ref. no. column or both CRF - Sector and CRF - Sub-sector columns are required",
      );
    }

    // Check for at least one gas value column
    const gasColumns = [
      {
        name: "GHGs (metric tonnes CO2e) - CO2",
        alternatives: ["co2", "ghg co2", "emission co2"],
      },
      {
        name: "GHGs (metric tonnes CO2e) - CH4",
        alternatives: ["ch4", "ghg ch4", "emission ch4"],
      },
      {
        name: "GHGs (metric tonnes CO2e) - N2O",
        alternatives: ["n2o", "ghg n2o", "emission n2o"],
      },
      {
        name: "GHGs (metric tonnes CO2e) - Total CO2e",
        alternatives: [
          "total_co2e",
          "total co2e",
          "co2e",
          "total emissions",
          "co2 equivalent",
        ],
      },
    ];

    const foundGasColumns = gasColumns.filter((column) => {
      return (
        FileParserService.detectColumn(sheet.headers, [
          column.name,
          ...column.alternatives,
        ]) !== -1
      );
    });

    if (foundGasColumns.length === 0) {
      errors.push(
        "No gas value columns found. File must contain at least one of: CO2, CH4, N2O, or Total CO2e",
      );
    }

    // Check if at least one row has gas values
    if (sheet.rows.length > 0 && foundGasColumns.length > 0) {
      let hasGasData = false;
      for (const row of sheet.rows) {
        for (const gasColumn of foundGasColumns) {
          const columnIndex = FileParserService.detectColumn(sheet.headers, [
            gasColumn.name,
            ...gasColumn.alternatives,
          ]);
          if (columnIndex !== -1) {
            const value = FileParserService.getColumnValue(
              row,
              sheet.headers,
              columnIndex,
            );
            if (
              value !== null &&
              value !== undefined &&
              value !== "" &&
              (typeof value === "number" || !isNaN(Number(value)))
            ) {
              hasGasData = true;
              break;
            }
          }
        }
        if (hasGasData) break;
      }

      if (!hasGasData) {
        warnings.push(
          "No gas emission values found in data rows. File structure appears correct but contains no emission data.",
        );
      }
    }

    return { errors, warnings };
  }

  /**
   * Validate CSV file structure
   * @param parsedData - Parsed file data
   * @returns Object with errors and warnings arrays
   */
  private static validateCSVStructure(
    parsedData: Awaited<ReturnType<typeof FileParserService.parseFile>>,
  ): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];

    // CSV validation is similar to eCRF but simpler (single sheet)
    if (!parsedData.primarySheet) {
      errors.push("CSV file is empty or invalid");
      return { errors, warnings };
    }

    const sheet = parsedData.primarySheet;

    if (sheet.rows.length === 0) {
      errors.push("CSV file contains no data rows");
    }

    // Use same column validation as eCRF
    const eCRFValidation = this.validateECRFStructure(parsedData);
    errors.push(...eCRFValidation.errors);
    warnings.push(...eCRFValidation.warnings);

    return { errors, warnings };
  }

  /**
   * Detect and map required columns
   * @param headers - Array of header strings
   * @returns Map of column names to indices
   */
  public static detectRequiredColumns(
    headers: string[],
  ): Record<string, number> {
    const mapping: Record<string, number> = {};

    const columnsToDetect = [
      {
        key: "gpcRefNo",
        terms: [
          "gpc_ref_no",
          "gpc_ref",
          "gpc ref. no.",
          "gpc ref",
          "gpc ref no",
          "reference number",
          "gpc reference",
        ],
      },
      {
        key: "sector",
        terms: [
          "crf - sector",
          "sector",
          "crf sector",
          "department",
          "inventory",
        ],
      },
      {
        key: "subsector",
        terms: [
          "crf - sub-sector",
          "subsector",
          "sub-sector",
          "crf sub-sector",
        ],
      },
      { key: "scope", terms: ["scope"] },
      {
        key: "year",
        terms: [
          "year",
          "inventory year",
          "reporting year",
          "reference year",
          "inventory_year",
          "reporting_year",
        ],
      },
      {
        key: "co2",
        terms: ["ghgs (metric tonnes co2e) - co2", "co2", "ghg co2"],
      },
      {
        key: "ch4",
        terms: ["ghgs (metric tonnes co2e) - ch4", "ch4", "ghg ch4"],
      },
      {
        key: "n2o",
        terms: ["ghgs (metric tonnes co2e) - n2o", "n2o", "ghg n2o"],
      },
      {
        key: "totalCO2e",
        // Prioritize the exact eCRF format first, then fallback to other variations
        terms: [
          "total_co2e",
          "ghgs (metric tonnes co2e) - total co2e", // Exact eCRF format - highest priority
          "ghgs (metric tonnes co2e) - total", // Alternative eCRF format
          "total co2e", // Fallback
          "co2e", // Fallback
          "total emissions", // Fallback
          "co2 equivalent", // Fallback
          // common non-eCRF column names
          "ghg emissions",
          "ghg_emissions",
          "emissions_mtco2e",
          "emissions (mt co2e)",
          "emissions (t co2e)",
        ],
      },
      {
        key: "notationKey",
        terms: ["notation key", "notation_key", "notation"],
      },
      // Activity data columns (optional)
      {
        key: "activityType",
        terms: [
          "activity_name",
          "activity name",
          "activity type",
          "activity_type",
          "fuel type",
          "fuel_type",
          // common non-eCRF column names
          "source label",
          "source_label",
          "source full",
          "source",
          "commodity_info",
          "commodity info",
          "fuel",
        ],
      },
      {
        key: "activityAmount",
        terms: [
          "activity data - amount",
          "activity_data - amount",
          "activity data-amount",
          "activity_data-amount",
          "activity amount",
          "activity_amount",
          "activity value",
          "activity_value",
          // common non-eCRF column names
          "consumption",
          "consumed",
          "consumption amount",
        ],
      },
      {
        key: "activityUnit",
        terms: [
          "activity data - unit",
          "activity_data - unit",
          "activity data-unit",
          "activity_data-unit",
          "activity unit",
          "activity_unit",
          "activity units",
          "activity_units",
          // common non-eCRF column names
          "consumption_units",
          "consumption units",
          "source units",
          "source_units",
        ],
      },
      {
        key: "methodology",
        terms: [
          "activity data - description and methodology",
          "activity data - description",
          "activity data description",
          "methodology",
          "input methodology",
          "input_methodology",
        ],
      },
      {
        key: "activityDataSource",
        terms: [
          "activity data - source",
          "activity_data - source",
          "activity data-source",
          "activity_data-source",
          "activity data source",
          "activity_data_source",
          "data source",
          "data_source",
        ],
      },
      {
        key: "activityDataQuality",
        terms: [
          "activity data quality",
          "activity_data_quality",
          "data quality",
          "data_quality",
        ],
      },
      {
        key: "emissionFactorSource",
        terms: [
          "emission factor - source",
          "emission factor source",
          "ef - source",
          "ef source",
          "ef_source",
        ],
      },
      {
        key: "emissionFactorDescription",
        terms: [
          "emission factor - description",
          "emission factor description",
          "ef - description",
          "ef description",
          "ef_description",
        ],
      },
      {
        key: "emissionFactorYear",
        terms: [
          "emission factor - year",
          "emission factor year",
          "ef - year",
          "ef year",
        ],
      },
      // Emission factor value columns (CO2, CH4, N2O, Unit, Total CO2e)
      {
        key: "emissionFactorUnit",
        terms: [
          "emission factor - unit",
          "emission factor unit",
          "ef - unit",
          "ef unit",
          "ef_unit",
        ],
      },
      {
        key: "emissionFactorCO2",
        terms: [
          "emission factor - co2",
          "emission factor co2",
          "ef - co2",
          "ef co2",
          "ef_co2",
        ],
      },
      {
        key: "emissionFactorCH4",
        terms: [
          "emission factor - ch4",
          "emission factor ch4",
          "ef - ch4",
          "ef- ch4",
          "ef ch4",
          "ef_ch4",
        ],
      },
      {
        key: "emissionFactorN2O",
        terms: [
          "emission factor - n2o",
          "emission factor n2o",
          "ef - n2o",
          "ef n2o",
          "ef_n2o",
        ],
      },
      {
        key: "emissionFactorTotalCO2e",
        terms: [
          "emission factor - total co2e",
          "emission factor total co2e",
          "ef - total co2e",
          "ef total co2e",
          "ef_total co2e",
        ],
      },
      {
        key: "emissionFactorQuality",
        terms: [
          "emission factor - data quality",
          "emission factor data quality",
          "ef - data quality",
          "ef data quality",
        ],
      },
    ];

    for (const column of columnsToDetect) {
      const index = FileParserService.detectColumn(headers, column.terms);
      if (index !== -1) {
        mapping[column.key] = index;
        console.log(
          `[FileValidator] Detected column "${column.key}" at index ${index} (header: "${headers[index]}")`,
        );
      } else {
        if (column.key === "totalCO2e" || column.key === "gpcRefNo") {
          console.log(
            `[FileValidator] Column "${column.key}" NOT FOUND. Searched terms: ${column.terms.join(", ")}`,
          );
        }
      }
    }

    // Drop EF bindings that landed on gas / total columns (legacy reverse-match)
    const gasIndexes = new Set(
      [mapping.co2, mapping.ch4, mapping.n2o, mapping.totalCO2e].filter(
        (index): index is number => index !== undefined,
      ),
    );
    for (const efKey of [
      "emissionFactorCO2",
      "emissionFactorCH4",
      "emissionFactorN2O",
      "emissionFactorTotalCO2e",
    ] as const) {
      if (mapping[efKey] !== undefined && gasIndexes.has(mapping[efKey])) {
        console.log(
          `[FileValidator] Clearing "${efKey}" — it matched gas column index ${mapping[efKey]}`,
        );
        delete mapping[efKey];
      }
    }

    return mapping;
  }
}
