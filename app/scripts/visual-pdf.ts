import { readFile } from "node:fs/promises";
// Keep stdout exclusively for the JSON document.
process.env.LOG_LEVEL = "silent";
const { extractGhgiPdf } = await import("@/backend/visual-pdf/ghgi");

const [path, city, year] = process.argv.slice(2);
if (!path || !city || !year || !Number.isInteger(Number(year))) {
  throw new Error('Usage: tsx scripts/visual-pdf.ts file.pdf "City" YEAR');
}
const result = await extractGhgiPdf(await readFile(path), {
  city,
  year: Number(year),
});
process.stdout.write(JSON.stringify(result, null, 2) + "\n");
