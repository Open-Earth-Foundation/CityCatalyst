/** @jest-environment jsdom */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ScreenPreview } from "@/util/clima-screens";

const push = jest.fn<(href: string) => void>();
type Query = { data?: unknown; isLoading: boolean; isError?: boolean };
const queries: {
  cities: Query;
  results: Query;
  access: { currentData?: { hasAccess: boolean }; isError?: boolean };
  cityYears: Query;
  inventory: Query;
} = {
  cities: { isLoading: false },
  results: { isLoading: false },
  access: {},
  cityYears: { isLoading: false },
  inventory: { isLoading: false },
};
const skipped: Record<string, boolean> = {};
const createThread = jest.fn((_body: { title: string }) => ({
  unwrap: async () => ({ threadId: "thread-1" }),
}));
const startRun = jest.fn((_body: Record<string, unknown>) => ({
  unwrap: async () => ({ run_id: "run-1" }),
}));

jest.unstable_mockModule("next/navigation", () => ({
  useRouter: () => ({ push }),
}));
jest.unstable_mockModule("@/services/api", () => ({
  api: {
    useGetCityModuleAccessQuery: () => queries.access,
    useGetCitiesAndYearsQuery: () => queries.cities,
    useGetCityQuery: () => ({ data: { projectId: "project-1" } }),
    useCreateChatThreadMutation: () => [createThread],
    useStartConceptNoteRunMutation: () => [startRun],
    useGetUserInfoQuery: () => ({ data: { numberFormat: undefined } }),
    useGetResultsQuery: () => queries.results,
    useGetInventoryQuery: (_id: string, options: { skip: boolean }) => {
      skipped.inventory = options.skip;
      return options.skip ? { isLoading: false } : queries.inventory;
    },
    useGetCityYearsQuery: (_id: string, options: { skip: boolean }) => {
      skipped.cityYears = options.skip;
      return options.skip ? { isLoading: false } : queries.cityYears;
    },
  },
}));

let ScreenPreviewCard: typeof import("@/components/ChatBot/screen-preview-card").ScreenPreviewCard;
let root: Root;
let container: HTMLDivElement;
const originalClone = globalThis.structuredClone;
const t = ((key: string, options?: Record<string, unknown>) =>
  options?.city ? `${key}:${options.city}` : key) as never;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.structuredClone = (value) =>
    value === undefined ? value : JSON.parse(JSON.stringify(value));
  ({ ScreenPreviewCard } =
    await import("@/components/ChatBot/screen-preview-card"));
});
afterAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  globalThis.structuredClone = originalClone;
});
beforeEach(() => {
  push.mockReset();
  queries.access = { currentData: { hasAccess: true } };
  queries.cities = {
    isLoading: false,
    data: [
      {
        city: { cityId: "la", name: "Los Angeles" },
        years: [{ year: 2023, inventoryId: "la-2023" }],
      },
    ],
  };
  queries.results = {
    isLoading: false,
    data: {
      totalEmissions: {
        total: "25000000000",
        bySector: [
          {
            sectorName: "Stationary Energy",
            co2eq: "15000000000",
            percentage: 60,
          },
          {
            sectorName: "Transportation",
            co2eq: "10000000000",
            percentage: 40,
          },
        ],
      },
      topEmissions: { bySubSector: [] },
    },
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function render(
  preview: ScreenPreview,
  onNavigate = jest.fn(),
  links: { id?: string; scope?: string; label: string; href: string }[] = [],
) {
  await act(async () => {
    root.render(
      <ChakraProvider value={defaultSystem}>
        <ScreenPreviewCard
          preview={preview}
          links={links}
          lng="en"
          t={t}
          onNavigate={onNavigate}
        />
      </ChakraProvider>,
    );
  });
  return onNavigate;
}

function button(): HTMLButtonElement {
  const found = container.querySelector("button");
  if (!found) throw new Error("no button");
  return found;
}

it("previews the inventory's real totals and opens it", async () => {
  const onNavigate = await render({
    screen: "inventory",
    title: "Los Angeles 2023",
    cityId: "la",
    inventoryId: "la-2023",
  });

  const numbers = container.querySelector(
    '[data-testid="screen-preview-numbers"]',
  );
  expect(container.textContent).toContain("Los Angeles · 2023");
  expect(numbers?.textContent).toContain("Stationary Energy");
  expect(numbers?.textContent).toContain("60%");
  expect(numbers?.textContent).toMatch(/25/);

  await act(async () => button().click());
  expect(push).toHaveBeenCalledWith("/en/cities/la/GHGI/la-2023");
  expect(onNavigate).toHaveBeenCalled();
});

it("creates a new concept note and opens its workspace directly", async () => {
  const onNavigate = await render({
    screen: "new_concept_note",
    title: "New note",
    cityId: "la",
  });

  expect(container.textContent).toContain(
    "screen-preview-new-concept-note:Los Angeles",
  );
  await act(async () => button().click());
  expect(startRun).toHaveBeenCalledWith(
    expect.objectContaining({
      cityId: "la",
      initialUploads: [],
      projectId: "project-1",
      threadId: "thread-1",
    }),
  );
  expect(push).toHaveBeenCalledWith("/en/cities/la/concept-notes/run-1");
  expect(onNavigate).toHaveBeenCalledWith("/en/cities/la/concept-notes/run-1");
});

it("checks a city outside direct memberships with the city-years read", async () => {
  queries.cityYears = {
    isLoading: false,
    data: {
      city: { cityId: "proj", name: "Project City" },
      years: [{ year: 2022, inventoryId: "proj-2022" }],
    },
  };
  await render({ screen: "inventory_data", title: "Data", cityId: "proj" });

  expect(skipped.cityYears).toBe(false);
  await act(async () => button().click());
  expect(push).toHaveBeenCalledWith("/en/cities/proj/GHGI/proj-2022/data");
});

it("offers no open action for a city the user cannot reach", async () => {
  queries.cityYears = { isLoading: false, isError: true };
  await render({ screen: "city_dashboard", title: "x", cityId: "nope" });

  expect(container.querySelector("button")).toBeNull();
  expect(container.textContent).toContain("screen-preview-unknown_city");
});

it("withholds the open action for a disabled city module", async () => {
  queries.access = { currentData: { hasAccess: false } };
  await render({
    screen: "meed_finance",
    title: "MEED Finance",
    cityId: "la",
    inventoryId: "la-2023",
  });
  expect(container.textContent).toContain("screen-preview-module_unavailable");
  expect(container.querySelector("button")).toBeNull();
});
it("navigates directly to the real reports tab with a canonical destination title", async () => {
  await render({
    screen: "inventory_results",
    title: "Custom model label",
    cityId: "la",
    inventoryId: "la-2023",
  });
  expect(container.textContent).toContain("screen-inventory_results");
  await act(async () => button().click());
  expect(push).toHaveBeenCalledWith("/en/cities/la/GHGI/la-2023?tab=results");
});

it("names a visible link once and opens it from the whole row", async () => {
  await render(
    { screen: "visible_link", title: "Concept Note Builder", linkId: "l1" },
    jest.fn(),
    [
      {
        id: "l1",
        scope: "Concept Note Builder",
        label: "Launch",
        href: "/en/cities/la/concept-notes",
      },
    ],
  );
  expect(container.textContent?.split("Concept Note Builder")).toHaveLength(2);
  expect(container.textContent).toContain("screen-visible_link");
  await act(async () => button().click());
  expect(push).toHaveBeenCalledWith("/en/cities/la/concept-notes");
});
