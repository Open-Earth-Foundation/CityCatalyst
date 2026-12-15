import type { Localized } from "./types";

/** The demo speaks two languages; anything else falls back to English. */
export type DemoLang = "en" | "pt";

export function demoLang(lng: string): DemoLang {
  return lng === "pt" ? "pt" : "en";
}

export function pick(text: Localized, lng: string): string {
  return text[demoLang(lng)];
}

export function localized(en: string, pt: string): Localized {
  return { en, pt };
}

/**
 * Short names are a proposal for the action bank, not part of it yet
 * (Carlos, 14 Dec 2026): until the bank carries them, lists and details
 * show the official title. Flip this when the bank does.
 */
export const USE_SHORT_NAMES = false;

/** The name a list shows: the official title, or the short name once adopted. */
export function listName(
  item: { name: Localized; shortName?: Localized },
  lng: string,
): string {
  return pick((USE_SHORT_NAMES && item.shortName) || item.name, lng);
}
