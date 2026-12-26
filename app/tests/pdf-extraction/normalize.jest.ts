import Decimal from "decimal.js";
import {
  applyMultiplier,
  inferNumberFormat,
  parsePrintedNumber,
  plainUnit,
} from "@/backend/pdf-extraction/normalize";

describe("inferNumberFormat", () => {
  it.each([
    [["Total 1,200.5 tCO2e"], "en-US", "document"],
    [["Summe 1.200,5 t"], "de-DE", "document"],
    [["1,234,567 t"], "en-US", "document"], // same separator twice
    [["Residential 1200.5 tCO2e"], "en-US", "document"], // separator not followed by 3 digits
    [["Anteil 0,5"], "de-DE", "document"],
    [["Total 196,407"], null, "none"],
    [["1,200.5", "1.200,5"], null, "conflict"],
  ])("%j -> %s (%s)", (texts, format, basis) => {
    expect(inferNumberFormat(texts as string[])).toEqual({ format, basis });
  });
  it("uses the caller hint only when the document is silent", () => {
    expect(inferNumberFormat(["Total 196,407"], "en-US")).toEqual({
      format: "en-US",
      basis: "caller",
    });
    expect(inferNumberFormat(["1.200,5"], "en-US")).toEqual({
      format: "de-DE",
      basis: "document",
    });
  });
  it("ignores date-like tokens", () => {
    expect(inferNumberFormat(["Report of 10.12.2026"])).toEqual({
      format: null,
      basis: "none",
    });
  });
});

describe("parsePrintedNumber", () => {
  it("parses 100.000,00 as de-DE", () => {
    const r = parsePrintedNumber("100.000,00", "de-DE");
    expect(r.ok && r.value.toFixed(2)).toBe("100000.00");
  });
  it("parses 1,200 as 1200 under en-US and refuses it with no format", () => {
    const en = parsePrintedNumber("1,200", "en-US");
    expect(en.ok && en.value.toString()).toBe("1200");
    expect(parsePrintedNumber("1,200", null)).toEqual({
      ok: false,
      issue: "ambiguous_number_format",
    });
  });
  it("parses a separator-free number with no format", () => {
    const r = parsePrintedNumber("3400", null);
    expect(r.ok && r.numberFormat).toBe("none");
  });
  it("keeps the sign, including a Unicode minus", () => {
    for (const p of ["-1,200", "−1,200"]) {
      const r = parsePrintedNumber(p, "en-US");
      expect(r.ok && r.value.toString()).toBe("-1200");
    }
  });
  it.each(["\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015"])(
    "reads a leading typographic dash %j as the hyphen-minus",
    (dash) => {
      expect(parsePrintedNumber(`${dash}1,313,386`, "en-US")).toEqual(
        parsePrintedNumber("-1,313,386", "en-US"),
      );
      expect(parsePrintedNumber(`${dash}1 200`, null)).toEqual(
        parsePrintedNumber("-1 200", null),
      );
    },
  );
  it("does not guess that parentheses mean negative", () => {
    expect(parsePrintedNumber("(1,200)", "en-US")).toEqual({
      ok: false,
      issue: "ambiguous_number_format",
    });
  });
  it.each(["2022 125", "0 500", "01 250"])(
    "refuses a malformed grouping in %s",
    (token) => {
      expect(parsePrintedNumber(token, null).ok).toBe(false);
    },
  );

  it("accepts space-grouped digits", () => {
    const r = parsePrintedNumber("1 200,5", "de-DE");
    expect(r.ok && r.value.toString()).toBe("1200.5");
  });
  it("refuses text that does not fit the format", () => {
    for (const [p, f] of [
      ["1.200,5", "en-US"],
      ["1,20", "en-US"],
      ["abc", "en-US"],
    ] as const) {
      expect(parsePrintedNumber(p, f)).toEqual({
        ok: false,
        issue: "ambiguous_number_format",
      });
    }
  });
});

describe("plainUnit", () => {
  it("trims and collapses whitespace", () => {
    expect(plainUnit("  MWh ")).toBe("MWh");
    expect(plainUnit("t\u00a0 CO2e")).toBe("t CO2e");
  });
  it.each([[null], [""], ["   "]])("%j is no unit", (p) =>
    expect(plainUnit(p)).toBeNull(),
  );
});

describe("grouped-number head group (R27)", () => {
  it.each([
    ["0.500", "de-DE"],
    ["0,500", "en-US"],
    ["0.500,5", "de-DE"],
    ["01,200", "en-US"],
    ["1234,567,890", "en-US"],
    ["1234.567,5", "de-DE"],
  ] as const)("refuses %s under %s instead of reading it grouped", (p, f) => {
    expect(parsePrintedNumber(p, f)).toEqual({
      ok: false,
      issue: "ambiguous_number_format",
    });
  });

  it("still reads a decimal with a zero head", () => {
    const r = parsePrintedNumber("0,5", "de-DE");
    expect(r.ok && r.value.toString()).toBe("0.5");
    const en = parsePrintedNumber("0.500", "en-US");
    expect(en.ok && en.value.toString()).toBe("0.5");
  });

  it.each([["1234,567,890"], ["1234.567,5"], ["0,500.5"], ["01.200.300"]])(
    "%s is no evidence of a format",
    (token) => {
      expect(inferNumberFormat([token])).toEqual({
        format: null,
        basis: "none",
      });
    },
  );
});

describe("applyMultiplier", () => {
  it("multiplies exactly by a power of ten", () => {
    expect(applyMultiplier(new Decimal("1.25"), 1_000_000).toFixed()).toBe(
      "1250000",
    );
  });
  it.each([1, 1500, 0.1, -1000])("throws on %s, which is no scale", (m) => {
    expect(() => applyMultiplier(new Decimal(5), m)).toThrow(
      "not a power of ten",
    );
  });
});
