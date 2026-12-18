// Types owned by the `ghgi` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/ghgi".

import type Decimal from "decimal.js";
import type {
  DataSourceWithRelations,
  GlobalAPISourceResponse,
  InventoryValueData,
  SubSectorWithRelations,
} from "@/components/GHGI/data-step/types";
import type { ScopeAttributes } from "@/models/Scope";
import type { SectorAttributes } from "@/models/Sector";
import type { SubCategoryAttributes } from "@/models/SubCategory";
import type { DataSourceI18nAttributes as DataSourceAttributes } from "@/models/DataSourceI18n";
import {
  InventoryValue,
  InventoryValueAttributes,
} from "@/models/InventoryValue";
import type { SubSectorAttributes } from "@/models/SubSector";
import type { InventoryAttributes } from "@/models/Inventory";
import type { ExtractionSummary } from "@/util/GHGI/extraction-summary";
import type { CityAttributes } from "@/models/City";
import type { GasValue, GasValueAttributes } from "@/models/GasValue";
import type {
  EmissionsFactor,
  EmissionsFactorAttributes,
} from "@/models/EmissionsFactor";
import type { ActivityValue } from "@/models/ActivityValue";
import {
  GlobalWarmingPotentialTypeEnum,
  InventoryTypeEnum,
} from "@/util/enums";
import type {
  FailedSourceResult,
  RemovedSourceResult,
} from "@/backend/DataSourceService";
import type { VersionChange } from "@/modules/records";
import type { SectorEmission } from "@/modules/shared";

export interface CountryEmissionsResponse {
  emissions: number;
  yearUsed: number;
  dataSource: string;
  countryCode: string;
  inventoryYear: number;
}

export type FullInventoryValue = InventoryValue & {
  activityValues: (ActivityValue & {
    gasValues: (GasValue & { emissionsFactor?: EmissionsFactor })[];
  })[];
  dataSource: DataSourceAttributes;
};

export type InventoryDownloadResponse = InventoryAttributes & {
  inventoryValues: (InventoryValueAttributes & {
    dataSource?: DataSourceAttributes;
    gasValues: (GasValueAttributes & {
      emissionsFactor: EmissionsFactorAttributes;
    })[];
  })[];
  city: CityAttributes & {
    populationYear: number;
    population: number;
  };
};

export type InventoryResponse = InventoryAttributes & {
  city: CityAttributes & {
    populationYear: number;
    population: number;
    project: {
      projectId: string;
      name: string;
      organizationId: string;
    };
  };
  inventoryValues: FullInventoryValue[];
  gwp?: {
    version: GlobalWarmingPotentialTypeEnum;
    ch4: number | null;
    n2o: number | null;
  } | null;
};

export interface InventoryPopulationsResponse {
  cityId: string;
  population: number;
  year: number;
  countryPopulation: number;
  countryPopulationYear: number;
  regionPopulation: number;
  regionPopulationYear: number;
}

export interface SectorProgress {
  sector: SectorAttributes;
  total: number;
  thirdParty: number;
  uploaded: number;
  reasonNE: number;
  reasonNO: number;
  subSectors: SubSectorWithRelations[];
}

export interface InventoryProgressResponse {
  inventory: InventoryResponse;
  totalProgress: {
    total: number;
    thirdParty: number;
    uploaded: number;
    reasonNE: number;
    reasonNO: number;
  };
  sectorProgress: SectorProgress[];
}

export type DataSource = DataSourceAttributes & {
  scopes: ScopeAttributes[];
  subSector?: SubSectorAttributes;
  subCategory?: SubCategoryAttributes;
  inventoryValues?: InventoryValueAttributes[];
};
export type DataSourceResponse = {
  source: DataSourceWithRelations;
  data: GlobalAPISourceResponse;
};

export interface GetDataSourcesResult {
  data: DataSourceResponse[];
  removedSources: RemovedSourceResult[];
  failedSources: FailedSourceResult[];
}

