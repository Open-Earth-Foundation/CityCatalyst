import { describe, expect, it } from "@jest/globals";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";

const MIB = 1024 * 1024;

// A JPEG of random bytes: pdf-lib embeds JPEG data as is, without decoding
// or compressing it, so the page is roughly `bytes` large and cheap to build.
function randomJpeg(bytes: number): Buffer {
  const startOfFrame = [0xff, 0xc0, 0x00, 0x11, 8, 0x01, 0x00, 0x02, 0x00, 3];
  const components = [1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0];
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, ...startOfFrame, ...components]),
    randomBytes(bytes),
    Buffer.from([0xff, 0xd9]),
  ]);
}

async function buildPdf(pageBytes: number[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (const bytes of pageBytes) {
    const page = doc.addPage([200, 200]);
    const image = await doc.embedJpg(randomJpeg(bytes));
    page.drawImage(image, { x: 0, y: 0, width: 200, height: 200 });
  }
  return Buffer.from(await doc.save());
}

import type { MistralOcrResult } from "../src/backend/MistralOcrService";
import {
  ocrPdf,
  readOcrCache,
  writeOcrCache,
} from "../scripts/crva-eval/ocr-cache";
import { cases } from "./helpers/cases";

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
            const dir = await mkdtemp(path.join(os.tmpdir(), "ocr-cache-"));
            try {
              await writeOcrCache(dir, cache);
              expect(
                await readFile(path.join(dir, "page-007.md"), "utf8"),
              ).toBe(cache.pages.get(7));
              expect(await readOcrCache(dir)).toEqual(cache);
            } finally {
              await rm(dir, { recursive: true, force: true });
            }
          },
        "writes an empty file for a page without text": async () => {
          const pdf = await buildPdf([10_000, 10_000]);
          const cache = await ocrPdf(pdf, "doc.pdf", { ocr: stubOcr });
          expect(cache.pages.get(2)).toBe("");
          const dir = await mkdtemp(path.join(os.tmpdir(), "ocr-cache-"));
          try {
            await writeOcrCache(dir, cache);
            expect(await readFile(path.join(dir, "page-002.md"), "utf8")).toBe(
              "",
            );
            expect((await readOcrCache(dir)).pages.get(2)).toBe("");
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        },
      }),
    135_000,
  );
});
