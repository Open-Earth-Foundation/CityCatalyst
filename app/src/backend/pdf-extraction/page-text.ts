/** Per-page text and parsed Markdown tables, the material quotes are checked against. */
import { createHash } from "node:crypto";
import type { SourceArtifact } from "./contracts";

export interface ParsedTable {
  id: string;
  headers: string[];
  /** Data rows only; the header row is in `headers`. */
  rows: string[][];
}

export interface PageText {
  /** 1-based physical page. */
  page: number;
  text: string;
  tables: ParsedTable[];
}

export interface PageTextResult {
  pages: Map<number, PageText>;
  documentPages: number;
  producer: string;
  /** One source artifact per page of `pages`: its OCR text (`ocrArtifacts`). */
  sourceArtifacts: SourceArtifact[];
}

export interface PageTextSource {
  getPages(input: { pdfBytes: Buffer }): Promise<PageTextResult>;
}

const SEPARATOR_CELL = /^:?-{1,}:?$/;
const CELL_PIPE = /(?<!\\)\|/;

/** Splits one pipe row into trimmed cells, honouring `\|` escapes. */
function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  return body.split(CELL_PIPE).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => SEPARATOR_CELL.test(c));
}

interface TableBlock {
  headers: string[];
  separatorColumns: number;
  rows: string[][];
}

/** Find table boundaries even when OCR drops cells from some of the rows. */
function findTableBlocks(lines: string[]): TableBlock[] {
  const blocks: TableBlock[] = [];
  let i = 0;
  while (i + 1 < lines.length) {
    const separator = lines[i + 1];
    if (!CELL_PIPE.test(lines[i]) || !CELL_PIPE.test(separator)) {
      i += 1;
      continue;
    }
    const columns = splitRow(separator);
    if (!isSeparator(columns)) {
      i += 1;
      continue;
    }
    const headers = splitRow(lines[i]);
    const rows: string[][] = [];
    i += 2;
    // A row followed by a separator is the header of the next table.
    while (
      i < lines.length &&
      CELL_PIPE.test(lines[i]) &&
      !(
        i + 1 < lines.length &&
        CELL_PIPE.test(lines[i + 1]) &&
        isSeparator(splitRow(lines[i + 1]))
      )
    ) {
      rows.push(splitRow(lines[i]));
      i += 1;
    }
    blocks.push({
      headers,
      separatorColumns: columns.length,
      rows,
    });
  }
  return blocks;
}

/**
 * Parse tables whose delimiter and data rows agree with the header width.
 * The block can exist even when its cells cannot be trusted by column.
 */
export function parseMarkdownTables(
  pageMarkdown: string,
  page: number,
): ParsedTable[] {
  return findTableBlocks(pageMarkdown.split("\n"))
    .filter(
      ({ headers, separatorColumns, rows }) =>
        headers.length === separatorColumns &&
        rows.every((row) => row.length === headers.length),
    )
    .map(({ headers, rows }, index) => ({
      id: `p${page}_t${index + 1}`,
      headers,
      rows,
    }));
}

/**
 * One `ocr` artifact per page, "p<page>-ocr", with the SHA-256 of the page's
 * Markdown. It has no `storageRef` until the text is stored.
 */
export function ocrArtifacts(
  pages: Iterable<PageText>,
  producer: string,
): SourceArtifact[] {
  return [...pages].map(({ page, text }) => ({
    id: `p${page}-ocr`,
    type: "ocr",
    page,
    producer,
    contentHash: createHash("sha256").update(text).digest("hex"),
  }));
}

export function buildPageText(
  pages: Array<{ page: number; markdown: string }>,
  meta: { documentPages: number; producer: string },
): PageTextResult {
  const map = new Map<number, PageText>();
  for (const { page, markdown } of pages) {
    map.set(page, {
      page,
      text: markdown,
      tables: parseMarkdownTables(markdown, page),
    });
  }
  return {
    pages: map,
    ...meta,
    sourceArtifacts: ocrArtifacts(map.values(), meta.producer),
  };
}
