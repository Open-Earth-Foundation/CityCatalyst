import { describe, expect, it } from "@jest/globals";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { checkInterpretation } from "@/backend/pdf-extraction/interpretation";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import type {
  CandidateOutput,
  CheckedResult,
  ExtractionAdapter,
  Interpretation,
} from "@/backend/pdf-extraction/contracts";
import type {
  PageTextResult,
  ParsedTable,
} from "@/backend/pdf-extraction/page-text";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_TEXT,
  forTwoFields,
  numberReading,
} from "./fixtures/interpretations";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

type Observation = CandidateOutput["observations"][number];

const onPage = (text: string, tables: ParsedTable[] = []): PageTextResult => ({
  pages: new Map([[1, { page: 1, text, tables }]]),
  documentPages: 1,
  producer: "test",
});

/**
 * One observation through the pipeline. An amount whose interpretation gives no
 * `number` is read as printed.
 */
function run(
  adapter: ExtractionAdapter,
  observation: Observation,
  quote: string,
  page: PageTextResult = onPage(quote),
  kind: "text" | "table" = "text",
  columnHeader = "Scope 1 (tCO2e)",
): CheckedResult {
  const candidates: CandidateOutput = {
    observations: [
      {
        ...observation,
        interpretation: {
          number: numberReading(observation.printed.value),
          ...observation.interpretation,
        },
      },
    ],
    evidence: [
      {
        id: "e1",
        page: 1,
        printedPageLabel: null,
        kind,
        quote,
        locator:
          kind === "table" ? { rowLabel: "Residential", columnHeader } : null,
      },
    ],
    pagesReviewed: [{ fieldId: observation.fieldId, pages: [1] }],
  };
  const parsed = parseCandidates(adapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    page.pages,
    defaultTextMatch,
    adapter,
  );
  const conversion = convertObservations(parsed, verification, adapter);
  return buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter,
    parsed,
    verification,
    conversion,
    pageText: page,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
}

/** A GHGI amount cited from prose; the quote is the whole sentence. */
function ghgiProse(
  value: string,
  quote: string,
  interpretation: Interpretation,
  scope: string | null = "Scope 1",
  valueEvidence = "e1",
  page?: PageTextResult,
): CheckedResult {
  return run(
    ghgiAdapter,
    {
      fieldId: "ghgi.emissions_cell",
      valueKind: "value",
      printed: {
        value,
        scale: null,
        unit: "tCO2e",
        scope,
        year: null,
        rowLabel: null,
        reference: null,
      },
      claimEvidence: {
        value: valueEvidence,
        unit: "e1",
        scope: scope === null ? null : "e1",
        year: null,
        rowLabel: null,
        reference: null,
      },
      componentOf: null,
      group: null,
      interpretation,
    },
    quote,
    page,
  );
}

/** The attribute readings of an amount with no printed scope or year. */
const NO_READINGS = { scope: null, year: null };
const ABSOLUTE_SENTENCE = "Residential Scope 1 emissions were 1200 tCO2e.";

/** The issues the model's reading raises, without what the page cannot prove. */
const flagged = (result: CheckedResult) =>
  result.issues.filter((i) => i.code.startsWith("interpretation_"));
const interpretationIssues = (result: CheckedResult) =>
  flagged(result).map((i) => [i.code, i.field]);

