/**
 * The only place the PDF extraction module binds to CityCatalyst code.
 * Everything else under pdf-extraction/ imports relatively and nothing from the app.
 */
import {
  convertPdfUrlToMarkdown,
  type MistralOcrResult,
} from "@/backend/MistralOcrService";
import { splitOcrPages } from "@/backend/ingest/plugins/ccra/extract-crva-fields";
import {
  MIN_QUOTE_CHARS,
  normalizeForQuoteMatch,
} from "@/backend/ingest/plugins/ccra/verify-quotes";
import gpcReferenceTable from "@/util/GHGI/data/gpc-reference-table.json";
import { createGhgiAdapter } from "../adapters/ghgi-inventory/adapter";
import { createRegistry } from "../registry";
import {
  buildPageText,
  type PageTextResult,
  type PageTextSource,
} from "../page-text";
import type { TextMatch } from "../verify-evidence";

/** Quote matching shared with the CRVA plugin, so both accept the same quotes. */
export const ccTextMatch: TextMatch = {
  normalize: normalizeForQuoteMatch,
  minQuoteChars: MIN_QUOTE_CHARS,
};

/**
 * Tables are parsed from the split page text, not from `ocr.structured`:
 * mergeMistralPages already inlines each table's Markdown at its place in the
 * page, and the structured tables only carry the same Markdown string, with no
 * cells. Parsing the page text keeps quotes and tables on one source.
 */
export function pageTextFromOcrResult(ocr: MistralOcrResult): PageTextResult {
  const pages = [...splitOcrPages(ocr)].map(([page, markdown]) => ({
    page,
    markdown,
  }));
  return buildPageText(pages, {
    documentPages: ocr.pageCount,
    producer: `mistral_ocr@${ocr.model}`,
  });
}

export class OcrPageTextSource implements PageTextSource {
  constructor(
    private readonly ocr: (url: string) => Promise<MistralOcrResult> = (url) =>
      convertPdfUrlToMarkdown(url),
  ) {}

  async getPages(input: { pdfBytes: Buffer }): Promise<PageTextResult> {
    const url = `data:application/pdf;base64,${input.pdfBytes.toString("base64")}`;
    return pageTextFromOcrResult(await this.ocr(url));
  }
}

const knownGpcReferences = new Set(
  (gpcReferenceTable as Array<{ gpcRefNo: string }>).map((row) => row.gpcRefNo),
);

export function isKnownGpcReference(reference: string): boolean {
  return knownGpcReferences.has(reference);
}

export const ghgiAdapter = createGhgiAdapter({ isKnownGpcReference });

export const registry = createRegistry([ghgiAdapter]);
