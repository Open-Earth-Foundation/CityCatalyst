/** @jest-environment jsdom */
import { beforeEach, describe, expect, it } from "@jest/globals";

import {
  accessibleCities,
  buildScreenContext,
  captureVisibleScreen,
  resolveScreenTarget,
  type AccessibleCity,
} from "@/components/ChatBot/screen-context";
import { CLIMA_SCREENS } from "@/util/clima-screens";

const cities: AccessibleCity[] = [
  {
    cityId: "la",
    name: "Los Angeles",
    inventories: [{ inventoryId: "la-2023", year: 2023 }],
  },
  {
    cityId: "krosno",
    name: "Krosno",
    inventories: [
      { inventoryId: "kr-2022", year: 2022 },
      { inventoryId: "kr-2023", year: 2023 },
    ],
  },
];

function resolve(preview: Parameters<typeof resolveScreenTarget>[0]) {
  return resolveScreenTarget(preview, { lng: "en", cities, links: [] });
}

describe("captureVisibleScreen", () => {
  beforeEach(() => {
    document.title = "Los Angeles · CityCatalyst";
    document.body.innerHTML = `
      <main>
        <h1>Los Angeles inventory</h1>
        <p>Total emissions 12.4 MtCO2e</p>
        <a href="/en/cities/la/GHGI/la-2023/data">Add data</a>
        <a href="https://example.com/x">External</a>
        <div style="display:none"><a href="/en/hidden">Hidden link</a>secret</div>
        <script>var leaked = 1;</script>
      </main>
      <section data-clima-chat><p>Clima said hello</p>
        <a href="/en/settings">Chat link</a></section>`;
  });

  it("reads visible text, headings and internal links outside the chat", () => {
    const captured = captureVisibleScreen();

    expect(captured.title).toBe("Los Angeles · CityCatalyst");
    expect(captured.headings).toEqual(["Los Angeles inventory"]);
    expect(captured.visibleText).toContain("Total emissions 12.4 MtCO2e");
    expect(captured.visibleText).not.toMatch(/Clima said|secret|leaked/);
    expect(captured.links).toEqual([
      {
        id: expect.any(String),
        label: "Add data",
        href: "/en/cities/la/GHGI/la-2023/data",
      },
    ]);
  });

  it("sends labels, keys and IDs but never URLs or query strings", () => {
    const context = buildScreenContext({
      pathname: "/en/cities/la/GHGI/la-2023",
      captured: captureVisibleScreen(),
      cities,
    });

    expect(context).toMatchObject({
      screen: "inventory",
      path: "/en/cities/la/GHGI/la-2023",
      city_id: "la",
      inventory_id: "la-2023",
      visible_links: [{ label: "Add data" }],
      available_screens: CLIMA_SCREENS,
    });
    expect(context.accessible_cities[1]).toEqual({
      city_id: "krosno",
      name: "Krosno",
      inventories: [
        { inventory_id: "kr-2022", year: 2022 },
        { inventory_id: "kr-2023", year: 2023 },
      ],
    });
    expect(JSON.stringify(context)).not.toContain("href");
  });

  it("caps the prompt's city list but not the cities previews check", () => {
    const many = accessibleCities(
      Array.from({ length: 70 }, (_, index) => ({
        city: { cityId: `c${index}`, name: `City ${index}` },
        years: [],
      })),
    );
    const context = buildScreenContext({
      pathname: "/en/cities",
      captured: captureVisibleScreen(),
      cities: many,
    });

    expect(many).toHaveLength(70);
    expect(context.accessible_cities).toHaveLength(50);
    expect(
      resolveScreenTarget(
        { screen: "city_dashboard", title: "x", cityId: "c69" },
        { lng: "en", cities: many, links: [] },
      ),
    ).toMatchObject({ ok: true, href: "/en/cities/c69/dashboard" });
  });
});

