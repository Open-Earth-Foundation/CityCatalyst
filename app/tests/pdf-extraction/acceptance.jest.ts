import { describe, expect, it } from "@jest/globals";
import { acceptanceOf } from "@/backend/pdf-extraction/acceptance";
import type {
  AdapterAttribute,
  AdapterField,
  CandidateOutput,
  FieldStatus,
  Interpretation,
  IssueDraft,
  ObservationValueKind,
} from "@/backend/pdf-extraction/contracts";
import {
  buildPageText,
  type PageTextResult,
} from "@/backend/pdf-extraction/page-text";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_TEXT,
  numberReading,
  scopeReading,
  unitReading,
} from "./fixtures/interpretations";

type Observation = CandidateOutput["observations"][number];

const EMISSIONS: AdapterField = ghgiAdapter.fields[0];
const HAZARD: AdapterField = { id: "hazard", valueKind: "text" };
const ATTRIBUTES: readonly AdapterAttribute[] = ghgiAdapter.attributes;

/** A Scope 1 amount with no printed year, as the GHGI adapter prints it. */
const PRINTED: Observation["printed"] = {
  value: "1200",
  scale: null,
  unit: "tCO2e",
  scope: "Scope 1",
  year: null,
  rowLabel: null,
  reference: null,
};

const issue = (
  code: IssueDraft["code"],
  detail?: IssueDraft["detail"],
): IssueDraft => ({
  id: "",
  code,
  observationId: "obs_1",
  field: "value",
  ...(detail ? { detail } : {}),
});

/** The acceptance of an affirmed absolute Scope 1 amount, with `more` over it. */
function acceptance(
  more: {
    status?: FieldStatus;
    interpretation?: Partial<Interpretation>;
    field?: AdapterField;
    valueKind?: ObservationValueKind;
    printed?: Partial<Observation["printed"]>;
    issues?: IssueDraft[];
  } = {},
) {
  return acceptanceOf({
    status: more.status ?? "verified",
    interpretation: {
      ...AFFIRMED_AMOUNT,
      number: "1200",
      ...more.interpretation,
    },
    field: more.field ?? EMISSIONS,
    valueKind: more.valueKind ?? "value",
    attributes: ATTRIBUTES,
    printed: { ...PRINTED, ...more.printed },
    issues: more.issues ?? [],
  });
}

