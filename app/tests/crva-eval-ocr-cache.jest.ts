import { describe, expect, it } from "@jest/globals";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { MistralOcrResult } from "../src/backend/MistralOcrService";
import {
  ocrPdf,
  readOcrCache,
  writeOcrCache,
} from "../scripts/crva-eval/ocr-cache";
import { cases } from "./helpers/cases";
import { buildPdf, MIB } from "./helpers/crva-pdf";
import { withTempDir } from "./helpers/crva-cli";

// Stub OCR: page n of a part reads "local n", except the last page of each part,
// which has no text. Every part has one figure on its local page 1.
async function stubOcr(dataUrl: string): Promise<MistralOcrResult> {
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  const count = (await PDFDocument.load(bytes)).getPageCount();
  const markdown = Array.from(
    { length: count },
    (_, i) =>
      `<!-- page: ${i + 1} -->\n${i === count - 1 ? "" : `local ${i + 1}`}\n`,
  ).join("");
  const pages = Array.from({ length: count }, (_, i) => ({
    page_index: i,
    header: null,
    footer: null,
    blocks: [],
    images: i === 0 ? [{ image_id: `img-${count}-${i}` }] : [],
  }));
  return {
    markdown,
    pageCount: count,
    model: "stub-ocr",
    structured: { document: { pages, relationships: [] } },
  } as unknown as MistralOcrResult;
}

describe("ocr cache", () => {
  it(
    "offsets, writes and reads back the OCR cache",
    () =>
      cases({
        "offsets part pages and figures to the original page numbers":
          async () => {
            const pdf = await buildPdf([MIB, MIB, MIB, MIB, MIB, MIB]);
            const cache = await ocrPdf(pdf, "doc.pdf", {
              maxPartBytes: 2.5 * MIB,
              ocr: stubOcr,
            });

            expect(cache.partRanges.length).toBe(3);
            expect(cache.pageCount).toBe(6);
            expect(cache.ocrModel).toBe("stub-ocr");
            const second = cache.partRanges[1];
            expect(cache.pages.get(second.startPage)).toBe("local 1");
            expect(cache.figures.map((f) => f.page)).toEqual(
              cache.partRanges.map((r) => r.startPage),
            );
            expect([...cache.pages.keys()]).toEqual([1, 2, 3, 4, 5, 6]);
          },
        "round-trips through the directory and names pages with 3 digits":
          async () => {
            const pdf = await buildPdf([MIB, MIB, MIB, MIB, MIB, MIB, MIB]);
            const cache = await ocrPdf(pdf, "doc.pdf", {
              maxPartBytes: 3.5 * MIB,
              ocr: stubOcr,
            });
            await withTempDir("ocr-cache-", async (dir) => {
              await writeOcrCache(dir, cache);
              expect(
                await readFile(path.join(dir, "page-007.md"), "utf8"),
              ).toBe(cache.pages.get(7));
              expect(await readOcrCache(dir)).toEqual(cache);
            });
          },
        "writes an empty file for a page without text": async () => {
          const pdf = await buildPdf([10_000, 10_000]);
          const cache = await ocrPdf(pdf, "doc.pdf", { ocr: stubOcr });
          expect(cache.pages.get(2)).toBe("");
          await withTempDir("ocr-cache-", async (dir) => {
            await writeOcrCache(dir, cache);
            expect(await readFile(path.join(dir, "page-002.md"), "utf8")).toBe(
              "",
            );
            expect((await readOcrCache(dir)).pages.get(2)).toBe("");
          });
        },
      }),
    135_000,
  );
});
