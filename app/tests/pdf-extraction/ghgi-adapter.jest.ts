import Decimal from "decimal.js";
import type {
  CheckedObservation,
  Interpretation,
} from "@/backend/pdf-extraction/contracts";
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
} from "./fixtures/interpretations";

function obs(
  n: number,
  normalized: string | null,
  opts: {
    componentOf?: number | null;
    scope?: string | null;
    /** The model's scope reading; defaults to the one the printed scope names. */
    scopeReading?: Interpretation["scope"];
    year?: string | null;
    reference?: string | null;
    notation?: string;
  } = {},
): CheckedObservation {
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
    parsed: null,
    normalized: normalized
      ? { value: normalized, unit: "t_CO2e", rule: "identity" }
      : null,
    interpretation: {
      ...(opts.notation ? AFFIRMED_TEXT : AFFIRMED_AMOUNT),
      scope:
        opts.scopeReading === undefined
          ? scopeReading(scope)
          : opts.scopeReading,
    },
    verification: { status: "verified", fields: {}, ruleVersion: "3+1" },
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
        code: "total_mismatch",
        observationId: "obs_1",
        detail: {
          reportedTotal: "100",
          componentSum: "95",
          difference: "5",
          componentIds: "obs_2,obs_3,obs_4",
        },
      }),
    ]);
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
        code: "total_mismatch",
        observationId: "obs_3",
        detail: {
          reportedTotal: "50",
          componentSum: "45",
          difference: "5",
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
        code: "unknown_reference",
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
    ).toEqual([expect.objectContaining({ code: "unknown_reference" })]);
  });

  it("ignores observations without a reference", () => {
    expect(check([obs(1, "1")])).toEqual([]);
  });
});

describe("checkScopeResolved", () => {
  it.each<[string | null, Interpretation["scope"]]>([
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
        code: "scope_unresolved",
        observationId: "obs_1",
        field: "scope",
      },
    ]);
  });

  it.each<[string, Interpretation["scope"]]>([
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
  ])("%s -> %s", (p, u) => expect(co2eConversion.canonicalUnit(p)).toBe(u));
  // Code reads no English word: "equivalent" spelled out is the model's to
  // report as CO2e, or it stays an unsupported unit.
  it.each(["t CO2 equivalent", "tonnes CO2 equivalents", "t CO2-equivalent"])(
    "%s is unsupported (no English word in the CO2e suffix)",
    (p) => expect(co2eConversion.canonicalUnit(p)).toBeNull(),
  );
  it.each([[null], [""], ["MWh"], ["t"], ["tCO2"]])("%s is unsupported", (p) =>
    expect(co2eConversion.canonicalUnit(p as string | null)).toBeNull(),
  );
  it.each(["constructor CO2e", "__proto__ CO2e", "toString CO2e"])(
    "%s is unsupported (no prototype keys)",
    (p) => expect(co2eConversion.canonicalUnit(p)).toBeNull(),
  );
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
  it("refuses a canonical unit outside its rules", () => {
    expect(() => convert(new Decimal("1"), "MWh", co2eConversion)).toThrow(
      "Unsupported unit: MWh",
    );
  });
});

// Loose view of the generated JSON Schema, enough to read it in assertions.
type JsonSchemaNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any
