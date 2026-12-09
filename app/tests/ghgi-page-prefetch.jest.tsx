/** @jest-environment jsdom */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ChakraProvider } from "@chakra-ui/react";
import { defaultSerializeQueryArgs } from "@reduxjs/toolkit/query";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";

import { appTheme } from "@/lib/theme/recipes/app-theme";

const cityId = "5eed0000-0000-4000-8000-000000000004";
const inventoryId = "5eed0000-0000-4000-8000-000000202400";
const subsectorId = "abe4c7b0-242d-3ed2-a146-48885d6fb38d";

type QueryCall = { endpoint: string; args: unknown; skip: boolean };
const queryCalls: QueryCall[] = [];
const translationCalls: { lng: string; ns: unknown; options: unknown }[] = [];

// Records what each query hook was asked for and reports it still loading, as
// on a cold page load.
function recordingQuery(endpoint: string) {
  return (args: unknown, options?: { skip?: boolean }) => {
    queryCalls.push({ endpoint, args, skip: !!options?.skip });
    return { data: undefined, isLoading: !options?.skip, error: undefined };
  };
}

// The RTK Query cache key of each non-skipped request: equal keys share one
// cache entry and one request.
function requestedKeys(): string[] {
  return queryCalls
    .filter((call) => !call.skip)
    .map(({ endpoint, args }) =>
      defaultSerializeQueryArgs({
        endpointName: endpoint,
        queryArgs: args,
        endpointDefinition: {} as never,
      }),
    );
}

function keyOf(endpoint: string, args: unknown): string {
  return defaultSerializeQueryArgs({
    endpointName: endpoint,
    queryArgs: args,
    endpointDefinition: {} as never,
  });
}

const api = {
  useGetInventoryQuery: recordingQuery("getInventory"),
  useGetInventoryProgressQuery: recordingQuery("getInventoryProgress"),
  useGetCityQuery: recordingQuery("getCity"),
  useGetActivityValuesQuery: recordingQuery("getActivityValues"),
  useSetUserInfoMutation: () => [jest.fn()],
};

jest.unstable_mockModule("@/services/api", () => ({
  api,
  useGetCityYearsQuery: recordingQuery("getCityYears"),
  useGetOrganizationForInventoryQuery: recordingQuery(
    "getOrganizationForInventory",
  ),
  useGetUserPermissionsQuery: recordingQuery("getUserPermissions"),
  useGetInventoryValuesBySubsectorQuery: recordingQuery(
    "getInventoryValuesBySubsector",
  ),
  useGetCitiesAndYearsQuery: recordingQuery("getCitiesAndYears"),
}));

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: (lng: string, ns: unknown, options: unknown) => {
    translationCalls.push({ lng, ns, options });
    return { t: (key: string) => key, ready: false };
  },
}));

jest.unstable_mockModule("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => `/en/cities/${cityId}/GHGI/${inventoryId}/`,
  useParams: () => ({ lng: "en", cityId, inventory: inventoryId }),
}));

// Stands in for the "data" namespace not having loaded yet: the page content
// stays suspended, so only what the page itself subscribes to goes out.
jest.unstable_mockModule(
  "@/components/GHGI/inventory-pages/data-page-boundary",
  () => ({ DataPageBoundary: () => null }),
);
jest.unstable_mockModule("@/components/Tabs/Activity/activity-tab", () => ({
  default: () => null,
}));
jest.unstable_mockModule("react-i18next/TransWithoutContext", () => ({
  Trans: () => null,
}));
jest.unstable_mockModule(
  "@/hooks/organization-context-provider/use-organizational-context",
  () => ({ useOrganizationContext: () => ({ organization: null }) }),
);

const { useGhgiInventoryHomePrefetch } =
  await import("@/hooks/use-page-prefetch");
const { default: SubSectorPage } =
  await import("@/components/GHGI/inventory-pages/sub-sector-page");
const { TabHeader } = await import("@/components/GHGIHomePage/TabHeader");

let root: Root;
let container: HTMLDivElement;

async function render(node: React.ReactNode) {
  await act(async () =>
    root.render(
      <ChakraProvider value={appTheme}>
        <Suspense fallback={null}>{node}</Suspense>
      </ChakraProvider>,
    ),
  );
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
  queryCalls.length = 0;
  translationCalls.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
});

describe("GHGI inventory home prefetch", () => {
  function Harness() {
    useGhgiInventoryHomePrefetch({ lng: "en", cityId, inventoryId });
    return null;
  }

  it("requests exactly the keys HomePage asks for once the inventory has loaded", async () => {
    await render(<Harness />);

    // The arguments as GHGIHomePage/HomePage, useInventoryOrganization and
    // useUserPermissions build them from the loaded inventory.
    expect(requestedKeys().sort()).toEqual(
      [
        keyOf("getInventoryProgress", inventoryId),
        keyOf("getOrganizationForInventory", inventoryId),
        keyOf("getCity", cityId),
        keyOf("getCityYears", cityId),
        keyOf("getUserPermissions", {
          organizationId: undefined,
          projectId: undefined,
          cityId,
          inventoryId: undefined,
        }),
      ].sort(),
    );
  });

  it("loads the dashboard and data namespaces without suspending", async () => {
    await render(<Harness />);
    expect(translationCalls).toContainEqual({
      lng: "en",
      ns: "dashboard",
      options: { useSuspense: false },
    });
    expect(translationCalls).toContainEqual({
      lng: "en",
      ns: "data",
      options: { useSuspense: false },
    });
  });

  it("sends nothing without URL ids", async () => {
    function Empty() {
      useGhgiInventoryHomePrefetch({ lng: "en" });
      return null;
    }
    await render(<Empty />);
    expect(requestedKeys()).toEqual([]);
  });
});

describe("sub-sector page", () => {
  it("starts progress and the sub-sector values for the URL ids while its content is suspended", async () => {
    await render(
      <SubSectorPage
        params={Promise.resolve({
          lng: "en",
          step: "1",
          inventory: inventoryId,
          subsector: subsectorId,
        })}
      />,
    );

    expect(requestedKeys().sort()).toEqual(
      [
        keyOf("getInventory", inventoryId),
        keyOf("getInventoryProgress", inventoryId),
        keyOf("getActivityValues", {
          inventoryId,
          subSectorId: subsectorId,
        }),
        keyOf("getInventoryValuesBySubsector", {
          inventoryId,
          subSectorId: subsectorId,
        }),
      ].sort(),
    );
  });
});

describe("TabHeader", () => {
  it("does not ask for the user's cities outside the public page", async () => {
    await render(<TabHeader t={((key: string) => key) as never} title="x" />);
    expect(queryCalls).toContainEqual({
      endpoint: "getCitiesAndYears",
      args: undefined,
      skip: true,
    });
  });

  it("still asks for them for the public year selector", async () => {
    await render(
      <TabHeader t={((key: string) => key) as never} title="x" isPublic />,
    );
    expect(queryCalls).toContainEqual({
      endpoint: "getCitiesAndYears",
      args: undefined,
      skip: false,
    });
  });
});
