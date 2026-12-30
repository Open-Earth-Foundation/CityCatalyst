import { describe, expect, it } from "@jest/globals";
import { acceptanceOf } from "@/backend/pdf-extraction/acceptance";
import type {
  AdapterAttribute,
  AdapterField,
  CandidateOutput,
  FieldStatus,
  Interpretation,
  IssueDraft,
  IssueKind,
  ObservationValueKind,
} from "@/backend/pdf-extraction/contracts";
import {
  buildPageText,
  type PageTextResult,
} from "@/backend/pdf-extraction/page-text";
import {
  buildCheckedResult,
  convertObservations,
  issueKind,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { toResultView } from "@/backend/pdf-extraction/result-view";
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

/** A reading with the printed attributes it reads. */
type Reading = {
  interpretation: Partial<Interpretation>;
  printed?: Partial<Observation["printed"]>;
};

const PER_RESIDENT: Reading = { interpretation: { quantity: ["per_unit"] } };
const NEGATED: Reading = { interpretation: { statement: "negated" } };
/** "Scope 1+2" names more than one scope. */
const COMBINED_SCOPE: Reading = {
  interpretation: { readings: { scope: "combined", year: null } },
  printed: { scope: "Scope 1+2" },
};
/** "published in 2023": the printed year is not the period the value covers. */
const OTHER_YEAR: Reading = {
  interpretation: { readings: { scope: "1", year: "other" } },
  printed: { year: "2023" },
};
/** A scale the value's citation does not print. */
const MISPLACED_SCALE = issue("interpretation_unsupported", {
  check: "scale_not_in_quote",
});

/** Two readings in one; `second`'s attribute readings replace `first`'s. */
const both = (first: Reading, second: Reading): Reading => ({
  interpretation: { ...first.interpretation, ...second.interpretation },
  printed: { ...first.printed, ...second.printed },
});

/**
 * The rules apply in order: (1) an observation code has reason to doubt is
 * undetermined; (2) else a definite statement or kind of amount the field
 * does not accept is rejected; (3) else a needed reading that is unclear,
 * empty or missing, or an attribute read outside its accepted options, is
 * undetermined; (4) else the observation is accepted. Each rule's tests use a
 * reading that is otherwise accepted, so they also show that rules 1, 2 and 3
 * each come before rule 4. Rules 1 and 3 give the same acceptance, so no test
 * can tell their order.
 */
describe("acceptanceOf", () => {
  describe("rule 4: a reading the field and attributes accept", () => {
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

  describe("rule 1: an observation code has reason to doubt", () => {
    it.each<[string, FieldStatus, IssueDraft]>([
      ["a failed observation", "failed", issue("quote_not_on_page")],
      [
        "an unsupported reading",
        "inconclusive",
        issue("interpretation_unsupported"),
      ],
      [
        "evidence without its source artifact",
        "inconclusive",
        issue("source_artifact_unavailable"),
      ],
    ])("leaves %s undetermined", (_case, status, doubt) => {
      expect(acceptance({ status, issues: [doubt] })).toBe("undetermined");
    });
  });

  // Contract, Rollout rule (1): a misplaced scale does not count as doubt.
  describe("a scale its citation does not print", () => {
    it("leaves an affirmed absolute amount accepted", () => {
      expect(
        acceptance({ status: "inconclusive", issues: [MISPLACED_SCALE] }),
      ).toBe("accepted");
    });

    it("does not keep a per-resident amount from rejection", () => {
      expect(
        acceptance({
          ...PER_RESIDENT,
          status: "inconclusive",
          issues: [MISPLACED_SCALE, issue("interpretation_flagged")],
        }),
      ).toBe("rejected");
    });
  });

  describe("rule 2: a definite statement or kind of amount the field does not accept", () => {
    it.each<[string, Reading]>([
      ["a negation", NEGATED],
      ["a condition", { interpretation: { statement: "conditional" } }],
      ["a per-resident amount", PER_RESIDENT],
      [
        "an approximate amount among others",
        { interpretation: { quantity: ["absolute", "approximate"] } },
      ],
    ])("rejects %s", (_case, reading) => {
      expect(acceptance(reading)).toBe("rejected");
    });
  });

  describe("rule 3: a needed reading that is unclear, empty or missing", () => {
    it.each<[string, Reading]>([
      ["an unclear statement", { interpretation: { statement: "unclear" } }],
      ["an empty quantity set", { interpretation: { quantity: [] } }],
      [
        "a missing quantity on an amount",
        { interpretation: { quantity: null } },
      ],
      [
        "an unclear scope",
        {
          interpretation: { readings: { scope: "unclear", year: null } },
          printed: { scope: "Other" },
        },
      ],
      [
        "a printed scope without a reading",
        { interpretation: { readings: { scope: null, year: null } } },
      ],
      [
        "a printed year without a reading",
        {
          interpretation: { readings: { scope: "1", year: null } },
          printed: { year: "2023" },
        },
      ],
    ])("leaves %s undetermined", (_case, reading) => {
      expect(acceptance(reading)).toBe("undetermined");
    });
  });

  // An attribute's accepted options are a verification condition; only the
  // field's statement and quantity rules reject.
  describe("rule 3: an attribute read outside its accepted options", () => {
    it.each<[string, Reading]>([
      ["a scope read as combined", COMBINED_SCOPE],
      ["a year read as another date", OTHER_YEAR],
    ])("leaves %s undetermined", (_case, reading) => {
      expect(acceptance(reading)).toBe("undetermined");
    });
  });

  describe("precedence", () => {
    it.each<[string, FieldStatus, IssueDraft, Reading]>([
      [
        "a failed per-resident amount",
        "failed",
        issue("quote_not_on_page"),
        PER_RESIDENT,
      ],
      [
        "a negation whose cited words are not in the quote",
        "inconclusive",
        issue("interpretation_unsupported"),
        NEGATED,
      ],
      [
        "a per-resident amount whose evidence has no source artifact",
        "inconclusive",
        issue("source_artifact_unavailable"),
        PER_RESIDENT,
      ],
    ])(
      "rule 1 over rule 2: leaves %s undetermined",
      (_case, status, doubt, reading) => {
        expect(
          acceptance({
            ...reading,
            status,
            issues: [doubt, issue("interpretation_flagged")],
          }),
        ).toBe("undetermined");
      },
    );

    // A clear disqualifying reading wins over an unclear or missing other one.
    it.each<[string, Reading]>([
      [
        "a negation of an amount of no kind",
        { interpretation: { statement: "negated", quantity: [] } },
      ],
      [
        "an unclear statement about a per-resident amount",
        { interpretation: { statement: "unclear", quantity: ["per_unit"] } },
      ],
      [
        "a negation of an amount with an unclear scope",
        both(NEGATED, {
          interpretation: { readings: { scope: "unclear", year: null } },
          printed: { scope: "Other" },
        }),
      ],
      [
        "a per-resident amount whose printed year has no reading",
        both(PER_RESIDENT, {
          interpretation: { readings: { scope: "1", year: null } },
          printed: { year: "2023" },
        }),
      ],
      [
        "a per-resident amount of combined scopes",
        both(PER_RESIDENT, COMBINED_SCOPE),
      ],
      [
        "a per-resident amount whose year is another date",
        both(PER_RESIDENT, OTHER_YEAR),
      ],
    ])("rule 2 over rule 3: rejects %s", (_case, reading) => {
      expect(acceptance(reading)).toBe("rejected");
    });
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
   * The checked result of one GHGI observation whose claims all cite `quote`
   * (the page text unless given), read as `interpretation` over a careful
   * reading of what it prints.
   */
  function checked(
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
    return buildCheckedResult({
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
  }

  /** The observation's status and acceptance, and the kind of each issue. */
  function sentence(...args: Parameters<typeof checked>) {
    const result = toResultView(checked(...args));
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

  // Contract, Rollout rule (1): a misplaced scale does not count as doubt.
  it("rejects a per-resident amount whose scale is missing from the quote and excludes its issues", () => {
    expect(
      sentence(
        "Scope 1 emissions were 12 tCO2e for each resident.",
        { value: "12", scale: "million" },
        { quantity: ["per_unit"], multiplier: 1_000_000 },
      ),
    ).toEqual({
      status: "inconclusive",
      acceptance: "rejected",
      kinds: [
        ["interpretation_unsupported", "value", "excluded"],
        ["interpretation_flagged", "value", "excluded"],
      ],
    });
  });

  // The attribute's accepted options decide whether it verifies, not whether
  // the field rejects the value.
  it.each<
    [
      string,
      string,
      Partial<Observation["printed"]>,
      Interpretation["readings"],
      string[],
    ]
  >([
    [
      "a scope read as combined",
      "Scope 1+2 emissions were 1200 tCO2e.",
      { scope: "Scope 1+2" },
      { scope: "combined" },
      ["interpretation_flagged", "ghgi.scope_unresolved"],
    ],
    [
      "a year read as another date",
      "In 2023 Scope 1 emissions were 1200 tCO2e.",
      { year: "2023" },
      { scope: "1", year: "other" },
      ["interpretation_flagged"],
    ],
  ])(
    "leaves %s undetermined, its issues for processing",
    (_case, text, printed, readings, codes) => {
      const attribute = Object.keys(printed)[0];
      expect(sentence(text, printed, { readings })).toEqual({
        status: "inconclusive",
        acceptance: "undetermined",
        kinds: codes.map((code) => [code, attribute, "processing"]),
      });
    },
  );

  // Only a statement or kind of amount the field does not accept rejects an
  // observation, and either leaves its value inconclusive, so conversion never
  // raises unsupported_unit on it. The issue is drafted here against a real
  // rejected observation.
  it.each<[string, string, string | null, IssueKind]>([
    [
      "keeps a printed unit the field does not list human_judgment",
      "Scope 1 emissions were 12 tCO2 for each resident.",
      "tCO2",
      "human_judgment",
    ],
    [
      "excludes a missing unit",
      "Scope 1 emissions were 12 for each resident.",
      null,
      "excluded",
    ],
  ])("%s on a rejected observation", (_case, text, unit, kind) => {
    const result = checked(
      text,
      { value: "12", unit },
      { quantity: ["per_unit"] },
    );
    const [observation] = result.observations;
    expect(observation.acceptance).toBe("rejected");
    expect(result.issues.map((i) => i.code)).not.toContain("unsupported_unit");
    expect(
      issueKind(
        {
          id: "",
          code: "unsupported_unit",
          observationId: observation.observationId,
          field: "unit",
        },
        observation,
      ),
    ).toBe(kind);
  });
});