export type InventoryValueResponse = InventoryValueAttributes & {
  dataSource: DataSourceAttributes;
  gasValues: GasValueAttributes & {
    emissionsFactor: EmissionsFactorAttributes;
  };
};

export interface ConnectDataSourceQuery {
  inventoryId: string;
  dataSourceIds: string[];
}

export type {
  DataSourcePreviewItem,
  DataSourcePreviewResult,
  ConnectAllDataSourcesError,
} from "@/backend/DataSourceConnectService";

export interface ConnectDataSourceResponse {
  successful: string[];
  failed: string[];
  invalid: string[];
}

export interface InventoryValueUpdateQuery {
  subCategoryId: string;
  inventoryId: string;
  data: InventoryValueData;
}

export interface InventoryValueInSubSectorScopeUpdateQuery {
  subSectorId: string;
  inventoryId: string;
  data: InventoryValueData;
}

export interface InventoryValueInSubSectorDeleteQuery {
  subSectorId: string;
  inventoryId: string;
}

export interface InventoryDeleteQuery {
  inventoryId: string;
}

export interface InventoryUpdateQuery {
  inventoryId: string;
  data:
    | { isPublic: boolean }
    | {
        inventoryName: string;
        year: number;
        inventoryType: InventoryTypeEnum;
        globalWarmingPotentialType: GlobalWarmingPotentialTypeEnum;
      };
}

export type EmissionsFactorWithDataSources = EmissionsFactorAttributes & {
  dataSources: DataSourceAttributes[];
};
export type EmissionsFactorResponse = EmissionsFactorWithDataSources[];

export type InventoryWithCity = InventoryAttributes & { city: CityAttributes };

export interface RequiredScopesResponse {
  requiredScopes: string[];
}

export interface TopEmission {
  scopeName: string;
  co2eq: bigint;
  sectorName: string;
  subsectorName: string;
  /** null when co2eq is a removal - % of emissions isn't meaningful there, see CC-749 */
  percentage: number | null;
}

export interface ResultsResponse {
  totalEmissions: {
    bySector: SectorEmission[];
    /** net (emissions + removals) */
    total: bigint;
    grossTotal?: bigint;
    removalsTotal?: bigint;
  };
  topEmissions: { bySubSector: TopEmission[] };
}

export interface ProjectionData {
  [year: string]: {
    [sector: string]: number;
  };
}

export interface EmissionsForecastData {
  growthRates: ProjectionData;
  forecast: ProjectionData;
  cluster: {
    id: number;
    description: {
      [lng: string]: string;
    };
  };
}

export interface SubsectorTotals {
  totalActivityValueByUnit: {
    [activityUnit: string]: bigint | string;
  };
  totalActivityEmissions: bigint | string;
}

export interface GroupedActivity {
  activityValue: string | Decimal; // Using string for "N/A"
  activityUnits: string;
  totalActivityEmissions: string | Decimal; // Using string  for "N/A"
  totalEmissionsPercentage: number;
}

export interface ActivityBreakdown {
  [subSector: string]:
    | {
        [activity: string]: GroupedActivity;
      }
    | SubsectorTotals;
}

export type BreakdownByActivity = Record<
  string,
  Record<string, Record<string, GroupedActivity>> & { totals: SubsectorTotals }
>;

export interface ActivityDataByScope {
  activityTitle: string;
  scopes: { [key: string]: Decimal };
  totalEmissions: Decimal;
  /** null when totalEmissions is a removal - % of emissions isn't meaningful there, see CC-749 */
  percentage: number | null;
  datasource_id: string;
  datasource_name: string;
  /** FILE_IMPORT_SOURCE_TYPE for sources created from an imported file's data source column */
  datasource_source_type: string | null;
  activities?: ActivityValue[];
  /** GPC refs of subsector values not split by scope; shown as IE in scope columns (CC-1311). */
  unsplitReferences?: string[];
}

/** A stored value left out of BASIC/BASIC+ totals: percentage is always null */
export interface OmittedActivityData extends ActivityDataByScope {
  gpcReferenceNumber: string | null;
}

