import { readFile } from "node:fs/promises";
// Keep stdout exclusively for the JSON document.
process.env.LOG_LEVEL = "silent";
const { extractGhgiPdf } = await import("@/backend/visual-pdf/ghgi");
const { suggestGhgiScopes } = await import("@/backend/visual-pdf/suggest");

const [path, city, year, option, ...extra] = process.argv.slice(2);
if (
  !path ||
  !city ||
  !year ||
  !Number.isInteger(Number(year)) ||
  (option !== undefined && option !== "--suggest-scopes") ||
  extra.length
) {
  throw new Error(
    'Usage: tsx scripts/visual-pdf.ts file.pdf "City" YEAR [--suggest-scopes]',
  );
}
const target = { city, year: Number(year) };
const result = await extractGhgiPdf(await readFile(path), target);
let scopeSuggestions;
if (option) {
  try {
    scopeSuggestions = await suggestGhgiScopes(target, result);
  } catch {
    // Consumers can still use the extraction if the optional provider fails.
    scopeSuggestions = null;
    console.error(
      "Scope suggestions unavailable. The extraction is unchanged.",
    );
  }
}
process.stdout.write(
  JSON.stringify({ ...result, scopeSuggestions }, null, 2) + "\n",
);
