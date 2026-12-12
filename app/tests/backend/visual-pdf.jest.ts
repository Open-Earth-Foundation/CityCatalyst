import { afterEach, expect, it, jest } from "@jest/globals";
import { zodResponseFormat } from "openai/helpers/zod";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";

import { ghgiTask } from "@/backend/visual-pdf/ghgi";
import { extractVisualPdf } from "@/backend/visual-pdf/extract";
import type { LLMClient } from "@/modules/shared/server";

const savedKey = process.env.MISTRAL_API_KEY;
afterEach(() => {
  jest.restoreAllMocks();
  if (savedKey === undefined) delete process.env.MISTRAL_API_KEY;
  else process.env.MISTRAL_API_KEY = savedKey;
});

async function fixture(count: number) {
  const pdf = await PDFDocument.create();
  for (let n = 0; n < count; n++)
    pdf.addPage([300, 400]).drawText(String(n + 1));
  process.env.MISTRAL_API_KEY = "test";
  jest.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      pages: Array.from({ length: count }, (_, index) => ({
        index,
        dimensions: { width: 300, height: 400 },
        blocks: [],
        markdown: index === 0 ? "[tbl-0.md](tbl-0.md)" : "",
        tables: index === 0 ? [{ id: "tbl-0", content: "| OCR 18 |" }] : [],
      })).reverse(),
    }),
  );
  return Buffer.from(await pdf.save());
}

const task = {
  prompt: "Extract the amount",
  target: { city: "Example", year: 2022 },
  schema: z.object({ amount: z.number().nullable(), uncertainty: z.string() }),
};

it("corrects every physical page, including scans with blank OCR, then returns an uncertain result unchanged", async () => {
  const bytes = await fixture(2);
  const complete = jest
    .fn<LLMClient["complete"]>()
    .mockImplementation(async ({ messages }) => {
      const message = messages[1];
      if (message.imageDataUrl) {
        const first = message.content.includes("18");
        return {
          finishReason: "stop",
          content: JSON.stringify({
            markdown: first ? "| 19 |" : "Appendix",
            uncertainties: first ? ["faint digit"] : [],
          }),
        };
      }
      return {
        finishReason: "stop",
        content: JSON.stringify({
          amount: null,
          uncertainty: "two possible years",
        }),
      };
    });
  const result = await extractVisualPdf(bytes, task, { complete });
  expect(complete).toHaveBeenCalledTimes(3);
  expect(result.data).toEqual({
    amount: null,
    uncertainty: "two possible years",
  });
  expect(result.pages).toEqual([
    {
      page: 1,
      rawMarkdown: "| OCR 18 |",
      markdown: "| 19 |",
      uncertainties: ["faint digit"],
    },
    { page: 2, rawMarkdown: "", markdown: "Appendix", uncertainties: [] },
  ]);
  for (const [request] of complete.mock.calls.slice(0, 2)) {
    expect(request.messages[1].imageDataUrl).toMatch(
      /^data:image\/png;base64,/,
    );
  }
  const final = complete.mock.calls[2][0];
  expect(final.messages[1].imageDataUrl).toBeUndefined();
  expect(JSON.parse(final.messages[1].content)).toEqual({
    target: task.target,
    pages: [
      { page: 1, markdown: "| 19 |", uncertainties: ["faint digit"] },
      { page: 2, markdown: "Appendix", uncertainties: [] },
    ],
  });
});

it("does not extract from a truncated correction", async () => {
  const complete = jest
    .fn<LLMClient["complete"]>()
    .mockResolvedValue({ finishReason: "length", content: "{}" });
  await expect(
    extractVisualPdf(await fixture(1), task, { complete }),
  ).rejects.toThrow("Incomplete");
  expect(complete).toHaveBeenCalledTimes(1);
});

it("sends explicit JSON null alternatives for unknown readings and absent notation", () => {
  const format = zodResponseFormat(ghgiTask(task.target).schema, "pdf_result");
  expect(JSON.stringify(format.json_schema.schema)).not.toContain(
    '"nullable":true',
  );
  expect(format.json_schema.schema).toMatchObject({
    properties: {
      rows: {
        items: { properties: { notation: { type: ["string", "null"] } } },
      },
    },
  });
});