export type SectorBreakdownResponse = BreakdownByActivity & {
  byActivity: BreakdownByActivity;
  byScope: ActivityDataByScope[];
  /** sum of non-negative (emissions-only) totalEmissions across byScope - % denominator */
  grossTotalEmissions: Decimal;
  /** values shown apart from byScope; never part of a total or percentage */
  omittedFromTotal: OmittedActivityData[];
};

export type InventoryValueWithActivityValues = InventoryValue & {
  activityValues: ActivityValue[];
};

export type InventoryWithInventoryValuesAndActivityValues =
  InventoryResponse & {
    inventoryValues: InventoryValueWithActivityValues[];
  };

export type CityResponse = {
  cityId: string;
  name: string;
  country: string;
  countryLocode: string;
  region?: string;
  regionLocode?: string;
  locode: string;
  inventories: InventoryResponse[];
};

export type ProjectWithCities = {
  projectId: string;
  name: string;
  organizationId: string;
  description?: string;
  cityCountLimit?: number;
  cities: CityResponse[];
};

export type ProjectWithCitiesResponse = ProjectWithCities[];

export interface FormulaInputValuesResponse {
  gas: string;
  parameterCode: string;
  parameterName: string;
  methodologyName: string;
  gpcRefno: string;
  formulaInputValue: string;
  formulaInputUnit: string;
  formulaName: string;
  region: string;
}

export interface GHGInventorySummary {
  inventory: InventoryResponse;
  totalEmissions: {
    bySector: SectorEmission[];
    total: bigint;
  };
  topEmissions: { bySubSector: TopEmission[] };
  year: number;
}

export interface ImportedFileResponse {
  id: string;
  userId: string;
  cityId: string;
  inventoryId: string;
  fileName: string;
  fileType: "xlsx" | "csv" | "pdf";
  fileSize: number;
  originalFileName: string;
  importStatus: string;
  created: string;
  lastUpdated: string;
}

export interface ColumnInfo {
  columnName: string;
  interpretedAs: string | null;
  status: "detected" | "manual";
  exampleValue: string | null;
}

export interface RequiredMappingOption {
  key: string;
  label: string;
}

/** One row from AI extraction (Path C PDF). */
export interface ExtractedRowDisplay {
  page?: number | null;
  scope?: string | null;
  printedValue?: string | null;
  unit?: string | null;
  notationKey?: string | null;
  uncertainty?: string | null;
  year: number | null;
  sector: string | null;
  subsector: string | null;
  category: string | null;
  totalCO2e: number | null;
  co2?: number | null;
  ch4?: number | null;
  n2o?: number | null;
  gpcRefNo?: string | null;
  source?: string | null;
}

export interface ValidationResults {
  totalColumnsDetected: number;
  columns: ColumnInfo[];
  requiredMappings?: RequiredMappingOption[];
  errors: string[];
  warnings: string[];
  /** PDF (Path C): AI-extracted rows for validation/mapping steps */
  extractedRows?: ExtractedRowDisplay[];
}

export interface ImportSummary {
  sourceFile: string;
  formatDetected: string;
  rowsFound: number;
  fieldsMapped: number;
  /** Tonnes CO2e the file reports (NICCDIES Summary-Overall total). */
  totalCO2e?: number | null;
  /**
   * Rows in the file that will not be imported because CO2, CH4, N2O, and
   * total CO2e are empty and there is no notation key.
   */
  rowsSkippedEmptyEmissions?: number;
}

export interface FieldMapping {
  sourceColumn: string;
  mappedField: string;
  sampleValue?: string | null;
}

