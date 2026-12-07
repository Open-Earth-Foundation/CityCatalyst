import type Decimal from "decimal.js";
import type { GeoJSON } from "geojson";
import type { z } from "zod";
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
import type { GHGICountryEmissionsEntry } from "@/util/GHGI/types";
import type { ExtractionSummary } from "@/util/GHGI/extraction-summary";
import type {
  conceptNoteCustomTemplateRequest,
  conceptNoteFunderCreateRequest,
} from "@/util/concept-note-funder";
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
  OrganizationPlanType,
} from "@/util/enums";
import type {
  FailedSourceResult,
  RemovedSourceResult,
} from "@/backend/DataSourceService";
import type { ProjectAttributes } from "@/models/Project";
import type { OrganizationAttributes } from "@/models/Organization";
import type { VersionAttributes } from "@/models/Version";
import type { ImportedInventoryFileAttributes } from "@/models/ImportedInventoryFile";
import type { UserFileAttributes } from "@/models/UserFile";
import type { BoundingBox } from "@/util/geojson";
import type { EditProposal } from "@/util/concept-note-edit-types";

export interface CityAndYearsResponse {
  city: CityAttributes;
  years: CityYearData[];
}

export interface CityYearData {
  year: number;
  inventoryId: string;
  lastUpdate: Date;
}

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

export interface UserInfoResponse {
  userId: string;
  name: string;
  defaultInventoryId: string | null;
  defaultCityId: string | null;
  role: Roles;
  title?: string;
  email?: string;
  preferredLanguage?: string;
  numberFormat?: string;
  twoFactorEnabled?: boolean;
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

export interface OCCityAttributes {
  actor_id: string;
  name: string;
  is_part_of: string;
  root_path_geo: { actor_id: string; name: string; type: string }[];
  area: number;
}

export interface OCPopulationEntry {
  year: number;
  population: number;
  datasource: { name: string };
}

/**
 * Full response shape from OpenClimate's actor endpoint (used by
 * getOCCityData), which includes population history and — for countries —
 * emissions data keyed by source ID. OCCityAttributes covers just the
 * subset used by city search results.
 */
export interface OCCityDataResponse extends OCCityAttributes {
  population: OCPopulationEntry[];
  emissions: Record<string, { data: GHGICountryEmissionsEntry[] }>;
}

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name: string;
      image: string;
      role: string;
    };
  }
}

export interface fileContentValues {
  fileName: string;
  size: number;
  fileType: string;
}

export interface UserFileResponse {
  id: string;
  userId: UserFileAttributes["userId"];
  cityId: string;
  fileReference: string;
  url: string;
  sector: string;
  subsectors: string[];
  scopes: string[];
  fileName: string;
  status: string;
  gpcRefNo: string;
  file: fileContentValues;
  lastUpdated: Date;
}

export interface UserInviteResponse {
  id: string;
  userId: string;
  locode: string;
  status: string;
  created: string;
  lastUpdated: string;
}

export enum Roles {
  User = "user",
  Admin = "admin",
}

export interface GetUserCityInvitesResponseUserData {
  userId: string;
  role: Roles;
  email: string;
  name: string;
}

export enum InviteStatus {
  PENDING = "pending",
  ACCEPTED = "accepted",
  CANCELED = "canceled",
  EXPIRED = "expired",
}

export enum OrganizationRole {
  COLLABORATOR = "collaborator",
  ADMIN = "admin",
  ORG_ADMIN = "org_admin",
}

export interface GetUserCityInvitesResponse {
  id: string;
  email: string;
  user?: GetUserCityInvitesResponseUserData;
  cityId: string;
  userId: string;
  status: InviteStatus;
  cityInvites: Required<CityAttributes>;
}

export interface AcceptInviteResponse {
  success: boolean;
  error?: string;
  cities?: Array<{
    cityId: string;
    name: string | null;
    countryLocode: string | null;
  }>;
}

export interface AcceptInviteRequest {
  email: string;
  token: string;
}

export interface UsersInvitesRequest {
  projectId: string;
  cityIds: string[];
  invites: { email: string; role: "admin" | "collaborator" }[];
}

export interface UsersInvitesResponse {
  success: boolean;
  /** email -> invitation URL (returned so admins can copy if email delivery fails) */
  inviteUrls: Record<string, string>;
  /** emails of invitees whose invitation email could not be sent */
  emailFailures?: string[];
}