describe("the model's interpretation of a GHGI amount in prose", () => {
  it("keeps the value and the unit of an affirmed absolute amount verified", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, AFFIRMED_AMOUNT);
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(o.verification.fields.unit?.status).toBe("verified");
    expect(o.normalized?.value).toBe("1200");
    expect(interpretationIssues(result)).toEqual([]);
  });

  it("copies the interpretation into the checked observation", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, AFFIRMED_AMOUNT);
    expect(result.observations[0].interpretation).toEqual({
      ...AFFIRMED_AMOUNT,
      number: "1200",
    });
  });

  it("leaves an amount per resident inconclusive", () => {
    const interpretation: Interpretation = {
      statement: "affirmed",
      quantity: ["per_unit"],
      sign: "positive",
      readings: { scope: "1", year: null },
      unit: "t_CO2e",
      multiplier: null,
      reason: "The amount is per resident, not a total.",
      reasonQuote: "for each resident",
    };
    const result = ghgiProse(
      "12",
      "Residential Scope 1 emissions were 12 tCO2e for each resident.",
      interpretation,
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.verification.status).toBe("inconclusive");
    expect(o.normalized).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "interpretation_flagged",
        observationId: "obs_1",
        field: "value",
        detail: {
          statement: "affirmed",
          quantity: ["per_unit"],
          sign: "positive",
          number: "12",
          readings: { scope: "1", year: null },
          unit: "t_CO2e",
          multiplier: null,
          reason: "The amount is per resident, not a total.",
          reasonQuote: "for each resident",
        },
      }),
    );
  });

  it.each([
    [
      "Residential Scope 1 emissions were NOT 1200 tCO2e.",
      "were NOT",
      "Scope 1",
    ],
    ["As emissões residenciais não foram 1200 tCO2e.", "não foram", null],
  ])(
    "leaves the negated amount in %j inconclusive",
    (sentence, reasonQuote, scope) => {
      const result = ghgiProse(
        "1200",
        sentence,
        {
          statement: "negated",
          quantity: ["absolute"],
          sign: "positive",
          readings: { scope: scope === null ? null : "1", year: null },
          unit: "t_CO2e",
          multiplier: null,
          reason: "The sentence says the amount was not reached.",
          reasonQuote,
        },
        scope,
      );
      const [o] = result.observations;
      expect(o.verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(o.verification.status).toBe("inconclusive");
      expect(interpretationIssues(result)).toEqual([
        ["interpretation_flagged", "value"],
      ]);
    },
  );

  it.each(["conditional", "unclear"] as const)(
    "leaves a %s amount inconclusive",
    (statement) => {
      const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
        ...AFFIRMED_AMOUNT,
        statement,
      });
      expect(result.observations[0].verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
    },
  );

  it.each<[Interpretation["quantity"]]>([
    [["per_unit"]],
    [["share"]],
    [["range"]],
    [["approximate"]],
    [["bound"]],
    [["absolute", "approximate"]],
    [[]],
    [null],
  ])(
    "leaves the quantity %j inconclusive on a field that accepts only absolute amounts",
    (quantity) => {
      const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
        ...AFFIRMED_AMOUNT,
        quantity,
      });
      expect(result.observations[0].verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
    },
  );

  it("leaves a reasonQuote the cited quote does not hold inconclusive", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      ...AFFIRMED_AMOUNT,
      reasonQuote: "per capita",
    });
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_unsupported",
    });
    expect(o.verification.status).toBe("inconclusive");
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_unsupported", "value"],
    ]);
  });

  it("matches the reasonQuote after quote normalization", () => {
    const result = ghgiProse(
      "1200",
      "Residential Scope 1 emissions were **NOT**  1200 tCO2e.",
      {
        statement: "negated",
        quantity: ["absolute"],
        sign: "positive",
        readings: { scope: "1", year: null },
        unit: "t_CO2e",
        multiplier: null,
        reason: "The sentence denies the amount.",
        reasonQuote: "were NOT 1200",
      },
    );
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_flagged", "value"],
    ]);
  });

  it("does not match the reasonQuote ignoring case", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      ...AFFIRMED_AMOUNT,
      reasonQuote: "RESIDENTIAL",
    });
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_unsupported", "value"],
    ]);
  });

  it("reports every failing check, the reasonQuote first", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      statement: "negated",
      quantity: ["per_unit"],
      sign: "positive",
      readings: { scope: "1", year: null },
      unit: "t_CO2e",
      multiplier: null,
      reason: "Made up.",
      reasonQuote: "not in the quote",
    });
    expect(result.observations[0].verification.fields.value?.issue).toBe(
      "interpretation_unsupported",
    );
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_unsupported", "value"],
      ["interpretation_flagged", "value"],
    ]);
  });

  it("keeps a failed value failed and still reports the interpretation", () => {
    const result = run(
      ghgiAdapter,
      {
        fieldId: "ghgi.emissions_cell",
        valueKind: "value",
        printed: {
          value: "1200",
          scale: null,
          unit: "tCO2e",
          scope: "Scope 1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        claimEvidence: {
          value: "e1",
          unit: "e1",
          scope: "e1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        componentOf: null,
        group: null,
        interpretation: { ...AFFIRMED_AMOUNT, statement: "negated" },
      },
      ABSOLUTE_SENTENCE,
      onPage("A different page."),
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(o.verification.status).toBe("failed");
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_flagged", "value"],
    ]);
  });

  it("keeps the issue of a value already left inconclusive", () => {
    // Only a table prints the quote, so its value needs a visual check.
    const result = ghgiProse(
      "1200",
      ABSOLUTE_SENTENCE,
      { ...AFFIRMED_AMOUNT, statement: "negated" },
      "Scope 1",
      "e1",
      onPage(`| Note |\n| --- |\n| ${ABSOLUTE_SENTENCE} |`),
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(o.verification.status).toBe("inconclusive");
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_flagged", "value"],
    ]);
  });

  it("finds no support for a reasonQuote when the value cites no evidence", () => {
    const result = ghgiProse(
      "1200",
      ABSOLUTE_SENTENCE,
      { ...AFFIRMED_AMOUNT, reasonQuote: "were 1200" },
      "Scope 1",
      "missing",
    );
    expect(result.observations[0].verification.status).not.toBe("verified");
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_unsupported", "value"],
    ]);
  });
});

