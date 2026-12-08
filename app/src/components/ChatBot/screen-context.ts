import type { CityAndYearsResponse } from "@/util/types";
import {
  CLIMA_SCREENS,
  routeScreen,
  screenPath,
  screenRequirements,
  type ClimaScreen,
  type ScreenPreview,
} from "@/util/clima-screens";

/** Marks the chat itself so screen capture never reads Clima's own text. */
export const CHAT_SURFACE_ATTRIBUTE = "data-clima-chat";

const MAX_VISIBLE_TEXT = 6000;
const MAX_HEADINGS = 30;
const MAX_LINKS = 60;
const MAX_ACCESSIBLE_CITIES = 50;
const SKIPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "IFRAME",
]);

export interface VisibleLink {
  label: string;
  href: string;
}

export interface CapturedScreen {
  title: string;
  visibleText: string;
  headings: string[];
  links: VisibleLink[];
}

export interface AccessibleCity {
  cityId: string;
  name: string;
  inventories: { inventoryId: string; year: number }[];
}

function isHidden(element: Element): boolean {
  if (SKIPPED_TAGS.has(element.tagName.toUpperCase())) return true;
  if (element.hasAttribute(CHAT_SURFACE_ATTRIBUTE)) return true;
  if (element.getAttribute("aria-hidden") === "true") return true;
  if (element instanceof HTMLElement && element.hidden) return true;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display === "none" || style?.visibility === "hidden";
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Internal app links only; the model never sees or chooses a URL. */
function internalHref(anchor: HTMLAnchorElement): string | null {
  const raw = anchor.getAttribute("href");
  if (!raw || raw.startsWith("#")) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** Reads what the user can see outside the chat: text, headings and links. */
export function captureVisibleScreen(
  root: HTMLElement = document.body,
): CapturedScreen {
  const textParts: string[] = [];
  let textLength = 0;
  const headings: string[] = [];
  const links: VisibleLink[] = [];
  const seenLabels = new Set<string>();

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = clean(node.textContent ?? "");
      if (text && textLength < MAX_VISIBLE_TEXT) {
        textParts.push(text);
        textLength += text.length + 1;
      }
      return;
    }
    if (!(node instanceof Element) || isHidden(node)) return;
    if (/^H[1-4]$/.test(node.tagName) && headings.length < MAX_HEADINGS) {
      const heading = clean(node.textContent ?? "");
      if (heading) headings.push(heading);
    }
    if (node instanceof HTMLAnchorElement && links.length < MAX_LINKS) {
      const label = clean(
        node.getAttribute("aria-label") || node.textContent || "",
      );
      const href = internalHref(node);
      if (label && href && !seenLabels.has(label)) {
        seenLabels.add(label);
        links.push({ label, href });
      }
    }
    node.childNodes.forEach(visit);
  };
  visit(root);

  return {
    title: clean(document.title),
    visibleText: textParts.join(" ").slice(0, MAX_VISIBLE_TEXT),
    headings,
    links,
  };
}

export function accessibleCities(
  citiesAndYears: CityAndYearsResponse[] | undefined,
): AccessibleCity[] {
  return (citiesAndYears ?? []).map(({ city, years }) => ({
    cityId: city.cityId,
    name: city.name ?? city.locode ?? city.cityId,
    inventories: years.map(({ inventoryId, year }) => ({
      inventoryId,
      year,
    })),
  }));
}

/** The `screen_context` sent with every general-chat message. */
export function buildScreenContext(params: {
  pathname: string;
  captured: CapturedScreen;
  cities: AccessibleCity[];
}) {
  const route = routeScreen(params.pathname);
  return {
    screen: route.screen,
    path: params.pathname,
    title: params.captured.title,
    ...(route.cityId ? { city_id: route.cityId } : {}),
    ...(route.inventoryId ? { inventory_id: route.inventoryId } : {}),
    visible_text: params.captured.visibleText,
    headings: params.captured.headings,
    visible_links: params.captured.links.map(({ label }) => ({ label })),
    available_screens: CLIMA_SCREENS,
    // Capped for the prompt; previews are still checked against every city.
    accessible_cities: params.cities
      .slice(0, MAX_ACCESSIBLE_CITIES)
      .map((city) => ({
        city_id: city.cityId,
        name: city.name,
        inventories: city.inventories.map(({ inventoryId, year }) => ({
          inventory_id: inventoryId,
          year,
        })),
      })),
  };
}

export type ResolvedScreenTarget =
  | {
      ok: true;
      href: string;
      screen: ClimaScreen;
      city?: AccessibleCity;
      inventoryId?: string;
      year?: number;
    }
  | {
      ok: false;
      reason:
        | "unknown_city"
        | "unknown_inventory"
        | "ambiguous_inventory"
        | "unknown_link";
    };

/**
 * Checks a preview against the user's own cities (or, for `visible_link`, the
 * links captured with the turn) and builds the path to open.
 */
export function resolveScreenTarget(
  preview: ScreenPreview,
  params: { lng: string; cities: AccessibleCity[]; links: VisibleLink[] },
): ResolvedScreenTarget {
  if (preview.screen === "visible_link") {
    const wanted = clean(preview.title);
    const link =
      params.links.find(({ label }) => label === wanted) ??
      params.links.find(
        ({ label }) => label.toLowerCase() === wanted.toLowerCase(),
      );
    return link
      ? { ok: true, href: link.href, screen: preview.screen }
      : { ok: false, reason: "unknown_link" };
  }

  const needs = screenRequirements(preview.screen);
  const byInventory = preview.inventoryId
    ? params.cities.find((city) =>
        city.inventories.some(
          ({ inventoryId }) => inventoryId === preview.inventoryId,
        ),
      )
    : undefined;
  const city = preview.cityId
    ? params.cities.find(({ cityId }) => cityId === preview.cityId)
    : byInventory;

  if ((needs.city || needs.inventory || preview.cityId) && !city) {
    return { ok: false, reason: "unknown_city" };
  }

  let inventory: { inventoryId: string; year: number } | undefined;
  if (preview.inventoryId) {
    inventory = city?.inventories.find(
      ({ inventoryId }) => inventoryId === preview.inventoryId,
    );
    if (!inventory) return { ok: false, reason: "unknown_inventory" };
  } else if (needs.inventory) {
    // Inferred only when it cannot be the wrong one.
    if (city?.inventories.length !== 1) {
      return { ok: false, reason: "ambiguous_inventory" };
    }
    inventory = city.inventories[0];
  }

  const href = screenPath(
    params.lng,
    preview.screen,
    city?.cityId,
    inventory?.inventoryId,
  );
  if (!href) return { ok: false, reason: "unknown_city" };
  return {
    ok: true,
    href,
    screen: preview.screen,
    city,
    inventoryId: inventory?.inventoryId,
    year: inventory?.year,
  };
}
