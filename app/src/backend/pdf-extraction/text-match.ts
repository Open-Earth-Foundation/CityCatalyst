import type { TextMatch } from "./verify-evidence";

/**
 * Composes accents, and folds ligatures only: full NFKC would also fold
 * superscripts and change a number. Removes `*` emphasis markup added by OCR,
 * which the LLM does not copy reliably, but keeps a `*` between digits. OCR also
 * breaks whitespace.
 */
export function normalizeForQuoteMatch(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[ﬀ-ﬆ]/g, (ligature) => ligature.normalize("NFKC"))
    .replace(/­/g, "")
    .replace(/(?<!\d)\*+|\*+(?![\d*])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Quote normalization shared with the CRVA plugin. The CRVA plugin's 10-character
 * quote minimum is not used here: a short quote such as "Bus: 42 t" can prove
 * its label, amount and unit, and the checks on each field decide the rest.
 */
export const defaultTextMatch: TextMatch = {
  normalize: normalizeForQuoteMatch,
};
