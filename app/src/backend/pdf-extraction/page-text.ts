/** Per-page text and parsed Markdown tables, the material quotes are checked against. */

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
}

export interface PageTextSource {
  getPages(input: { pdfBytes: Buffer }): Promise<PageTextResult>;
}

const SEPARATOR_CELL = /^:?-{1,}:?$/;

function isTableLine(line: string): boolean {
  return line.trim().startsWith("|");
}

/** Splits one pipe row into trimmed cells, honouring `\|` escapes. */
function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  return body
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => SEPARATOR_CELL.test(c));
}

/**
 * Parses GitHub-style pipe tables. A table whose rows do not all have the
 * header's cell count is dropped, since its cells cannot be trusted by column.
 */
export function parseMarkdownTables(
  pageMarkdown: string,
  page: number,
): ParsedTable[] {
  const lines = pageMarkdown.split(/\r?\n/);
  const tables: ParsedTable[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!isTableLine(lines[i])) {
      i += 1;
      continue;
    }
    const block: string[] = [];
    while (i < lines.length && isTableLine(lines[i])) {
      block.push(lines[i]);
      i += 1;
    }
    if (block.length < 2) continue;
    const headers = splitRow(block[0]);
    if (!isSeparator(splitRow(block[1]))) continue;
    const rows = block.slice(2).map(splitRow);
    if (rows.some((row) => row.length !== headers.length)) continue;
    tables.push({ id: `p${page}_t${tables.length + 1}`, headers, rows });
  }
  return tables;
}

/** Leave a boundary where a recognized table interrupts the page's prose. */
export function proseFromPage(page: PageText): string {
  if (page.tables.length === 0) return page.text;
  return page.text.replace(
    /^(?:[^\S\r\n]*\|[^\r\n]*(?:\r?\n|$))+/gm,
    (block) =>
      parseMarkdownTables(block, page.page).length > 0 ? "\uFFFC\n" : block,
  );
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
  return { pages: map, ...meta };
}