describe("acceptanceOf", () => {
  it("accepts an affirmed absolute amount of one scope", () => {
    expect(acceptance()).toBe("accepted");
  });

  // Acceptance is about the reading; an open claim is verification's business.
  it("accepts an affirmed absolute amount whose observation is inconclusive", () => {
    expect(
      acceptance({
        status: "inconclusive",
        issues: [issue("visual_review_required")],
      }),
    ).toBe("accepted");
  });

  describe("a reading outside what the field and attributes accept", () => {
    it.each<[string, Partial<Interpretation>]>([
      ["a negation", { statement: "negated" }],
      ["a condition", { statement: "conditional" }],
      ["a per-resident amount", { quantity: ["per_unit"] }],
      [
        "an approximate amount among others",
        { quantity: ["absolute", "approximate"] },
      ],
      ["a combined scope", { readings: { scope: "combined", year: null } }],
    ])("rejects %s", (_case, interpretation) => {
      expect(
        acceptance({
          interpretation,
          printed:
            interpretation.readings?.scope === "combined"
              ? { scope: "Scope 1+2" }
              : {},
        }),
      ).toBe("rejected");
    });

    it("rejects a year read as another date", () => {
      expect(
        acceptance({
          interpretation: { readings: { scope: "1", year: "other" } },
          printed: { year: "2023" },
        }),
      ).toBe("rejected");
    });
  });

  describe("a reading the rule needs that is unclear, empty or missing", () => {
    it.each<[string, Partial<Interpretation>, Partial<Observation["printed"]>]>(
      [
        ["an unclear statement", { statement: "unclear" }, {}],
        [
          "an unclear statement about a per-resident amount",
          { statement: "unclear", quantity: ["per_unit"] },
          {},
        ],
        ["an empty quantity set", { quantity: [] }, {}],
        ["a missing quantity on an amount", { quantity: null }, {}],
        [
          "a negation of an amount of no kind",
          { statement: "negated", quantity: [] },
          {},
        ],
        [
          "an unclear scope",
          { readings: { scope: "unclear", year: null } },
          { scope: "Other" },
        ],
        [
          "a printed scope without a reading",
          { readings: { scope: null, year: null } },
          {},
        ],
        [
          "a per-resident amount whose printed year has no reading",
          { quantity: ["per_unit"], readings: { scope: "1", year: null } },
          { year: "2023" },
        ],
      ],
    )("leaves %s undetermined", (_case, interpretation, printed) => {
      expect(acceptance({ interpretation, printed })).toBe("undetermined");
    });

    // A reading exists exactly when its attribute is printed.
    it("needs no reading of an attribute that is not printed", () => {
      expect(
        acceptance({
          interpretation: { readings: { scope: null, year: null } },
          printed: { scope: null },
        }),
      ).toBe("accepted");
    });
  });

  describe("an observation code has reason to doubt", () => {
    const PER_RESIDENT = { quantity: ["per_unit"] } as const;

    it("leaves a failed observation undetermined, whatever it is read as", () => {
      expect(
        acceptance({
          status: "failed",
          interpretation: PER_RESIDENT,
          issues: [issue("quote_not_on_page")],
        }),
      ).toBe("undetermined");
    });

    it.each<[string, IssueDraft]>([
      ["an unsupported reading", issue("interpretation_unsupported")],
      [
        "a scale its citation does not print",
        issue("interpretation_unsupported", { check: "scale_not_in_quote" }),
      ],
      [
        "evidence without its source artifact",
        issue("source_artifact_unavailable"),
      ],
    ])(
      "leaves a rejected reading undetermined with %s",
      (_case, unsupported) => {
        expect(
          acceptance({
            status: "inconclusive",
            interpretation: PER_RESIDENT,
            issues: [unsupported, issue("interpretation_flagged")],
          }),
        ).toBe("undetermined");
      },
    );
  });

  describe("the field's declaration", () => {
    it("accepts what the field lists beside the defaults", () => {
      const field: AdapterField = {
        ...EMISSIONS,
        accepts: {
          statements: ["affirmed", "conditional"],
          quantities: ["absolute", "approximate"],
        },
      };
      expect(
        acceptance({
          field,
          interpretation: {
            statement: "conditional",
            quantity: ["approximate"],
          },
        }),
      ).toBe("accepted");
      expect(
        acceptance({ field, interpretation: { quantity: ["per_unit"] } }),
      ).toBe("rejected");
    });

    it("rejects an affirmed statement on a field that accepts only conditions", () => {
      const field: AdapterField = {
        ...EMISSIONS,
        accepts: { statements: ["conditional"] },
      };
      expect(acceptance({ field })).toBe("rejected");
    });

    it.each<[string, AdapterField, ObservationValueKind]>([
      ["a text value", HAZARD, "value"],
      ["a notation", EMISSIONS, "notation"],
    ])("applies no quantity rule to %s", (_case, field, valueKind) => {
      expect(
        acceptance({
          field,
          valueKind,
          interpretation: AFFIRMED_TEXT,
        }),
      ).toBe("accepted");
      expect(
        acceptance({
          field,
          valueKind,
          interpretation: { ...AFFIRMED_TEXT, quantity: ["per_unit"] },
        }),
      ).toBe("accepted");
      expect(
        acceptance({
          field,
          valueKind,
          interpretation: { ...AFFIRMED_TEXT, statement: "negated" },
        }),
      ).toBe("rejected");
    });
  });
});