describe("a repeated quantity kind", () => {
  it("flags the observation instead of failing the run", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      ...AFFIRMED_AMOUNT,
      quantity: ["absolute", "absolute"],
    });
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.verification.status).toBe("inconclusive");
    expect(flagged(result)).toEqual([
      expect.objectContaining({
        code: "interpretation_flagged",
        field: "value",
        detail: expect.objectContaining({
          check: "duplicate_quantity",
          quantity: ["absolute", "absolute"],
        }),
      }),
    ]);
  });

  it("reports a repeated kind the field does not accept once", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      ...AFFIRMED_AMOUNT,
      quantity: ["per_unit", "per_unit"],
    });
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_flagged", "value"],
    ]);
  });
});

describe("the model's reading of a GHGI amount's printed year", () => {
  const YEAR_SENTENCE =
    "In 2022, Residential Scope 1 emissions were 1200 tCO2e.";

  /** A GHGI amount whose printed year cites the same sentence. */
  const withYear = (
    interpretation: Interpretation,
    quote = YEAR_SENTENCE,
    year: string | null = "2022",
  ) =>
    run(
      ghgiAdapter,
      {
        fieldId: "ghgi.emissions_cell",
        valueKind: "value",
        printed: {
          value: "1200",
          scale: null,
          unit: "tCO2e",
          scope: "Scope 1",
          year,
          rowLabel: null,
          reference: null,
        },
        claimEvidence: {
          value: "e1",
          unit: "e1",
          scope: "e1",
          year: year === null ? null : "e1",
          rowLabel: null,
          reference: null,
        },
        componentOf: null,
        group: null,
        interpretation,
      },
      quote,
    );

  it("does not flag a printed year the model reads as the reporting period, which running text leaves inconclusive", () => {
    const result = withYear({
      ...AFFIRMED_AMOUNT,
      readings: { scope: "1", year: "reporting" },
    });
    const [o] = result.observations;
    expect(o.verification.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(o.verification.fields.value?.status).toBe("verified");
    expect(interpretationIssues(result)).toEqual([]);
  });

  it.each(["other", "unclear"] as const)(
    "leaves a printed year read as %s inconclusive and keeps the amount",
    (year) => {
      const readings = { scope: "1", year };
      const result = withYear({ ...AFFIRMED_AMOUNT, readings });
      const [o] = result.observations;
      expect(o.verification.fields.year).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(o.verification.fields.value?.status).toBe("verified");
      expect(o.verification.status).toBe("inconclusive");
      expect(o.normalized?.value).toBe("1200");
      expect(flagged(result)).toEqual([
        expect.objectContaining({
          code: "interpretation_flagged",
          observationId: "obs_1",
          field: "year",
          detail: expect.objectContaining({
            check: "reading_not_accepted",
            readings,
          }),
        }),
      ]);
    },
  );

  it("keeps the presence issue of a year missing from its quote and reports its reading", () => {
    const result = withYear(
      { ...AFFIRMED_AMOUNT, readings: { scope: "1", year: "other" } },
      ABSOLUTE_SENTENCE,
    );
    const [o] = result.observations;
    expect(o.verification.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(result.issues.map((i) => [i.code, i.field])).toEqual([
      ["visual_review_required", "scope"],
      ["visual_review_required", "year"],
      ["interpretation_flagged", "year"],
    ]);
  });

  it("leaves a printed year without a reading inconclusive", () => {
    const result = withYear(AFFIRMED_AMOUNT);
    const [o] = result.observations;
    expect(o.verification.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(o.verification.fields.value?.status).toBe("verified");
    expect(flagged(result)).toEqual([
      expect.objectContaining({
        field: "year",
        detail: expect.objectContaining({
          check: "attribute_without_reading",
          readings: { scope: "1", year: null },
        }),
      }),
    ]);
  });

  it("leaves the amount inconclusive when the model reads a year that is not printed", () => {
    const result = withYear(
      {
        ...AFFIRMED_AMOUNT,
        readings: { scope: "1", year: "reporting" },
      },
      ABSOLUTE_SENTENCE,
      null,
    );
    const [o] = result.observations;
    expect(o.verification.fields.year).toBeUndefined();
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(flagged(result)).toEqual([
      expect.objectContaining({
        field: "value",
        detail: expect.objectContaining({
          check: "reading_without_attribute",
          readings: { scope: "1", year: "reporting" },
        }),
      }),
    ]);
  });

  it("does not ask the model to claim a year it left out of printed", () => {
    const result = withYear(AFFIRMED_AMOUNT, YEAR_SENTENCE, null);
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "verified",
    );
    expect(interpretationIssues(result)).toEqual([]);
  });
});

describe("the model's reading of a GHGI amount's printed scope", () => {
  it.each([
    ["Escopo 1", "Residencial Escopo 1: 1200 tCO2e.", "1"],
    ["Alcance 2", "Residencial Alcance 2: 1200 tCO2e.", "2"],
    ["Scope 3", "Residential Scope 3: 1200 tCO2e.", "3"],
  ] as const)(
    "raises no ghgi.scope_unresolved for %s read as one scope, whatever its language",
    (scope, sentence, reading) => {
      const result = ghgiProse(
        "1200",
        sentence,
        { ...AFFIRMED_AMOUNT, readings: { scope: reading, year: null } },
        scope,
      );
      const [o] = result.observations;
      expect(o.verification.fields.scope).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(o.verification.fields.value?.status).toBe("verified");
      expect(result.issues.map((i) => i.code)).toEqual([
        "visual_review_required",
      ]);
    },
  );

  it.each(["combined", "unclear"] as const)(
    "leaves a scope the model reads as %s unresolved and keeps the amount",
    (reading) => {
      const result = ghgiProse(
        "1200",
        "Residencial Escopo 1+2: 1200 tCO2e.",
        { ...AFFIRMED_AMOUNT, readings: { scope: reading, year: null } },
        "Escopo 1+2",
      );
      const [o] = result.observations;
      expect(o.verification.fields.scope).toEqual({
        status: "inconclusive",
        issue: "ghgi.scope_unresolved",
      });
      expect(o.verification.fields.value?.status).toBe("verified");
      expect(o.normalized?.value).toBe("1200");
      expect(result.issues.map((i) => [i.code, i.field])).toEqual([
        ["visual_review_required", "scope"],
        ["interpretation_flagged", "scope"],
        ["ghgi.scope_unresolved", "scope"],
      ]);
    },
  );

  it("leaves a printed scope without a reading inconclusive", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, {
      ...AFFIRMED_AMOUNT,
      readings: { scope: null, year: null },
    });
    const [o] = result.observations;
    expect(o.verification.fields.value?.status).toBe("verified");
    expect(o.verification.fields.scope?.status).toBe("inconclusive");
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_flagged", "scope"],
    ]);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "interpretation_flagged",
          field: "scope",
          detail: expect.objectContaining({
            check: "attribute_without_reading",
            readings: { scope: null, year: null },
          }),
        }),
      ]),
    );
  });

  it("leaves the amount inconclusive when the model reads a scope that is not printed", () => {
    const result = ghgiProse("1200", ABSOLUTE_SENTENCE, AFFIRMED_AMOUNT, null);
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "interpretation_flagged",
          field: "value",
          detail: expect.objectContaining({
            check: "reading_without_attribute",
            readings: { scope: "1", year: null },
          }),
        }),
      ]),
    );
  });
});

