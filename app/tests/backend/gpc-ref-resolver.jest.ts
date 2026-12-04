import { describe, expect, it } from "@jest/globals";
import {
  resolveGpcRefFromLabels,
  refForScope,
  resolveGpcRefNo,
  scopeFromLabel,
} from "@/util/GHGI/gpc-ref-resolver";
import { cases } from "../helpers/cases";

describe("scopeFromLabel", () => {
  it("reads CIRIS outside city boundary as scope 3", () => {
    expect(scopeFromLabel("Outside city boundary")).toBe(3);
    expect(
      scopeFromLabel("Emissions occurring outside the city boundary"),
    ).toBe(3);
  });
});

describe("resolveGpcRefNo fugitive transboundary", () => {
  it("maps CIRIS fugitive outside the city to I.7.3, not I.7.1", () => {
    expect(
      resolveGpcRefNo(
        "Stationary Energy",
        "Fugitive emissions",
        undefined,
        "Outside city boundary",
      ),
    ).toBe("I.7.3");
  });
});

describe("resolveGpcRefNo scope", () => {
  it("picks the reference for the scope label", () =>
    cases({
      "stores indirect grid electricity as scope 2": () => {
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Residential Buildings",
            "Electricity",
            "Indirect emissions",
          ),
        ).toBe("I.1.2");
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Commercial buildings & facilities",
            "Electricity",
            "Indirect emissions",
          ),
        ).toBe("I.2.2");
      },

      "keeps direct fuel combustion on scope 1": () => {
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Residential Buildings",
            "Natural gas",
            "Direct emissions",
          ),
        ).toBe("I.1.1");
      },

      "does not use the scope 1 row when the scope label is indirect": () => {
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Residential Buildings",
            undefined,
            "Indirect emissions",
          ),
        ).toBe("I.1.2");
      },

      "maps CRF energy generation to generation supplied to the grid": () => {
        expect(
          resolveGpcRefNo(
            "Energy generation",
            "Electricity-only generation",
            "Fuel type 1 (Liquid fuels)",
            "Direct emissions",
          ),
        ).toBe("I.4.4");
        expect(
          resolveGpcRefNo(
            "Energy generation",
            "Electricity-only generation",
            "Electricity",
            "Indirect emissions",
          ),
        ).toBe("I.4.2");
      },

      "returns null when the sector is not in the GPC table": () => {
        expect(
          resolveGpcRefNo(
            "Not a sector",
            "Nope",
            "Natural gas",
            "Direct emissions",
          ),
        ).toBeNull();
      },
    }));
});

describe("resolveGpcRefFromLabels", () => {
  it("uses the left side of a transport sub-sector split and the scope label", () => {
    expect(
      resolveGpcRefFromLabels({
        sector: "Transportation",
        subsector: "On-road > Passenger car",
        fuelTypeOrActivity: "Electricity",
        scopeLabel: "Indirect emissions",
      }),
    ).toBe("II.1.2");
    expect(
      resolveGpcRefFromLabels({
        sector: "Transportation",
        subsector: "Rail > Other/uncategorized",
        fuelTypeOrActivity: "Diesel oil",
        scopeLabel: "Direct emissions",
      }),
    ).toBe("II.2.1");
  });
});

describe("resolveGpcRefNo for PDF extraction rows (CC-1008)", () => {
  it("resolves rows that carry a numeric scope", () =>
    cases({
      "puts scope 2 and scope 3 of Auckland Table A-1 on their own references":
        () => {
          const sector = "Stationary Energy";
          const subsector =
            "Commercial And Institutional Buildings And Facilities";
          expect(resolveGpcRefNo(sector, subsector, undefined, "1")).toBe(
            "I.2.1",
          );
          expect(resolveGpcRefNo(sector, subsector, undefined, "2")).toBe(
            "I.2.2",
          );
          expect(resolveGpcRefNo(sector, subsector, undefined, "3")).toBe(
            "I.2.3",
          );
          expect(
            resolveGpcRefNo("Transportation", "Aviation", undefined, "3"),
          ).toBe("II.4.3");
        },

      "puts energy generation supplied to the grid on I.4.4, not I.4.1": () => {
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Energy Industries",
            "Energy generation supplied to the grid",
            "1",
          ),
        ).toBe("I.4.4");
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Energy industries",
            "Generation of grid-supplied energy",
            "Direct emissions",
          ),
        ).toBe("I.4.4");
        expect(
          resolveGpcRefNo(
            "Stationary Energy",
            "Energy Industries",
            undefined,
            "1",
          ),
        ).toBe("I.4.1");
      },
    }));
});

describe("refForScope", () => {
  it("looks the reference up by sub-sector and scope", () =>
    cases({
      "finds the reference for a sub-sector and scope": () => {
        expect(
          refForScope("Stationary Energy", "Residential Buildings", 2),
        ).toBe("I.1.2");
        expect(
          refForScope("stationary-energy", "non-specified-sources", 3),
        ).toBe("I.6.3");
      },

      "reads scope from the table, not from the last digit": () => {
        // III.1.2 is scope 3, which proves the last digit is not the scope.
        expect(refForScope("waste", "solid-waste-disposal", 3)).toBe("III.1.2");
      },

      "returns null when the sub-sector has no row for that scope": () => {
        expect(
          refForScope(
            "industrial-processes-and-product-uses-ippu",
            "emissions-from-product-use-occurring-within-the-city-boundary",
            2,
          ),
        ).toBeNull();
        expect(refForScope("", "", 2)).toBeNull();
      },
    }));
});