describe("acceptance in the checked result", () => {
  const FIELD = "ghgi.emissions_cell";

  /** OCR text of one page. */
  const onePage = (markdown: string): PageTextResult =>
    buildPageText([{ page: 1, markdown }], {
      documentPages: 1,
      producer: "test-ocr",
    });

  /**
   * One GHGI observation whose claims all cite `quote` (the page text unless
   * given), read as `interpretation` over a careful reading of what it prints.
   */
  function sentence(
    text: string,
    printed: Partial<Observation["printed"]> = {},
    interpretation: Partial<Interpretation> = {},
    quote = text,
  ) {
    const full = { ...PRINTED, ...printed };
    const { scale: _scale, ...claims } = full;
    const parsed = parseCandidates(ghgiAdapter, {
      observations: [
        {
          fieldId: FIELD,
          valueKind: "value",
          printed: full,
          claimEvidence: Object.fromEntries(
            Object.entries(claims).map(([claim, value]) => [
              claim,
              value === null ? null : "e1",
            ]),
          ),
          componentOf: null,
          group: null,
          interpretation: {
            ...AFFIRMED_AMOUNT,
            number: numberReading(full.value),
            unit: unitReading(full.unit),
            ...interpretation,
            readings: {
              scope: scopeReading(full.scope),
              year: null,
              ...interpretation.readings,
            },
          },
        },
      ],
      evidence: [
        {
          id: "e1",
          page: 1,
          printedPageLabel: null,
          kind: "text",
          quote,
          locator: null,
        },
      ],
      pagesReviewed: [{ fieldId: FIELD, pages: [1] }],
    });
    const pageText = onePage(text);
    const verification = verifyObservations(
      parsed.output,
      pageText.pages,
      defaultTextMatch,
      ghgiAdapter,
      pageText.sourceArtifacts,
      pageText.documentPages,
    );
    const result = buildCheckedResult({
      runId: "run-1",
      source: { documentId: "doc-1", version: 1 },
      adapter: ghgiAdapter,
      parsed,
      verification,
      conversion: convertObservations(parsed, verification, ghgiAdapter),
      pageText,
      sourceArtifacts: pageText.sourceArtifacts,
      lineage: {
        rawOutputRef: "extraction:run-1:1",
        verificationRef: "verification:run-1:1",
        conversionRef: "conversion:run-1:1",
      },
    });
    const [observation] = result.observations;
    return {
      status: observation.verification.status,
      acceptance: observation.acceptance,
      kinds: result.issues.map((i) => [i.code, i.field, i.kind]),
    };
  }

  it("accepts an affirmed absolute amount, with nothing to resolve", () => {
    expect(sentence("Scope 1 emissions were 1200 tCO2e.")).toEqual({
      status: "verified",
      acceptance: "accepted",
      kinds: [],
    });
  });

  it('rejects "12 tCO2e for each resident" and excludes its issues', () => {
    expect(
      sentence(
        "Scope 1 emissions were 12 tCO2e for each resident.",
        { value: "12" },
        { quantity: ["per_unit"] },
      ),
    ).toEqual({
      status: "inconclusive",
      acceptance: "rejected",
      kinds: [["interpretation_flagged", "value", "excluded"]],
    });
  });

  it('rejects "were NOT 1200 tCO2e" and excludes its issues', () => {
    expect(
      sentence(
        "Scope 1 emissions were NOT 1200 tCO2e.",
        {},
        { statement: "negated", reasonQuote: "were NOT" },
      ),
    ).toEqual({
      status: "inconclusive",
      acceptance: "rejected",
      kinds: [["interpretation_flagged", "value", "excluded"]],
    });
  });

  it("leaves an unclear statement undetermined, for processing", () => {
    expect(
      sentence(
        "Scope 1 emissions were 1200 tCO2e.",
        {},
        {
          statement: "unclear",
        },
      ),
    ).toEqual({
      status: "inconclusive",
      acceptance: "undetermined",
      kinds: [["interpretation_flagged", "value", "processing"]],
    });
  });

  // The words behind the per-resident reading are not on the page.
  it("leaves a failed observation read as per resident undetermined, its issues for processing", () => {
    const result = sentence(
      "Scope 1 emissions were 1200 tCO2e.",
      {},
      { quantity: ["per_unit"] },
      "Scope 1 emissions were 1200 tCO2e for each resident.",
    );
    expect(result.status).toBe("failed");
    expect(result.acceptance).toBe("undetermined");
    expect(result.kinds).toContainEqual([
      "quote_not_on_page",
      "value",
      "processing",
    ]);
    expect(new Set(result.kinds.map(([, , kind]) => kind))).toEqual(
      new Set(["processing"]),
    );
  });

  it("leaves a negation whose cited words are not in the quote undetermined", () => {
    expect(
      sentence(
        "Scope 1 emissions were 1200 tCO2e.",
        {},
        { statement: "negated", reasonQuote: "were NOT" },
      ),
    ).toEqual({
      status: "inconclusive",
      acceptance: "undetermined",
      kinds: [
        ["interpretation_unsupported", "value", "processing"],
        ["interpretation_flagged", "value", "processing"],
      ],
    });
  });

  it("rejects a scope read as combined and excludes its issues", () => {
    expect(
      sentence("Scope 1+2 emissions were 1200 tCO2e.", {
        scope: "Scope 1+2",
      }),
    ).toEqual({
      status: "inconclusive",
      acceptance: "rejected",
      kinds: [
        ["interpretation_flagged", "scope", "excluded"],
        ["ghgi.scope_unresolved", "scope", "excluded"],
      ],
    });
  });

  it("keeps a printed unit the field does not list human_judgment on a rejected observation", () => {
    expect(
      sentence("Scope 1+2 emissions were 1200 tCO2.", {
        scope: "Scope 1+2",
        unit: "tCO2",
      }),
    ).toEqual({
      status: "inconclusive",
      acceptance: "rejected",
      kinds: [
        ["interpretation_flagged", "scope", "excluded"],
        ["unsupported_unit", "unit", "human_judgment"],
        ["ghgi.scope_unresolved", "scope", "excluded"],
      ],
    });
  });

  it("excludes a missing unit on a rejected observation", () => {
    expect(
      sentence("Scope 1+2 emissions were 1,200.", {
        value: "1,200",
        scope: "Scope 1+2",
        unit: null,
      }).kinds,
    ).toEqual([
      ["interpretation_flagged", "scope", "excluded"],
      ["unsupported_unit", "unit", "excluded"],
      ["ghgi.scope_unresolved", "scope", "excluded"],
    ]);
  });
});
