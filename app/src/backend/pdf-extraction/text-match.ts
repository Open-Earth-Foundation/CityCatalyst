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

/**
 * The text with that typography folded, and for each folded character its
 * index in the text. Whitespace between a letter and a dash on one side and a
 * letter on the other is dropped: OCR leaves it where a hyphen breaks a word
 * over two lines ("warning-\nsystem"). Never next to a digit, so number groups
 * stay apart.
 */
function looseText(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const brokenWord =
      /\s/.test(text[i]) &&
      folded.endsWith("-") &&
      /\p{L}/u.test(folded.at(-2) ?? "") &&
      /\p{L}/u.test(text[i + 1] ?? "");
    if (brokenWord) continue;
    folded += LOOSE[text[i]] ?? text[i];
    at.push(i);
  }
  return { folded, at };
}

/**
 * Where a quote is printed in normalized page text, as the page's own text:
 * the quote itself when printed as is, else the first span that differs from
 * it only in the typography above, or null. Checks then read that span, so a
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

/**
 * Quote normalization shared with the CRVA plugin. The CRVA plugin's 10-character
 * quote minimum is not used here: a short quote such as "Bus: 42 t" can prove
 * its label, amount and unit, and the checks on each field decide the rest.
 */
export const defaultTextMatch: TextMatch = {
  normalize: normalizeForQuoteMatch,
};
