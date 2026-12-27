import { describe, expect, it } from "@jest/globals";
import * as z from "zod/v4";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import { parseCandidates } from "@/backend/pdf-extraction/pipeline";
import type { ExtractionAdapter } from "@/backend/pdf-extraction/contracts";
import { crvaLikeAdapter } from "./fixtures/crva-like-adapter";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

// Loose view of the generated JSON Schema, enough to walk it.
type JsonSchemaNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every object node of a JSON Schema, keyed by its path, `anyOf` branches included. */
function objectNodes(
  node: JsonSchemaNode,
  at = "$",
  found = new Map<string, JsonSchemaNode>(),
): Map<string, JsonSchemaNode> {
  if (Array.isArray(node)) {
    node.forEach((child, i) => objectNodes(child, `${at}[${i}]`, found));
    return found;
  }
  if (node === null || typeof node !== "object") return found;
  if (node.type === "object") found.set(at, node);
  for (const [key, child] of Object.entries(node)) {
    objectNodes(child, `${at}.${key}`, found);
  }
  return found;
}

describe.each([
  ["GHGI", ghgiAdapter, ["value", "notation"]],
  ["two-field", twoFieldAdapter, ["value"]],
  ["CRVA-like", crvaLikeAdapter, ["value"]],
] as const)(
  "the %s candidate schema in OpenAI strict mode",
  (_, adapter: ExtractionAdapter, valueKinds: readonly string[]) => {
    const nodes = objectNodes(z.toJSONSchema(adapter.outputSchema));

    it("closes every object and requires every property it declares", () => {
      for (const [at, node] of nodes) {
        expect([at, node.additionalProperties]).toEqual([at, false]);
        expect([at, [...(node.required ?? [])].sort()]).toEqual([
          at,
          Object.keys(node.properties ?? {}).sort(),
        ]);
      }
    });

    it("reaches the nested objects, nullable branches included", () => {
      const paths = [...nodes.keys()];
      for (const nested of [
        "observations.items.properties.printed",
        "observations.items.properties.claimEvidence",
        "observations.items.properties.interpretation",
        "evidence.items.properties.locator.anyOf[0]",
        "pagesReviewed.items",
      ]) {
        expect(paths.some((p) => p.endsWith(nested))).toBe(true);
      }
    });

    it("asks for a scope reading only when the adapter declares the scope claim", () => {
      const [interpretation] = [...nodes]
        .filter(([at]) => at.endsWith(".interpretation"))
        .map(([, node]) => node);
      expect("scope" in interpretation.properties).toBe(
        adapter.claims.includes("scope"),
      );
    });

    it("declares every claim in claimEvidence", () => {
      const [claimEvidence] = [...nodes]
        .filter(([at]) => at.endsWith(".claimEvidence"))
        .map(([, node]) => node);
      expect(Object.keys(claimEvidence.properties).sort()).toEqual(
        [...adapter.claims].sort(),
      );
    });

    it("requires the sign of an amount: one of the three readings or null", () => {
      const [interpretation] = [...nodes]
        .filter(([at]) => at.endsWith(".interpretation"))
        .map(([, node]) => node);
      expect(interpretation.required).toContain("sign");
      expect(interpretation.properties.sign).toEqual({
        anyOf: [
          { type: "string", enum: ["positive", "negative", "unclear"] },
          { type: "null" },
        ],
      });
    });

    it("offers only powers of ten from 10 to 10^12 as a scale's multiplier", () => {
      const [interpretation] = [...nodes]
        .filter(([at]) => at.endsWith(".interpretation"))
        .map(([, node]) => node);
      expect(interpretation.properties.multiplier).toEqual({
        anyOf: [
          {
            type: "number",
            enum: Array.from({ length: 12 }, (_, i) => 10 ** (i + 1)),
          },
          { type: "null" },
        ],
      });
      const [printed] = [...nodes]
        .filter(([at]) => at.endsWith(".printed"))
        .map(([, node]) => node);
      expect(printed.properties.scale).toEqual({
        anyOf: [{ type: "string" }, { type: "null" }],
      });
    });

    it("offers a notation only when a field accepts one", () => {
      const [observation] = [...nodes]
        .filter(([at]) => at.endsWith(".observations.items"))
        .map(([, node]) => node);
      expect(observation.properties.valueKind.enum).toEqual(valueKinds);
    });
  },
);

