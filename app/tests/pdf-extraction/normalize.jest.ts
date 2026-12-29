import Decimal from "decimal.js";
import {
  applyMultiplier,
  plainUnit,
  readNumber,
} from "@/backend/pdf-extraction/normalize";

describe("readNumber", () => {
  it.each([
    ["1200", "1,200", "1200"],
    ["1200.50", "1.200,50", "1200.5"],
    ["100000", "100\n000", "100000"],
    ["1850", "1'850", "1850"],
    ["1.200", "1.200", "1.2"],
    ["1200", "-1,200", "1200"],
    [".5", ".5", "0.5"],
  ])("reads %j for the printed %j as %j", (number, printed, expected) => {
    expect(readNumber(number, printed)?.toFixed()).toBe(expected);
  });

  it.each([
    [null, "1,200"],
    [undefined, "1,200"],
    ["", ""],
    ["", "NE"],
    ["1200.5", "1,200.50"],
    ["1300", "1,200"],
    ["120", "1,200"],
    ["-1200", "-1,200"],
    ["1,200", "1,200"],
    ["1.2e3", "1.2e3"],
    ["1200.", "1,200"],
  ])("does not read %j for the printed %j", (number, printed) => {
    expect(readNumber(number, printed)).toBeNull();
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
