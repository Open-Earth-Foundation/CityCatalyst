import Decimal from "decimal.js";
import type { StoredObservation } from "@/backend/pdf-extraction/contracts";
import { convert } from "@/backend/pdf-extraction/normalize";
import {
  checkComparableTotals,
  checkScopeResolved,
  createGpcReferenceCheck,
} from "@/backend/pdf-extraction/adapters/ghgi-inventory/checks";
import { ghgiContextSchema } from "@/backend/pdf-extraction/adapters/ghgi-inventory/schemas";
import { co2eConversion } from "@/backend/pdf-extraction/adapters/ghgi-inventory/units";
import {
  ghgiAdapter,
  isKnownGpcReference,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { loadAdapterPrompt } from "@/backend/pdf-extraction/registry";
import * as z from "zod/v4";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_TEXT,
  scopeReading,
  unitReading,
} from "./fixtures/interpretations";

function obs(
  n: number,
  normalized: string | null,
  opts: {
    componentOf?: number | null;
    scope?: string | null;
    /** The model's scope reading; defaults to the one the printed scope names. */
    scopeReading?: string | null;
    year?: string | null;
    reference?: string | null;
    notation?: string;
    /** The model's reading of the printed number; without it the figure has no rounding step. */
    number?: string;
    multiplier?: number;
    /** The model's unit reading; defaults to tonnes. */
    unit?: string;
  } = {},
): StoredObservation {
  const scope = opts.scope === undefined ? "Scope 1" : opts.scope;
  return {
    observationId: `obs_${n}`,
    fieldId: "ghgi.emissions_cell",
    printed: {
      value: opts.notation ?? normalized ?? "x",
      unit: "t",
      scope,
      year: opts.year === undefined ? "2022" : opts.year,
      rowLabel: null,
      reference: opts.reference ?? null,
    },
    claimEvidence: {},
    componentOf: opts.componentOf ?? null,
    group: null,
    notation: opts.notation ?? null,
    parsed:
      opts.number === undefined
        ? null
        : { value: normalized ?? "0", unit: opts.unit ?? "t_CO2e" },
    normalized: normalized
      ? { value: normalized, unit: "t_CO2e", rule: "identity" }
      : null,
    interpretation: {
      ...(opts.notation ? AFFIRMED_TEXT : AFFIRMED_AMOUNT),
      number: opts.number ?? null,
      multiplier: opts.multiplier ?? null,
      readings: {
        scope:
          opts.scopeReading === undefined
            ? scopeReading(scope)
            : opts.scopeReading,
        year: null,
      },
    },
    acceptance: "accepted",
    verification: { fields: {}, ruleVersion: "6+3" },
  };
}

