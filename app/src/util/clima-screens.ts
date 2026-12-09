/**
 * Screen contract shared by the general Clima ("Funga") chat and Climate
 * Advisor's `preview_screen` tool.
 *
 * Tool result / history / done-event item:
 *   { kind: "screen_preview", screen: ClimaScreen, title: string,
 *     city_id?: string, inventory_id?: string, link_id?: string }
 *
 * The chat sends `screen_context.available_screens` with
 * every message so the service can prompt from the same list.
 *
 * IDs come from the authenticated context; the client still checks them
 * against all of the user's cities before linking. When a screen needs an
 * inventory and none is given, the client only infers it if the city has
 * exactly one. `visible_link` opens a link visible on screen when the turn was
 * sent: `link_id` identifies that turn’s link, and the path is resolved only on
 * the client, never taken from the model.
 */

import { Modules } from "@/util/constants";

type ScreenModule = keyof typeof Modules;

interface ScreenDefinition {
  /** Path after `/{lng}/`; `:city` and `:inventory` are filled in. */
  path: string;
  module?: ScreenModule;
  city: boolean;
  inventory: boolean;
}

const app = (path: string): ScreenDefinition => ({
  path,
  city: false,
  inventory: false,
});
const city = (path: string, module?: ScreenModule): ScreenDefinition => ({
  path: `cities/:city${path}`,
  module,
  city: true,
  inventory: false,
});
const ghgi = (path = ""): ScreenDefinition => ({
  path: `cities/:city/GHGI/:inventory${path}`,
  module: "GHGI",
  city: true,
  inventory: true,
});
const moduleScreen = (name: "HIAP" | "MEED", path = ""): ScreenDefinition => ({
  path: `cities/:city/${name}/:inventory${path}`,
  module: name,
  city: true,
  inventory: true,
});

/** Order matters: the first screen whose path matches names the current route. */
export const SCREEN_DEFINITIONS = {
  cities: app("cities"),
  settings: app("settings"),
  settings_team: app("settings?tab=team"),
  settings_projects: app("settings?tab=project"),
  settings_api_tokens: app("settings?tab=my-tokens"),
  settings_apps: app("settings?tab=my-apps"),
  city_dashboard: city("/dashboard"),
  // Opens the city's most recent inventory.
  city_inventories: city("/GHGI", "GHGI"),
  inventory: ghgi(),
  inventory_results: ghgi("?tab=results"),
  inventory_data: ghgi("/data"),
  inventory_review: ghgi("/data/review"),
  inventory_manage_sectors: ghgi("/manage-sectors"),
  inventory_settings: ghgi("/preferences"),
  inventory_cdp: ghgi("/cdp"),
  stationary_energy_draft: ghgi("/draft/stationary-energy"),
  stationary_energy_review: ghgi("/draft/stationary-energy/review"),
  action_plans: moduleScreen("HIAP"),
  meed: moduleScreen("MEED"),
  meed_preflight: moduleScreen("MEED", "/preflight"),
  meed_context: moduleScreen("MEED", "/context"),
  meed_emissions: moduleScreen("MEED", "/emissions"),
  meed_finance: moduleScreen("MEED", "/finance"),
  meed_policy: moduleScreen("MEED", "/policy"),
  meed_regulations: moduleScreen("MEED", "/regulations"),
  meed_preferences: moduleScreen("MEED", "/preferences"),
  meed_results: moduleScreen("MEED", "/results"),
  concept_notes: city("/concept-notes", "CONCEPT_NOTE_BUILDER"),
  new_concept_note: city("/concept-notes?new=1", "CONCEPT_NOTE_BUILDER"),
  visible_link: app(""),
} satisfies Record<string, ScreenDefinition>;

export type ClimaScreen = keyof typeof SCREEN_DEFINITIONS;

/**
 * Concept Note workspaces and the Stationary Energy agentic flow have their
 * own assistant, so Clima closes when it opens them and stays hidden there.
 */
export function hasOwnAssistant(pathname: string) {
  return (
    pathname.includes("/draft/stationary-energy") ||
    /(^|\/)concept-notes\/[^/]+/.test(pathname)
  );
}

export const CLIMA_SCREENS = Object.keys(SCREEN_DEFINITIONS) as ClimaScreen[];

export function screenModule(screen: ClimaScreen) {
  return SCREEN_DEFINITIONS[screen].module;
}

