import { readdirSync } from "node:fs";
import path from "node:path";
import { fallbackLng, languages } from "@/i18n/settings";

const locales = path.resolve("src/i18n/locales");
const namespaces = (language: string) =>
  readdirSync(path.join(locales, language)).filter((file) =>
    file.endsWith(".json"),
  );

it.each(languages)(
  "provides an English source for every %s namespace",
  (language) => {
    const source = new Set(namespaces(fallbackLng));
    expect(namespaces(language).filter((file) => !source.has(file))).toEqual(
      [],
    );
  },
);
