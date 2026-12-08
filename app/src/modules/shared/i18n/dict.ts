// Kept apart from ./index so the main front door doesn't load react-i18next:
// it calls React's createContext on import, which route handlers don't have.
import i18next from "i18next";
import { getTranslationFromDictionary } from "@/util/helpers";

export const getTranslationFromDict = (
  translations: Record<string, string> | string | undefined,
): string | undefined => {
  const lang = i18next.language;
  return getTranslationFromDictionary(translations, lang);
};