describe("readings of attributes", () => {
  const { attributes } = ghgiAdapter;
  type Printed = Observation["printed"];
  const flagsOf = (
    printed: Partial<Printed>,
    readings: Interpretation["readings"],
  ) =>
    checkInterpretation({
      interpretation: { ...AFFIRMED_AMOUNT, number: "1200", readings },
      field: ghgiAdapter.fields[0],
      valueKind: "value",
      attributes,
      printed: { value: "1200", unit: "tCO2e", ...printed },
      valueQuote: ABSOLUTE_SENTENCE,
      scalePrinted: false,
      textMatch: defaultTextMatch,
    });
  const flag = (field: string, check: string) => ({
    code: "interpretation_flagged",
    field,
    check,
  });

  it.each([
    ["scope", "Scope 1", "combined"],
    ["scope", "Scope 1", "unclear"],
    ["year", "2022", "other"],
    ["year", "2022", "unclear"],
  ])("flags a printed %s %j read as %s", (id, text, reading) => {
    expect(flagsOf({ [id]: text }, { [id]: reading })).toEqual([
      flag(id, "reading_not_accepted"),
    ]);
  });

  it.each([
    ["scope", "Scope 1"],
    ["year", "2022"],
  ])("flags a printed %s without a reading", (id, text) => {
    expect(flagsOf({ [id]: text }, { [id]: null })).toEqual([
      flag(id, "attribute_without_reading"),
    ]);
  });

  it.each([
    ["scope", "1"],
    ["year", "reporting"],
  ])("flags the value for a %s reading with nothing printed", (id, reading) => {
    expect(flagsOf({ [id]: null }, { [id]: reading })).toEqual([
      flag("value", "reading_without_attribute"),
    ]);
  });

  it.each([
    ["scope", "Scope 1", "1"],
    ["year", "2022", "reporting"],
  ])("does not flag a printed %s %j read as %s", (id, text, reading) => {
    expect(flagsOf({ [id]: text }, { [id]: reading })).toEqual([]);
  });

  it("raises one flag per attribute", () => {
    expect(
      flagsOf(
        { scope: "Scope 1+2", year: "2022" },
        { scope: "combined", year: null },
      ),
    ).toEqual([
      flag("scope", "reading_not_accepted"),
      flag("year", "attribute_without_reading"),
    ]);
  });

  it("never flags an attribute without options", () => {
    expect(
      flagsOf(
        { rowLabel: "Residential", reference: "I.1.1" },
        { scope: null, year: null },
      ),
    ).toEqual([]);
  });

  it("shows which attribute a reading without a printed text belongs to", () => {
    const readings = { scope: null, year: "other" };
    const result = ghgiProse(
      "1200",
      ABSOLUTE_SENTENCE,
      { ...AFFIRMED_AMOUNT, readings },
      null,
    );
    expect(flagged(result)).toEqual([
      expect.objectContaining({
        code: "interpretation_flagged",
        field: "value",
        detail: {
          check: "reading_without_attribute",
          ...AFFIRMED_AMOUNT,
          number: "1200",
          readings,
        },
      }),
    ]);
  });
});

