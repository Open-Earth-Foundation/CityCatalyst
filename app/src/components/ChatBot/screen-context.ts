import type { CityAndYearsResponse } from "@/util/types";
import {
  CLIMA_SCREENS,
  moduleNames,
  screenModule,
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
  id?: string;
  scope?: string;
  label: string;
  href: string;
}

interface ViewportObservation {
  scroll_position: "top" | "middle" | "bottom" | "whole_page";
  headings: string[];
  text: string;
}

export interface CapturedScreen {
  viewport?: ViewportObservation;
  activeFilters?: { label: string; value: string }[];
  title: string;
  visibleText: string;
  headings: string[];
  links: VisibleLink[];
}

export interface AccessibleCity {
  modules?: ReturnType<typeof moduleNames>;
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

/** Sample visible line boxes so a panel or sticky header can obscure part of a line. */
function isTextInView(node: Node, range: Range): boolean {
  const parent = node.parentElement;
  if (!parent || !range.getClientRects) return false;
  range.selectNodeContents(node);
  for (const rect of Array.from(range.getClientRects())) {
    const left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    if (left >= right || top >= bottom) continue;
    for (const fraction of [0.1, 0.5, 0.9]) {
      const hit = document.elementFromPoint(
        left + (right - left) * fraction,
        (top + bottom) / 2,
      );
      if (hit && (parent.contains(hit) || hit.contains(parent))) return true;
    }
  }
  return false;
}

/** Reads what the user can see outside the chat: text, headings and links. */
export function captureVisibleScreen(
  root: HTMLElement = document.body,
): CapturedScreen {
  const scrollRoot = document.scrollingElement ?? document.documentElement;
  const maxScroll = Math.max(0, scrollRoot.scrollHeight - window.innerHeight);
  const viewport: ViewportObservation = {
    scroll_position:
      maxScroll <= 1
        ? "whole_page"
        : scrollRoot.scrollTop <= 1
          ? "top"
          : scrollRoot.scrollTop >= maxScroll - 1
            ? "bottom"
            : "middle",
    headings: [],
    text: "",
  };
  const range = document.createRange();
  const activeFilters: NonNullable<CapturedScreen["activeFilters"]> = [];
  const textParts: string[] = [];
  let textLength = 0;
  const headings: string[] = [];
  const links: VisibleLink[] = [];

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = clean(node.textContent ?? "");
      const heading = node.parentElement?.closest("h1,h2,h3,h4,h5,h6");
      if (
        text &&
        (viewport.text.length < 2400 || heading) &&
        isTextInView(node, range)
      ) {
        if (viewport.text.length < 2400)
          viewport.text = (viewport.text + " " + text).slice(0, 2400);
        const title = heading && clean(heading.textContent ?? "");
        if (
          title &&
          viewport.headings.length < MAX_HEADINGS &&
          !viewport.headings.includes(title)
        ) {
          viewport.headings.push(title);
        }
      }
      if (text && textLength < MAX_VISIBLE_TEXT) {
        textParts.push(text);
        textLength += text.length + 1;
      }
      return;
    }
    if (!(node instanceof Element) || isHidden(node)) return;
    if (
      node instanceof HTMLInputElement &&
      node.type === "search" &&
      node.hasAttribute("data-clima-filter")
    ) {
      activeFilters.push({
        label: node.getAttribute("data-clima-filter") ?? "",
        value: node.value.slice(0, 256),
      });
    }
    if (/^H[1-4]$/.test(node.tagName) && headings.length < MAX_HEADINGS) {
      const heading = clean(node.textContent ?? "");
      if (heading) headings.push(heading);
    }
    if (node instanceof HTMLAnchorElement && links.length < MAX_LINKS) {
      const label = clean(
        node.getAttribute("aria-label") || node.textContent || "",
      );
      const href = internalHref(node);
      if (label && href) {
        const scope = clean(node.getAttribute("data-clima-link-scope") || "");
        links.push({
          id: crypto.randomUUID(),
          label,
          href,
          ...(scope && { scope }),
        });
      }
    }
    node.childNodes.forEach(visit);
  };
  visit(root);

  return {
    viewport,
    activeFilters,
    title: clean(document.title),
    visibleText: textParts.join(" ").slice(0, MAX_VISIBLE_TEXT),
    headings,
    links,
  };
}

export function accessibleCities(
  citiesAndYears: CityAndYearsResponse[] | undefined,
): AccessibleCity[] {
  return (citiesAndYears ?? []).map(({ city, years, enabledModuleIds }) => ({
    cityId: city.cityId,
    modules: enabledModuleIds ? moduleNames(enabledModuleIds) : undefined,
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
  inventoryResultsTab?: boolean;
  captured: CapturedScreen;
  cities: AccessibleCity[];
}) {
  const route = routeScreen(params.pathname);
  return {
    screen:
      route.screen === "inventory" && params.inventoryResultsTab
        ? "inventory_results"
        : route.screen,
    path: params.pathname,
    title: params.captured.title,
    ...(route.cityId ? { city_id: route.cityId } : {}),
    ...(route.inventoryId ? { inventory_id: route.inventoryId } : {}),
    viewport: params.captured.viewport,
    active_filters: params.captured.activeFilters,
    visible_text: params.captured.visibleText,
    headings: params.captured.headings,
    visible_links: params.captured.links.map(({ id, label, scope }) => ({
      id,
      label,
      scope,
    })),
    available_screens: CLIMA_SCREENS.filter((key) => {
      const module = screenModule(key);
      return (
        !module ||
        !params.cities.length ||
        params.cities.some(
          (city) => !city.modules || city.modules.includes(module),
        )
      );
    }),
    // Capped for the prompt; previews are still checked against every city.
    accessible_cities: params.cities
      .slice(0, MAX_ACCESSIBLE_CITIES)
      .map((city) => ({
        city_id: city.cityId,
        name: city.name,
        ...(city.modules && { available_modules: city.modules }),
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
      link?: VisibleLink;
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
        | "unknown_link"
        | "module_unavailable"
        | "module_unverified";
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
    const wanted = clean(preview.title).toLowerCase();
    const matches = params.links.filter(
      ({ label }) => label.toLowerCase() === wanted,
    );
    // Older turns can have just a label. Open only an unambiguous destination.
    const link = preview.linkId
      ? params.links.find(({ id }) => id === preview.linkId)
      : new Set(matches.map(({ href }) => href)).size === 1
        ? matches[0]
        : undefined;
    return link
      ? { ok: true, href: link.href, link, screen: preview.screen }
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