describe("resolveScreenTarget", () => {
  it("opens a known inventory with its city and year", () => {
    expect(
      resolve({
        screen: "inventory",
        title: "LA",
        cityId: "la",
        inventoryId: "la-2023",
      }),
    ).toMatchObject({
      ok: true,
      href: "/en/cities/la/GHGI/la-2023",
      year: 2023,
      city: { name: "Los Angeles" },
    });
  });

  it("infers the inventory only when the city has exactly one", () => {
    expect(
      resolve({ screen: "inventory", title: "LA", cityId: "la" }),
    ).toMatchObject({ ok: true, inventoryId: "la-2023" });
    expect(
      resolve({ screen: "inventory", title: "Krosno", cityId: "krosno" }),
    ).toEqual({ ok: false, reason: "ambiguous_inventory" });
  });

  it("finds the city of an inventory-only preview", () => {
    expect(
      resolve({ screen: "inventory_data", title: "x", inventoryId: "kr-2022" }),
    ).toMatchObject({ ok: true, href: "/en/cities/krosno/GHGI/kr-2022/data" });
  });

  it("rejects cities and inventories the user cannot reach", () => {
    expect(
      resolve({ screen: "city_dashboard", title: "x", cityId: "other" }),
    ).toEqual({ ok: false, reason: "unknown_city" });
    expect(
      resolve({
        screen: "inventory",
        title: "x",
        cityId: "la",
        inventoryId: "kr-2022",
      }),
    ).toEqual({ ok: false, reason: "unknown_inventory" });
  });

  it("starts a new concept note for the named city", () => {
    expect(
      resolve({ screen: "new_concept_note", title: "x", cityId: "la" }),
    ).toMatchObject({ ok: true, href: "/en/cities/la/concept-notes?new=1" });
  });

  it("resolves visible links only from the links captured on screen", () => {
    const links = [
      { label: "Add data", href: "/en/cities/la/GHGI/la-2023/data" },
    ];
    expect(
      resolveScreenTarget(
        { screen: "visible_link", title: "Add data" },
        { lng: "en", cities, links },
      ),
    ).toMatchObject({ ok: true, href: "/en/cities/la/GHGI/la-2023/data" });
    expect(
      resolveScreenTarget(
        { screen: "visible_link", title: "/en/admin" },
        { lng: "en", cities, links },
      ),
    ).toEqual({ ok: false, reason: "unknown_link" });
  });
});

it("distinguishes identically labelled links by their turn IDs and module names", () => {
  document.body.innerHTML = `<a href="/inventories" data-clima-link-scope="GHG Inventories">Launch</a>
    <a href="/notes" data-clima-link-scope="Concept Note Builder">Launch</a>`;
  const captured = captureVisibleScreen();
  const context = buildScreenContext({
    pathname: "/en/cities",
    cities: [],
    captured,
  });
  const [inventory, notes] = context.visible_links;
  expect(notes.scope).toBe("Concept Note Builder");
  expect(notes.id).not.toEqual(inventory.id);
  const target = { screen: "visible_link" as const, title: "Launch" };
  const params = { lng: "en", cities, links: captured.links };
  expect(
    resolveScreenTarget({ ...target, linkId: notes.id }, params),
  ).toMatchObject({ ok: true, href: "/notes" });
  expect(resolveScreenTarget(target, params)).toEqual({
    ok: false,
    reason: "unknown_link",
  });
  expect(resolveScreenTarget({ ...target, linkId: "stale" }, params).ok).toBe(
    false,
  );
});

it("advertises only the modules enabled for the user's cities", () => {
  const captured = captureVisibleScreen();
  const context = buildScreenContext({
    pathname: "/en/cities/la",
    captured,
    cities: [{ ...cities[0], modules: ["GHGI", "CONCEPT_NOTE_BUILDER"] }],
  });
  expect(context.available_screens).toContain("inventory_results");
  expect(context.available_screens).toContain("new_concept_note");
  expect(context.available_screens).not.toContain("meed_finance");
  expect(context.accessible_cities[0].available_modules).toEqual([
    "GHGI",
    "CONCEPT_NOTE_BUILDER",
  ]);
});
