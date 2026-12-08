import i18next from "i18next";
import { getOptions, languages, fallbackLng } from "./settings";
import enEmails from "../../../i18n/locales/en/emails.json";
import deEmails from "../../../i18n/locales/de/emails.json";
import esEmails from "../../../i18n/locales/es/emails.json";
import frEmails from "../../../i18n/locales/fr/emails.json";
import ptEmails from "../../../i18n/locales/pt/emails.json";
import enData from "../../../i18n/locales/en/data.json";
import deData from "../../../i18n/locales/de/data.json";
import esData from "../../../i18n/locales/es/data.json";
import frData from "../../../i18n/locales/fr/data.json";
import ptData from "../../../i18n/locales/pt/data.json";

// Create a static resource map
const resources = {
  en: { emails: enEmails, data: enData },
  de: { emails: deEmails, data: deData },
  es: { emails: esEmails, data: esData },
  fr: { emails: frEmails, data: frData },
  pt: { emails: ptEmails, data: ptData },
};

// Initialize i18next for server-side use
i18next.init({
  ...getOptions(),
  resources,
  lng: fallbackLng, // default language
  fallbackLng: fallbackLng,
  preload: languages, // preload all supported languages
});

export default i18next;
