import { afterEach, expect, it, jest } from "@jest/globals";
import { PDFDocument } from "pdf-lib";
import type { LLMClient } from "@/modules/shared/server";
import { extractionReviewNotes } from "@/util/GHGI/extraction-summary";

const complete = jest.fn<LLMClient["complete"]>();
jest.unstable_mockModule("@/modules/shared/server", () => ({
  createLLMClient: () => ({ complete }),
}));
jest.unstable_mockModule("@/models", () => ({
  db: {
    models: {
      Scope: {
        findAll: async () => [{ scopeId: "scope-1", scopeName: "1" }],
      },
    },
  },
}));
const { extractInventoryFromPdf } =
  await import("@/backend/InventoryExtractionService");
const { default: ECRFImportService } =
  await import("@/backend/ECRFImportService");
const { buildImportResult } = await import("@/backend/ImportResultBuilder");
const { previewImportRows } = await import("@/backend/ImportRowPreviewService");

const target = { city: "Port", year: 2022 };
const onProgress = jest.fn<(current: number, total: number) => Promise<void>>();
async function pdf() {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]).drawText("Inventory");
  doc.addPage([200, 300]).drawText("Net removals -4");
  return Buffer.from(await doc.save());
}

afterEach(() => {
  jest.restoreAllMocks();
  complete.mockReset();
  onProgress.mockReset();
});

const row = {
  label: "Boilers",
  page: 1,
  gpc: "I.1.1",
  scope: "1",
  valueT: 1200,
  printedValue: "1.2",
  unit: "kt",
  notation: null,
  omit: false,
  uncertainty: null,
};

it("uses the saved OCR, renders selected pages, and passes the entire ordered report to approval", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected network access"));
  const total = {
    label: "Published total",
    valueT: 123,
    unit: "t",
    page: 1,
    printedValue: "123",
    uncertainty: null,
  };
  complete
    .mockResolvedValueOnce({
      finishReason: "tool_calls",
      content: '{"pages":[2]}',
    })
    .mockResolvedValueOnce({
      finishReason: "stop",
      content: JSON.stringify({
        markdown: "Net removals -4",
        uncertainties: ["Faint sign"],
      }),
    })
    .mockResolvedValueOnce({
      finishReason: "stop",
      content: JSON.stringify({
        rows: [
          row,
          row,
          {
            ...row,
            gpc: "V.2",
            label: "Net removals",
            page: 2,
            valueT: -4,
            printedValue: "-4",
            unit: "t",
            uncertainty: "Unclear label",
          },
          { ...row, gpc: "I.2.1", valueT: 0, printedValue: "0" },
          {
            ...row,
            gpc: "I.3.1",
            valueT: null,
            printedValue: "NE",
            notation: "NE",
          },
          { ...row, gpc: "I.4.4", scope: null, omit: true },
          {
            ...row,
            gpc: null,
            scope: null,
            omit: null,
            valueT: null,
            printedValue: "?",
            uncertainty: "Illegible",
          },
        ],
        reportedTotal: total,
        uncertainties: ["Missing appendix"],
      }),
    });
  const result = await extractInventoryFromPdf(
    await pdf(),
    ["Table", "Net removals 4"],
    target,
    onProgress,
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledTimes(3);
  const [[selection], [correction], [answer]] = complete.mock.calls;
  expect(selection.functionCall?.name).toBe("inspect_pages");
  expect(correction.messages[1].imageDataUrl).toMatch(
    /^data:image\/png;base64,/,
  );
  expect(JSON.parse(answer.messages[1].content)).toEqual({
    target,
    pages: [
      { page: 1, markdown: "Table", uncertainties: [] },
      { page: 2, markdown: "Net removals -4", uncertainties: ["Faint sign"] },
    ],
  });
  expect(onProgress.mock.calls).toEqual([
    [1, 2],
    [2, 2],
  ]);
  expect(result.rows.map((r) => r.totalCO2e)).toEqual([
    1200,
    1200,
    -4,
    0,
    null,
    1200,
    null,
  ]);
  expect(result.rows[2]).toMatchObject({
    page: 2,
    printedValue: "-4",
    unit: "t",
    uncertainty: "Unclear label",
    year: 2022,
  });
  expect(result.rows[4].notationKey).toBe("NE");
  expect(result.rows[5]).toMatchObject({ scope: null, omitFromTotal: true });
  expect(result.rows[6]).toMatchObject({
    scope: null,
    gpcRefNo: null,
    uncertainty: "Illegible",
  });
  expect(result.summary).toMatchObject({
    importedSum: 2396,
    selectedPages: [2],
    droppedRows: {},
    visual: {
      reportedTotal: total,
      uncertainties: ["Missing appendix"],
      pageUncertainties: [{ page: 2, reason: "Faint sign" }],
    },
  });
  expect(extractionReviewNotes(result.summary).reconciliation).toBeNull();

  jest
    .spyOn(ECRFImportService, "lookupGPCReference")
    .mockImplementation(async (ref: string) => ({
      sectorId: "s",
      subsectorId: ref.substring(0, 3),
      subcategoryId: ref,
      scopeId: "scope-1",
    }));
  const file = {
    id: "upload",
    fileType: "pdf",
    mappingConfiguration: {
      rows: result.rows,
      extractionSummary: result.summary,
    },
  } as Parameters<typeof buildImportResult>[0];
  const { importResult } = await buildImportResult(file);
  expect(importResult.rows.slice(0, 3).map((r) => r.totalCO2e)).toEqual([
    1200, 1200, -4,
  ]);
  expect(importResult.rows[2].review).toMatchObject({
    page: 2,
    category: "Net removals",
  });
  expect(importResult.rows[4].notationKey).toBe("NE");
  expect(importResult.rows[5].omitFromTotal).toBe(true);
  const preview = await previewImportRows(importResult, undefined);
  expect(preview.pendingRows).toBe(0);
  expect(complete).toHaveBeenCalledTimes(3);
});