describe("the model's interpretation of a GHGI notation", () => {
  const notation = (interpretation: Interpretation) =>
    run(
      ghgiAdapter,
      {
        fieldId: "ghgi.emissions_cell",
        valueKind: "notation",
        printed: {
          value: "NE",
          scale: null,
          unit: null,
          scope: "Scope 1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        claimEvidence: {
          value: "e1",
          unit: null,
          scope: "e1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        componentOf: null,
        group: null,
        interpretation,
      },
      "NE",
      onPage("...", [
        {
          id: "t1",
          headers: ["Sector", "Scope 1 (tCO2e)"],
          rows: [["Residential", "NE"]],
        },
      ]),
      "table",
    );

  it("ignores the quantity of a notation", () => {
    const result = notation({ ...AFFIRMED_TEXT, quantity: ["per_unit"] });
    expect(result.observations[0].verification.status).toBe("verified");
    expect(interpretationIssues(result)).toEqual([]);
  });

  it.each(["negated", "unclear"] as const)(
    "leaves a %s notation inconclusive",
    (statement) => {
      const result = notation({ ...AFFIRMED_TEXT, statement });
      expect(result.observations[0].verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
    },
  );

  it("leaves a notation whose reasonQuote is not in the cell inconclusive", () => {
    const result = notation({ ...AFFIRMED_TEXT, reasonQuote: "not estimated" });
    expect(interpretationIssues(result)).toEqual([
      ["interpretation_unsupported", "value"],
    ]);
  });
});

describe("the model's interpretation of the two-field adapter's values", () => {
  const PAGE =
    "The city had 125,000 residents in 2024. Flooding affects the eastern districts.";
  const hazard = (interpretation: Interpretation) =>
    run(
      twoFieldAdapter,
      {
        fieldId: "hazard",
        valueKind: "value",
        printed: { value: "Flooding", scale: null, unit: null, year: null },
        claimEvidence: { value: "e1", unit: null, year: null },
        componentOf: null,
        group: null,
        interpretation: forTwoFields(interpretation),
      },
      "Flooding affects the eastern districts.",
      onPage(PAGE),
    );
  // The population's printed year is the period it covers.
  const POPULATION: Interpretation = {
    ...AFFIRMED_AMOUNT,
    readings: { year: "reporting" },
  };
  const population = (
    interpretation: Interpretation,
    adapter: ExtractionAdapter = twoFieldAdapter,
  ) =>
    run(
      adapter,
      {
        fieldId: "population",
        valueKind: "value",
        printed: { value: "125,000", scale: null, unit: null, year: "2024" },
        claimEvidence: { value: "e1", unit: null, year: "e1" },
        componentOf: null,
        group: null,
        interpretation: forTwoFields(interpretation),
      },
      "The city had 125,000 residents in 2024.",
      onPage(PAGE),
    );

  it("keeps an affirmed text value verified", () => {
    const result = hazard(AFFIRMED_TEXT);
    expect(result.observations[0].verification.status).toBe("verified");
    expect(interpretationIssues(result)).toEqual([]);
  });

  it("ignores a quantity on a text value", () => {
    const result = hazard({ ...AFFIRMED_TEXT, quantity: ["per_unit"] });
    expect(result.observations[0].verification.status).toBe("verified");
  });

  it.each(["negated", "unclear"] as const)(
    "leaves a %s text value inconclusive",
    (statement) => {
      const result = hazard({ ...AFFIRMED_TEXT, statement });
      expect(result.observations[0].verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(result.observations[0].verification.status).toBe("inconclusive");
    },
  );

  it("keeps an affirmed absolute population verified", () => {
    expect(
      population(POPULATION).observations[0].verification.fields.value?.status,
    ).toBe("verified");
  });

  it("leaves a population without a quantity inconclusive", () => {
    expect(
      population({ ...POPULATION, quantity: null }).observations[0].verification
        .fields.value,
    ).toEqual({ status: "inconclusive", issue: "interpretation_flagged" });
  });

  describe("on a field that accepts absolute and approximate amounts", () => {
    const adapter: ExtractionAdapter = {
      ...twoFieldAdapter,
      fields: twoFieldAdapter.fields.map((f) =>
        f.id === "population"
          ? { ...f, acceptedQuantities: ["absolute", "approximate"] }
          : f,
      ),
    };

    it.each<[Interpretation["quantity"]]>([
      [["approximate"]],
      [["approximate", "absolute"]],
    ])("accepts the quantity %j", (quantity) => {
      const result = population({ ...POPULATION, quantity }, adapter);
      expect(result.observations[0].verification.fields.value?.status).toBe(
        "verified",
      );
    });

    it.each<[Interpretation["quantity"]]>([[["approximate", "range"]], [[]]])(
      "leaves the quantity %j inconclusive",
      (quantity) => {
        const result = population({ ...POPULATION, quantity }, adapter);
        expect(result.observations[0].verification.fields.value).toEqual({
          status: "inconclusive",
          issue: "interpretation_flagged",
        });
      },
    );
  });

  it("accepts only absolute amounts on a number field without a list", () => {
    const adapter: ExtractionAdapter = {
      ...twoFieldAdapter,
      fields: twoFieldAdapter.fields.map((f) =>
        f.id === "population" ? { id: f.id, valueKind: f.valueKind } : f,
      ),
    };
    expect(
      population(POPULATION, adapter).observations[0].verification.fields.value
        ?.status,
    ).toBe("verified");
    expect(
      population({ ...POPULATION, quantity: ["per_unit"] }, adapter)
        .observations[0].verification.fields.value?.issue,
    ).toBe("interpretation_flagged");
  });
});

describe("the unit reading and the printed unit", () => {
  const check = (unit: string | null, reading: Interpretation["unit"]) =>
    run(
      ghgiAdapter,
      {
        fieldId: "ghgi.emissions_cell",
        valueKind: "value",
        printed: {
          value: "1200",
          scale: null,
          unit,
          scope: "Scope 1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        claimEvidence: {
          value: "e1",
          unit: unit === null ? null : "e1",
          scope: "e1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        componentOf: null,
        group: null,
        interpretation: { ...AFFIRMED_AMOUNT, unit: reading },
      },
      ABSOLUTE_SENTENCE,
    );

  it.each([
    [
      "a printed unit without a reading",
      "tCO2e",
      null,
      "unit",
      "unit_without_reading",
    ],
    [
      "a reading without a printed unit",
      null,
      "t_CO2e",
      "value",
      "reading_without_unit",
    ],
  ] as const)("flags %s", (_what, unit, reading, field, flag) => {
    const result = check(unit, reading);
    const [o] = result.observations;
    expect(o.verification.fields[field]).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.normalized).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "interpretation_flagged",
        field,
        detail: expect.objectContaining({ check: flag, unit: reading }),
      }),
    );
  });

  it("raises neither flag when a printed unit has a reading", () => {
    expect(interpretationIssues(check("tCO2e", "t_CO2e"))).toEqual([]);
  });

  it("flags a unit reading on a field without a conversion", () => {
    const { conversion: _conversion, ...field } = ghgiAdapter.fields[0];
    const flags = checkInterpretation({
      interpretation: { ...AFFIRMED_AMOUNT, number: "1200" },
      field,
      valueKind: "value",
      attributes: ghgiAdapter.attributes,
      printed: { value: "1200", unit: "tCO2e", scope: "Scope 1" },
      valueQuote: ABSOLUTE_SENTENCE,
      scalePrinted: false,
      textMatch: defaultTextMatch,
    });
    expect(flags).toEqual([
      {
        code: "interpretation_flagged",
        field: "value",
        check: "reading_without_unit",
      },
    ]);
  });
});

