import type { CheckedObservation } from "@/backend/pdf-extraction/contracts";
import {
  checkComparableTotals,
  createGpcReferenceCheck,
} from "@/backend/pdf-extraction/adapters/ghgi-inventory/checks";
import { ghgiContextSchema } from "@/backend/pdf-extraction/adapters/ghgi-inventory/schemas";
import {
  ghgiAdapter,
  isKnownGpcReference,
} from "@/backend/pdf-extraction/host/citycatalyst";
import * as z from "zod/v4";

function obs(
  n: number,
  normalized: string | null,
  opts: {
    componentOf?: number | null;
    scope?: string | null;
    year?: string | null;
    reference?: string | null;
  } = {},
): CheckedObservation {
  return {
    observationId: `obs_${n}`,
    fieldId: "ghgi.emissions_cell",
    printed: {
      value: normalized ?? "x",
      unit: "t",
      scope: opts.scope === undefined ? "1" : opts.scope,
      year: opts.year === undefined ? "2022" : opts.year,
      rowLabel: null,
      reference: opts.reference ?? null,
    },
    claimEvidence: {},
    componentOf: opts.componentOf ?? null,
    parsed: null,
    normalized: normalized
      ? { value: normalized, unit: "t_CO2e", rule: "identity" }
      : null,
    verification: { status: "verified", fields: {}, ruleVersion: "1" },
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

  it("ignores observations without a reference", () => {
    expect(check([obs(1, "1")])).toEqual([]);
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
  });
});

// Loose view of the generated JSON Schema, enough to read it in assertions.
type JsonSchemaNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any
