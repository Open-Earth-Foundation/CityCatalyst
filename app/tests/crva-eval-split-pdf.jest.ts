import { describe, expect, it } from "@jest/globals";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { splitPdf } from "../scripts/crva-eval/split-pdf";
import { cases } from "./helpers/cases";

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

describe("splitPdf", () => {
  it(
    "splits a PDF into parts under the limit",
    () =>
      cases({
        "splits a 5-page PDF into consecutive parts under the limit":
          async () => {
            const max = 3 * MIB;
            const pdf = await buildPdf([MIB, MIB, MIB, MIB, MIB]);
            const parts = await splitPdf(pdf, max);

            expect(parts.length).toBeGreaterThan(1);
            expect(parts[0].startPage).toBe(1);
            for (const part of parts)
              expect(part.buffer.length).toBeLessThanOrEqual(max);
            parts.forEach((part, i) => {
              expect(part.index).toBe(i);
              if (i > 0) {
                expect(part.startPage).toBe(
                  parts[i - 1].startPage + parts[i - 1].pageCount,
                );
              }
            });
            expect(parts.reduce((sum, p) => sum + p.pageCount, 0)).toBe(5);
          },
        "returns one part when the PDF fits": async () => {
          const pdf = await buildPdf([10_000, 10_000, 10_000, 10_000, 10_000]);
          const parts = await splitPdf(pdf);

          expect(parts).toHaveLength(1);
          expect(parts[0].pageCount).toBe(5);
          expect(parts[0].startPage).toBe(1);
        },
        "throws when one page alone exceeds the limit": async () => {
          const pdf = await buildPdf([10_000, 10_000, 2 * MIB, 10_000]);
          await expect(splitPdf(pdf, MIB)).rejects.toThrow(/page 3/i);
        },
      }),
    135_000,
  );
});