/** Why an uploaded row is skipped on import, or imported without counting. */
export type ImportRowIssue =
  | "missing-gpc-reference"
  | "gpc-reference-unresolved"
  | "gpc-reference-unknown"
  | "unknown-notation-key"
  | "no-value-or-notation-key"
  | "invalid-row"
  | "outside-inventory-type"
  | "omitted-from-total"
  | "reported-apart-from-total"
  | "direction-unconfirmed"
  | "excluded-reference-unconfirmed"
  | "reference-conflict"
  | "skipped-in-review"
  | "gpc-parent-superseded"
  | "gpc-parent-gap"
  | "subsector-not-split-by-scope"
  | "gpc-subsector-total-at-risk"
  | "gpc-subsector-scope-combined"
  | "merge-total-inclusion-mixed"
  | "gpc-subsector-pending-review";

export interface ImportRowOutcome {
  /** Row number in the uploaded file, or the extracted row number for PDF/AI imports. */
  rowNumber: number;
  gpcRefNo: string | null;
  /** Sector / subsector text when no GPC reference could be resolved. */
  sourceLabel: string | null;
  /** Notation key as written in the file, for unknown-notation-key rows. */
  notationKey: string | null;
  status: "skipped" | "not-counted" | "pending" | "imported";
  issue: ImportRowIssue;
  /** Tonnes CO2e left out of the total, for omitted-from-total and reported-apart rows. */
  tonnes?: number | null;
  /** Subsector total replaced by its child rows (CC-1311). */
  parentSuperseded?: ParentSupersededDetail;
}

/** A subsector-level value dropped because its child rows came in the same import. */
export interface ParentSupersededDetail {
  parentValue: number | null;
  childrenSum: number | null;
  childrenCount: number;
  gap: number | null;
}

export interface ReviewData {
  importSummary: ImportSummary;
  fieldMappings: FieldMapping[];
  mappingPreview?: unknown;
}

export interface ImportStatusResponse {
  id: string;
  importStatus: string;
  /** NICCDIES Path A uses a source→GPC mapping table instead of column mapping. */
  isNICCDIES?: boolean;
  niccdiesMappings?: Array<{
    rowKey: string;
    mappingId: string | null;
    sourceLabel: string;
    value: number;
    gpcRef: string | null;
    gpcScope: number | null;
    year?: number | null;
    flow: "emission" | "removal";
  }>;
  niccdiesGpcChoices?: Array<{ gpcRef: string; gpcScope: number }>;
  currentStep: 1 | 2 | 3 | 4;
  fileInfo: {
    fileName: string;
    originalFileName: string;
    fileType: "xlsx" | "csv" | "pdf";
    fileSize: number;
  };
  validationResults: ValidationResults | null;
  columnMappings: ValidationResults | null;
  reviewData: ReviewData | null;
  /** Year inferred from file data (eCRF); used to check match with inventory target year. */
  inferredYearFromFile?: number;
  /** GPC references in the file the inventory type does not require (e.g. Scope 3 in GPC BASIC). */
  rowsOutsideInventoryType?: string[];
  /**
   * City master data for CIRIS review compare (CC-1406). File values stay on
   * mappingConfiguration.cityContext; city data wins for the live inventory.
   */
  cityMasterData?: {
    areaKm2?: number | null;
    population?: number | null;
    populationYear?: number | null;
  };
  /**
   * Full mapping payload from the imported file (Path B/C).
   * Includes `extractionProgress` while AI chunk work is in flight.
   */
  mappingConfiguration?: {
    extractionProgress?: { current: number; total?: number };
    rows?: ExtractedRowDisplay[];
    /** Extraction evidence and, for earlier imports, reconciliation notes. */
    extractionSummary?: ExtractionSummary;
    [key: string]: unknown;
  } | null;
  rowCount: number;
  processedRowCount: number;
  errorLog: string | null;
  created: string;
  lastUpdated: string;
  completedAt: string | null;
}

export type VersionHistoryEntry = {
  version: VersionChange;
  activities?: VersionChange[];
  subCategory?: SubCategoryAttributes;
  dataSource?: {
    datasourceName?: string;
    datasetName?: Record<string, string>;
  };
  previousDataSource?: {
    datasourceName?: string;
    datasetName?: Record<string, string>;
  };
  mostRecentAssociatedVersion?: VersionChange;
};
