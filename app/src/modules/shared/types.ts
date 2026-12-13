// Types owned by the `shared` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/shared".

import type { UserFileAttributes } from "@/models/UserFile";

export interface CityYearData {
  year: number;
  inventoryId: string;
  lastUpdate: Date;
}

export interface OCCityAttributes {
  actor_id: string;
  name: string;
  is_part_of: string;
  root_path_geo: { actor_id: string; name: string; type: string }[];
  area: number;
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

export enum Roles {
  User = "user",
  Admin = "admin",
}

export interface SectorEmission {
  sectorName: string;
  /** net (emissions + removals) */
  co2eq: bigint;
  grossCo2eq?: bigint;
  removalsCo2eq?: bigint;
  percentage: number;
}
export enum ACTION_TYPES {
  Mitigation = "mitigation",
  Adaptation = "adaptation",
}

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
export enum HighImpactActionRankingStatus {
  TO_DO = "TO_DO",
  PENDING = "PENDING",
  SUCCESS = "SUCCESS",
  FAILURE = "FAILURE",
  EXCLUDED = "EXCLUDED",
}

// Permission system types
export enum UserRole {
  ORG_ADMIN = "ORG_ADMIN",
  PROJECT_ADMIN = "PROJECT_ADMIN",
  COLLABORATOR = "COLLABORATOR",
  PUBLIC_READER = "PUBLIC_READER",
  NO_ACCESS = "NO_ACCESS",
}

export type UserRoleType = keyof typeof UserRole;