describe("a scale also left inside the unit", () => {
  const FLAG = expect.objectContaining({
    code: "interpretation_flagged",
    field: "value",
    detail: expect.objectContaining({ check: "scale_in_unit" }),
  });

  /** The amount 1,200 in the cell under the header; its unit is the header's. */
  const cell = (
    columnHeader: string,
    unit: string,
    scale: string,
    unitReading: Interpretation["unit"],
    scope: string | null = null,
  ) =>
    run(
      ghgiAdapter,
      {
        fieldId: "ghgi.emissions_cell",
        valueKind: "value",
        printed: {
          value: "1,200",
          scale,
          unit,
          scope,
          year: null,
          rowLabel: null,
          reference: null,
        },
        claimEvidence: {
          value: "e1",
          unit: "e1",
          scope: scope === null ? null : "e1",
          year: null,
          rowLabel: null,
          reference: null,
        },
        componentOf: null,
        group: null,
        interpretation: {
          ...AFFIRMED_AMOUNT,
          readings: { scope: scope === null ? null : "1", year: null },
          unit: unitReading,
          multiplier: 1000,
        },
      },
      "1,200",
      onPage("...", [
        {
          id: "t1",
          headers: ["Sector", columnHeader],
          rows: [["Residential", "1,200"]],
        },
      ]),
      "table",
      columnHeader,
    );

  it.each([
    ["Emissions (thousand tonnes CO2e)", "thousand tonnes CO2e", "thousand"],
    ["Emissions (mil toneladas CO2e)", "mil toneladas CO2e", "mil"],
  ])("flags the value under %j", (columnHeader, unit, scale) => {
    const result = cell(columnHeader, unit, scale, "kt_CO2e");
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.normalized).toBeNull();
    expect(result.issues).toContainEqual(FLAG);
  });

  it("stores the amount when the unit leaves the scale out", () => {
    const result = cell(
      "Scope 1 (thousand tCO2e)",
      "tCO2e",
      "thousand",
      "t_CO2e",
      "Scope 1",
    );
    const [o] = result.observations;
    expect(o.verification.fields.value?.status).toBe("verified");
    expect(o.normalized).toMatchObject({ value: "1200000", unit: "t_CO2e" });
    expect(result.issues).toEqual([]);
  });

  it("raises no flag for a scale glued inside a word of the unit", () => {
    const result = cell("Emissions (kt CO2e) (k)", "kt CO2e", "k", "kt_CO2e");
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "verified",
    );
    expect(interpretationIssues(result)).toEqual([]);
  });

  it("flags the value of a field without a conversion", () => {
    const result = run(
      twoFieldAdapter,
      {
        fieldId: "population",
        valueKind: "value",
        printed: {
          value: "125",
          scale: "thousand",
          unit: "thousand residents",
          year: null,
        },
        claimEvidence: { value: "e1", unit: "e1", year: null },
        componentOf: null,
        group: null,
        interpretation: forTwoFields({
          ...AFFIRMED_AMOUNT,
          multiplier: 1000,
        }),
      },
      "Population: 125 thousand residents",
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.parsed).toBeNull();
    expect(result.issues).toContainEqual(FLAG);
  });
});