describe("checkComparableTotals", () => {
  it("flags a gap between a reported total and its components", () => {
    const issues = checkComparableTotals([
      obs(1, "100"),
      obs(2, "40", { componentOf: 0 }),
      obs(3, "35", { componentOf: 0 }),
      obs(4, "20", { componentOf: 0 }),
    ]);
    expect(issues).toEqual([
      expect.objectContaining({
        code: "ghgi.total_mismatch",
        observationId: "obs_1",
        detail: {
          reportedTotal: "100",
          componentSum: "95",
          difference: "5",
          allowance: "0",
          componentIds: "obs_2,obs_3,obs_4",
        },
      }),
    ]);
  });

  describe("rounding of the printed figures", () => {
    const kt = (n: number, tonnes: string, number: string, componentOf = 0) =>
      obs(n, tonnes, { number, unit: "kt_CO2e", componentOf });

    it("stays silent when rounding explains the gap", () => {
      // Merton 2021: the total prints 692 kt, its ten components add up to 692.3.
      expect(
        checkComparableTotals([
          obs(1, "692000", { number: "692", unit: "kt_CO2e" }),
          kt(2, "70000", "70"),
          kt(3, "232000", "232"),
          kt(4, "98000", "98"),
          kt(5, "81000", "81"),
          kt(6, "23000", "23"),
          kt(7, "166000", "166"),
          kt(8, "300", "0.3"),
          kt(9, "-200", "0.2"),
          kt(10, "22000", "22"),
          kt(11, "200", "0.2"),
        ]),
      ).toEqual([]);
    });

    it("flags a gap larger than the rounding", () => {
      const issues = checkComparableTotals([
        obs(1, "692000", { number: "692", unit: "kt_CO2e" }),
        kt(2, "462600", "462.6"),
        kt(3, "230500", "230.5"),
      ]);
      expect(issues).toEqual([
        expect.objectContaining({
          code: "ghgi.total_mismatch",
          observationId: "obs_1",
          detail: {
            reportedTotal: "692000",
            componentSum: "693100",
            difference: "-1100",
            allowance: "600",
            componentIds: "obs_2,obs_3",
          },
        }),
      ]);
    });

    it("counts the scale in the step of a figure", () => {
      // "1.2 million" is rounded to 100,000.
      expect(
        checkComparableTotals([
          obs(1, "1200000", { number: "1.2", multiplier: 1000000 }),
          obs(2, "700000", { number: "700000", componentOf: 0 }),
          obs(3, "540000", { number: "540000", componentOf: 0 }),
        ]),
      ).toEqual([]);
    });

    it("flags a small gap between figures with decimals", () => {
      const [issue] = checkComparableTotals([
        obs(1, "100", { number: "100.0" }),
        obs(2, "60", { number: "60.0", componentOf: 0 }),
        obs(3, "41", { number: "41.0", componentOf: 0 }),
      ]);
      expect(issue.detail).toMatchObject({
        difference: "-1",
        allowance: "0.15",
      });
    });

    it("gives no allowance to a figure without a reading of its number", () => {
      const [issue] = checkComparableTotals([
        obs(1, "100", { number: "100.0" }),
        obs(2, "60", { number: "60.0", componentOf: 0 }),
        obs(3, "41", { componentOf: 0 }),
      ]);
      expect(issue.detail).toMatchObject({
        difference: "-1",
        allowance: "0.1",
      });
    });
  });

  it("stays silent when components add up", () => {
    expect(
      checkComparableTotals([
        obs(1, "100"),
        obs(2, "40", { componentOf: 0 }),
        obs(3, "35", { componentOf: 0 }),
        obs(4, "25", { componentOf: 0 }),
      ]),
    ).toEqual([]);
  });

  it("skips components that are not normalized or differ in scope or year", () => {
    expect(
      checkComparableTotals([
        obs(1, "100"),
        obs(2, null, { componentOf: 0 }),
        obs(3, "20", { componentOf: 0, scope: "2" }),
        obs(4, "20", { componentOf: 0, year: "2021" }),
      ]),
    ).toEqual([]);
  });

  it("skips the total when a component is not normalized", () => {
    expect(
      checkComparableTotals([
        obs(1, "100"),
        obs(2, "60", { componentOf: 0 }),
        obs(3, null, { componentOf: 0 }),
      ]),
    ).toEqual([]);
  });

  it("skips the total when a component differs in scope", () => {
    expect(
      checkComparableTotals([
        obs(1, "100"),
        obs(2, "60", { componentOf: 0 }),
        obs(3, "30", { componentOf: 0 }),
        obs(4, "20", { componentOf: 0, scope: "2" }),
      ]),
    ).toEqual([]);
  });

  it("skips the total when it is not normalized", () => {
    expect(
      checkComparableTotals([obs(1, null), obs(2, "60", { componentOf: 0 })]),
    ).toEqual([]);
  });

  it("ignores an observation that points at itself", () => {
    expect(checkComparableTotals([obs(1, "100", { componentOf: 0 })])).toEqual(
      [],
    );
  });

  it("reports only the total that is off when there are two", () => {
    const issues = checkComparableTotals([
      obs(1, "100"),
      obs(2, "100", { componentOf: 0 }),
      obs(3, "50"),
      obs(4, "45", { componentOf: 2 }),
    ]);
    expect(issues).toEqual([
      expect.objectContaining({
        code: "ghgi.total_mismatch",
        observationId: "obs_3",
        detail: {
          reportedTotal: "50",
          componentSum: "45",
          difference: "5",
          allowance: "0",
          componentIds: "obs_4",
        },
      }),
    ]);
  });

  it("neither adds a notation component nor counts it as zero", () => {
    // 100 against 60 would be a mismatch if NE counted as zero.
    expect(
      checkComparableTotals([
        obs(1, "100"),
        obs(2, "60", { componentOf: 0 }),
        obs(3, null, { componentOf: 0, notation: "NE" }),
      ]),
    ).toEqual([]);
    expect(
      checkComparableTotals([
        obs(1, null, { notation: "IE" }),
        obs(2, "60", { componentOf: 0 }),
      ]),
    ).toEqual([]);
  });

  it("does not throw for a componentOf index that does not exist", () => {
    expect(
      checkComparableTotals([obs(1, "100"), obs(2, "5", { componentOf: 9 })]),
    ).toEqual([]);
  });
});

describe("createGpcReferenceCheck", () => {
  const check = createGpcReferenceCheck(isKnownGpcReference);

  it("flags a GPC reference that is not in the reference table", () => {
    expect(check([obs(1, "1", { reference: "Z.9.9" })])).toEqual([
      expect.objectContaining({
        code: "ghgi.unknown_reference",
        field: "reference",
      }),
    ]);
  });

  it("accepts I.1.1", () => {
    expect(check([obs(1, "1", { reference: "I.1.1" })])).toEqual([]);
  });

  it("checks the reference of a notation", () => {
    expect(
      check([obs(1, null, { notation: "NE", reference: "Z.9.9" })]),
    ).toEqual([expect.objectContaining({ code: "ghgi.unknown_reference" })]);
  });

  it("ignores observations without a reference", () => {
    expect(check([obs(1, "1")])).toEqual([]);
  });
});

