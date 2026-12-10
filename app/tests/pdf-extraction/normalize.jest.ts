import Decimal from "decimal.js";
import {
  canonicalUnit,
  convertToTarget,
  inferNumberFormat,
  parsePrintedNumber,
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
  it("does not guess that parentheses mean negative", () => {
    expect(parsePrintedNumber("(1,200)", "en-US")).toEqual({
      ok: false,
      issue: "ambiguous_number_format",
    });
  });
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

describe("units", () => {
  it.each([
    ["tCO2e", "t_CO2e"],
    ["t CO₂e", "t_CO2e"],
    ["tonnes CO2-eq", "t_CO2e"],
    ["metric tonnes CO₂e", "t_CO2e"],
    ["kg CO2e", "kg_CO2e"],
    ["ktCO2e", "kt_CO2e"],
    ["MtCO2e", "Mt_CO2e"],
  ])("%s -> %s", (p, u) => expect(canonicalUnit(p)).toBe(u));
  it.each([[null], [""], ["MWh"], ["t"], ["tCO2"]])("%s is unsupported", (p) =>
    expect(canonicalUnit(p as string | null)).toBeNull(),
  );
  it.each(["constructor CO2e", "__proto__ CO2e", "toString CO2e"])(
    "%s is unsupported (no prototype keys)",
    (p) => expect(canonicalUnit(p)).toBeNull(),
  );
  it("converts 100000.00 kg to 100 t with kg_to_t@1", () => {
    expect(
      convertToTarget(new Decimal("100000.00"), "kg_CO2e", "t_CO2e"),
    ).toEqual({ value: "100", unit: "t_CO2e", rule: "kg_to_t@1" });
  });
  it("converts kt and Mt", () => {
    expect(convertToTarget(new Decimal("1.5"), "kt_CO2e", "t_CO2e").value).toBe(
      "1500",
    );
    expect(convertToTarget(new Decimal("2"), "Mt_CO2e", "t_CO2e").value).toBe(
      "2000000",
    );
  });
  it("keeps tonnes unchanged and does not lose digits on large values", () => {
    expect(convertToTarget(new Decimal("7"), "t_CO2e", "t_CO2e").rule).toBe(
      "identity@1",
    );
    expect(
      convertToTarget(
        new Decimal("123456789012345678901.5"),
        "kt_CO2e",
        "t_CO2e",
      ).value,
    ).toBe("123456789012345678901500");
  });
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