/** The notation NE with no unit, cited from prose. */
const ghgiNotation = (interpretation: Interpretation): CheckedResult =>
  run(
    ghgiAdapter,
    {
      fieldId: "ghgi.emissions_cell",
      valueKind: "notation",
      printed: {
        value: "NE",
        scale: null,
        unit: null,
        scope: null,
        year: null,
        rowLabel: null,
        reference: null,
      },
      claimEvidence: {
        value: "e1",
        unit: null,
        scope: null,
        year: null,
        rowLabel: null,
        reference: null,
      },
      componentOf: null,
      group: null,
      interpretation,
    },
    "Removals: NE",
  );

describe("the sign of an amount", () => {
  const signFlags = (result: CheckedResult) =>
    result.issues.filter((i) => i.detail?.check === "sign");

  it.each<[string, Interpretation["sign"], boolean]>([
    ["1,200", "positive", false],
    ["-1,200", "negative", false],
    ["1,200", "negative", false],
    ["-1,200", "positive", true],
    ["\u22121,200", "positive", true],
    ["1,200", "unclear", true],
    ["1,200", null, true],
  ])("value %j read as %j: flagged %j", (value, sign, flagged) => {
    const result = ghgiProse(
      value,
      `Removals: ${value} tCO2e`,
      { ...AFFIRMED_AMOUNT, readings: NO_READINGS, sign },
      null,
    );
    const status = result.observations[0].verification.fields.value?.status;
    if (flagged) {
      expect(status).toBe("inconclusive");
      expect(signFlags(result)).toEqual([
        expect.objectContaining({
          code: "interpretation_flagged",
          field: "value",
        }),
      ]);
    } else {
      expect(status).toBe("verified");
      expect(signFlags(result)).toEqual([]);
    }
  });

  it.each<[string, Interpretation["sign"], string | null]>([
    ["1200", "positive", "1200"],
    ["1200", "unclear", null],
    ["-1200", "positive", null],
  ])("value %j read as %j stores %j", (value, sign, stored) => {
    const result = ghgiProse(
      value,
      `Removals: ${value} tCO2e`,
      { ...AFFIRMED_AMOUNT, readings: NO_READINGS, sign },
      null,
    );
    expect(result.observations[0].normalized?.value ?? null).toBe(stored);
  });

  it("raises no sign flag for a text value without a sign", () => {
    const quote = "Flooding affects the eastern districts.";
    const result = run(
      twoFieldAdapter,
      {
        fieldId: "hazard",
        valueKind: "value",
        printed: { value: "Flooding", scale: null, unit: null, year: null },
        claimEvidence: { value: "e1", unit: null, year: null },
        componentOf: null,
        group: null,
        interpretation: forTwoFields({ ...AFFIRMED_TEXT, sign: null }),
      },
      quote,
    );
    expect(signFlags(result)).toEqual([]);
    expect(result.observations[0].verification.status).toBe("verified");
  });

  it("raises no sign flag for a notation without a sign", () => {
    const result = ghgiNotation({
      ...AFFIRMED_TEXT,
      readings: NO_READINGS,
      sign: null,
    });
    expect(signFlags(result)).toEqual([]);
  });
});

