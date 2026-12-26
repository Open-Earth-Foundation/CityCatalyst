import {
  locateQuote,
  normalizeForQuoteMatch,
} from "@/backend/pdf-extraction/text-match";
import type { CrvaDraftValue, CrvaDroppedValue } from "./draft-schema";

/** A shorter quote matches by chance, so it proves nothing about the value. */
const MIN_QUOTE_CHARS = 10;

/** Whether a quote occurs in normalized text; null when too short to tell. */
export function isQuoteInText(
  quote: string,
  normalizedText: string,
): boolean | null {
  const normalizedQuote = normalizeForQuoteMatch(quote);
  return normalizedQuote.length < MIN_QUOTE_CHARS
    ? null
    : normalizedText.includes(normalizedQuote);
}

export function verifyQuotes(
  values: CrvaDraftValue[],
  pages: ReadonlyMap<number, string>,
): { verified: CrvaDraftValue[]; dropped: CrvaDroppedValue[] } {
  const normalizedPages = new Map(
    [...pages].map(([page, text]) => [page, normalizeForQuoteMatch(text)]),
  );
  const verified: CrvaDraftValue[] = [];
  const dropped: CrvaDroppedValue[] = [];

  for (const value of values) {
    const { fieldId, source } = value;
    const quote = normalizeForQuoteMatch(source.quote);
    const report = { fieldId, page: source.page, quote: source.quote };
    if (quote.length < MIN_QUOTE_CHARS) {
      dropped.push({ ...report, reason: "quote_too_short" });
    } else if (
      locateQuote(normalizedPages.get(source.page) ?? "", quote) !== null
    ) {
      verified.push(value);
    } else {
      dropped.push({ ...report, reason: "quote_not_on_page" });
    }
  }

  return { verified, dropped };
}
