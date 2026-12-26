import { describe, expect, it } from "@jest/globals";
import {
  defaultTextMatch,
  locateQuote,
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

// Cases come from CRVA eval runs, where a model copied the quote with
// different typography than the OCR printed.
describe("locateQuote", () => {
  it("returns the quote when the page prints it as is", () => {
    expect(locateQuote("Total: 1,200 tCO2e in 2019.", "1,200 tCO2e")).toBe(
      "1,200 tCO2e",
    );
  });

  it("returns an empty quote as found, like String.includes", () => {
    expect(locateQuote("any page", "")).toBe("");
  });

  it.each([
    ["O\u2019Neill", "O'Neill"],
    ["O\u2018Neill", "O'Neill"],
    ["O\u201bNeill", "O'Neill"],
    ["O\u02bcNeill", "O'Neill"],
    ["O'Neill", "O\u2019Neill"],
    ["\u201cheat island\u201d", '"heat island"'],
    ["\u201eheat island\u201f", '"heat island"'],
    ['"heat island"', "\u201cheat island\u201d"],
  ])("matches %j and %j as the same quote marks", (page, quote) => {
    expect(locateQuote(`Study by ${page} (2015).`, quote)).toBe(page);
  });

  it.each([
    "\u2010",
    "\u2011",
    "\u2012",
    "\u2013",
    "\u2014",
    "\u2015",
    "\u2212",
  ])("matches the dash U+%s with a hyphen", (dash) => {
    const page = `climate${dash}resilient`;
    expect(locateQuote(`A ${page} plan`, "climate-resilient")).toBe(page);
    expect(locateQuote(`A climate-resilient plan`, page)).toBe(
      "climate-resilient",
    );
  });

  it.each(["\u2022", "\u25aa", "\u25cf", "\u25e6", "\u2043"])(
    "matches the bullet %j with a hyphen",
    (bullet) => {
      expect(locateQuote(`Risks: ${bullet} floods`, "- floods")).toBe(
        `${bullet} floods`,
      );
    },
  );

  it("keeps whitespace that ends the text", () => {
    expect(locateQuote("a warning- ", "warning\u2010")).toBe("warning-");
  });

  it("matches a bullet that opens the text", () => {
    expect(locateQuote("\u2022 floods and heat", "- floods")).toBe(
      "\u2022 floods",
    );
  });

  it("returns the page's own text, with the page's dash before a number", () => {
    // Checks read this span, so a dash keeps its meaning for the sign.
    expect(locateQuote("Balance: \u22121,200 tCO2e", "Balance: -1,200")).toBe(
      "Balance: \u22121,200",
    );
  });

  it("joins a word the page broke after a hyphen at a line end", () => {
    expect(
      locateQuote("guidance on warning- system design", "warning-system"),
    ).toBe("warning- system");
  });

  it("joins a word the quote broke after a hyphen", () => {
    expect(
      locateQuote("guidance on warning-system design", "warning- system"),
    ).toBe("warning-system");
  });

  it("joins after a typographic dash and before a capital letter", () => {
    expect(
      locateQuote("Rio de la Plata\u2013 Riachuelo", "Plata-Riachuelo"),
    ).toBe("Plata\u2013 Riachuelo");
  });

  // Quotes from CRVA eval runs where the model dropped or added a space.
  it.each([
    [
      "after a closing parenthesis",
      "(fluviales/costeras) ocasionan",
      "costeras)ocasionan",
      "costeras) ocasionan",
    ],
    [
      "after an initial",
      "Almeira, G. y Rusticucci",
      "G.y Rusticucci",
      "G. y Rusticucci",
    ],
    [
      "between a year and a parenthesis",
      "periodo 1970-2015 (Gobierno",
      "1970-2015(Gobierno",
      "1970-2015 (Gobierno",
    ],
    ["before a hyphen", "warning -system", "warning-system", "warning -system"],
    ["between a letter and a digit", "in Scope 1", "in Scope1", "in Scope 1"],
  ])(
    "matches a quote with a space dropped or added %s",
    (_case, page, quote, span) => {
      expect(locateQuote(page, quote)).toBe(span);
    },
  );

  it.each([
    // Joining or splitting words can reverse the meaning ("now here").
    ["dropped between two words", "el clima de CABA es", "el clima deCABA es"],
    [
      "dropped between now and here",
      "Flood risk is now here.",
      "Flood risk is nowhere.",
    ],
    [
      "added inside a word",
      "Flood risk is nowhere.",
      "Flood risk is now here.",
    ],
    ["added inside the quote", "warningsystem design", "warning system"],
    ["between two digits", "period 2015 2016", "period 20152016"],
    [
      "inside a number with a space for thousands",
      "total 1 200 t",
      "total 12 00 t",
    ],
    [
      "between a dash and a digit",
      "Net change \u2013 1,200 t",
      "Net change -1,200 t",
    ],
    [
      "after a hyphen before a digit",
      "Scope- 1 emissions",
      "Scope-1 emissions",
    ],
    [
      "after a hyphen between two years",
      "2013- 2019 period",
      "2013-2019 period",
    ],
  ])("keeps the space %s", (_case, page, quote) => {
    expect(locateQuote(page, quote)).toBeNull();
  });

  it.each([
    [
      "a changed digit",
      "emissions were 1,280 tCO2e",
      "emissions were 1,200 tCO2e",
    ],
    [
      "a missing word",
      "emissions were not 1,200 tCO2e",
      "emissions were 1,200 tCO2e",
    ],
    ["an OCR letter for a digit", "the C4O network", "the C40 network"],
    [
      "a misspelled word",
      "World Health Organization",
      "World Health Organzation",
    ],
    [
      "a different punctuation mark",
      "planning: Five Principles",
      "planning; Five Principles",
    ],
  ])("does not match %s", (_case, page, quote) => {
    expect(locateQuote(page, quote)).toBeNull();
  });

  it("does not fold superscripts, which would change a number", () => {
    expect(
      locateQuote("a volume of 10\u00b3 m", "a volume of 103 m"),
    ).toBeNull();
  });

  it("returns the first place the quote is printed", () => {
    expect(locateQuote("O\u2019Neill and O\u02bcNeill", "O'Neill")).toBe(
      "O\u2019Neill",
    );
  });

  it("maps a span with several differences back to the page", () => {
    const page =
      "Intro. \u201cWarm\u2010 ing\u201d \u2014 per O\u2019Neill. End.";
    expect(locateQuote(page, '"Warm-ing" - per O\'Neill.')).toBe(
      "\u201cWarm\u2010 ing\u201d \u2014 per O\u2019Neill.",
    );
  });
});