export function moduleNames(ids: string[]) {
  return (Object.keys(Modules) as ScreenModule[]).filter((name) =>
    ids.includes(Modules[name].id),
  );
}

export interface ScreenPreview {
  screen: ClimaScreen;
  title: string;
  cityId?: string;
  inventoryId?: string;
  linkId?: string;
}

/** Screens whose preview shows the inventory's real emission totals. */
export const INVENTORY_NUMBER_SCREENS: ReadonlySet<ClimaScreen> = new Set([
  "inventory",
  "inventory_results",
  "inventory_data",
  "inventory_cdp",
]);

/** Query flag that opens the Concept Note dashboard's new-note dialog. */
export const NEW_CONCEPT_NOTE_PARAM = "new";

export function screenRequirements(screen: ClimaScreen) {
  const { city, inventory } = SCREEN_DEFINITIONS[screen];
  return { city, inventory };
}

function isScreen(value: string): value is ClimaScreen {
  return Object.prototype.hasOwnProperty.call(SCREEN_DEFINITIONS, value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalId(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Reads one preview from a live tool result, a done event or saved history. */
export function readScreenPreview(value: unknown): ScreenPreview | null {
  if (!isRecord(value) || value.kind !== "screen_preview") return null;
  const { screen, title } = value;
  if (typeof screen !== "string" || !isScreen(screen)) return null;
  if (typeof title !== "string" || !title.trim()) return null;
  return {
    screen,
    title: title.trim(),
    cityId: optionalId(value.city_id),
    inventoryId: optionalId(value.inventory_id),
    linkId: optionalId(value.link_id),
  };
}

export function readScreenPreviews(value: unknown): ScreenPreview[] {
  return Array.isArray(value)
    ? value.flatMap((item) => readScreenPreview(item) ?? [])
    : [];
}

export function sameScreenPreview(a: ScreenPreview, b: ScreenPreview) {
  return (
    a.screen === b.screen &&
    a.title === b.title &&
    a.cityId === b.cityId &&
    a.inventoryId === b.inventoryId &&
    a.linkId === b.linkId
  );
}

/** Builds the in-app path of a fixed screen; `visible_link` resolves elsewhere. */
export function screenPath(
  lng: string,
  screen: Exclude<ClimaScreen, "visible_link">,
  cityId?: string,
  inventoryId?: string,
): string | null {
  const definition = SCREEN_DEFINITIONS[screen];
  if ((definition.city && !cityId) || (definition.inventory && !inventoryId)) {
    return null;
  }
  const path = definition.path
    .replace(":city", encodeURIComponent(cityId ?? ""))
    .replace(":inventory", encodeURIComponent(inventoryId ?? ""));
  return `/${lng}/${path}`;
}

export interface RouteScreen {
  /** A ClimaScreen key, or a descriptive name for unregistered routes. */
  screen: string;
  cityId?: string;
  inventoryId?: string;
}

/** Names the screen behind a locale-prefixed pathname (query ignored). */
export function routeScreen(pathname: string): RouteScreen {
  const parts = pathname.split("?")[0].split("/").filter(Boolean).slice(1);
  for (const screen of CLIMA_SCREENS) {
    const definition = SCREEN_DEFINITIONS[screen];
    if (screen === "visible_link" || definition.path.includes("?")) continue;
    const pattern = definition.path.split("/").filter(Boolean);
    if (pattern.length !== parts.length) continue;
    const ids: { cityId?: string; inventoryId?: string } = {};
    const matches = pattern.every((segment, index) => {
      const part = decodeURIComponent(parts[index]);
      if (segment === ":city") {
        ids.cityId = part;
        return part !== "onboarding";
      }
      if (segment === ":inventory") {
        ids.inventoryId = part;
        return part !== "onboarding";
      }
      return segment === part;
    });
    if (matches) return { screen, ...ids };
  }
  // Unregistered routes still carry their city and inventory.
  const ids: { cityId?: string; inventoryId?: string } = {};
  if (parts[0] === "cities" && parts[1] && parts[1] !== "onboarding") {
    ids.cityId = parts[1];
    if (
      ["GHGI", "HIAP", "MEED"].includes(parts[2]) &&
      parts[3] &&
      parts[3] !== "onboarding"
    ) {
      ids.inventoryId = parts[3];
    }
  }
  const named = parts
    .map((part) =>
      part === ids.cityId
        ? "city"
        : part === ids.inventoryId
          ? "inventory"
          : part,
    )
    .join("/");
  return { screen: named || "home", ...ids };
}
