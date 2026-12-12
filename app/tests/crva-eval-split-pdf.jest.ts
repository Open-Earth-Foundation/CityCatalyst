import { describe, expect, it } from "@jest/globals";
import { splitPdf } from "../scripts/crva-eval/split-pdf";
import { cases } from "./helpers/cases";
import { buildPdf, MIB } from "./helpers/crva-pdf";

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