describe("the number reading", () => {
  const numberFlags = (result: CheckedResult) =>
    result.issues.filter((i) => i.detail?.check === "number");

  it.each([null, "1300", "1,200"])(
    "leaves the amount 1,200 read as %j inconclusive and shows the reading",
    (number) => {
      const result = ghgiProse(
        "1,200",
        "Residential Scope 1 emissions were 1,200 tCO2e.",
        { ...AFFIRMED_AMOUNT, number },
      );
      expect(result.observations[0].verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(numberFlags(result)).toEqual([
        expect.objectContaining({
          code: "interpretation_flagged",
          field: "value",
          detail: expect.objectContaining({ check: "number", number }),
        }),
      ]);
    },
  );

  it("is ignored on a notation", () => {
    const result = ghgiNotation({
      ...AFFIRMED_TEXT,
      readings: NO_READINGS,
      number: "1200",
    });
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "verified",
    );
    expect(numberFlags(result)).toEqual([]);
  });

  it("is ignored on a text value", () => {
    const result = run(
      twoFieldAdapter,
      {
        fieldId: "hazard",
        valueKind: "value",
        printed: { value: "Flooding", scale: null, unit: null, year: null },
        claimEvidence: { value: "e1", unit: null, year: null },
        componentOf: null,
        group: null,
        interpretation: forTwoFields({ ...AFFIRMED_TEXT, number: "1200" }),
      },
      "Flooding affects the eastern districts.",
    );
    expect(result.observations[0].verification.status).toBe("verified");
    expect(numberFlags(result)).toEqual([]);
  });
});

describe("the unit reading of a notation", () => {
  it("leaves a notation with a unit reading inconclusive", () => {
    const result = ghgiNotation({
      ...AFFIRMED_TEXT,
      readings: NO_READINGS,
      unit: "t_CO2e",
    });
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "inconclusive",
    );
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "interpretation_flagged",
        field: "value",
        detail: expect.objectContaining({ check: "reading_without_unit" }),
      }),
    );
  });

  it("verifies the same notation without a unit reading", () => {
    const result = ghgiNotation({
      ...AFFIRMED_TEXT,
      readings: NO_READINGS,
      unit: null,
    });
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "verified",
    );
  });
});
