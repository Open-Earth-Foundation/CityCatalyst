/** How quotes are normalized before they are compared with the page text. */
export interface TextMatch {
  normalize(text: string): string;
}

/**
 * Composes accents, and folds ligatures only: full NFKC would also fold
 * superscripts and change a number. Removes `*` emphasis markup added by OCR,
 * which the LLM does not copy reliably, but keeps a `*` between digits. OCR also
 * breaks whitespace.
 */
export function normalizeForQuoteMatch(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\ufb00-\ufb06]/g, (ligature) => ligature.normalize("NFKC"))
    .replace(/\u00ad/g, "")
    .replace(/(?<!\d)\*+|\*+(?![\d*])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether no letter or digit stands right before `start` or right after `end`. */
export const standalone = (text: string, start: number, end: number) =>
  !/[\p{L}\p{N}]/u.test(text.charAt(start - 1)) &&
  !/[\p{L}\p{N}]/u.test(text.charAt(end));

/** Start of each occurrence; none for an empty target. */
export function quoteStarts(text: string, target: string): number[] {
  const found: number[] = [];
  if (target === "") return found;
  for (
    let i = text.indexOf(target);
    i !== -1;
    i = text.indexOf(target, i + 1)
  ) {
    found.push(i);
  }
  return found;
}

/** Start of each occurrence not flanked by a letter or digit, so "Zone 1" is not in "Zone 12". */
export function occurrences(text: string, target: string): number[] {
  return quoteStarts(text, target).filter((i) =>
    standalone(text, i, i + target.length),
  );
}

/** Whether the needle is in the text as a whole token, once both are normalized. */
export const occurs = (haystack: string, needle: string, tm: TextMatch) =>
  occurrences(tm.normalize(haystack), tm.normalize(needle)).length > 0;

/**
 * Quote normalization shared with the CRVA plugin. The CRVA plugin's 10-character
 * quote minimum is not used here: a short quote such as "Bus: 42 t" can prove
 * its label, amount and unit, and the checks on each field decide the rest.
 */
export const defaultTextMatch: TextMatch = {
  normalize: normalizeForQuoteMatch,
};
