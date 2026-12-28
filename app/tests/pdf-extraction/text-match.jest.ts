import { describe, expect, it } from "@jest/globals";
import {
  defaultTextMatch,
  normalizeForQuoteMatch,
} from "@/backend/pdf-extraction/text-match";

describe("normalizeForQuoteMatch", () => {
  it.each([
    [
      "composes decomposed accents",
      "planificacio\u0301n",
      "planificaci\u00f3n",
    ],
    ["folds ligatures", "plani\ufb01cacio\u0301n", "planificaci\u00f3n"],
    ["drops soft hyphens", "plani\u00adficaci\u00f3n", "planificaci\u00f3n"],
    ["drops OCR emphasis", "**Desempleo.** Tasa", "Desempleo. Tasa"],
    ["keeps a star between digits", "muro de 3*4 m", "muro de 3*4 m"],
    ["collapses and trims whitespace", "  Lagos\n\t state  ", "Lagos state"],
    ["keeps superscripts", "10\u00b3 m", "10\u00b3 m"],
  ])("%s", (_case, text, expected) => {
    expect(normalizeForQuoteMatch(text)).toBe(expected);
  });

  it("is the default text match", () => {
    expect(defaultTextMatch.normalize(" a\u00adb ")).toBe("ab");
  });
});
