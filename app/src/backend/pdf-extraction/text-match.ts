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

/**
 * Typography a model rewrites when it copies a quote: quote marks, dashes and
 * the minus sign, and bullets. Superscripts and subscripts stay apart, because
 * folding them changes a number ("10³" is not "103").
 */
const LOOSE: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201b": "'",
  "\u02bc": "'",
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u201f": '"',
  "\u2010": "-",
  "\u2011": "-",
  "\u2012": "-",
  "\u2013": "-",
  "\u2014": "-",
  "\u2015": "-",
  "\u2212": "-",
  "\u2022": "-",
  "\u25aa": "-",
  "\u25cf": "-",
  "\u25e6": "-",
  "\u2043": "-",
};

// The next character that is not whitespace is a letter.
const LETTER_NEXT = /\s*\p{L}/uy;

/**
 * The text with that typography folded and whitespace dropped, and for each
 * folded character its index in the text. A model drops or adds spaces when
 * it copies a quote ("2015(Gobierno", "G.y Rusticucci"), and OCR leaves one
 * where a hyphen breaks a word over two lines ("warning- system").
 *
 * Whitespace that separates words or numbers stays, as one space, because
 * joining them can change the meaning: between two letters ("now here" is
 * not "nowhere"), and before a digit after a digit or a dash ("1 200" is not
 * "12 00", and "– 1,200" is not the negative "-1,200").
 */
function looseText(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) {
      const last = folded.slice(-1);
      LETTER_NEXT.lastIndex = i;
      const separates =
        (/[\d-]/.test(last) && /\d/.test(text.slice(i + 1, i + 2))) ||
        (/\p{L}/u.test(last) && LETTER_NEXT.test(text));
      if (!separates) continue;
      folded += " ";
    } else folded += LOOSE[text[i]] ?? text[i];
    at.push(i);
  }
  return { folded, at };
}

/**
 * Where a quote is printed in normalized page text, as the page's own text:
 * the quote itself when printed as is, else the first span that differs from
 * it only in the typography and whitespace above, or null. Checks then read that span, so a
 * page's minus sign or dash keeps its meaning for the number next to it.
 */
export function locateQuote(text: string, quote: string): string | null {
  if (text.includes(quote)) return quote;
  const page = looseText(text);
  const target = looseText(quote).folded;
  const i = page.folded.indexOf(target);
  return i === -1
    ? null
    : text.slice(page.at[i], page.at[i + target.length - 1] + 1);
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