describe("checkScopeResolved", () => {
  it.each<[string | null, string | null]>([
    [null, null],
    ["Scope 1+2", "combined"],
    ["Escopo 1 e 2", "combined"],
    ["Alcance 1 y 2", "combined"],
    ["Other", "unclear"],
    ["Scope 4", "unclear"],
    ["Scope 1", null],
    [null, "1"],
  ])("flags the printed scope %j read as %j", (scope, reading) => {
    expect(
      checkScopeResolved([obs(1, "1", { scope, scopeReading: reading })]),
    ).toEqual([
      {
        id: "i1",
        code: "ghgi.scope_unresolved",
        observationId: "obs_1",
        field: "scope",
      },
    ]);
  });

  it.each<[string, string]>([
    ["Scope 1", "1"],
    ["scope1", "1"],
    ["SCOPE 3", "3"],
    ["Escopo 1", "1"],
    ["Alcance 2", "2"],
    ["1", "1"],
  ])("accepts the printed scope %j read as %j", (scope, reading) => {
    expect(
      checkScopeResolved([obs(1, "1", { scope, scopeReading: reading })]),
    ).toEqual([]);
  });

  it("numbers issues in output order", () => {
    expect(
      checkScopeResolved([
        obs(1, "1", { scope: null }),
        obs(2, "1", { scope: "Scope 1" }),
        obs(3, "1", { scope: "Other" }),
      ]).map((i) => [i.id, i.observationId]),
    ).toEqual([
      ["i1", "obs_1"],
      ["i2", "obs_3"],
    ]);
  });

  it("is part of the GHGI adapter checks", () => {
    expect(ghgiAdapter.checks).toContain(checkScopeResolved);
  });
});

describe("ghgiContextSchema", () => {
  it("validates context", () => {
    expect(ghgiContextSchema.safeParse({ reportingYear: 2022 }).success).toBe(
      true,
    );
    expect(ghgiContextSchema.safeParse({}).success).toBe(false);
  });
});

describe("ghgi adapter output schema", () => {
  it("declares one number field and a strict JSON Schema", () => {
    expect(ghgiAdapter.fields.map((f) => f.id)).toEqual([
      "ghgi.emissions_cell",
    ]);
    const json = z.toJSONSchema(ghgiAdapter.outputSchema) as JsonSchemaNode;
    const observation = json.properties.observations.items;
    expect(observation.additionalProperties).toBe(false);
    expect(observation.properties.printed.additionalProperties).toBe(false);
    expect(observation.properties.fieldId.enum).toEqual([
      "ghgi.emissions_cell",
    ]);
    expect(observation.properties.valueKind.enum).toEqual([
      "value",
      "notation",
    ]);
  });

  it("tells the model to report each known notation key", () => {
    const { text } = loadAdapterPrompt(ghgiAdapter);
    expect(text).toContain('valueKind: "notation"');
    for (const key of ghgiAdapter.fields[0].notations ?? [])
      expect(text).toContain(`\`${key}\``);
  });

  it("declares the notation keys NE, NO, IE, NA and C", () => {
    expect(ghgiAdapter.fields[0].notations).toEqual([
      "NE",
      "NO",
      "IE",
      "NA",
      "C",
    ]);
  });
});

describe("co2eConversion", () => {
  it("is the conversion of the GHGI emissions field", () => {
    expect(ghgiAdapter.fields[0].conversion).toBe(co2eConversion);
    expect(co2eConversion.target).toBe("t_CO2e");
  });
  it.each([
    ["tCO2e", "t_CO2e"],
    ["t CO₂e", "t_CO2e"],
    ["tonnes CO2-eq", "t_CO2e"],
    ["metric tonnes CO₂e", "t_CO2e"],
    ["kg CO2e", "kg_CO2e"],
    ["ktCO2e", "kt_CO2e"],
    ["MtCO2e", "Mt_CO2e"],
    ["MWh", "other"],
    ["t", "other"],
    ["tCO2", "other"],
    [null, null],
  ])("tests read %s as %s, a unit the field lists or none", (p, u) => {
    expect(unitReading(p)).toBe(u);
    if (u !== null && u !== "other")
      expect(co2eConversion.rules.has(u)).toBe(true);
  });
  it("converts 100000.00 kg to 100 t with kg_to_t@1", () => {
    expect(
      convert(new Decimal("100000.00"), "kg_CO2e", co2eConversion),
    ).toEqual({ value: "100", unit: "t_CO2e", rule: "kg_to_t@1" });
  });
  it("converts kt and Mt", () => {
    expect(convert(new Decimal("1.5"), "kt_CO2e", co2eConversion).value).toBe(
      "1500",
    );
    expect(convert(new Decimal("2"), "Mt_CO2e", co2eConversion).value).toBe(
      "2000000",
    );
  });
  it("keeps tonnes unchanged and does not lose digits on large values", () => {
    expect(convert(new Decimal("7"), "t_CO2e", co2eConversion).rule).toBe(
      "identity@1",
    );
    expect(
      convert(new Decimal("123456789012345678901.5"), "kt_CO2e", co2eConversion)
        .value,
    ).toBe("123456789012345678901500");
  });
  it("refuses a unit that is not in its rules", () => {
    expect(() => convert(new Decimal("1"), "MWh", co2eConversion)).toThrow(
      "Unsupported unit: MWh",
    );
  });
});

// Loose view of the generated JSON Schema, enough to read it in assertions.
type JsonSchemaNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any
