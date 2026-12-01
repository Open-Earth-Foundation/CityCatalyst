// Types owned by the `tenancy` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/tenancy".

import type { GeoJSON } from "geojson";
import type { CityAttributes } from "@/models/City";
import { OrganizationPlanType } from "@/util/enums";
import type { ProjectAttributes } from "@/models/Project";
import type { OrganizationAttributes } from "@/models/Organization";
import type { BoundingBox } from "@/util/geojson";
import type { CityYearData, Roles, SectorEmission } from "@/modules/shared";

export interface CityAndYearsResponse {
  city: CityAttributes;
  years: CityYearData[];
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

export interface UserInviteResponse {
  id: string;
  userId: string;
  locode: string;
  status: string;
  created: string;
  lastUpdated: string;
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

export type CityWithProjectDataResponse = CityAttributes & {
  project?: ProjectAttributes & { organization: OrganizationAttributes };
};

export type ThemeResponse = {
  themeId: string;
  themeKey: string;
};

export interface UpdateUserPayload {
  userId?: string;
  name?: string;
  email?: string;
  title?: string;
  preferredLanguage?: string;
  numberFormat?: string;
}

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
