import { afterEach, expect, it, jest } from "@jest/globals";
import { zodResponseFormat } from "openai/helpers/zod";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";

import { ghgiTask } from "@/backend/visual-pdf/ghgi";
import { suggestGhgiScopes } from "@/backend/visual-pdf/suggest";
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

it("inspects only selected pages and preserves the full report in physical order", async () => {
  const complete = jest
    .fn<LLMClient["complete"]>()
    .mockImplementation(async ({ functionCall, messages }) => {
      if (functionCall) {
        expect(functionCall.name).toBe("inspect_pages");
        expect(JSON.parse(messages[1].content)).toEqual({
          target: task.target,
          pages: [
            { page: 1, markdown: "| OCR 18 |", uncertainties: [] },
            { page: 2, markdown: "", uncertainties: [] },
            { page: 3, markdown: "", uncertainties: [] },
          ],
        });
        return { finishReason: "tool_calls", content: '{"pages":[3,1]}' };
      }
      if (messages[1].imageDataUrl)
        return {
          finishReason: "stop",
          content: JSON.stringify({
            markdown: messages[1].content ? "corrected" : "restored scan",
            uncertainties: ["faint"],
          }),
        };
      return {
        finishReason: "stop",
        content: JSON.stringify({
          rows: [],
          reportedTotal: null,
          uncertainties: [],
        }),
      };
    });
  const result = await extractVisualPdf(
    await fixture(3),
    ghgiTask(task.target),
    { complete },
  );
  expect(result.selectedPages).toEqual([3, 1]);
  expect(complete).toHaveBeenCalledTimes(4);
  expect(result.pages.map((p) => p.rawMarkdown)).toEqual([
    "| OCR 18 |",
    "",
    "",
  ]);
  expect(
    JSON.parse(complete.mock.calls[3][0].messages[1].content).pages,
  ).toEqual([
    { page: 1, markdown: "corrected", uncertainties: ["faint"] },
    { page: 2, markdown: "", uncertainties: [] },
    { page: 3, markdown: "restored scan", uncertainties: ["faint"] },
  ]);
});

it("allows an empty selection and still extracts from all OCR pages", async () => {
  const complete = jest
    .fn<LLMClient["complete"]>()
    .mockResolvedValueOnce({ finishReason: "stop", content: '{"pages":[]}' })
    .mockResolvedValueOnce({
      finishReason: "stop",
      content: '{"rows":[],"reportedTotal":null,"uncertainties":[]}',
    });
  const result = await extractVisualPdf(
    await fixture(1),
    ghgiTask(task.target),
    { complete },
  );
  expect(result.pages[0].markdown).toBe("| OCR 18 |");
  expect(complete).toHaveBeenCalledTimes(2);
  expect(complete.mock.calls[1][0].messages[1].imageDataUrl).toBeUndefined();
});

it("limits selection to 50 images and can inspect a page beyond page 50", async () => {
  const complete = jest
    .fn<LLMClient["complete"]>()
    .mockResolvedValueOnce({
      finishReason: "tool_calls",
      content: '{"pages":[51]}',
    })
    .mockResolvedValueOnce({
      finishReason: "stop",
      content: '{"markdown":"corrected","uncertainties":[]}',
    })
    .mockResolvedValueOnce({
      finishReason: "stop",
      content: '{"rows":[],"reportedTotal":null,"uncertainties":[]}',
    });
  await extractVisualPdf(await fixture(51), ghgiTask(task.target), {
    complete,
  });
  const [[selection], , [extraction]] = complete.mock.calls;
  expect(selection.messages[0].content).toContain(
    "at most 50 distinct page numbers",
  );
  expect(selection.functionCall?.parameters).toMatchObject({
    properties: { pages: { maxItems: 50 } },
  });
  const report = JSON.parse(extraction.messages[1].content).pages;
  expect(report).toHaveLength(51);
  expect(report[0]).toMatchObject({ page: 1, markdown: "| OCR 18 |" });
  expect(report[50]).toMatchObject({ page: 51, markdown: "corrected" });
});

it.each([
  { pages: [0] },
  { pages: [2] },
  { pages: [1, 1] },
  { pages: Array.from({ length: 51 }, (_, i) => i + 1) },
])(
  "rejects invalid page addresses or excess pages before vision ($pages)",
  async ({ pages }) => {
    const complete = jest.fn<LLMClient["complete"]>().mockResolvedValue({
      finishReason: "tool_calls",
      content: JSON.stringify({ pages }),
    });
    await expect(
      extractVisualPdf(await fixture(pages.length), ghgiTask(task.target), {
        complete,
      }),
    ).rejects.toThrow();
    expect(complete).toHaveBeenCalledTimes(1);
  },
);

it("asks only about missing scopes and keeps proposals separate", async () => {
  const row = {
    label: "Source",
    gpc: null,
    unit: "t",
    scope: "1",
    printedValue: "18",
    valueT: 18,
    notation: null,
    omit: false,
    page: 2,
    uncertainty: null,
  };
  const result = {
    selectedPages: [2],
    pages: [
      { page: 1, markdown: "skip", uncertainties: [] },
      {
        page: 2,
        markdown: "selected",
        uncertainties: ["unclear"],
        rawMarkdown: "private duplicate",
      },
    ],
    data: { reportedTotal: null, uncertainties: [], rows: [row] },
  };
  const complete = jest.fn<LLMClient["complete"]>();
  await expect(
    suggestGhgiScopes(task.target, result, { complete }),
  ).resolves.toEqual({ proposals: [] });
  expect(complete).not.toHaveBeenCalled();
  const gap = { ...row, scope: null };
  const input = { ...result, data: { ...result.data, rows: [row, gap] } };
  const reply = { proposals: [{ row: 2, scope: "2", evidence: "Header" }] };
  complete.mockResolvedValueOnce({
    finishReason: "tool_calls",
    content: JSON.stringify(reply),
  });
  await expect(
    suggestGhgiScopes(task.target, input, { complete }),
  ).resolves.toEqual(reply);
  expect(complete.mock.calls[0][0].functionCall?.name).toBe("propose_scopes");
  const sent = JSON.parse(complete.mock.calls[0][0].messages[1].content);
  expect(sent.pages).toEqual([
    { page: 2, markdown: "selected", uncertainties: ["unclear"] },
  ]);
  expect(sent.rows).toHaveLength(1);
  expect(sent.rows[0].row).toBe(2);
  expect(gap.scope).toBeNull();
  complete.mockResolvedValueOnce({
    finishReason: "tool_calls",
    content: JSON.stringify({ proposals: [{ ...reply.proposals[0], row: 1 }] }),
  });
  await expect(
    suggestGhgiScopes(task.target, input, { complete }),
  ).rejects.toThrow("Unexpected scope proposal row");
  complete.mockResolvedValueOnce({
    finishReason: "tool_calls",
    content: JSON.stringify({
      proposals: [...reply.proposals, ...reply.proposals],
    }),
  });
  await expect(
    suggestGhgiScopes(task.target, input, { complete }),
  ).rejects.toThrow("Unexpected scope proposal row");
  expect(row.scope).toBe("1");
});
