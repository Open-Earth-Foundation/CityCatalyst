"use client";

import i18next from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import resourcesToBackend from "i18next-resources-to-backend";
import {
  UseTranslationOptions,
  initReactI18next,
  useTranslation as useTranslationOrg,
} from "react-i18next";
import { getOptions, languages } from "./settings";
import { namespacesForPath } from "./preload";

const runsOnServerSide = typeof window === "undefined";

const initialized = i18next
  .use(initReactI18next)
  .use(LanguageDetector)
  .use(
    resourcesToBackend(
      (language: string, namespace: string) =>
        import(`../../../i18n/locales/${language}/${namespace}.json`),
    ),
  )
  .init({
    ...getOptions(),
    lng: undefined, // detect language client side
    detection: {
      order: ["path", "htmlTag", "cookie", "navigator"],
    },
    preload: runsOnServerSide ? languages : [],
  });

if (!runsOnServerSide) {
  // Fetch the page's namespaces together while its components load.
  void initialized
    .then(() => i18next.loadNamespaces(namespacesForPath(location.pathname)))
    .catch(() => {});
}

export function useTranslation(
  lng: string,
  ns: string | string[],
  options: UseTranslationOptions<undefined> = {},
) {
  return useTranslationOrg(ns, { ...options, lng });
}