describe("strict candidate output", () => {
  const evidence = {
    id: "ev_1",
    page: 1,
    printedPageLabel: null,
    kind: "text",
    quote: "The city had 125,000 residents in 2024.",
    locator: null,
  };
  const output = {
    observations: [
      {
        fieldId: "population",
        valueKind: "value",
        printed: { value: "125,000", scale: null, unit: null, year: "2024" },
        claimEvidence: { value: "ev_1", unit: null, year: "ev_1" },
        componentOf: null,
        group: null,
        interpretation: {
          statement: "affirmed",
          quantity: ["absolute"],
          sign: "positive",
          period: "reporting",
          multiplier: null,
          reason: "The sentence states the number of residents.",
          reasonQuote: null,
        },
      },
    ],
    evidence: [evidence],
    pagesReviewed: [{ fieldId: "population", pages: [1] }],
  };
  const parse = (candidates: unknown) =>
    parseCandidates(twoFieldAdapter, candidates);
  const invalid = expect.objectContaining({ code: "invalid_model_output" });

  it("accepts a complete output", () => {
    expect(parse(output).output).toEqual(output);
  });

  it.each(["printedPageLabel", "locator"])(
    "rejects evidence that omits %s",
    (key) => {
      const { [key as keyof typeof evidence]: _omitted, ...rest } = evidence;
      expect(() => parse({ ...output, evidence: [rest] })).toThrow(invalid);
    },
  );

  it("rejects a locator that omits one of its parts", () => {
    const locator = { rowLabel: "East" };
    expect(() =>
      parse({ ...output, evidence: [{ ...evidence, locator }] }),
    ).toThrow(invalid);
  });

  it("rejects an observation that omits valueKind", () => {
    const { valueKind: _omitted, ...observation } = output.observations[0];
    expect(() => parse({ ...output, observations: [observation] })).toThrow(
      invalid,
    );
  });

  it("rejects an observation that omits group", () => {
    const { group: _omitted, ...observation } = output.observations[0];
    expect(() => parse({ ...output, observations: [observation] })).toThrow(
      invalid,
    );
  });

  it("rejects an observation that omits interpretation", () => {
    const { interpretation: _omitted, ...observation } = output.observations[0];
    expect(() => parse({ ...output, observations: [observation] })).toThrow(
      invalid,
    );
  });

  it.each(["statement", "quantity", "sign", "period", "reason", "reasonQuote"])(
    "rejects an interpretation that omits %s",
    (key) => {
      const [observation] = output.observations;
      const {
        [key as keyof typeof observation.interpretation]: _omitted,
        ...interpretation
      } = observation.interpretation;
      expect(() =>
        parse({
          ...output,
          observations: [{ ...observation, interpretation }],
        }),
      ).toThrow(invalid);
    },
  );

  it.each<[string, unknown]>([
    ["statement", "affirmed"],
    ["statement", "negated"],
    ["statement", "conditional"],
    ["statement", "unclear"],
    ["quantity", []],
    ["quantity", ["per_unit"]],
    ["quantity", ["share"]],
    ["quantity", ["range"]],
    ["quantity", ["bound"]],
    ["quantity", ["approximate", "range", "per_unit"]],
    // A repeated kind is flagged by checkInterpretation, not rejected: it
    // must not fail the whole run.
    ["quantity", ["absolute", "absolute"]],
    ["quantity", null],
    ["sign", "negative"],
    ["sign", "unclear"],
    ["sign", null],
    ["period", "other"],
    ["period", "unclear"],
    ["period", null],
  ])("accepts an interpretation whose %s is %j", (key, value) => {
    const [observation] = output.observations;
    const interpretation = { ...observation.interpretation, [key]: value };
    expect(
      parse({ ...output, observations: [{ ...observation, interpretation }] })
        .output.observations[0].interpretation,
    ).toEqual(interpretation);
  });

  it.each<[string, unknown]>([
    ["statement", "doubtful"],
    ["quantity", ["estimate"]],
    ["quantity", "absolute"],
    ["sign", "minus"],
    ["period", "baseline"],
    // This adapter has no scope claim, so its reading has no scope at all.
    ["scope", null],
    ["scope", "1"],
    // Nor does a field of it convert units, so its reading has no unit.
    ["unit", null],
    ["unit", "other"],
  ])("rejects an interpretation whose %s is %j", (key, value) => {
    const [observation] = output.observations;
    const interpretation = { ...observation.interpretation, [key]: value };
    expect(() =>
      parse({ ...output, observations: [{ ...observation, interpretation }] }),
    ).toThrow(invalid);
  });

  it("rejects claimEvidence that omits a declared claim", () => {
    const [observation] = output.observations;
    const claimEvidence = { value: "ev_1", year: "ev_1" };
    expect(() =>
      parse({ ...output, observations: [{ ...observation, claimEvidence }] }),
    ).toThrow(invalid);
  });

  it("rejects searched pages for a field the adapter does not declare", () => {
    expect(() =>
      parse({
        ...output,
        pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
      }),
    ).toThrow(invalid);
  });
});

describe("the GHGI scope reading", () => {
  // The model names the scope with one of the adapter's readings; the printed
  // text ("Scope 1") stays in printed.scope.
  it("offers exactly the GHGI readings, or null, and requires one", () => {
    const [interpretation] = [
      ...objectNodes(z.toJSONSchema(ghgiAdapter.outputSchema)),
    ]
      .filter(([at]) => at.endsWith(".interpretation"))
      .map(([, node]) => node);
    expect(interpretation.required).toContain("scope");
    // The model writes the keys in this order, the scope and unit before its
    // reason and the scale's multiplier between them.
    expect(Object.keys(interpretation.properties)).toEqual([
      "statement",
      "quantity",
      "sign",
      "period",
      "scope",
      "unit",
      "multiplier",
      "reason",
      "reasonQuote",
    ]);
    const branches = interpretation.properties.scope.anyOf;
    expect(branches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          enum: ["1", "2", "3", "combined", "unclear"],
        }),
        expect.objectContaining({ type: "null" }),
      ]),
    );
  });
});

describe("the GHGI unit reading", () => {
  it("offers exactly the units the field converts, other, unclear or null", () => {
    const [interpretation] = [
      ...objectNodes(z.toJSONSchema(ghgiAdapter.outputSchema)),
    ]
      .filter(([at]) => at.endsWith(".interpretation"))
      .map(([, node]) => node);
    expect(interpretation.required).toContain("unit");
    expect(interpretation.properties.unit).toEqual({
      anyOf: [
        {
          type: "string",
          enum: ["t_CO2e", "kg_CO2e", "kt_CO2e", "Mt_CO2e", "other", "unclear"],
        },
        { type: "null" },
      ],
    });
  });
});
