// Types owned by the `shell` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/shell".

import type { InventoryAttributes } from "@/models/Inventory";
import type { GHGICountryEmissionsEntry } from "@/util/GHGI/types";
import type { CityAttributes } from "@/models/City";
import type { GHGInventorySummary, VersionHistoryEntry } from "@/modules/ghgi";
import type { HIAction } from "@/modules/plan";
import type {
  OCCityAttributes,
  OrganizationWithThemeResponse,
  UserRole,
} from "@/modules/shared";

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

export type VersionHistoryResponse = VersionHistoryEntry[];
