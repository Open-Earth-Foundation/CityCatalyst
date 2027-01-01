import { describe, expect, it, jest } from "@jest/globals";
import {
  buildPageText,
  parseMarkdownTables,
} from "@/backend/pdf-extraction/page-text";
import {
  OcrPageTextSource,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import type { MistralOcrResult } from "@/backend/MistralOcrService";

const TABLE_MD = [
  "Table A-1 Emissions for 2021",
  "",
  "| Sector | Scope 1 | Scope 2 |",
  "| --- | --- | --- |",
  "| I.1 Residential buildings | 196,407 | 196,407 |",
  "| I.2 Commercial | 85,020 | 12,300 |",
].join("\n");

const PAGE_2_PROSE = "Residential: 1,200 tCO2e";

function fixtureOcr(): MistralOcrResult {
  return {
    markdown: `<!-- page: 1 -->\n# Inventory\nTotal emissions were reported.\n\n<!-- page: 2 -->\n${TABLE_MD}\n${PAGE_2_PROSE}`,
    pageCount: 2,
    model: "mistral-ocr-test",
    structured: {
      document: {
        page_count: 2,
        pages: [
          { page_index: 0, header: null, footer: null },
          { page_index: 1, header: null, footer: null },
        ],
      },
    },
  } as unknown as MistralOcrResult;
}

describe("parseMarkdownTables", () => {
  it("parses a pipe table into headers and rows", () => {
    const [t] = parseMarkdownTables(TABLE_MD, 46);
    expect(t.headers).toEqual(["Sector", "Scope 1", "Scope 2"]);
    expect(t.rows[0]).toEqual([
      "I.1 Residential buildings",
      "196,407",
      "196,407",
    ]);
    expect(t.rows).toHaveLength(2);
    expect(t.id).toBe("p46_t1");
  });

  it("keeps the last row before a Markdown horizontal rule", () => {
    const [table] = parseMarkdownTables(TABLE_MD + "\n---", 46);
    expect(table.rows).toHaveLength(2);
  });

  it("returns no tables for prose", () => {
    expect(parseMarkdownTables("Residential: 1,200 tCO2e", 1)).toEqual([]);
  });

  it("ignores a table whose rows have a different cell count than the header", () => {
    const md = ["| A | B |", "| --- | --- |", "| 1 | 2 | 3 |"].join("\n");
    expect(parseMarkdownTables(md, 1)).toEqual([]);
  });

  it("numbers several tables on a page in order", () => {
    const md = [
      "| A |",
      "| --- |",
      "| 1 |",
      "",
      "text",
      "",
      "| B |",
      "| :-- |",
      "| 2 |",
    ].join("\n");
    expect(parseMarkdownTables(md, 3).map((t) => t.id)).toEqual([
      "p3_t1",
      "p3_t2",
    ]);
  });

  it("splits two tables that OCR printed without a blank line between them", () => {
    const md = [
      "| Sector | Scope 1 (tCO2e) |",
      "| --- | --- |",
      "| Waste | 9.00 |",
      "| Sector | Scope 2 (tCO2e) |",
      "| --- | --- |",
      "| Buildings | 1.25 |",
    ].join("\n");
    expect(parseMarkdownTables(md, 1)).toEqual([
      {
        id: "p1_t1",
        headers: ["Sector", "Scope 1 (tCO2e)"],
        rows: [["Waste", "9.00"]],
      },
      {
        id: "p1_t2",
        headers: ["Sector", "Scope 2 (tCO2e)"],
        rows: [["Buildings", "1.25"]],
      },
    ]);
  });
});

describe("buildPageText", () => {
  it("keeps text and parsed tables per page", () => {
    const result = buildPageText([{ page: 2, markdown: TABLE_MD }], {
      documentPages: 5,
      producer: "p",
    });
    expect(result.documentPages).toBe(5);
    expect(result.producer).toBe("p");
    expect(result.pages.get(2)?.tables).toHaveLength(1);
    expect(result.pages.get(2)?.text).toBe(TABLE_MD);
  });

  it("declares the OCR text of each page as one source artifact", () => {
    const result = buildPageText(
      [
        { page: 2, markdown: "abc" },
        { page: 3, markdown: "" },
      ],
      { documentPages: 5, producer: "p" },
    );
    // The SHA-256 of the page markdown, in hex.
    expect(result.sourceArtifacts).toEqual([
      {
        id: "p2-ocr",
        type: "ocr",
        page: 2,
        producer: "p",
        contentHash:
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      },
      {
        id: "p3-ocr",
        type: "ocr",
        page: 3,
        producer: "p",
        contentHash:
          "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      },
    ]);
  });
});

describe("pageTextFromOcrResult", () => {
  it("builds one PageText per OCR page", () => {
    const result = pageTextFromOcrResult(fixtureOcr());
    expect(result.pages.size).toBe(2);
    expect(result.documentPages).toBe(2);
    expect(result.producer).toBe("mistral_ocr@mistral-ocr-test");
    expect(result.pages.get(1)?.text).toContain(
      "Total emissions were reported",
    );
    expect(result.pages.get(2)?.tables[0].id).toBe("p2_t1");
    expect(result.pages.get(2)?.text).toContain(PAGE_2_PROSE);
  });
});

describe("OcrPageTextSource", () => {
  it("sends the PDF as a data URL and calls OCR once per getPages", async () => {
    const ocr = jest.fn(async (_url: string) => fixtureOcr());
    const source = new OcrPageTextSource(ocr);
    const pdfBytes = Buffer.from("%PDF-1.7 fake");
    const result = await source.getPages({ pdfBytes });
    expect(ocr).toHaveBeenCalledTimes(1);
    const url = ocr.mock.calls[0][0];
    expect(url.startsWith("data:application/pdf;base64,")).toBe(true);
    expect(url.endsWith(pdfBytes.toString("base64"))).toBe(true);
    expect(result.pages.size).toBe(2);
  });
});