it("stops before any model call when the cached page count differs from the original PDF", async () => {
  await expect(
    extractInventoryFromPdf(await pdf(), ["only one page"], target, onProgress),
  ).rejects.toThrow("page counts differ");
  expect(complete).not.toHaveBeenCalled();
});

it("stops after losing the worker lease before paying for the next batch", async () => {
  complete.mockResolvedValueOnce({
    finishReason: "tool_calls",
    content: '{"pages":[1]}',
  });
  onProgress.mockRejectedValueOnce(new Error("lease lost"));
  await expect(
    extractInventoryFromPdf(await pdf(), ["one", "two"], target, onProgress),
  ).rejects.toThrow("lease lost");
  expect(complete).toHaveBeenCalledTimes(1);
});

it("rejects a truncated full-report response even if its JSON parses", async () => {
  complete
    .mockResolvedValueOnce({
      finishReason: "tool_calls",
      content: '{"pages":[]}',
    })
    .mockResolvedValueOnce({
      finishReason: "length",
      content: '{"rows":[],"reportedTotal":null,"uncertainties":[]}',
    });
  await expect(
    extractInventoryFromPdf(await pdf(), ["one", "two"], target, onProgress),
  ).rejects.toThrow("Incomplete");
  expect(complete).toHaveBeenCalledTimes(2);
});

it("keeps a missing GPC unresolved through preview and edits, even for a label that implies a code in spreadsheets", async () => {
  const file = {
    id: "visual-upload",
    fileType: "pdf",
    mappingConfiguration: {
      rows: [
        {
          year: 2022,
          category: "Electricity supplied to the grid",
          gpcRefNo: null,
          scope: null,
          totalCO2e: 3,
        },
      ],
      extractionSummary: {
        visual: {
          reportedTotal: null,
          uncertainties: [],
          pageUncertainties: [],
        },
      },
    },
  } as unknown as Parameters<typeof buildImportResult>[0];
  const lookup = jest
    .spyOn(ECRFImportService, "lookupGPCReference")
    .mockResolvedValue(null);
  for (const overrides of [undefined, { "0": { totalCO2e: 4 } }]) {
    const { importResult } = await buildImportResult(file, overrides);
    expect(importResult.rows[0]).toMatchObject({
      issue: "gpc-reference-unresolved",
      gpcRefNo: "",
      sourceLabel: "Electricity supplied to the grid",
    });
  }
  expect(lookup).not.toHaveBeenCalled();
});
