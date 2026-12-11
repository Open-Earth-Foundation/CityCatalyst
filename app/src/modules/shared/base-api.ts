// The RTK Query base API (CC-1312): where requests go and the cache tag names.
// Each package adds its endpoints with baseApi.injectEndpoints(); for now they
// are all still in src/services/api.ts.
import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from "@reduxjs/toolkit/query/react";
import { withTrailingSlash } from "@/util/trailing-slash";

const rawBaseQuery = fetchBaseQuery({
  baseUrl: "/api/v1/",
  credentials: "include",
});

// Every endpoint goes out on its canonical, slash-terminated path so that
// Next.js does not answer with a 308 redirect before the real response.
const canonicalPathBaseQuery: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = (args, queryApi, extraOptions) =>
  rawBaseQuery(
    typeof args === "string"
      ? withTrailingSlash(args)
      : { ...args, url: withTrailingSlash(args.url) },
    queryApi,
    extraOptions,
  );

export const baseApi = createApi({
  reducerPath: "api",
  tagTypes: [
    "UserInfo",
    "UserPermissions",
    "InventoryProgress",
    "UserInventories",
    "SubSectorValue",
    "InventoryValue",
    "ActivityValue",
    "UserData",
    "FileData",
    "CityData",
    "ReportResults",
    "YearlyReportResults",
    "SectorBreakdown",
    "Inventory",
    "CitiesAndInventories",
    "Inventories",
    "Invites",
    "Organizations",
    "OrganizationInvite",
    "Projects",
    "Organization",
    "Project",
    "ProjectUsers",
    "UserAccessStatus",
    "Cities",
    "Hiap",
    "HiapJobs",
    "Themes",
    "Client",
    "CityDashboard",
    "Modules",
    "GHGIDashboard",
    "HiapDashboard",
    "Authz",
    "CCRADashboard",
    "ProjectModules",
    "Modules",
    "ActionPlan",
    "VersionHistory",
    "PersonalAccessToken",
    "Webhook",
    "AdminModules",
    "Meed",
    "MeedRanking",
    "MeedPlan",
    "ConceptNoteRuns",
    "ConceptNoteChatThreads",
    "ConceptNoteUpload",
    "ConceptNoteDraft",
    "ConceptNoteEdits",
    "BulkInventoryImport",
    "ConceptNoteApplicationContext",
    "ConceptNoteFundingCatalogue",
    "ConceptNoteFunderImport",
  ],
  baseQuery: canonicalPathBaseQuery,
  endpoints: () => ({}),
});
