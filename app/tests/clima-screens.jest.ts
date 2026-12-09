import { describe, expect, it } from "@jest/globals";

import en from "@/i18n/locales/en/chat.json";
import {
  hasOwnAssistant,
  CLIMA_SCREENS,
  readScreenPreview,
  readScreenPreviews,
  routeScreen,
  screenPath,
} from "@/util/clima-screens";

describe("screen preview contract", () => {
  it("reads the preview_screen tool result shape", () => {
    expect(
      readScreenPreview({
        name: "preview_screen",
        kind: "screen_preview",
        screen: "inventory",
        title: " Los Angeles 2023 ",
        city_id: "city-la",
        inventory_id: "inv-2023",
      }),
    ).toEqual({
      screen: "inventory",
      title: "Los Angeles 2023",
      cityId: "city-la",
      inventoryId: "inv-2023",
    });
  });

  it("rejects unknown screens, missing titles and other result kinds", () => {
    const base = { kind: "screen_preview", title: "x" };
    expect(readScreenPreview({ ...base, screen: "admin" })).toBeNull();
    expect(
      readScreenPreview({ ...base, screen: "inventory", title: " " }),
    ).toBeNull();
    expect(readScreenPreview({ screen: "inventory", title: "x" })).toBeNull();
    expect(readScreenPreview({ ...base, screen: "toString" })).toBeNull();
  });

  it("reads the done-event and history arrays, skipping invalid items", () => {
    expect(
      readScreenPreviews([
        { kind: "screen_preview", screen: "cities", title: "Cities" },
        { kind: "screen_preview", screen: "nope", title: "Bad" },
        "text",
      ]),
    ).toEqual([{ screen: "cities", title: "Cities" }]);
    expect(readScreenPreviews(undefined)).toEqual([]);
  });

  it("builds paths only when the screen's IDs are present", () => {
    expect(screenPath("en", "inventory", "c", "i")).toBe("/en/cities/c/GHGI/i");
    expect(screenPath("de", "meed_finance", "c", "i")).toBe(
      "/de/cities/c/MEED/i/finance",
    );
    expect(screenPath("en", "new_concept_note", "c")).toBe(
      "/en/cities/c/concept-notes?new=1",
    );
    expect(screenPath("en", "settings_team")).toBe("/en/settings?tab=team");
    expect(screenPath("en", "inventory", "c")).toBeNull();
    expect(screenPath("en", "city_dashboard")).toBeNull();
  });

  it("names the current route with the same keys", () => {
    expect(routeScreen("/en/cities/c/GHGI/i/data/review")).toEqual({
      screen: "inventory_review",
      cityId: "c",
      inventoryId: "i",
    });
    expect(routeScreen("/en/cities/c/MEED/i/results")).toEqual({
      screen: "meed_results",
      cityId: "c",
      inventoryId: "i",
    });
    expect(routeScreen("/en/cities/c/concept-notes")).toEqual({
      screen: "concept_notes",
      cityId: "c",
    });
    expect(routeScreen("/en/settings")).toEqual({ screen: "settings" });
    // Unregistered routes keep their IDs but never claim a registered key.
    expect(routeScreen("/en/cities/c/GHGI/i/data/1")).toEqual({
      screen: "cities/city/GHGI/inventory/data/1",
      cityId: "c",
      inventoryId: "i",
    });
    expect(routeScreen("/en/cities/onboarding/setup").screen).toBe(
      "cities/onboarding/setup",
    );
  });

  it("labels every screen in the chat namespace", () => {
    const labels = en as Record<string, string>;
    expect(
      CLIMA_SCREENS.filter((screen) => !labels[`screen-${screen}`]),
    ).toEqual([]);
  });
});

it("hands over to screens with their own assistant", () => {
  expect(hasOwnAssistant("/en/cities/c/concept-notes/run-1")).toBe(true);
  expect(
    hasOwnAssistant("/en/cities/c/GHGI/i/draft/stationary-energy/review"),
  ).toBe(true);
  expect(hasOwnAssistant("/en/cities/c/concept-notes")).toBe(false);
  expect(hasOwnAssistant("/en/cities/c/GHGI/i")).toBe(false);
});