export interface OrganizationInviteResponse {
  success: boolean;
  inviteUrls: Record<string, string>;
}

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

export interface SectorEmission {
  sectorName: string;
  /** net (emissions + removals) */
  co2eq: bigint;
  grossCo2eq?: bigint;
  removalsCo2eq?: bigint;
  percentage: number;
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

export interface YearOverYearResultResponse {
  totalEmissions: {
    sumOfEmissions: bigint;
    totalEmissionsBySector: SectorEmission[];
  };
  topEmissionsBySubSector: {
    inventoryId: string;
    co2eq: bigint;
    percentage: number | null;
    scopeName: string;
    sectorName: string;
    subsectorName: string;
  };
}

export interface YearOverYearResultsResponse {
  [inventoryId: string]: YearOverYearResultResponse;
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

export type OrganizationResponse = {
  contactEmail: string;
  created: string;
  last_updated: string;
  name: string;
  organizationId: string;
  planType: OrganizationPlanType;
  trialEndsAt?: string | null;
  themeId?: string;
  theme?: {
    themeId: string;
    themeKey: string;
  };
  logoUrl?: string;
  preferredLanguage?: string;
  active: boolean;
  projects: {
    projectId: string;
    name: string;
    cityCountLimit: number;
    cities: {
      cityId: string;
      name: string;
    }[];
  }[];
};

export type ProjectResponse = {
  cityCountLimit: number;
  created: string;
  description: string;
  last_updated: string;
  name: string;
  organizationId: string;
  projectId: string;
};

export type ListOrganizationsResponse = {
  contactEmail: string;
  created: string;
  last_updated: string;
  name: string;
  organizationId: string;
  organizationInvite: {
    status: InviteStatus;
    email: string;
    role: OrganizationRole;
  }[];
  active: boolean;
  projects: {
    projectId: string;
    name: string;
    cityCountLimit: number;
  }[];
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

export type ProjectUserResponse = {
  email: string;
  name?: string | null;
  role: OrganizationRole;
  status: InviteStatus;
  cityId?: string;
  twoFactorEnabled?: boolean;
};

export type UserAccessResponse = {
  isOrgOwner: boolean;
  isProjectAdmin: boolean;
  isCollaborator: boolean;
  organizationId: string;
};
export enum ACTION_TYPES {
  Mitigation = "mitigation",
  Adaptation = "adaptation",
}

export type CityWithProjectDataResponse = CityAttributes & {
  project?: ProjectAttributes & { organization: OrganizationAttributes };
};

export type ThemeResponse = {
  themeId: string;
  themeKey: string;
};

export enum LANGUAGES {
  en = "en",
  es = "es",
  pt = "pt",
  de = "de",
  fr = "fr",
}

export type OrganizationWithThemeResponse = {
  contactEmail: string;
  created: string;
  last_updated: string;
  active: boolean;
  name: string;
  organizationId: string;
  themeId?: string;
  logoUrl?: string;
  theme: {
    themeId: string;
    themeKey: string;
  };
};

export interface UpdateUserPayload {
  userId?: string;
  name?: string;
  email?: string;
  title?: string;
  preferredLanguage?: string;
  numberFormat?: string;
}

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
export enum HighImpactActionRankingStatus {
  TO_DO = "TO_DO",
  PENDING = "PENDING",
  SUCCESS = "SUCCESS",
  FAILURE = "FAILURE",
  EXCLUDED = "EXCLUDED",
}

export interface HiapJob {
  cityId: string;
  cityName: string;
  inventoryId: string;
  year: number;
  taskId: string;
  actionType: string;
  status: string;
  createdAt: string;
}

export interface CoBenefits {
  air_quality: number;
  water_quality: number;
  habitat: number;
  cost_of_living: number;
  housing: number;
  mobility: number;
  stakeholder_engagement: number;
}

export interface GHGReductionPotential {
  stationary_energy: string | null;
  transportation: string | null;
  waste: string | null;
  ippu: string | null;
  afolu: string | null;
}

export interface AdaptationEffectivenessPerHazard {
  floods: string | null;
  storms: string | null;
  diseases: string | null;
  droughts: string | null;
  heatwaves: string | null;
  wildfires: string | null;
  landslides: string | null;
  "sea-level-rise": string | null;
}

export interface BaseAction {
  id: string;
  hiaRankingId: string;
  lang: string;
  type: ACTION_TYPES;
  name: string;
  hazards: string[];
  sectors: string[];
  subsectors: string[];
  primaryPurposes: string[];
  description: string;
  dependencies: string[];
  cobenefits: CoBenefits;
  adaptationEffectivenessPerHazard: AdaptationEffectivenessPerHazard;
  equityAndInclusionConsiderations: string | null;
  costInvestmentNeeded: string;
  timelineForImplementation: string;
  keyPerformanceIndicators: string[];
  powersAndMandates: string[];
  biome: string | null;
  isSelected: boolean;
  actionId: string;
  rank: number;
  explanation: { explanations?: Record<string, string> };
  created: Date;
  last_updated: Date;
}

export interface MitigationAction extends BaseAction {
  type: ACTION_TYPES.Mitigation;
  GHGReductionPotential: GHGReductionPotential;
  adaptationEffectiveness: null;
}

export interface AdaptationAction extends BaseAction {
  type: ACTION_TYPES.Adaptation;
  GHGReductionPotential: null;
  adaptationEffectiveness: string;
}

export type HIAction = MitigationAction | AdaptationAction;

export type HIAPResponse = {
  id: string;
  locode: string;
  inventoryId: string;
  lang: string;
  jobId: string;
  status: HighImpactActionRankingStatus;
  created: Date;
  last_updated: Date;
  rankedActions: HIAction[];
  unrankedActions?: HIAction[]; // Transformed actions from Global API
};

export interface LangMap {
  [langCode: string]: string;
}

export interface Client {
  clientId: string;
  redirectUri: string;
  name: LangMap;
  description: LangMap;
}

export type CityLocationResponse = {
  locode: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
};

// Permission system types
export enum UserRole {
  ORG_ADMIN = "ORG_ADMIN",
  PROJECT_ADMIN = "PROJECT_ADMIN",
  COLLABORATOR = "COLLABORATOR",
  PUBLIC_READER = "PUBLIC_READER",
  NO_ACCESS = "NO_ACCESS",
}

export type UserRoleType = keyof typeof UserRole;

export interface PermissionCheckResponse {
  hasAccess: boolean;
  userRole: UserRole;
  organizationId: string | null;
  context: {
    organizationId?: string;
    projectId?: string;
    cityId?: string;
    inventoryId?: string;
  };
}

export interface HIAPSummary {
  mitigation: {
    id: string;
    rankedActions: HIAction[];
    unrankedActions: HIAction[];
  };
  adaptation: {
    id: string;
    rankedActions: HIAction[];
    unrankedActions: HIAction[];
  };
  inventoryId: string;
}

export interface CCRARiskAssessment {
  hazard: string;
  keyimpact: string;
  risk_score: number;
  original_risk_score?: number;
  hazard_score: number;
  exposure_score: number;
  vulnerability_score: number;
  original_vulnerability_score?: number;
}

export interface CCRASummary {
  topRisks: CCRARiskAssessment[];
  inventoryId: string;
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

export interface CityDashboardResponse {
  city: CityAttributes & {
    project?: {
      projectId: string;
      name: string;
      organizationId: string;
      organization?: {
        organizationId: string;
        name: string;
        logoUrl: string | null;
        active: boolean;
        theme?: {
          themeKey: string | null;
        };
      };
    };
  };
  inventories: InventoryAttributes[];
  population: {
    cityId: string;
    year: number;
    population: number;
  } | null;
  organization: OrganizationWithThemeResponse | null;
  widgets: {
    ghgi: GHGInventorySummary | null;
    hiap: HIAPSummary | null;
    ccra: CCRASummary | null;
  };
}

export interface Authz {
  lastUsed: string | null;
  created: string;
  client: {
    clientId: string;
    redirectUri: string;
    name: LangMap;
    description: LangMap;
  };
}

export interface RiskAssessment {
  hazard: string;
  keyimpact: string;
  risk_score: number;
  original_risk_score?: number;
  hazard_score: number;
  exposure_score: number;
  vulnerability_score: number;
  original_vulnerability_score?: number;
  risk_lower_limit?: number;
  risk_upper_limit?: number;
  normalised_risk_score?: number;
}

export interface Indicator {
  hazard: string;
  keyimpact: string;
  category: string;
  indicator_name?: string;
  value?: number;
}

export interface CCRATopRisksData {
  riskAssessment: RiskAssessment[];
  indicators?: Indicator[];
  cityName?: string;
  region?: string;
}

export interface RiskAssessmentAdaptaBrazil {
  timeframe: number;
  sector_id: number;
  sector_name: string;
  risk_id: number;
  risk_name: string;
  risk_component_id: number;
  risk_component_name: string;
  risk_value_numeric: number;
  risk_value_string: string;
  risk_component_value_numeric: number;
  risk_component_value_string: string;
  null_type: string;
  value_status: string;
  spatial_support_level: string;
}

export interface IndicatorAdaptaBrazil {
  timeframe: number;
  sector_id: number;
  sector_name: string;
  risk_id: number;
  risk_name: string;
  risk_component_id: number;
  risk_component_name: string;
  risk_value_numeric: number;
  risk_value_string: string;
  risk_component_value_numeric: number;
  risk_component_value_string: string;
  null_type: string;
  value_status: string;
  spatial_support_level: string;
  impact_chain_id_1: number;
  impact_chain_name_1: string;
  impact_chain_id_2: number;
  impact_chain_name_2: string;
  impact_chain_id_3: number;
  impact_chain_name_3: string;
  base_indicator_id: number;
  base_indicator_name: string;
  base_indicator_level: number;
  impact_chain_1_value_numeric: number;
  impact_chain_1_value_string: string;
  impact_chain_2_value_numeric: number;
  impact_chain_2_value_string: string;
  impact_chain_3_value_numeric: number;
  impact_chain_3_value_string: string;
  base_indicator_value_numeric: number;
  base_indicator_value_string: string;
}

export interface CCRATopRisksDataAdaptaBrazil {
  riskAssessment: RiskAssessmentAdaptaBrazil[];
  indicators?: IndicatorAdaptaBrazil[];
  cityName?: string;
  region?: string;
}

export interface ImportedFileResponse {
  id: string;
  userId: ImportedInventoryFileAttributes["userId"];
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

/** Where a row's scope comes from. */
export type ScopeOrigin =
  "document" | "reference" | "activity-type" | "not-applicable" | "none";

export interface ImportScopeNoteRow {
  rowNumber: number;
  page: number | null;
  /** Row text as in the document: category, else activityType. */
  text: string | null;
  sector: string | null;
  subsector: string | null;
  /** tCO2e; null for a notation-key row. */
  value: number | null;
  gpcRefNo: string;
  scope: string | null;
  scopeOrigin: ScopeOrigin;
  /** Stated scope text when it differs from `scope`. */
  originalScope: string | null;
}

export interface ImportRowPreview {
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  /** Counts of skipped rows by reason, for the review summary line. */
  skippedByIssue: Partial<Record<ImportRowIssue, number>>;
  /** Tonnes CO2e of imported rows left out of BASIC and BASIC+ totals. */
  omittedFromTotalTonnes: number;
  /** Only rows that are skipped, held, or will not count toward completion. */
  rows: ImportRowOutcome[];
  /** Rows with no user decision yet. Approval is rejected while above zero. */
  pendingRows: number;
  /** Every row held for a decision, decided or not. */
  reviewRows: ImportRowReview[];
  /** Rows whose scope cannot be explained: unknown reference, or no matching scope. */
  scopeWarnings?: ImportScopeNoteRow[];
  /**
   * Imported rows whose scope was deduced, not read from the document.
   * Not shown in the UI.
   */
  inferredScopeRows?: ImportScopeNoteRow[];
}

/** A row the import cannot complete without a user decision. */
export interface ImportRowReview {
  /** Key of the row in `mappingConfiguration.overrides`. */
  rowIndex: number;
  issue: ImportRowIssue;
  /** Tonnes CO2e; null on a notation key row. */
  value: number | null;
  notationKey: string | null;
  suggestedRefNo: string;
  chosenRefNo: string;
  sector: string | null;
  subsector: string | null;
  category: string | null;
  activityType: string | null;
  /** Where the row's scope comes from. */
  scopeOrigin: ScopeOrigin;
  /** Scope stated on the row. */
  scope: string | null;
  /** Taxonomy scope of the reference, when the row states another one. */
  expectedScope: number | null;
  quote: string | null;
  /**
   * Found in the extracted text, or null when too short to check. Says nothing
   * about what the quote means.
   */
  quoteFound: boolean | null;
  page: number | null;
  source: string | null;
  decision:
    "keep" | "reclassify" | "correct-scope" | "skip" | "omit" | "unsure" | null;
  /** Row text naming several scopes, for gpc-subsector-scope-combined; null when only pipeline flags raised it. */
  scopeText?: string | null;
  /** External pipeline `total_inclusion` of an asked row, for gpc-subsector-scope-combined. */
  totalInclusion?: string | null;
  finalScope?: string | null;
  decisionToken?: string;
  finalCatalogueScope?: number | null;
  referenceOptions: string[];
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
   * Full mapping payload from the imported file (Path B/C).
   * Includes `extractionProgress` while AI chunk work is in flight.
   */
  mappingConfiguration?: {
    extractionProgress?: { current: number; total?: number };
    /** Totals and dropped-row counts from PDF extraction; drives the review warning. */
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

export type VersionChange = VersionAttributes & {
  /** Null once the author's account has been deleted. */
  author: { name: string; userId: string } | null;
  previousVersion: VersionAttributes | null;
};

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

export type VersionHistoryResponse = VersionHistoryEntry[];

// Personal Access Token types
export interface PersonalAccessToken {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  created: string;
}

export interface PersonalAccessTokenCreateResponse {
  id: string;
  token: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  expiresAt: string | null;
  created: string;
}

export interface WebhookSubscriptionResponse {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  secretPrefix: string;
  events: string[];
  enabled: boolean;
  consecutiveFailures: number;
  disabledAt: string | null;
  createdBy: string | null;
  created: string | null;
  lastUpdated: string | null;
}

export interface WebhookSubscriptionSecretResponse extends WebhookSubscriptionResponse {
  secret: string;
}

export interface CreateWebhookSubscriptionRequest {
  name: string;
  url: string;
  events: string[];
}

export interface UpdateWebhookSubscriptionRequest {
  name?: string;
  url?: string;
  events?: string[];
  enabled?: boolean;
}

export type UserOrganizationsResponse = {
  organizationId: string;
  name: string;
  role: OrganizationRole;
}[];

export interface ProjectBoundary {
  city: {
    id: string;
    name: string;
    locode: string;
    latestInventoryId: string;
  };
  boundingBox: BoundingBox;
  data: GeoJSON;
}

export interface ConceptNoteRun {
  run_id: string;
  thread_id: string | null;
  name: string;
  city_id: string;
  project_id: string | null;
  funder_id: string | null;
  selected_funding_opportunity_id: string | null;
  status: string;
  workflow_step: string;
  progress_summary: Record<string, unknown>;
  manual_population?: { population: number; year: number } | null;
  uploads?: Array<{
    upload_id: string;
    run_id: string;
    status: ConceptNoteUploadStatus;
    filename: string;
    source_label?: string | null;
    source_role?: ConceptNoteSourceRole;
    source_format: "pdf" | "markdown";
    page_count?: number | null;
    error_code?: string | null;
    received_at: string;
    completed_at?: string | null;
  }>;
  created_at: string;
  updated_at: string;
}

export interface ConceptNoteRunListResponse {
  runs: ConceptNoteRun[];
}

export interface ConceptNoteChatThread {
  thread_id: string;
  title: string | null;
  created_at: string;
  last_message_at: string | null;
  message_count: number;
  preview: string | null;
}

export interface ConceptNoteChatThreadListResponse {
  active_thread_id: string | null;
  threads: ConceptNoteChatThread[];
}

export interface ConceptNoteTemplateChapter {
  chapter_ref: string;
  title: string;
  description?: string | null;
  required?: boolean | null;
  required_fields?: string[] | null;
}

export interface ConceptNoteApplicationContext {
  run_id: string;
  city_id: string;
  funder: {
    id: string;
    name: string;
  } | null;
  opportunity: {
    id: string;
    name: string;
  } | null;
  template: {
    id: string;
    name: string;
    output_format: string | null;
    chapter_schema: ConceptNoteTemplateChapter[];
    required_fields: string[];
  } | null;
  /** Set only when the note uses its own template instead of a funder's. */
  template_source?: ConceptNoteFundingAddedFrom | null;
  included_sources: {
    city: boolean;
    project: boolean;
    ghgi: boolean;
    ccra: boolean;
    hiap: boolean;
  };
}

export interface ConceptNoteFundingOpportunity {
  id: string;
  name: string;
  applicant_type: string | null;
  category: string | null;
  sector: string | null;
  region_scope: string | null;
  finance_route: string | null;
  instrument_type: string | null;
  min_award: string | null;
  max_award: string | null;
  currency: string | null;
  status: string | null;
  summary: string | null;
  hazards: string[];
  interventions: string[];
  known_gaps: string[];
  /** Set for programmes a user added from a document or by hand. */
  added_from?: ConceptNoteFundingAddedFrom | null;
  template: ConceptNoteApplicationContext["template"];
}

export interface ConceptNoteFundingAddedFrom {
  kind: "document" | "manual";
  filename: string | null;
}

/** Reviewed funder, programme and template; see `conceptNoteFunderCreateRequest`. */
export type ConceptNoteFunderCreateRequest = z.infer<
  typeof conceptNoteFunderCreateRequest
>;
/** Reviewable `funders` columns. */
export type ConceptNoteFunderFields = ConceptNoteFunderCreateRequest["funder"];
/** Reviewable `funding_opportunities` columns. */
export type ConceptNoteProgrammeFields =
  ConceptNoteFunderCreateRequest["opportunity"];
/** Reviewable `funder_templates` columns; `required_fields` is derived. */
export type ConceptNoteTemplateFields =
  ConceptNoteFunderCreateRequest["template"];

/** A note's own template; see `conceptNoteCustomTemplateRequest`. */
export type ConceptNoteCustomTemplateRequest = z.infer<
  typeof conceptNoteCustomTemplateRequest
>;

/** Values extracted from a funder document, awaiting review. */
export interface ConceptNoteFunderImportDraft extends Omit<
  ConceptNoteFunderCreateRequest,
  "import_id"
> {
  /** Field paths the document did not state, e.g. `funder.region`. */
  missing: string[];
}

export interface ConceptNoteFunderImport {
  import_id: string;
  upload_id: string;
  filename: string;
  /** A funder import fills every section; a template import only `template`. */
  kind: "funder" | "template";
  status: "processing" | "ready" | "failed";
  /** While processing: whether the upload is still converting to text. */
  stage?: "converting" | "reading" | null;
  error_code: string | null;
  draft: ConceptNoteFunderImportDraft | null;
}

export interface ConceptNoteFunderImportResponse {
  funder_import: ConceptNoteFunderImport | null;
}

export interface ConceptNoteFunderCreateResponse {
  funder_id: string;
  funding_opportunity_id: string;
}

export interface ConceptNoteFunder {
  id: string;
  name: string;
  funder_type: string | null;
  country: string | null;
  region: string | null;
  profile: Record<string, unknown>;
  opportunities: ConceptNoteFundingOpportunity[];
}

export interface ConceptNoteFundingSelection {
  funder_id: string | null;
  selected_funding_opportunity_id: string | null;
  expected_funder_id: string | null;
  expected_funding_opportunity_id: string | null;
  /** The note's own template; replaces the funder and programme. */
  custom_template: ConceptNoteCustomTemplateRequest | null;
  expected_custom_template_id: string | null;
  acknowledge_draft_review: boolean;
}

export type ConceptNoteDraftRunStatus =
  "not_started" | "running" | "failed" | "complete";

export type ConceptNoteDraftChapterStatus =
  "empty" | "draft" | "needs_review" | "ready";

export type ConceptNoteGapSeverity = "critical" | "noncritical";
export type ConceptNoteGapState =
  "open" | "processing" | "resolved" | "dismissed" | "caveat";
export type ConceptNoteGapResolutionAction =
  | "answer"
  | "correction"
  | "not_a_gap"
  | "defer_as_caveat"
  | "evidence_update"
  | "partial_answer";

export interface ConceptNoteGapSuggestion {
  value: string;
  source_refs: string[];
}

export interface ConceptNoteGapResolution {
  resolution_id: string;
  action: ConceptNoteGapResolutionAction;
  answer: string | null;
  actor_user_id: string;
  source_refs: string[];
  created_at: string;
}

export interface ConceptNoteGap {
  gap_id: string;
  field_key: string;
  question: string;
  why_asking: string;
  severity: ConceptNoteGapSeverity;
  state: ConceptNoteGapState;
  suggestions: ConceptNoteGapSuggestion[];
  source_refs: string[];
  version: number;
  resolution: ConceptNoteGapResolution | null;
  /** Answers saved from the gap form for this open version, not in the draft yet. */
  answered_so_far?: string | null;
  created_at: string;
  updated_at: string;
}

export type ConceptNoteChapterValidationStatus =
  "ready" | "needs_review" | "incomplete";

export type ConceptNoteChapterValidationCheckStatus =
  "pass" | "warning" | "fail";

export type ConceptNoteChapterValidationFindingPhase =
  "completeness" | "consistency" | "evidence";

export type ConceptNoteChapterValidationFindingSeverity =
  "warning" | "blocking";

export interface ConceptNoteChapterValidationCheck {
  key: string;
  label?: string | null;
  status: ConceptNoteChapterValidationCheckStatus;
  message?: string | null;
}

export interface ConceptNoteChapterValidationEvidence {
  selected_source_label: string;
  source_location: string | null;
  claim_ref: string | null;
  quote_or_summary: string | null;
}

export interface ConceptNoteChapterValidationFinding {
  phase: ConceptNoteChapterValidationFindingPhase;
  category: string;
  severity: ConceptNoteChapterValidationFindingSeverity;
  message: string;
  suggested_action: string;
  involved_chapter_ids: string[];
  excerpts?: string[];
  evidence: ConceptNoteChapterValidationEvidence[];
}

export interface ConceptNoteChapterValidation {
  status: ConceptNoteChapterValidationStatus;
  is_stale: boolean;
  validated_revision_number: number | null;
  validated_at: string | null;
  checks: ConceptNoteChapterValidationCheck[];
  findings: ConceptNoteChapterValidationFinding[];
}

export interface ConceptNoteChapterValidationResponse extends ConceptNoteChapterValidation {
  chapter_id: string;
}

export interface ValidateConceptNoteChapterRequest {
  chapterId: string;
  runId: string;
}

export interface ConceptNoteDraftChapter {
  description?: string;
  chapter_id: string;
  template_section_id: string | null;
  title: string;
  position: number;
  status: ConceptNoteDraftChapterStatus;
  required: boolean;
  user_locked: boolean;
  body_markdown: string | null;
  gaps: ConceptNoteGap[];
  open_gap_count: number;
  caveat_count: number;
  revision_number: number | null;
  confirmed_body_markdown: string | null;
  confirmed_revision_number: number | null;
  validation?: ConceptNoteChapterValidation | null;
}

export interface ConceptNoteDraftState {
  run_id: string;
  status: ConceptNoteDraftRunStatus;
  completed_chapters: number;
  total_chapters: number;
  current_chapter_id: string | null;
  error_code: string | null;
  overview_pending?: boolean;
  chapters: ConceptNoteDraftChapter[];
}

/** Read-only view of a note for a collaborator with access to its city. */
export interface ConceptNotePreview {
  run_id: string;
  name: string;
  city_id: string;
  draft: ConceptNoteDraftState;
  proposals: EditProposal[];
}

export interface ConfirmConceptNoteChapterRequest {
  runId: string;
  chapterId: string;
  expectedRevision: number;
  idempotencyKey: string;
}

export interface InitialConceptNoteUpload {
  upload_id: string;
  filename: string;
  sha256: string;
  accepted?: boolean;
}

export interface StartConceptNoteRunRequest {
  initialUploads?: InitialConceptNoteUpload[];
  cityId: string;
  idempotencyKey: string;
  name: string;
  projectId?: string | null;
  funderId?: string | null;
  selectedFundingOpportunityId?: string | null;
  threadId?: string | null;
}

export type ConceptNoteUploadStatus =
  "queued" | "processing" | "ready" | "failed";
export type ConceptNoteSourceRole = "reference" | "climate_action_plan";

export interface ConceptNoteUploadResponse {
  uploadId: string;
  runId?: string;
  status: ConceptNoteUploadStatus;
  pageCount?: number | null;
  errorCode?: string;
  stage?: string;
  canRetry?: boolean;
  retryKind?: string | null;
  filename?: string;
  sourceLabel?: string | null;
  sourceRole?: ConceptNoteSourceRole;
  receivedAt?: string;
  completedAt?: string | null;
}

export interface ConceptNoteUploadRequest {
  cityId: string;
  formData: FormData;
  runId: string;
}

export interface ConceptNoteUploadStatusRequest {
  runId: string;
  uploadId: string;
}

export interface ConceptNoteWorkspaceSnapshot {
  edits?: EditProposal[];
  sequence: number;
  run?: ConceptNoteRun;
  draft?: ConceptNoteDraftState;
  upload?: ConceptNoteUploadResponse;
}

export interface ConceptNoteContextBundleRetryResponse {
  run_id: string;
  status: "queued";
}

export interface ConceptNoteContextBundleRefreshResponse {
  run_id: string;
  status: "queued" | "current" | "building";
}
