import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type CandidateOutput,
  type ExtractionAdapter,
  type Interpretation,
} from "@/backend/pdf-extraction/contracts";
import {
  buildPageText,
  type PageText,
} from "@/backend/pdf-extraction/page-text";
import {
  containsWholeNumber,
  verifyObservations,
} from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  scopeReading,
  signReading,
  unitReading,
} from "./fixtures/interpretations";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

type Evidence = CandidateOutput["evidence"][number];
type Observation = CandidateOutput["observations"][number];

interface ObsInput {
  value?: string;
  valueKind?: Observation["valueKind"];
  scale?: string | null;
  unit?: string | null;
  scope?: string | null;
  year?: string | null;
  rowLabel?: string | null;
  reference?: string | null;
  quote?: string;
  page?: number;
  kind?: Evidence["kind"];
  locator?: Evidence["locator"];
  /** Overrides the default claimEvidence (every non-null claim cites ev_1); claims left out cite null. */
  claimEvidence?: Partial<Record<string, string>>;
  extraEvidence?: Evidence[];
  /** Defaults to an affirmed amount, with a reporting period when a year is printed. */
  interpretation?: Interpretation;
  /** The model's scope reading; defaults to the one the printed scope names. */
  scopeReading?: string | null;
  /** The model's unit reading; defaults to the one the printed unit names. */
  unitReading?: Interpretation["unit"];
}

const verify = (
  output: CandidateOutput,
  pages: Map<number, PageText>,
  adapter: ExtractionAdapter = ghgiAdapter,
) => verifyObservations(output, pages, defaultTextMatch, adapter);

const PROSE_QUOTE = "Residential buildings: 1,200 tCO2e in Scope 1";

function observation(input: ObsInput): Observation {
  const printed = {
    value: input.value ?? "1,200",
    scale: input.scale ?? null,
    unit: input.unit === undefined ? "tCO2e" : input.unit,
    scope: input.scope === undefined ? "Scope 1" : input.scope,
    year: input.year ?? null,
    rowLabel: input.rowLabel ?? null,
    reference: input.reference ?? null,
  };
  const { scale: _scale, ...claims } = printed;
  const claimEvidence = Object.fromEntries(
    Object.entries(claims).map(([claim, text]) => [
      claim,
      input.claimEvidence
        ? (input.claimEvidence[claim] ?? null)
        : text === null
          ? null
          : "ev_1",
    ]),
  );
  const interpretation =
    input.interpretation ??
    (input.valueKind === "notation"
      ? AFFIRMED_TEXT
      : {
          ...(printed.year === null
            ? AFFIRMED_AMOUNT
            : AFFIRMED_AMOUNT_IN_YEAR),
          sign: signReading(printed.value),
        });
  return {
    fieldId: "ghgi.emissions_cell",
    valueKind: input.valueKind ?? "value",
    printed,
    claimEvidence,
    componentOf: null,
    group: null,
    interpretation: {
      ...interpretation,
      readings: {
        ...interpretation.readings,
        scope:
          input.scopeReading === undefined
            ? scopeReading(printed.scope)
            : input.scopeReading,
      },
      unit:
        input.unitReading === undefined
          ? unitReading(printed.unit)
          : input.unitReading,
    },
  };
}

function obs(input: ObsInput): CandidateOutput {
  return {
    observations: [observation(input)],
    evidence: [
      {
        id: "ev_1",
        page: input.page ?? 1,
        printedPageLabel: null,
        kind: input.kind ?? "text",
        quote: input.quote ?? PROSE_QUOTE,
        locator: input.locator ?? null,
      },
      ...(input.extraEvidence ?? []),
    ],
    pagesReviewed: [
      { fieldId: "ghgi.emissions_cell", pages: [input.page ?? 1] },
    ],
  };
}

function pageMap(...pages: PageText[]): Map<number, PageText> {
  return new Map(pages.map((p) => [p.page, p]));
}

const prose = pageMap({ page: 1, text: PROSE_QUOTE, tables: [] });

describe("verifyObservations, value", () => {
  it("verifies 1,200 with its unit inside the quote and leaves its scope inconclusive", () => {
    const [v] = verify(
      obs({
        value: "1,200",
        unit: "tCO2e",
        scope: "Scope 1",
        quote: PROSE_QUOTE,
        page: 1,
        kind: "text",
      }),
      prose,
    );
    expect(v.observationId).toBe("obs_1");
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.year).toBeUndefined();
    expect(v.status).toBe("inconclusive");
    expect(v.issues).toEqual([
      {
        id: "i1",
        code: "visual_review_required",
        observationId: "obs_1",
        field: "scope",
      },
    ]);
  });

  it("leaves a scope the model reads as combined inconclusive", () => {
    const quote = "Escopo 1 e 2: 1,200 tCO2e.";
    const [v] = verify(
      obs({ quote, scope: "Escopo 1 e 2", scopeReading: "combined" }),
      pageMap({ page: 1, text: quote, tables: [] }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  describe("a scope in running text, next to another scope or alone", () => {
    // Code cannot tell which amount a scope in running text belongs to, whether
    // or not the page prints a second one, in whatever language.
    const scopeOf = (text: string, input: ObsInput) =>
      verify(obs(input), pageMap({ page: 1, text, tables: [] }))[0].fields
        .scope;
    const INCONCLUSIVE = {
      status: "inconclusive",
      issue: "visual_review_required",
    };

    it.each([
      [
        "Scope1 excludes the 1,200 tCO2e reported for Scope2.",
        "Scope1 excludes the 1,200 tCO2e reported for Scope2.",
        "1,200",
        "Scope1",
      ],
      [
        "Escopo 1: 1.200 tCO2e, Escopo 2: 800 tCO2e.",
        "Escopo 1: 1.200 tCO2e",
        "1.200",
        "Escopo 1",
      ],
      [
        "Escopo 1 exclui os 1.200 tCO2e do escopo 2.",
        "Escopo 1 exclui os 1.200 tCO2e",
        "1.200",
        "Escopo 1",
      ],
      [
        "Alcance 1 sin los 1.200 tCO2e del Alcance 3.",
        "Alcance 1 sin los 1.200 tCO2e",
        "1.200",
        "Alcance 1",
      ],
    ])(
      "leaves the scope inconclusive on the page %j quoted as %j",
      (text, quote, value, scope) => {
        expect(scopeOf(text, { value, quote, scope })).toEqual(INCONCLUSIVE);
      },
    );

    it.each([
      ["Scope 1: 1,200 tCO2e", null],
      ["Scope 1 emissions were 1,200 tCO2e in 2022.", "2022"],
      ["Scope 1: 1,200 tCO2e for the Scope 2022 plan.", "2022"],
      ["Scope 1 1,200 tCO2e, as in the Scope 1 table.", null],
      ["Scope 1: 1,200 tCO2e from the Microscope2 lab.", null],
    ])("leaves the only scope inconclusive on the page %j", (text, year) => {
      expect(
        scopeOf(text, { value: "1,200", quote: text, scope: "Scope 1", year }),
      ).toEqual(INCONCLUSIVE);
    });
  });

  it("verifies the amount next to a Portuguese scope and leaves the scope inconclusive", () => {
    const quote = "Escopo 1: 1.200 tCO2e";
    const [v] = verify(
      obs({ value: "1.200", quote, scope: "Escopo 1" }),
      pageMap({ page: 1, text: quote, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  it("does not attach a scope from a separate sentence to the amount", () => {
    const quote = "Scope 1 was excluded. Other emissions were 1,200 tCO2e.";
    const [v] = verify(
      obs({ quote }),
      pageMap({ page: 1, text: quote, tables: [] }),
    );
    expect(v.fields.scope?.status).toBe("inconclusive");
  });

  it("records number_not_in_quote for a claimed 1,800", () => {
    const [v] = verify(obs({ value: "1,800" }), prose);
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(v.status).toBe("failed");
  });

  it("records normalized_text when only the normalized quote is on the page", () => {
    const pages = pageMap({
      page: 1,
      text: "Residential  buildings:\n1,200 tCO2e in **Scope 1**",
      tables: [],
    });
    const [v] = verify(obs({}), pages);
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "normalized_text",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("records quote_not_on_page for a missing quote, page 0 and a page beyond the document", () => {
    const cases = [
      obs({ quote: "Commercial buildings: 1,200 tCO2e in Scope 1" }),
      obs({ page: 0 }),
      obs({ page: -3 }),
      obs({ page: 5 }),
    ];
    for (const candidate of cases) {
      const [v] = verify(candidate, prose);
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    }
  });

  it("records quote_not_on_page when the value cites no evidence or an unknown id", () => {
    const noClaim = obs({ claimEvidence: { unit: "ev_1" } });
    const unknownId = obs({ claimEvidence: { value: "ev_9", unit: "ev_1" } });
    for (const candidate of [noClaim, unknownId]) {
      const [v] = verify(candidate, prose);
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    }
  });

  it("verifies the amount and unit of a 9-character quote", () => {
    const pages = pageMap({
      page: 1,
      text: "Fleet emissions\nBus: 42 t\nTrain: 17 t",
      tables: [],
    });
    const [v] = verify(
      obs({
        value: "42",
        unit: "t",
        scope: null,
        rowLabel: "Bus",
        quote: "Bus: 42 t",
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.rowLabel).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // Code cannot tell which amount a label in running text belongs to, so a
  // prose row label is always inconclusive; tables tie labels by structure.
  it.each([
    ["Bus: 42 t", "42", "Bus"],
    [
      "Stationary Energy Residential buildings Scope 1 1200.5 t",
      "1200.5",
      "Residential buildings",
    ],
    ["Commercial: 1,200 t", "1,200", "Commercial"],
    ["Scope 1 Bus plus Train: 17 t", "17", "Train"],
    ["Scope 1 Bus as well as Train: 17 t", "17", "Train"],
    ["Scope 1 Residential (incl. Commercial): 17 t", "17", "Commercial"],
    ["Scope 1 Bus: 17 t (excl. Train)", "17", "Train"],
    ["Scope 1 Bus and Train: 17 t", "17", "Bus"],
    ["Scope 1 Bus: 42 t; Train: 17 t", "17", "Bus"],
    ["Scope 1 Bus and Train: 17 t", "17", "Train"],
    ["Scope 1 Bus & Train: 17 t", "17", "Train"],
    ["Scope 1 Bus/Train: 17 t", "17", "Train"],
    ["Scope 1 Bus, Train: 17 t", "17", "Train"],
    ["Scope 1 Non-Residential: 40 t", "40", "Residential"],
  ])("leaves the prose label inconclusive in %j", (quote, value, rowLabel) => {
    const pages = pageMap({ page: 1, text: quote, tables: [] });
    const [v] = verify(
      obs({ value, unit: "t", scope: "Scope 1", rowLabel, quote }),
      pages,
    );
    expect(v.fields.rowLabel).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).not.toBe("verified");
  });

  it("leaves the reference inconclusive when another row's words sit before the amount", () => {
    const quote = "Scope 1 I.1.1 Residential: not estimated. Commercial: 40 t";
    const pages = pageMap({ page: 1, text: quote, tables: [] });
    const [v] = verify(
      obs({
        value: "40",
        unit: "t",
        scope: "Scope 1",
        reference: "I.1.1",
        quote,
      }),
      pages,
    );
    expect(v.fields.reference).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it.each([
    "I.1.1 Residential Scope 1: 40 t",
    "I.1.1 Residential\nCommercial: 40 t",
  ])("leaves a prose reference inconclusive in %j", (quote) => {
    const pages = pageMap({ page: 1, text: quote, tables: [] });
    const [v] = verify(
      obs({
        value: "40",
        unit: "t",
        scope: "Scope 1",
        reference: "I.1.1",
        quote,
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.reference).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves the label inconclusive when a bare-number quote is printed for two rows", () => {
    const pages = pageMap({
      page: 1,
      text: "Fleet emissions\nBus: 42 t\nTrain: 42 t",
      tables: [],
    });
    const [v] = verify(
      obs({
        value: "42",
        unit: null,
        scope: null,
        rowLabel: "Bus",
        quote: "42",
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.rowLabel).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).not.toBe("verified");
  });

  it("never verifies on a near match", () => {
    const [v] = verify(
      obs({ quote: "Residential buildings: 1,280 tCO2e in Scope 1" }),
      prose,
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
  });

  // The quote is on the page, but the page number it cuts into is not the
  // claimed one: number_not_in_quote.
  it.each([
    ["Removals: -1,200 tCO2e in Scope 1", "1,200 tCO2e in Scope 1"],
    ["Residential: 11,200 tCO2e in Scope 1", "1,200 tCO2e in Scope 1"],
    ["Residential buildings: 1,200.75 tCO2e", "Residential buildings: 1,200"],
  ])("does not verify 1,200 from a quote cut out of %j", (text, quote) => {
    const [v] = verify(
      obs({ value: "1,200", quote }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it("does not verify a digit that belongs to a unit", () => {
    const text = "Residential: 1,200 tCO2e total";
    const [v] = verify(
      obs({ value: "2", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("verifies a number with the unit printed right after it", () => {
    const text = "Residential: 1,200tCO2e in Scope 1";
    const [v] = verify(
      obs({ value: "1,200", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("does not join numbers across a line break", () => {
    const [v] = verify(
      obs({ value: "1 200", quote: "Scope 1 200 tCO2e" }),
      pageMap({ page: 1, text: "Emissions Scope 1\n200 tCO2e", tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it("fails a number joined across a line break, even if it is elsewhere on the page", () => {
    const [v] = verify(
      obs({ value: "1 200", quote: "Scope 1 200 tCO2e" }),
      pageMap({
        page: 1,
        text: "Emissions Scope 1\n200 tCO2e. Total 1 200 t",
        tables: [],
      }),
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it("does not verify a number joined across a soft hyphen, even if it is elsewhere on the page", () => {
    const [v] = verify(
      obs({ value: "1200", quote: "Residential: 1200 tCO2e here" }),
      pageMap({
        page: 1,
        text: "Residential: 1\u00ad200 tCO2e here. Total 1200",
        tables: [],
      }),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // Normalizing removes * and soft hyphens, which can glue a raw fragment to
  // the rest of its number: the page prints the fragment with the marks and the
  // longer number without them, so its edge is uncertain on either path.
  it.each([
    ["Removals:\n-**1,200** tCO2e", "Removals: -1,200 tCO2e", "1,200"],
    ["Total: 1,**200** tCO2e", "Total: 1,200 tCO2e", "200"],
    ["Total: 1,200.**75** tCO2e", "Total: 1,200.75 tCO2e", "1,200"],
    ["Removals: -\u00ad1,200 tCO2e", "Removals: -1,200 tCO2e", "1,200"],
    ["Total: 1\u00ad200 tCO2e", "Total: 1200 tCO2e", "200"],
    ["Removals: -**1,200** tCO2e", "Removals: -**1,200** tCO2e", "1,200"],
  ])(
    "leaves a fragment glued by removed marks inconclusive in %j",
    (text, quote, value) => {
      const [v] = verify(
        obs({ value, quote }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it("leaves a digit glued to a letter by removed marks inconclusive", () => {
    const [v] = verify(
      obs({ value: "2", quote: "Residential tCO2e total" }),
      pageMap({ page: 1, text: "Residential tCO**2**e total", tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // OCR prints labels and amounts in bold. The marks do not make the edge of a
  // space-grouped number any more certain, whether or not the quote copies them.
  describe.each([
    ["with the marks", (text: string) => text],
    ["without the marks", (text: string) => text.replace(/[*\u00ad]/g, "")],
  ])("marks inside a space-grouped number, quoted %s", (_case, quoted) => {
    it.each([
      ["**Scope 1** 850.2 tCO2e", "850.2"],
      ["Commercial Scope 1 **850.2** tCO2e", "850.2"],
      ["Commercial Scope1 **850.2** tCO2e", "850.2"],
      ["Emissions **CO2** 850 tCO2e", "850"],
      ["Diesel **S10** 500 tCO2e", "500"],
      ["Total **1** 850 tCO2e", "1 850"],
      ["Total **1 850** tCO2e", "1 850"],
      ["Total: 1 *200 tCO2e", "200"],
      ["Total 1\u00ad 850 tCO2e", "850"],
    ])("leaves %j claimed as %j inconclusive", (text, claim) => {
      const [v] = verify(
        obs({ value: claim, scope: null, unit: null, quote: quoted(text) }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    });

    it.each([
      ["Net -**1** 850 tCO2e", "1 850"],
      ["Total **1** 850 tCO2e", "50"],
    ])("still fails %j claimed as %j", (text, claim) => {
      const [v] = verify(
        obs({ value: claim, scope: null, unit: null, quote: quoted(text) }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "number_not_in_quote",
      });
    });
  });

  // Marks and no space between two digits: the amount is a token only with the
  // marks, the joined number only without them.
  describe.each([
    ["copied from the page", (text: string) => text],
    // This page differs from the quote, so the quote is found normalized.
    ["found normalized", (text: string) => text.replace(" tCO2e", "  tCO2e")],
  ])("marks and no space between two digits, quote %s", (_case, printed) => {
    it.each([
      ["**Scope 1**850.2 tCO2e", "850.2"],
      ["**Scope 1**850.2 tCO2e", "1850.2"],
      ["**Scope1**850.2 tCO2e", "850.2"],
      ["Commercial Scope 1**850.2** tCO2e", "850.2"],
      ["Scope 1\u00ad850.2 tCO2e", "850.2"],
    ])("leaves %j claimed as %j inconclusive", (text, claim) => {
      const [v] = verify(
        obs({ value: claim, scope: null, unit: null, quote: text }),
        pageMap({ page: 1, text: printed(text), tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    });
  });

  it.each([
    ["Total: 1,**200** tCO2e", "20"],
    ["Total: 1,**200** tCO2e", "1200"],
    ["**Scope 1**850.2 tCO2e", "50.2"],
  ])(
    "fails %j claimed as %j, printed neither with nor without the marks",
    (text, claim) => {
      const [v] = verify(
        obs({ value: claim, scope: null, unit: null, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "number_not_in_quote",
      });
    },
  );

  it("still splits numbers at a line break", () => {
    const text = "Emissions Scope 1\n200 tCO2e";
    const [v] = verify(
      obs({ value: "200", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("verifies a number in spaced parentheses", () => {
    const text = "Removals ( 196,407 ) tCO2e";
    const [v] = verify(
      obs({ value: "196,407", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("verifies a parenthesized number", () => {
    const text = "Removals (196,407) tCO2e";
    const [v] = verify(
      obs({ value: "196,407", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });
});

describe("containsWholeNumber", () => {
  it("rejects 200 against 1,200", () =>
    expect(
      containsWholeNumber("Residential buildings: 1,200 tCO2e", "200"),
    ).toBe(false));

  it("treats the sign as part of the number", () => {
    expect(containsWholeNumber("Removals: -1,200 tCO2e", "1,200")).toBe(false);
    expect(containsWholeNumber("Removals: -1,200 tCO2e", "-1,200")).toBe(true);
    expect(
      containsWholeNumber("Removals: \u22121,200 tCO2e", "\u22121,200"),
    ).toBe(true);
  });

  it("matches decimals as one number, but no space-grouped thousands", () => {
    expect(
      containsWholeNumber("Residential Scope1 1200.5 tCO2e", "1200.5"),
    ).toBe(true);
    expect(containsWholeNumber("Residential Scope1 1200.5 tCO2e", "1200")).toBe(
      false,
    );
    expect(containsWholeNumber("Total 1\u2009200 tCO2e", "1\u2009200")).toBe(
      false,
    );
    expect(containsWholeNumber("Total 1 200 tCO2e", "200")).toBe(false);
    expect(containsWholeNumber("Total 1  200 tCO2e", "200")).toBe(false);
    expect(containsWholeNumber("Total was 1,200.", "1,200")).toBe(true);
  });

  it("ends a run at a space once a separator mark appeared", () => {
    expect(
      containsWholeNumber("I.1 Residential 196,407 196,407", "196,407"),
    ).toBe(true);
    expect(containsWholeNumber("1 200,5 t", "1 200,5")).toBe(false);
    expect(containsWholeNumber("1 200 300 t", "1 200 300")).toBe(false);
    expect(containsWholeNumber("1 200 300 t", "200 300")).toBe(false);
  });

  it("ignores digits glued to a preceding letter", () => {
    expect(containsWholeNumber("Residential: 1,200 tCO2e total", "2")).toBe(
      false,
    );
    expect(containsWholeNumber("CH4 emissions", "4")).toBe(false);
    expect(containsWholeNumber("I.1 Residential", "1")).toBe(false);
    expect(containsWholeNumber("Residential: 1,200tCO2e", "1,200")).toBe(true);
  });
});

describe("verifyObservations, prose context", () => {
  it("flags a year printed in a heading outside the quote", () => {
    const pages = pageMap({
      page: 1,
      text: "Inventory Year 2022\nResidential Scope1 1200.5 tCO2e",
      tables: [],
    });
    const [v] = verify(
      obs({
        value: "1200.5",
        unit: "tCO2e",
        scope: null,
        year: "2022",
        quote: "Residential Scope1 1200.5 tCO2e",
        claimEvidence: { value: "ev_1", unit: "ev_1", year: "ev_2" },
        extraEvidence: [
          {
            id: "ev_2",
            page: 1,
            printedPageLabel: null,
            kind: "text",
            quote: "Inventory Year 2022",
            locator: null,
          },
        ],
      }),
      pages,
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("skips a null scope like any null claim", () => {
    const [v] = verify(obs({ scope: null }), prose);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toBeUndefined();
    expect(v.issues.filter((i) => i.field === "scope")).toEqual([]);
  });

  it("verifies the unit right after the value when the quote prints another number", () => {
    const [v] = verify(obs({ scope: null }), prose);
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it("is inconclusive when the claim text is not in the value quote", () => {
    const [v] = verify(obs({ unit: "kt CO2e" }), prose);
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not match Scope 1 inside Scope 12", () => {
    const text = "Residential buildings: 1,200 tCO2e in Scope 12";
    const [v] = verify(
      obs({ quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not verify a scope the quote ties to another number", () => {
    const text = "Scope 1: 1,200; Scope 2: 800 tCO2e";
    const [v] = verify(
      obs({ value: "800", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it("leaves context inconclusive when the value failed", () => {
    const [v] = verify(obs({ value: "1,800", year: null }), prose);
    expect(v.fields.value?.status).toBe("failed");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.year).toBeUndefined();
  });
});

describe("the edges of a printed number", () => {
  const value = (text: string, claim: string, scope: string | null = null) =>
    verify(
      obs({ value: claim, scope, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value;

  it.each([
    ["Residential: 1,200 tCO2e", "1,200"],
    ["Residential: 1,200tCO2e", "1,200"],
    ["Removals: -1,200 tCO2e", "-1,200"],
    ["2022 850 tCO2e", "850"],
    ["Total 12345 678 tCO2e", "678"],
    ["Residential Scope1 1200.5 tCO2e", "1200.5"],
    ["Emissions Scope 1\n850 tCO2e", "850"],
    // Uncertain in the range, but printed alone too.
    ["Total 1  850 \u2013 900 t, that is 850 t", "850"],
  ])("verifies %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it.each([
    ["Scope 1: 1 850 tCO2e", "850"],
    ["Scope 1: 1 850 tCO2e", "1 850"],
    ["Commercial Scope 1 850.2 tCO2e", "850.2"],
    ["Commercial Scope 1 850.2 tCO2e", "1 850.2"],
    ["Residential Scope1 850.2 tCO2e", "850.2"],
    ["Residential Scope1 850.2 tCO2e", "1 850.2"],
    ["Diesel S10 500 tCO2e", "500"],
    ["Emissions CO2 850 per year", "850"],
    ["Row I.1 200 tCO2e", "200"],
    ["Total 12 345 tCO2e", "12 345"],
    ["Total 12 345 tCO2e", "345"],
    ["Total 1 200 300 tCO2e", "200 300"],
    ["Emissions in tCO2e per year", "2"],
    ["Gas CH4 emissions rose", "4"],
    ["Total 1\u00a0850 tCO2e", "850"],
    ["Total 1\u2009850 tCO2e", "1\u2009850"],
    ["Total 1\u202f850 tCO2e", "850"],
    ["Total **1 850** tCO2e", "850"],
    ["Net \u20131 850 tCO2e", "\u20131 850"],
  ])("leaves %j claimed as %j inconclusive", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // Whitespace the grammar does not join may still group the digits it stands
  // between, so it makes an edge no more certain than one plain space does.
  describe.each([
    ["two spaces", "  "],
    ["a figure space", "\u2007"],
    ["a punctuation space", "\u2008"],
    ["a hair space", "\u200a"],
    ["an en space", "\u2002"],
    ["an ideographic space", "\u3000"],
    ["a tab", "\t"],
    ["a space and a no-break space", " \u00a0"],
  ])("%s between two groups", (_case, gap) => {
    const text = `Total: 1${gap}850 tCO2e`;

    it.each([
      ["850", "copied", text],
      ["850", "with one space", "Total: 1 850 tCO2e"],
      ["1 850", "copied", text],
      ["1 850", "with one space", "Total: 1 850 tCO2e"],
    ])("leaves %j inconclusive, quoted %s", (claim, _quoted, quote) => {
      const [v] = verify(
        obs({ value: claim, scope: null, unit: null, quote }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    });
  });

  it.each([
    ["**Scope 1**  850 tCO2e", "850"],
    ["Total 850  200 tCO2e", "850"],
  ])("leaves %j claimed as %j inconclusive", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it.each([
    ["2022  850 tCO2e", "850"],
    ["Total 1  850 t, that is 850 t", "850"],
    ["Emissions Scope 1 \n 850 tCO2e", "850"],
  ])("still verifies %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  // The other dash characters, and a sign character that is not the page's.
  it.each([
    ["Scope 1\u2013850 tCO2e", "\u2013850"],
    ["Scope 1\u2013850 tCO2e", "-850"],
    ["Scope 1\u2010850 tCO2e", "\u2010850"],
    ["Scope 1\u2015850 tCO2e", "\u2212850"],
    ["Net land\u2013850 tCO2e", "\u2013850"],
    ["Scope 1\u2013**850** tCO2e", "\u2013850"],
    ["Scope 1\u20131 850 tCO2e", "\u20131 850"],
  ])("leaves the sign of %j claimed as %j inconclusive", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not find a quote that writes the page's dash as a hyphen", () => {
    const [v] = verify(
      obs({
        value: "-850",
        scope: null,
        unit: null,
        quote: "Scope 1-850 tCO2e",
      }),
      pageMap({ page: 1, text: "Scope 1\u2013850 tCO2e", tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
  });

  it.each([
    ["Scope 1\u2013850 tCO2e", "\u201350"],
    ["Scope 1\u2013850.5 tCO2e", "\u2013850"],
    ["Scope 1 \u2013 850 tCO2e", "\u2013850"],
  ])("fails the sign of %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it.each([
    ["Residential: 1,200 tCO2e", "200"],
    ["Removals: -1,200 tCO2e", "1,200"],
    ["Total was 1,200.75 t", "1,200"],
    ["2022 850 tCO2e", "2022 850"],
    ["Residential scope1200 tCO2e", "200"],
    ["Share of total (.5) per cent", "5"],
  ])("fails %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  // A dash is a sign only when no letter or digit stands right before it. Glued
  // after one it may be a joiner, so the number is read without it and its sign
  // is uncertain.
  describe("a dash glued after a letter or digit", () => {
    const VERIFIED = { status: "verified", method: "exact_text" };
    const INCONCLUSIVE = {
      status: "inconclusive",
      issue: "visual_review_required",
    };
    const FAILED = { status: "failed", issue: "number_not_in_quote" };

    it.each([
      ["Scope 1-850 tCO2e", "850", VERIFIED],
      ["Scope 1-850 tCO2e", "-850", INCONCLUSIVE],
      ["Emissions: 1,200-1,500 tCO2e", "1,500", VERIFIED],
      ["Emissions: 1,200-1,500 tCO2e", "-1,500", INCONCLUSIVE],
      ["Forest land-1,313 tCO2e", "1,313", VERIFIED],
      ["Forest land-1,313 tCO2e", "-1,313", INCONCLUSIVE],
      ["Removals: -1,200 tCO2e", "-1,200", VERIFIED],
      ["Removals: -1,200 tCO2e", "1,200", FAILED],
      ["Scope 1\u2212850 tCO2e", "850", VERIFIED],
      ["Scope 1\u2212850 tCO2e", "\u2212850", INCONCLUSIVE],
      ["Emissions: 1,200\u22121,500 tCO2e", "1,500", VERIFIED],
      ["Emissions: 1,200\u22121,500 tCO2e", "\u22121,500", INCONCLUSIVE],
    ])("reads %j claimed as %j: %j", (text, claim, outcome) => {
      expect(value(text, claim)).toEqual(outcome);
    });

    it("verifies a negative that fills its table cell", () => {
      const columnHeader = "Scope 1 (tCO2e)";
      const [v] = verify(
        obs({
          value: "-1,200",
          quote: "-1,200",
          kind: "table",
          locator: { rowLabel: "Land", columnHeader },
        }),
        pageMap({
          page: 1,
          text: "...",
          tables: [
            {
              id: "t1",
              headers: ["Sector", columnHeader],
              rows: [["Land", "-1,200"]],
            },
          ],
        }),
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
    });
  });

  it.each([["Scope 1"], ["Scope 1: 1"], [null]])(
    "gives the same outcome whatever scope the model returns: %j",
    (scope) => {
      expect(value("Scope 1: 1 850 tCO2e", "850", scope)?.status).toBe(
        "inconclusive",
      );
    },
  );
});

describe("symbols around a number are the model's reading", () => {
  const value = (text: string, claim: string) =>
    verify(
      obs({ value: claim, scope: null, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value;

  it.each([
    ["2022 \u2013 1,200 tCO2e", "1,200"],
    ["Zone 3 - 1,200 tCO2e", "1,200"],
    ["Scope 1 - 1,200 tCO2e", "1,200"],
    ["Scope 1\u2013850 tCO2e", "850"],
    ["Emissions: < 50 tCO2e", "50"],
    ["Emissions: \u2264 50 tCO2e", "50"],
    ["Emissions: ~1,200 tCO2e", "1,200"],
    ["Range 1,200 \u2013 1,500 tCO2e", "1,200"],
    ["Range 1,200 \u2013 1,500 tCO2e", "1,500"],
    ["Land use: (196,407) tCO2e", "196,407"],
    ["Forest land\u20131,313 tCO2e", "1,313"],
  ])("verifies %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("still leaves an exponent inconclusive", () => {
    expect(value("Total 1.2e3 tCO2e", "1.2e3")).toEqual({
      status: "inconclusive",
      issue: "ambiguous_number_format",
    });
  });

  it("verifies a unit followed by a denominator", () => {
    const text = "Residential: 1,200 tCO2e/person";
    const [v] = verify(
      obs({ scope: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it("verifies a header unit next to the model's scale symbol", () => {
    const columnHeader = "Emissions (tCO2e) (k)";
    const [v] = verify(
      obs({
        scope: null,
        scale: "k",
        quote: "1,200",
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader },
        interpretation: { ...AFFIRMED_AMOUNT, multiplier: 1000 },
      }),
      pageMap({
        page: 1,
        text: `| Sector | ${columnHeader} |\n| --- | --- |\n| Residential | 1,200 |`,
        tables: [
          {
            id: "t1",
            headers: ["Sector", columnHeader],
            rows: [["Residential", "1,200"]],
          },
        ],
      }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "verified",
      method: "column_header",
    });
  });
});

describe("table value read from the cited cell", () => {
  const pages = pageMap({
    page: 1,
    text: "...",
    tables: [
      {
        id: "p1_t1",
        headers: ["Sector", "Scope 1 (tCO2e)"],
        rows: [
          ["Residential", "850"],
          ["Commercial", "1,200"],
        ],
      },
    ],
  });
  const cellObs = (input: ObsInput) =>
    obs({
      value: "1,200",
      unit: null,
      scope: null,
      page: 1,
      kind: "table",
      quote: "1,200",
      ...input,
    });

  it("fails a value whose quote is another row's cell", () => {
    const [v] = verify(
      cellObs({
        rowLabel: "Residential",
        locator: { rowLabel: "Residential", columnHeader: "Scope 1 (tCO2e)" },
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(v.status).toBe("failed");
  });

  it("verifies the value in the cell its row and column locate", () => {
    const [v] = verify(
      cellObs({
        rowLabel: "Commercial",
        locator: { rowLabel: "Commercial", columnHeader: "Scope 1 (tCO2e)" },
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  const valueInCell = (printed: string, value = "1 850") =>
    verify(
      cellObs({
        value,
        quote: printed,
        locator: { rowLabel: "Commercial", columnHeader: "Scope 1 (tCO2e)" },
      }),
      pageMap({
        page: 1,
        text: "...",
        tables: [
          {
            id: "p1_t1",
            headers: ["Sector", "Scope 1 (tCO2e)"],
            rows: [["Commercial", printed]],
          },
        ],
      }),
    )[0].fields.value;

  it("verifies a space-grouped value that is the whole cell", () => {
    expect(valueInCell("1 850")).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  it("does not verify a space-grouped value a mark splits inside a group", () => {
    expect(valueInCell("1 8*50")).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it.each([
    ["1,**200**", "200"],
    ["**Scope 1**850.2", "850.2"],
    ["1\u00ad850.2", "850.2"],
    ["1,**200** tCO2e", "1,200"],
  ])("leaves the cell %j claimed as %j inconclusive", (printed, claim) => {
    expect(valueInCell(printed, claim)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("verifies a value that is the whole cell without its marks", () => {
    expect(valueInCell("1,**200**", "1,200")).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  it("leaves a space-grouped value inconclusive when the cell holds more", () => {
    expect(valueInCell("1 850 tCO2e")).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves the value inconclusive when the evidence does not locate one cell", () => {
    for (const locator of [
      { rowLabel: "Residential", columnHeader: null },
      { rowLabel: "Industrial", columnHeader: "Scope 1 (tCO2e)" },
    ]) {
      const [v] = verify(cellObs({ locator }), pages);
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    }
  });

  it("leaves the value inconclusive when the located cell is not the quoted text", () => {
    const withNote = pageMap({
      page: 1,
      text: "...",
      tables: [
        {
          id: "p1_t1",
          headers: ["Sector", "Scope 1 (tCO2e)"],
          rows: [
            ["Residential", "850"],
            ["Commercial", "1,200 (a)"],
          ],
        },
      ],
    });
    const [v] = verify(
      cellObs({
        quote: "850",
        value: "1,200",
        locator: { rowLabel: "Commercial", columnHeader: "Scope 1 (tCO2e)" },
      }),
      withNote,
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves the value inconclusive when the locator names two cells", () => {
    const twoCells = [
      {
        id: "p1_t1",
        headers: ["Sector", "Scope 1 (tCO2e)", "Scope 1 (tCO2e)"],
        rows: [["Commercial", "1,200", "1,300"]],
      },
    ];
    const twoTables = [
      {
        id: "p1_t1",
        headers: ["Sector", "Scope 1 (tCO2e)"],
        rows: [["Commercial", "1,200"]],
      },
      {
        id: "p1_t2",
        headers: ["Sector", "Scope 1 (tCO2e)"],
        rows: [["Commercial", "1,300"]],
      },
    ];
    for (const tables of [twoCells, twoTables]) {
      const [v] = verify(
        cellObs({
          locator: { rowLabel: "Commercial", columnHeader: "Scope 1 (tCO2e)" },
        }),
        pageMap({ page: 1, text: "...", tables }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    }
  });

  it("never reads a value from the row-label column", () => {
    const years = pageMap({
      page: 1,
      text: "...",
      tables: [
        {
          id: "p1_t1",
          headers: ["Year", "Scope 1 (tCO2e)"],
          rows: [
            ["2019", "850"],
            ["2020", "900"],
          ],
        },
      ],
    });
    for (const locator of [
      null,
      { rowLabel: "2019", columnHeader: null },
      { rowLabel: null, columnHeader: "Year" },
      { rowLabel: "2019", columnHeader: "Year" },
    ]) {
      const [v] = verify(
        cellObs({ value: "2019", quote: "2019", locator }),
        years,
      );
      expect(v.fields.value?.status).not.toBe("verified");
    }
  });
});

describe("table context", () => {
  const table = {
    id: "p46_t1",
    headers: ["Sector", "Scope 1", "Scope 2"],
    rows: [["I.1 Residential buildings", "196,407", "196,407"]],
  };
  const pages = pageMap({ page: 46, text: "...", tables: [table] });
  const tableObs = (input: ObsInput) =>
    obs({
      value: "196,407",
      unit: null,
      quote: "196,407",
      page: 46,
      kind: "table",
      ...input,
    });

  it("leaves a header scope the model reads as combined inconclusive", () => {
    const header = "Alcance 1 y 2";
    const rowLabel = table.rows[0][0];
    const [v] = verify(
      tableObs({
        scope: header,
        locator: { rowLabel, columnHeader: header },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [{ ...table, headers: ["Sector", header, "Other"] }],
      }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
  });

  it.each(["Scope1 excluding Scope2", "Escopo 1 sem escopo 3"])(
    "verifies the scope in the header %j, which names another too",
    (header) => {
      const rowLabel = table.rows[0][0];
      const [v] = verify(
        tableObs({
          scope: header.startsWith("Scope1") ? "Scope1" : "Escopo 1",
          locator: { rowLabel, columnHeader: header },
        }),
        pageMap({
          page: 46,
          text: "...",
          tables: [{ ...table, headers: ["Sector", header, "Other"] }],
        }),
      );
      expect(v.fields.scope).toEqual({
        status: "verified",
        method: "column_header",
      });
    },
  );

  it("does not verify a parent GPC reference from a more specific row", () => {
    const rowLabel = "I.1.1 Residential buildings";
    const [v] = verify(
      tableObs({
        reference: "I.1",
        locator: { rowLabel, columnHeader: "Scope 1" },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [{ ...table, rows: [[rowLabel, "196,407", "0"]] }],
      }),
    );
    expect(v.fields.reference?.status).toBe("inconclusive");
  });

  it("verifies Scope 1 from the column header", () => {
    const [v] = verify(
      tableObs({
        rowLabel: "I.1 Residential buildings",
        locator: {
          rowLabel: "I.1 Residential buildings",
          columnHeader: "Scope 1",
        },
      }),
      pages,
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(v.fields.scope).toEqual({
      status: "verified",
      method: "column_header",
    });
    expect(v.fields.rowLabel).toEqual({
      status: "verified",
      method: "row_label",
    });
    expect(v.status).toBe("verified");
  });

  it("leaves a Scope 1 claim that cites the Scope 2 cell inconclusive", () => {
    const [v] = verify(
      tableObs({
        locator: {
          rowLabel: "I.1 Residential buildings",
          columnHeader: "Scope 2",
        },
      }),
      pages,
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  it("is inconclusive when two cells match and the locator is missing", () => {
    const [v] = verify(tableObs({}), pages);
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("is inconclusive when the locator matches no cell", () => {
    const [v] = verify(
      tableObs({
        locator: { rowLabel: "I.2 Commercial", columnHeader: "Scope 1" },
      }),
      pages,
    );
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not lend a unit printed in another header to the value's column", () => {
    const withUnit = {
      id: "p46_t1",
      headers: ["Sector (tCO2e)", "Scope 1", "Scope 2"],
      rows: [["I.1 Residential buildings", "196,407", "12,300"]],
    };
    const [v] = verify(
      tableObs({ unit: "tCO2e" }),
      pageMap({ page: 46, text: "...", tables: [withUnit] }),
    );
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.scope).toEqual({
      status: "verified",
      method: "column_header",
    });
  });

  // The model reads "Scope 1 + 2" as combined, which the adapter does not accept.
  it.each([
    ["Scope 1", { status: "verified", method: "column_header" }],
    [
      "Scope 1 + 2",
      { status: "inconclusive", issue: "interpretation_flagged" },
    ],
  ])(
    "checks the scope %j under a combined Scope 1 + 2 header",
    (scope, outcome) => {
      const combined = {
        id: "p46_t1",
        headers: ["Sector", "Scope 1 + 2", "Scope 3"],
        rows: [["I.1 Residential buildings", "196,407", "12,300"]],
      };
      const [v] = verify(
        tableObs({ scope }),
        pageMap({ page: 46, text: "...", tables: [combined] }),
      );
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.scope).toEqual(outcome);
    },
  );

  it("leaves a table value inconclusive when only the page text has the number", () => {
    const [v] = verify(
      tableObs({}),
      pageMap({
        page: 46,
        // A dropped table keeps its Markdown in the page text.
        text: "| I.1 Residential buildings | 196,407 | 196,407 |",
        tables: [],
      }),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  it("reads a table row flattened into text as separate numbers", () => {
    const row = "I.1 Residential buildings 196,407 196,407";
    const page = pageMap({ page: 46, text: row, tables: [] });
    const [asText] = verify(tableObs({ kind: "text", quote: row }), page);
    expect(asText.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    const [asTable] = verify(tableObs({}), page);
    expect(asTable.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("verifies a parenthesized cell", () => {
    const negative = {
      id: "p46_t1",
      headers: ["Sector", "Scope 1"],
      rows: [["I.1 Residential buildings", "(196,407)"]],
    };
    const [v] = verify(
      tableObs({ quote: "(196,407)" }),
      pageMap({ page: 46, text: "...", tables: [negative] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  // The value verifies whatever symbols its cell prints. A scope that only
  // another column's header prints is not tied to it.
  it.each([
    ["(196,407)", "196,407"],
    ["< 50", "50"],
    ["1,200\u20131,500", "1,200"],
  ])(
    "leaves the scope of another column inconclusive for the cell %j",
    (cell, value) => {
      const table = {
        id: "p46_t1",
        headers: ["Sector", "Scope 1 (tCO2e)", "Scope 2 (tCO2e)"],
        rows: [["I.1 Residential buildings", cell, "800"]],
      };
      const [v] = verify(
        obs({
          value,
          unit: null,
          scope: "Scope 2",
          quote: cell,
          page: 46,
          kind: "table",
          locator: {
            rowLabel: "I.1 Residential buildings",
            columnHeader: "Scope 1 (tCO2e)",
          },
        }),
        pageMap({ page: 46, text: "...", tables: [table] }),
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
      expect(v.fields.scope).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it("does not verify a unit from another data column's header", () => {
    const share = {
      id: "p46_t1",
      headers: ["Sector", "Scope 1", "Share (%)"],
      rows: [["I.1 Residential buildings", "196,407", "12"]],
    };
    const [v] = verify(
      tableObs({ unit: "%" }),
      pageMap({ page: 46, text: "...", tables: [share] }),
    );
    expect(v.fields.scope).toEqual({
      status: "verified",
      method: "column_header",
    });
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves a different unit in the cell's header inconclusive", () => {
    const kilotonnes = {
      id: "p46_t1",
      headers: ["Sector (tCO2e)", "Scope 1 (kt CO2e)"],
      rows: [["I.1 Residential buildings", "196,407"]],
    };
    const [v] = verify(
      tableObs({ unit: "tCO2e" }),
      pageMap({ page: 46, text: "...", tables: [kilotonnes] }),
    );
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // The reading fits each claimed unit, but in the Gg row the claim itself is a
  // mistake: it comes from another column.
  const unitClaimedUnder = (headers: string[], unit: string) =>
    verify(
      tableObs({ unit, unitReading: "t_CO2e" }),
      pageMap({
        page: 46,
        text: "...",
        tables: [
          {
            id: "p46_t1",
            headers,
            rows: [["I.1 Residential buildings", "196,407"]],
          },
        ],
      }),
    )[0];

  it.each([
    ["Scope 1 (thousand tonnes CO2e)", "tonnes CO2e"],
    ["Escopo 1 (mil toneladas CO2e)", "toneladas CO2e"],
  ])(
    "verifies the unit in the header %j after a word the model left out",
    (header, unit) => {
      const v = unitClaimedUnder(["Sector", header], unit);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "column_header",
      });
    },
  );

  it.each([
    [["Sector (tCO2e)", "Scope 1 (Gg CO2e)"], "tCO2e"],
    [["Sector (thousand tonnes CO2e)", ""], "tonnes CO2e"],
  ])(
    "does not verify a unit that the value's own header does not print in %j",
    (headers, unit) => {
      const v = unitClaimedUnder(headers, unit);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  const unitUnder = (headers: string[]) => {
    const table = {
      id: "p46_t1",
      headers,
      rows: [["I.1 Residential buildings", "196,407"]],
    };
    return verify(
      tableObs({ unit: "tCO2e" }),
      pageMap({ page: 46, text: "...", tables: [table] }),
    )[0];
  };

  it.each([
    [["Sector (tCO2e)", "Scope 1 ('000)"]],
    [["Sector (tCO2e)", "Scope 1 (x1000)"]],
    [["Sector (tCO2e)", "Scope 1 [\u00d710\u00b3]"]],
    [["Sector (tCO2e) (000s)", ""]],
  ])(
    "does not verify tCO2e that only the row-label column's header prints in %j",
    (headers) => {
      const v = unitUnder(headers);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it.each([
    [["Sector", "Scope 1 (x1000 tCO2e)"]],
    [["Sector", "Scope 1 ('000 tCO2e)"]],
    [["Sector", "Scope 1 (\u2019000 tCO2e)"]],
    [["Sector", "Scope 1 (\u2019000s tCO2e)"]],
    [["Sector", "Scope 1 (000s tCO2e)"]],
    [["Sector", "Scope 1 (1000s tCO2e)"]],
    [["Sector ('000)", "Scope 1 (tCO2e)"]],
  ])(
    "verifies tCO2e under a multiplier the model left out in %j",
    (headers) => {
      const v = unitUnder(headers);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "column_header",
      });
    },
  );

  it("records quote_not_on_page when the table quote equals no cell", () => {
    const [v] = verify(tableObs({ value: "196,408", quote: "196,408" }), pages);
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
  });
});

describe("issues", () => {
  it("numbers issues in output order across observations", () => {
    const candidate = obs({ value: "1,800" });
    candidate.observations.push(observation({ unit: null, scope: null }));
    const [first, second] = verify(candidate, prose);
    expect(first.issues).toEqual([
      {
        id: "i1",
        code: "number_not_in_quote",
        observationId: "obs_1",
        field: "value",
      },
      {
        id: "i2",
        code: "visual_review_required",
        observationId: "obs_1",
        field: "unit",
      },
      {
        id: "i3",
        code: "visual_review_required",
        observationId: "obs_1",
        field: "scope",
      },
    ]);
    expect(second.observationId).toBe("obs_2");
    expect(second.issues).toEqual([]);
  });
});

describe("verifyObservations, number glued to a label", () => {
  const status = (text: string, claim: string) =>
    verify(
      obs({ value: claim, scope: null, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value?.status;

  it("starts the number after a label whose digits cannot open a space group", () => {
    expect(status("Row II.1.2 300 tCO2e", "300")).toBe("verified");
  });

  it.each([
    ["Emissions CO2 850 per year", "850"],
    ["Row I.1 200 tCO2e", "200"],
  ])(
    "leaves the number after a label digit inconclusive: %s",
    (text, claim) => {
      expect(status(text, claim)).toBe("inconclusive");
    },
  );

  it.each([
    ["Total1 200 tCO2e", "200"],
    ["Residential1 200 tCO2e", "200"],
    ["Value A1 200,5 tCO2e", "200,5"],
    ["Residential Scope12 300 tCO2e", "300"],
    ["Residential Scope1 850.2 tCO2e", "1 850.2"],
    ["Emissions in tCO2e per year", "2"],
    ["Gas CH4 emissions rose", "4"],
    ["Row I.1 emissions rose", "1"],
    ["Row VIII.1 200 tCO2e", "200"],
    ["Row xI.1 200 tCO2e", "200"],
    ["Gas CO21 200 tCO2e", "200"],
    ["Gas SF6 1 200 tCO2e", "200"],
    ["Residential Scope1 1 200 tCO2e", "200"],
    ["Residential scope1200 tCO2e", "200"],
  ])("does not verify a number inside a label: %s claim %s", (text, claim) => {
    expect(status(text, claim)).not.toBe("verified");
  });

  // Code reads no scope word: "Scope1 850.2" could be a label glued to
  // "1 850.2", whether or not the model returns the scope.
  it.each([
    ["Residential Scope1 850.2 tCO2e", "850.2"],
    ["Residential SCOPE3 410.8 tCO2e", "410.8"],
  ])("does not verify %s claim %s without a printed scope", (text, claim) => {
    expect(status(text, claim)).not.toBe("verified");
  });

  it.each([
    ["Residential Scope1 850.2 tCO2e", "850.2", "Scope1"],
    ["Residential SCOPE3 410.8 tCO2e", "410.8", "SCOPE3"],
    ["Residencial Escopo1 850,2 tCO2e", "850,2", "Escopo1"],
  ])(
    "leaves the number after the printed scope inconclusive: %s claim %s",
    (text, claim, scope) => {
      expect(
        verify(
          obs({ value: claim, scope, unit: null, quote: text }),
          pageMap({ page: 1, text, tables: [] }),
        )[0].fields.value?.status,
      ).toBe("inconclusive");
    },
  );
});

describe("verifyObservations, spaced scope label and marks (R23)", () => {
  const value = (text: string, claim: string, scope: string | null = null) =>
    verify(
      obs({ value: claim, scope, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value;

  // The printed scope does not change how the page's numbers are read: the
  // space after its digit may group digits, in whatever language it is printed.
  it.each([
    ["Commercial Scope 1 850.2 tCO2e", "850.2", "Scope 1"],
    ["Scope 2 800 tCO2e in total", "800", "Scope 2"],
    ["Residential SCOPE 3 410.8 tCO2e", "410.8", "SCOPE 3"],
    ["Comercial Escopo 1 850,2 tCO2e", "850,2", "Escopo 1"],
    ["Comercial Alcance 1 850,2 tCO2e", "850,2", "Alcance 1"],
  ])(
    "leaves the number after the printed scope inconclusive: %j",
    (text, claim, scope) => {
      expect(value(text, claim, scope)).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it("starts the number after the printed scope and a line break", () => {
    expect(value("Emissions Scope 1\n200 tCO2e", "200", "Scope 1")).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  // Whether that digit is the amount is the model's reading.
  it("verifies a value that is the digit of the printed scope", () => {
    expect(
      value("Scope 1 emissions total: 1,200 tCO2e", "1", "Scope 1"),
    ).toEqual({ status: "verified", method: "exact_text" });
  });

  it.each([
    ["Commercial Scope 1 850.2 tCO2e", "1 850.2", "Scope 1"],
    ["Comercial Escopo 1 850,2 tCO2e", "1 850,2", "Escopo 1"],
    ["Scope 2 800 tCO2e in total", "2 800", "Scope 2"],
    ["Share of total (.5) per cent", "5", null],
    ["Share of total 0,.5 per cent", "5", null],
  ])("does not verify %j claim %s", (text, claim, scope) => {
    expect(value(text, claim, scope)?.status).not.toBe("verified");
  });

  it("does not verify the digits after a scope the model did not report (code reads no scope word)", () => {
    expect(value("Commercial Scope 1 850.2 tCO2e", "850.2")?.status).not.toBe(
      "verified",
    );
  });

  it.each([
    ["Removals (**196,407**) tCO2e"],
    ["Removals ( **196,407** ) tCO2e"],
    ["Removals **(196,407)** tCO2e"],
    ["Removals (\u00ad196,407\u00ad) tCO2e"],
  ])("verifies a parenthesized number through marks: %j", (text) => {
    expect(value(text, "196,407")).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("agrees with containsWholeNumber", () => {
    const text = "Scope 1 850.2 tCO2e";
    expect(containsWholeNumber(text, "850.2")).toBe(false);
    expect(containsWholeNumber(text, "1 850.2")).toBe(false);
    expect(containsWholeNumber(text, "1")).toBe(false);
  });
});

describe("verifyObservations, what is printed around a unit or an amount", () => {
  // The unit claim is checked only where it is printed. What is printed around
  // it, or around the amount, is the model's reading.
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };
  const IN_HEADER = { status: "verified", method: "column_header" };
  const tableCell = (header: string) =>
    [
      obs({
        value: "1,200",
        unit: "t CO2e",
        scope: null,
        kind: "table",
        quote: "1,200",
        locator: { rowLabel: "Residential", columnHeader: header },
        claimEvidence: { value: "ev_1", unit: "ev_1" },
      }),
      pageMap({
        page: 1,
        text: `| Sector | ${header} |\n| --- | --- |\n| Residential | 1,200 |`,
        tables: [
          {
            id: "t1",
            headers: ["Sector", header],
            rows: [["Residential", "1,200"]],
          },
        ],
      }),
    ] as const;

  it.each([
    ["thousand t CO2e", IN_HEADER],
    ["t CO2e/cap", IN_HEADER],
    ["kt CO2e", INCONCLUSIVE],
  ])(
    "verifies the unit under %j only when the header prints it",
    (header, unit) => {
      const [v] = verify(...tableCell(header));
      expect(v.fields.unit).toEqual(unit);
    },
  );

  it("verifies an amount joined to another by a dash when the model reads an absolute amount", () => {
    const text = "0.75 t CO2e – 1,200 t CO2e";
    const [v] = verify(
      obs({ value: "1,200", unit: null, scope: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });
});

describe("verifyObservations, scope readings of the adapter", () => {
  // The GHGI adapter supplies which scope readings verify; the core knows none.
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };

  it("verifies the scope only under a reading the adapter accepts", () => {
    // In a table: in running text no scope verifies, whatever its reading.
    const columnHeader = "Scope 1 (tCO2e)";
    const scopeUnder = (accepted: string[]) =>
      verify(
        obs({
          quote: "1,200",
          kind: "table",
          locator: { rowLabel: "Residential", columnHeader },
        }),
        pageMap({
          page: 1,
          text: "...",
          tables: [
            {
              id: "t1",
              headers: ["Sector", columnHeader],
              rows: [["Residential", "1,200"]],
            },
          ],
        }),
        {
          ...ghgiAdapter,
          attributes: ghgiAdapter.attributes.map((attribute) =>
            attribute.id === "scope" ? { ...attribute, accepted } : attribute,
          ),
        },
      )[0].fields.scope;
    expect(scopeUnder(["1"])).toEqual({
      status: "verified",
      method: "column_header",
    });
    expect(scopeUnder(["2"])).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
  });

  it("leaves a scope inconclusive in a sentence that names another", () => {
    const text = "Scope1 excludes the 1,200 tCO2e reported for Scope2.";
    const [v] = verify(
      obs({ value: "1,200", scope: "Scope1", unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
  });

  it("leaves the amount after the printed scope inconclusive", () => {
    const text = "Commercial Scope 1 850.2 tCO2e";
    const value = (claim: string) =>
      verify(
        obs({ value: claim, scope: "Scope 1", unit: null, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      )[0].fields.value?.status;
    expect(value("850.2")).toBe("inconclusive");
    expect(value("1 850.2")).toBe("inconclusive");
  });
});

describe("verifyObservations, unit tied to the value (R22)", () => {
  const prosePage = (
    text: string,
    quote: string,
    value: string,
    unit: string,
  ) =>
    verify(
      obs({ value, unit, quote }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];

  it.each([
    [
      "Scope 1 emissions were 1.2 million tonnes CO2e in 2022.",
      "Scope 1 emissions were 1.2 million tonnes CO2e",
      "1.2",
      "tonnes CO2e",
    ],
    [
      "Scope 1 emissions were 1,200 thousand tCO2e in 2022.",
      "Scope 1 emissions were 1,200 thousand tCO2e",
      "1,200",
      "tCO2e",
    ],
    [
      "Scope 1 tCO2e for residential: 1,200 in 2022",
      "Scope 1 tCO2e for residential: 1,200",
      "1,200",
      "tCO2e",
    ],
  ])("leaves the unit inconclusive in %j", (text, quote, value, unit) => {
    const v = prosePage(text, quote, value, unit);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  // A rate, in words or symbols, is the model's reading, not a unit rule.
  const PER_UNIT: Interpretation = {
    ...AFFIRMED_AMOUNT,
    quantity: ["per_unit"],
    reason: "The amount is per person.",
  };

  it.each([
    ["Residential: 1.2 tCO2e per capita in Scope 1", "1.2", "tCO2e"],
    ["Residential: 1,200 kg CO2e Per Person in Scope 1", "1,200", "kg CO2e"],
    ["Residential: 1,200 tCO2e/yr in Scope 1", "1,200", "tCO2e"],
    ["Residential: 1,200 tCO2e / resident in Scope 1", "1,200", "tCO2e"],
  ])(
    "leaves the per-unit amount the model reads in %j inconclusive",
    (text, value, unit) => {
      const [v] = verify(
        obs({ value, unit, quote: text, interpretation: PER_UNIT }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(v.status).toBe("inconclusive");
    },
  );

  it.each([
    ["Residential: 1.2 tCO2e per capita in Scope 1", "1.2"],
    ["Residential: 1,200 tCO2e/yr in Scope 1", "1,200"],
    ["Residential: 1,200 tCO2e / resident in Scope 1", "1,200"],
  ])(
    "verifies the rate in %j when the model reads an absolute amount",
    (text, value) => {
      const v = prosePage(text, text, value, "tCO2e");
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    },
  );

  it.each([
    ["Residential buildings: 1,200 tCO2e in Scope 1", "1,200"],
    ["Residential buildings: 1,200tCO2e in Scope 1", "1,200"],
    ["Residential buildings Scope 1 1200.5 tCO2e", "1200.5"],
  ])("verifies a unit printed right after the value: %j", (text, value) => {
    const v = prosePage(text, text, value, "tCO2e");
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  const perUnitTable = (headers: string[], interpretation?: Interpretation) =>
    verify(
      obs({
        value: "1.2",
        unit: "tCO2e",
        quote: "1.2",
        page: 46,
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: headers[1] },
        interpretation,
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [{ id: "p46_t1", headers, rows: [["Residential", "1.2"]] }],
      }),
    )[0];

  it.each([
    [["Sector", "Scope 1 (tCO2e per capita)"]],
    [["Sector (tCO2e per capita)", "Scope 1"]],
    [["Sector", "Scope 1 (tCO2e/cap)"]],
  ])(
    "leaves the per-unit amount the model reads under %j inconclusive",
    (headers) => {
      const v = perUnitTable(headers, PER_UNIT);
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(v.status).toBe("inconclusive");
    },
  );

  it("verifies the unit of a per-unit header when the model reads an absolute amount", () => {
    const v = perUnitTable(["Sector", "Scope 1 (tCO2e/cap)"]);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "verified",
      method: "column_header",
    });
  });
});

describe("the unit a printed unit is", () => {
  const unitOutcome = (input: ObsInput, page: PageText) =>
    verify(obs(input), pageMap(page))[0].fields.unit;
  const inProse = (quote: string, input: ObsInput) =>
    unitOutcome({ quote, ...input }, { page: 1, text: quote, tables: [] });
  /** The Residential cell of a one-column table, cited by row and header. */
  const inTable = (header: string, cell: string, input: ObsInput) =>
    unitOutcome(
      {
        kind: "table",
        quote: cell,
        locator: { rowLabel: "Residential", columnHeader: header },
        ...input,
      },
      buildPageText(
        [
          {
            page: 1,
            markdown: `| Sector | ${header} |\n| --- | --- |\n| Residential | ${cell} |`,
          },
        ],
        { documentPages: 1, producer: "test" },
      ).pages.get(1)!,
    );
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };

  it.each([["toneladas de CO2e"], ["MT CO2e"]])(
    "verifies %s in prose, read as tonnes",
    (unit) => {
      const quote = `Scope 1 emissions were 1,200 ${unit} in 2022.`;
      expect(
        inProse(quote, { unit, year: "2022", unitReading: "t_CO2e" }),
      ).toEqual({ status: "verified", method: "in_quote" });
    },
  );

  it("verifies a header unit in gigagrams, read as kilotonnes", () => {
    expect(
      inTable("Emissions (Gg CO2e)", "1,200", {
        unit: "Gg CO2e",
        scope: null,
        unitReading: "kt_CO2e",
      }),
    ).toEqual({ status: "verified", method: "column_header" });
  });

  it("verifies a header unit after the model's own scale", () => {
    expect(
      inTable("Scope 1 (thousand tCO2e)", "1,200", {
        scale: "thousand",
        interpretation: { ...AFFIRMED_AMOUNT, multiplier: 1000 },
        unitReading: "t_CO2e",
      }),
    ).toEqual({ status: "verified", method: "column_header" });
  });

  it("verifies a unit in a header that prints a second one", () => {
    expect(inTable("Scope 1 (tCO2e / ktCO2e)", "1,200", {})).toEqual({
      status: "verified",
      method: "column_header",
    });
  });

  it("verifies a unit in the cell that its header prints in another form", () => {
    expect(inTable("Scope 1 (tonnes CO2e)", "1,200 tCO2e", {})).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  it("leaves a unit under a header that prints another one inconclusive", () => {
    expect(inTable("Scope 1 (kt CO2e)", "1,200", { unit: "t CO2e" })).toEqual(
      INCONCLUSIVE,
    );
  });

  // A bracket around the unit is not unwrapped, and a cell that prints anything
  // but the claim after its value does not take the header's unit.
  it.each([
    ["1,200 (tCO2e)"],
    ["1,200 tCO2e/cap"],
    ["1,200 kg"],
    ["1,200 *a*"],
  ])(
    "leaves tCO2e inconclusive for the cell %j under a tCO2e header",
    (cell) => {
      expect(inTable("Scope 1 (tCO2e)", cell, {})).toEqual(INCONCLUSIVE);
    },
  );

  // The header gives its unit only to a cell that prints the value alone, not
  // even a scale. The cell's own unit may follow the model's scale.
  const EXACT_CELL = { status: "verified", method: "exact_cell" };
  it.each([
    ["1.2 thousand", "1.2", "thousand", 1000, INCONCLUSIVE],
    ["1,200 kg", "1,200", "kg", 1000, INCONCLUSIVE],
    ["1.2 million tCO2e", "1.2", "million", 1_000_000, EXACT_CELL],
    ["+1,200", "1,200", null, null, INCONCLUSIVE],
  ])(
    "checks tCO2e for the cell %j, value %j and scale %j, under a tCO2e header",
    (cell, value, scale, multiplier, unit) => {
      expect(
        inTable("Scope 1 (tCO2e)", cell, {
          value,
          scale,
          interpretation: { ...AFFIRMED_AMOUNT, multiplier },
        }),
      ).toEqual(unit);
    },
  );

  it("leaves a unit the cell prints inconclusive when its claim cites only the header", () => {
    const header = "Scope 1 (tCO2e)";
    expect(
      inTable(header, "1,200 tCO2e", {
        claimEvidence: { value: "ev_1", scope: "ev_1", unit: "ev_2" },
        extraEvidence: [
          {
            id: "ev_2",
            page: 1,
            printedPageLabel: null,
            kind: "table",
            quote: header,
            locator: { rowLabel: null, columnHeader: header },
          },
        ],
      }),
    ).toEqual(INCONCLUSIVE);
  });

  it("leaves a unit the model cannot tell inconclusive", () => {
    expect(inProse(PROSE_QUOTE, { unitReading: "unclear" })).toEqual(
      INCONCLUSIVE,
    );
  });
});

describe("table unit from the row-label header (R24)", () => {
  it.each([
    ["Scope 1 share (%)"],
    ["Scope 1 energy (MWh)"],
    ["Scope 1 per capita"],
    ["Scope 1 GWh"],
    ["Scope 1 / capita"],
  ])(
    "does not lend the row-label header's unit to a column headed %j",
    (header) => {
      const table = {
        id: "p46_t1",
        headers: ["Sector (tCO2e)", "Scope 1 total", header],
        rows: [["Residential", "1,200", "12.5"]],
      };
      const [v] = verify(
        obs({
          value: "12.5",
          unit: "tCO2e",
          scope: null,
          quote: "12.5",
          page: 46,
          kind: "table",
          locator: { rowLabel: "Residential", columnHeader: header },
        }),
        pageMap({ page: 46, text: "...", tables: [table] }),
      );
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it("does not verify the reviewer's share-column case", () => {
    const table = {
      id: "p1_t1",
      headers: ["Sector (tCO2e)", "Scope 1", "Scope 1 share (%)"],
      rows: [["Residential", "1,200", "12.5"]],
    };
    const [v] = verify(
      obs({
        value: "12.5",
        unit: "tCO2e",
        quote: "12.5",
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: "Scope 1 share (%)" },
      }),
      pageMap({ page: 1, text: "| t |", tables: [table] }),
    );
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).not.toBe("verified");
  });
});

describe("a scope claim has no special rule in the verifier", () => {
  it.each([["Scope 1+2"], ["Other"], ["Scope 4"], ["1"]])(
    "does not report the scope %j as unresolved",
    (scope) => {
      const text = `${scope} emissions: 1,200 tCO2e`;
      const [v] = verify(
        obs({ value: "1,200", scope, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.scope?.issue).not.toBe("ghgi.scope_unresolved");
      expect(v.issues.map((i) => i.code)).not.toContain(
        "ghgi.scope_unresolved",
      );
    },
  );
});

describe("a quote that names a second scope", () => {
  it("does not verify Scope 1 for a value printed after Scope 1 and Scope 2", () => {
    const text = "Scope 1 and Scope 2 emissions were 800 tCO2e";
    const [v] = verify(
      obs({ value: "800", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("the shape of a year claim", () => {
  // In running text no year verifies, whatever its shape.
  it.each([
    ["2022", "In 2022, Scope 1 emissions were 1.25 tCO2e."],
    ["12", "Over 12 months, Scope 1 emissions were 1.25 tCO2e."],
    ["Scope 1", "Scope 1 emissions were 1.25 tCO2e."],
    ["tCO2e", "Scope 1 emissions were 1.25 tCO2e."],
    ["emissions", "Scope 1 emissions were 1.25 tCO2e."],
  ])("leaves the year claim %j inconclusive in running text", (year, text) => {
    const [v] = verify(
      obs({ value: "1.25", year, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    );
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("the shape of a table year claim", () => {
  it.each([["2022"], ["FY2022"]])(
    "verifies the year claim %j in its column header",
    (year) => {
      const header = `${year} Scope 1 (tCO2e)`;
      const [v] = verify(
        obs({
          value: "1,200",
          year,
          quote: "1,200",
          kind: "table",
          locator: { rowLabel: "Residential", columnHeader: header },
        }),
        pageMap({
          page: 1,
          text: "...",
          tables: [
            {
              id: "t1",
              headers: ["Sector", header],
              rows: [["Residential", "1,200"]],
            },
          ],
        }),
      );
      expect(v.fields.year).toEqual({
        status: "verified",
        method: "column_header",
      });
    },
  );
});

describe("page text after the quote (R30, R32)", () => {
  const check = (
    text: string,
    quote: string,
    value: string,
    unit = "tCO2e",
    extra: Partial<ObsInput> = {},
  ) =>
    verify(
      obs({ value, unit, quote, ...extra }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];

  it.each([
    ["Residential: 1.2 tCO2e per capita in Scope 1", "Residential: 1.2 tCO2e"],
    [
      "Scope 1 residential: 1.2 tCO2e per capita",
      "Scope 1 residential: 1.2 tCO2e",
    ],
    ["Residential 1.2 tCO2e/yr in Scope 1", "Residential 1.2 tCO2e"],
  ])(
    "leaves the per-unit amount the model reads after the quote in %j inconclusive",
    (text, quote) => {
      const v = check(text, quote, "1.2", "tCO2e", {
        interpretation: {
          ...AFFIRMED_AMOUNT,
          quantity: ["per_unit"],
          reason: "The page goes on to say the amount is per capita.",
        },
      });
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(v.status).not.toBe("verified");
    },
  );

  it("verifies the unit before a rate the model left out", () => {
    const v = check(
      "Residential 1,200 tCO2e/yr in Scope 1",
      "Residential 1,200 tCO2e",
      "1,200",
    );
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it.each([
    ["Residential buildings: 1,200 tCO2e in Scope 1", "1,200", "tCO2e", null],
    ["Residential buildings Scope1 1200.5 tCO2e", "1200.5", "tCO2e", null],
    ["Scope 1 1,200 tCO2e", "1,200", "tCO2e", null],
    ["In 2022 Scope 1 residential was 1,200 tCO2e", "1,200", "tCO2e", "2022"],
    ["Residential Scope 1 1,200 t CO2e", "1,200", "t CO2e", null],
    ["Residential Scope 1 1,200 tCO2e-eq", "1,200", "tCO2e", null],
  ])(
    "keeps the amount and its unit verified for %j",
    (text, value, unit, year) => {
      const scope = text.includes("Scope1") ? "Scope1" : "Scope 1";
      const v = check(text, text, value, unit, { scope, year });
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    },
  );

  it("keeps the unit verified when a new sentence follows the quote", () => {
    const v = check(
      "Residential Scope 1 1,200 tCO2e. Per the 2019 method, totals rose.",
      "Residential Scope 1 1,200 tCO2e",
      "1,200",
    );
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it("does not verify a unit the page continues past the quote end", () => {
    const v = check(
      "Residential Scope 1 1,200 tCO2e in total",
      "Residential Scope 1 1,200 tCO2",
      "1,200",
      "tCO2",
    );
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("a column header with its own unit (R31)", () => {
  const unitFor = (header: string) =>
    verify(
      obs({
        value: "1,200",
        unit: "tCO2e",
        quote: "1,200",
        page: 46,
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: header },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [
          {
            id: "p46_t1",
            headers: ["Sector (tCO2e)", header],
            rows: [["Residential", "1,200"]],
          },
        ],
      }),
    )[0];

  it.each([
    ["Scope 1 kt"],
    ["Scope 1 [kt]"],
    ["Scope 1 Mt"],
    ["Scope 1 Gt"],
    ["Scope 1 Gg"],
    ["Scope 1 g"],
    ["Scope 1 ktCO2"],
    ["Scope 1 [ktCO2]"],
    ["Scope 1 tCO2"],
    ["Scope 1 Nm3"],
    ["Scope 1 m3"],
    ["Scope 1 kWh"],
    ["Scope 1 MWh"],
    ["Scope 1 GJ"],
    ["2022"],
  ])("does not lend the row-label header's unit to %j", (header) => {
    const v = unitFor(header);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves a column headed MtCO2e inconclusive", () => {
    expect(unitFor("Scope 1 MtCO2e").fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("a multiplier right after the unit (R32)", () => {
  const prose = (text: string, quote: string) =>
    verify(
      obs({ value: "1,200", unit: "tCO2e", quote }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];

  it("verifies the unit when its quote prints the digits of a multiplier the model left out", () => {
    const text = "Residential 1,200 tCO2e ('000)";
    const v = prose(text, text);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  // Code reads no scale, in words or symbols. The prompt asks the model to
  // report a printed scale in printed.scale; whether it missed one is for the
  // second reading.
  it.each([
    ["Residential 1,200 tCO2e (thousands)", "Residential 1,200 tCO2e"],
    ["Residential 1,200 tCO2e ('000) in Scope 1", "Residential 1,200 tCO2e"],
    ["Residential 1,200 tCO2e (000s) in Scope 1", "Residential 1,200 tCO2e"],
    ["Residential 1,200 tCO2e [x1000]", "Residential 1,200 tCO2e"],
    [
      "Residential 1,200 tCO2e \u00d710\u00b3 in Scope 1",
      "Residential 1,200 tCO2e",
    ],
    ["Residential 1,200 tCO2e k in Scope 1", "Residential 1,200 tCO2e"],
    ["Residential 1,200 tCO2e \u2019000 in Scope 1", "Residential 1,200 tCO2e"],
  ])(
    "verifies the unit before a scale the model left out: %j quoted as %j",
    (text, quote) => {
      const v = prose(text, quote);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    },
  );

  it.each([
    [["Sector", "Scope 1 (tCO2e) (x1000)"]],
    [["Sector", "Scope 1 tCO2e ('000)"]],
  ])(
    "verifies the unit before a header multiplier the model left out: %j",
    (headers) => {
      const [v] = verify(
        obs({
          value: "1,200",
          unit: "tCO2e",
          quote: "1,200",
          page: 46,
          kind: "table",
          locator: { rowLabel: "Residential", columnHeader: headers[1] },
        }),
        pageMap({
          page: 46,
          text: "...",
          tables: [{ id: "p46_t1", headers, rows: [["Residential", "1,200"]] }],
        }),
      );
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "column_header",
      });
    },
  );
});

describe("a table cell that prints its own unit (R33)", () => {
  const unitForCell = (header: string, cell: string, value: string) =>
    verify(
      obs({
        value,
        unit: "tCO2e",
        scope: null,
        quote: cell,
        page: 46,
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: header },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [
          {
            id: "p46_t1",
            headers: ["Sector (tCO2e)", header],
            rows: [["Residential", cell]],
          },
        ],
      }),
    )[0];

  it.each([
    ["Share", "12.5%", "12.5"],
    ["Share", "12.5 %", "12.5"],
    ["Scope 1", "12.5 kt", "12.5"],
    ["Scope 1", "12.5 MWh", "12.5"],
    ["Scope 1", "1,200 t", "1,200"],
    ["2022", "1,200", "1,200"],
  ])(
    "does not lend the row-label header's unit to %j cell %j",
    (header, cell, value) => {
      const v = unitForCell(header, cell, value);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );
});

describe("a ratio column (R34)", () => {
  const unitFor = (header: string) =>
    verify(
      obs({
        value: "12.5",
        unit: "tCO2e",
        scope: null,
        quote: "12.5",
        page: 46,
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: header },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [
          {
            id: "p46_t1",
            headers: ["Sector (tCO2e)", header],
            rows: [["Residential", "12.5"]],
          },
        ],
      }),
    )[0];

  it.each([
    ["Scope 1 share"],
    ["Scope 1 Share"],
    ["Scope 1 shares"],
    ["Percent of Scope 1"],
    ["Scope 1 per cent"],
    ["Scope 1 proportion"],
    ["Scope 1 ratio"],
    ["Scope 1 growth rate"],
    ["Scope 1 intensity"],
    ["Scope 1 index"],
    ["2022"],
  ])("does not lend the row-label header's unit to %j", (header) => {
    const v = unitFor(header);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("no column borrows the row-label unit (R35)", () => {
  const unitFor = (header: string, cell = "12.5") =>
    verify(
      obs({
        value: cell.replace(/\*/g, ""),
        unit: "tCO2e",
        scope: null,
        quote: cell,
        page: 46,
        kind: "table",
        locator: { rowLabel: "Residential", columnHeader: header },
      }),
      pageMap({
        page: 46,
        text: "...",
        tables: [
          {
            id: "p46_t1",
            headers: ["Sector (tCO2e)", header],
            rows: [["Residential", cell]],
          },
        ],
      }),
    )[0];

  it.each([
    ["Scope 1 percentage"],
    ["Scope 1 pct"],
    ["Scope 1 fraction"],
    ["Scope 1 factor"],
    ["Scope 1 EF"],
    ["Scope 1 kilotonnes"],
    ["Scope 1 ktonnes"],
    ["Scope 1 Mtonnes"],
    ["Scope 1 lbs"],
    ["Scope 1 MMBtu"],
    ["CH4"],
    ["N2O"],
    ["HFCs"],
    ["Scope 1 total"],
    ["Notes"],
    ["Scope 1"],
    ["scope3"],
    ["Total"],
    ["**Scope 1**"],
    ["Escopo 1"],
    ["Alcance 2"],
    ["2022"],
    ["**2022**"],
    ["_2022_"],
    [""],
  ])("does not lend the row-label unit to a column headed %j", (header) => {
    const v = unitFor(header);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it.each([["**12.5**"], ["-12.5"]])(
    "does not lend the row-label unit to the bare cell %j",
    (cell) => {
      const v = unitFor("2022", cell);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );
});

describe("verifyObservations, unit of a field without conversion (R50)", () => {
  // The GHGI field without its CO2e conversion. Its unit claim is checked where
  // it is printed; where an unknown unit ends and whether it is a rate is the
  // model's reading.
  const { conversion: _conversion, ...ghgiField } = ghgiAdapter.fields[0];
  const unconverted: ExtractionAdapter = {
    ...ghgiAdapter,
    fields: [ghgiField],
  };
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };
  const energyTable = (header: string, cell: string) =>
    pageMap({
      page: 1,
      text: `| Sector | ${header} |\n| --- | --- |\n| Residential | ${cell} |`,
      tables: [
        {
          id: "t1",
          headers: ["Sector", header],
          rows: [["Residential", cell]],
        },
      ],
    });
  const energyCell = (header: string, cell: string) =>
    obs({
      value: "1,200",
      unit: "MWh",
      kind: "table",
      quote: cell,
      locator: { rowLabel: "Residential", columnHeader: header },
      claimEvidence: { value: "ev_1", unit: "ev_1" },
      unitReading: null,
    });
  const IN_HEADER = { status: "verified", method: "column_header" };

  it.each([
    ["Energy (MWh/yr)", "1,200", IN_HEADER],
    ["Energy (MWh per capita)", "1,200", IN_HEADER],
    ["Energy (MWh)", "1,200", IN_HEADER],
    ["Energy (MWh)", "1,200 MWh", { status: "verified", method: "exact_cell" }],
  ])(
    "checks the claim MWh under %s, cell %s, where it is printed",
    (header, cell, unit) => {
      const [v] = verify(
        energyCell(header, cell),
        energyTable(header, cell),
        unconverted,
      );
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual(unit);
      expect(v.status).not.toBe("verified");
    },
  );

  const scopeProse = "Scope 1: 125,000 t CO2e";
  const proseObs = (unit: string | null) =>
    obs({ value: "125,000", unit, quote: scopeProse, unitReading: null });
  const prosePage = pageMap({ page: 1, text: scopeProse, tables: [] });

  it("verifies a prose unit that stops before CO2e: where a unit ends is the model's reading", () => {
    const [v] = verify(proseObs("t"), prosePage, unconverted);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it("verifies the same amount without a unit claim", () => {
    const [v] = verify(proseObs(null), prosePage, unconverted);
    expect(v.fields.unit).toBeUndefined();
    expect(v.fields.value?.status).toBe("verified");
  });

  it("does not verify a unit without a reading on the GHGI field", () => {
    const [v] = verify(
      energyCell("Energy (MWh)", "1,200 MWh"),
      energyTable("Energy (MWh)", "1,200 MWh"),
    );
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
  });

  it("throws for an observation whose field the adapter does not declare", () => {
    const candidate = obs({});
    candidate.observations[0].fieldId = "other.field";
    expect(() => verify(candidate, prose)).toThrow("other.field");
  });
});

describe("a reported notation instead of a number", () => {
  const notation = (value: string, quote: string, input: ObsInput = {}) =>
    obs({
      value,
      valueKind: "notation",
      unit: null,
      scope: null,
      quote,
      ...input,
    });
  const onPage = (text: string) => pageMap({ page: 1, text, tables: [] });

  it.each([
    ["not estimated", "Residential buildings: not estimated"],
    ["NE", "Residential buildings: NE"],
  ])("verifies %j as whole words in its quote", (value, quote) => {
    const [v] = verify(notation(value, quote), onPage(quote));
    expect(v.fields.value).toEqual({ status: "verified", method: "in_quote" });
    expect(v.status).toBe("verified");
  });

  it("fails a notation that is not in its quote", () => {
    const quote = "Residential buildings: 850.2 tCO2e";
    const [v] = verify(notation("NO", quote), onPage(quote));
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(v.status).toBe("failed");
  });

  // The quote matches the page exactly. Dash characters are not normalized, so
  // the value, written with another one, is not in the quote.
  it("fails a notation whose value text differs from its quote in a dash", () => {
    const quote = "Waste sector: not\u2010estimated";
    const [v] = verify(notation("not-estimated", quote), onPage(quote));
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it("leaves a text value that differs from its quote in a dash inconclusive", () => {
    const quote = "Hazards: heat\u2010waves";
    const output = obs({
      value: "heat-waves",
      unit: null,
      scope: null,
      quote,
      interpretation: AFFIRMED_TEXT,
    });
    output.observations[0].fieldId = "hazard";
    const [v] = verify(output, onPage(quote), twoFieldAdapter);
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("fails a notation that only occurs inside a longer word", () => {
    const quote = "Residential buildings: NEW";
    const [v] = verify(notation("NE", quote), onPage(quote));
    expect(v.fields.value?.status).toBe("failed");
  });

  it("keeps the whole-word rule: NE is not in NET", () => {
    const quote = "NET emissions are reported";
    const [v] = verify(notation("NE", quote), onPage(quote));
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  // The quote is checked against the page too, at every place it is printed.
  it.each([
    ["inside a page word", "Residential buildings: NEW"],
    ["before a line-break hyphen", "Residential buildings: NE-\nW"],
  ])("leaves a notation whose quote is cut %s inconclusive", (_, page) => {
    const [v] = verify(
      notation("NE", "Residential buildings: NE"),
      onPage(page),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves a notation whose quote starts after a line-break hyphen inconclusive", () => {
    const [v] = verify(
      notation("NE", "NE"),
      onPage("Residential buildings: Z-\nNE"),
    );
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("verifies a notation that is a whole word on a longer page", () => {
    const [v] = verify(
      notation("NE", "Residential buildings: NE"),
      onPage("Residential buildings: NE\nCommercial buildings: NO"),
    );
    expect(v.fields.value).toEqual({ status: "verified", method: "in_quote" });
  });

  it("matches the notation case-sensitively", () => {
    const quote = "Residential buildings: ne";
    const [v] = verify(notation("NE", quote), onPage(quote));
    expect(v.fields.value?.status).toBe("failed");
  });

  it.each([
    ["C", "Average temperature: 25 °C"],
    ["C", "Sector C-1: 850.2 tCO2e"],
    ["NE", "Residential buildings: NE (2,400 households)"],
  ])(
    "leaves the notation %j inconclusive next to a number in %j",
    (value, quote) => {
      const [v] = verify(notation(value, quote), onPage(quote));
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it.each<[string, string | null]>([
    ["Residential buildings 2022: NE", null],
    ["Scope 1: NE", "Scope 1"],
  ])(
    "leaves the notation of %j inconclusive next to a number",
    (text, scope) => {
      expect(
        verify(
          obs({
            valueKind: "notation",
            value: "NE",
            unit: null,
            scope,
            quote: text,
          }),
          pageMap({ page: 1, text, tables: [] }),
        )[0].fields.value,
      ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
    },
  );

  it.each([
    ["Residential 1,**200** t: NE"],
    ["Residential **1**,200: NE"],
    ["1\u00ad200 t: NE"],
    ["Residential (**1**200): NE"],
    ["Residential 1**200** t: NE"],
    ["Residential **1**200 t: NE"],
    ["Residential 1*200 t: NE"],
  ])(
    "leaves a notation inconclusive next to a number that OCR marks split in %j",
    (quote) => {
      const [v] = verify(notation("NE", quote), onPage(quote));
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  // Accepted: a reference numeral glued to a letter ("I.1.1", "A.1") is not
  // read as an amount, and ".5" is a tail that the number grammar skips. An
  // amount that a space may join to a label's digit ("CO2 850") is glued too.
  it.each([
    ["Residential .5 t: NE"],
    ["I.1.1 Residential: NE"],
    ["A.1 Residential: NE"],
    ["CO2 850 t, CH4: NE"],
  ])(
    "verifies a notation next to digits that are no number run in %j",
    (quote) => {
      const [v] = verify(notation("NE", quote), onPage(quote));
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "in_quote",
      });
    },
  );

  it.each([
    ["850.2", "Residential buildings: 850.2"],
    ["", "Residential buildings: NE"],
    [" ", "Residential buildings: NE"],
  ])("leaves the notation %j inconclusive", (value, quote) => {
    const [v] = verify(notation(value, quote), onPage(quote));
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("leaves a notation printed twice in its quote inconclusive", () => {
    const quote = "Residential: NE; Commercial: NE";
    const [v] = verify(notation("NE", quote), onPage(quote));
    expect(v.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not verify a notation whose quote is not on the page", () => {
    const [v] = verify(
      notation("NE", "Residential buildings: NE"),
      onPage("Commercial buildings: IE"),
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
  });

  it("leaves a unit claimed with a notation inconclusive", () => {
    const quote = "Residential buildings: NE tCO2e";
    const [v] = verify(notation("NE", quote, { unit: "tCO2e" }), onPage(quote));
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  describe("in a table", () => {
    const header = "Scope 1 (tCO2e)";
    const pages = pageMap({
      page: 1,
      text: "...",
      tables: [
        {
          id: "p1_t1",
          headers: ["Sector", header],
          rows: [
            ["Residential", "NE"],
            ["Commercial", "1,200"],
          ],
        },
      ],
    });
    const cell = (locator: Evidence["locator"]) =>
      notation("NE", "NE", { kind: "table", locator });

    it("verifies the notation in the cell a full locator points to", () => {
      const [v] = verify(
        cell({ rowLabel: "Residential", columnHeader: header }),
        pages,
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
    });

    it.each([
      ["850.2", "Commercial", "850.2"],
      ["", "Residential", ""],
    ])(
      "leaves the notation %j in a located cell inconclusive",
      (value, rowLabel, quote) => {
        const [v] = verify(
          notation(value, quote, {
            kind: "table",
            locator: { rowLabel, columnHeader: header },
          }),
          pageMap({
            page: 1,
            text: "...",
            tables: [
              {
                id: "p1_t1",
                headers: ["Sector", header],
                rows: [
                  ["Residential", ""],
                  ["Commercial", "850.2"],
                ],
              },
            ],
          }),
        );
        expect(v.fields.value).toEqual({
          status: "inconclusive",
          issue: "visual_review_required",
        });
      },
    );

    it.each([
      [{ rowLabel: "Residential", columnHeader: null }],
      [{ rowLabel: "Commercial", columnHeader: header }],
    ])("leaves the notation inconclusive with the locator %j", (locator) => {
      const [v] = verify(cell(locator), pages);
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    });
  });
});

describe("a table row label is the whole label of its row", () => {
  const header = "Scope 1 (tCO2e)";
  const pages = pageMap({
    page: 1,
    text: "...",
    tables: [
      {
        id: "p1_t1",
        headers: ["Sector", header],
        rows: [
          ["Transportation", "5000.5"],
          ["On-Road Transportation", "3400.2"],
          ["Total Stationary Energy", "2050.1"],
          ["I.1 Residential buildings", "1200.5"],
          ["2. Waste", "410.8"],
          ["1. Residential", "850.2"],
          ["2022 Total", "9999.9"],
        ],
      },
    ],
  });
  const labelled = (
    value: string,
    rowLabel: string,
    locatorRow: string | null,
  ) =>
    verify(
      obs({
        value,
        rowLabel,
        quote: value,
        kind: "table",
        locator: { rowLabel: locatorRow, columnHeader: header },
      }),
      pages,
    )[0];

  it.each([
    // The page gives Transportation as 5000.5, not 3400.2.
    ["Transportation", "3400.2", null],
    ["Transportation", "3400.2", "On-Road Transportation"],
    ["Total", "2050.1", "Total Stationary Energy"],
    ["Stationary Energy", "2050.1", "Total Stationary Energy"],
    ["Total", "9999.9", "2022 Total"],
    ["buildings", "1200.5", "I.1 Residential buildings"],
    // A list number or a reference before the label is part of its cell.
    ["Residential", "850.2", "1. Residential"],
    ["Residential buildings", "1200.5", "I.1 Residential buildings"],
    ["Waste", "410.8", "2. Waste"],
  ])(
    "leaves the label %j inconclusive for the amount %s",
    (rowLabel, value, locatorRow) => {
      const v = labelled(value, rowLabel, locatorRow);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.rowLabel).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(v.status).toBe("inconclusive");
    },
  );

  it.each([
    ["On-Road Transportation", "3400.2", null],
    ["Transportation", "5000.5", "Transportation"],
    ["I.1 Residential buildings", "1200.5", "I.1 Residential buildings"],
    ["1. Residential", "850.2", "1. Residential"],
  ])(
    "verifies the label %j for the amount %s",
    (rowLabel, value, locatorRow) => {
      const v = labelled(value, rowLabel, locatorRow);
      expect(v.fields.rowLabel).toEqual({
        status: "verified",
        method: "row_label",
      });
      expect(v.status).toBe("verified");
    },
  );
});

describe("another amount glued to the letters after it", () => {
  const context = (text: string) =>
    verify(
      obs({ value: "1200.5", quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];

  it.each([
    ["Scope 1 emissions were 900tCO2e and total emissions were 1200.5 tCO2e."],
    ["Scope 1 emissions were 900 tCO2e and total emissions were 1200.5 tCO2e."],
  ])("verifies the unit and leaves the scope inconclusive in %j", (text) => {
    const v = context(text);
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  it.each([
    ["Scope 1 emissions were 1200.5tCO2e."],
    ["Scope 1 emissions of CO2 and CH4 were 1200.5 tCO2e."],
  ])("does the same without another amount in %j", (text) => {
    const v = context(text);
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });
});

describe("a line break or a list comma between the amount and its scope or year", () => {
  const context = (text: string, input: ObsInput) =>
    verify(obs(input), pageMap({ page: 1, text, tables: [] }))[0];
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };

  it.each([
    [
      "Scope 1\n1200.5 tCO2e\nScope 2\n800.2 tCO2e",
      "1200.5 tCO2e\nScope 2",
      "Scope 2",
    ],
    [
      "Scope 1\n1200.5 tCO2e\nScope 2\n800.2 tCO2e",
      "Scope 1\n1200.5 tCO2e",
      "Scope 1",
    ],
    [
      "Scope 1: 1200.5 tCO2e, Scope 2: 800.2 tCO2e.",
      "1200.5 tCO2e, Scope 2",
      "Scope 2",
    ],
    [
      "Scope 1: 1200.5 tCO2e. Scope 2: 800.2 tCO2e.",
      "1200.5 tCO2e. Scope 2",
      "Scope 2",
    ],
  ])("leaves the scope inconclusive on the page %j", (text, quote, scope) => {
    const v = context(text, { value: "1200.5", scope, quote });
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
    expect(v.status).toBe("inconclusive");
  });

  it.each([
    [
      "In 2021 emissions were 900 tCO2e, in 2022 they were 950 tCO2e.",
      "900 tCO2e, in 2022",
    ],
    ["2021\n900 tCO2e\n2022\n1,950 tCO2e", "900 tCO2e\n2022"],
  ])("leaves the year inconclusive on the page %j", (text, quote) => {
    const v = context(text, { value: "900", scope: null, year: "2022", quote });
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.year).toEqual(INCONCLUSIVE);
    expect(v.status).toBe("inconclusive");
  });

  it.each([
    ["In 2022, total emissions were 900 tCO2e.", "900", null, "2022"],
    ["In 2022, Scope 1 emissions were 900 tCO2e.", "900", "Scope 1", "2022"],
    ["Scope 1, the largest source, emitted 900 tCO2e.", "900", "Scope 1", null],
    ["Emissions were 900 tCO2e in Scope 1 in 2022.", "900", "Scope 1", "2022"],
    [
      "Scope 1: 1200.5 tCO2e\nScope 2: 800.2 tCO2e",
      "800.2",
      "Scope 2",
      null,
      "Scope 2: 800.2 tCO2e",
    ],
  ])(
    "verifies only the unit of %j, whose scope and year are its own",
    (text, value, scope, year, quote = text) => {
      const v = context(text, { value, scope, year, quote });
      expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
      if (scope !== null) expect(v.fields.scope).toEqual(INCONCLUSIVE);
      if (year !== null) expect(v.fields.year).toEqual(INCONCLUSIVE);
      expect(v.status).toBe("inconclusive");
    },
  );
});

describe("a quote cut out of a longer sentence or list", () => {
  const context = (text: string, input: ObsInput) =>
    verify(obs(input), pageMap({ page: 1, text, tables: [] }))[0];
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };
  const VERIFIED = { status: "verified", method: "in_quote" };

  // The quote is cut so the amount the label belongs to falls outside it.
  it.each([
    [
      "1200.5 tCO2e Scope 1, 800.2 tCO2e Scope 2.",
      "Scope 1, 800.2 tCO2e",
      "800.2",
      "Scope 1",
    ],
    [
      "Scope 1: 1200.5 tCO2e Scope 2: 800.2 tCO2e",
      "1200.5 tCO2e Scope 2",
      "1200.5",
      "Scope 2",
    ],
    [
      "Scope 1: 800.2 tCO2e Scope 2: 800.2 tCO2e",
      "800.2 tCO2e Scope 2",
      "800.2",
      "Scope 2",
    ],
    [
      "Scope1: 1200.5 tCO2e Scope2: 800.2 tCO2e",
      "Scope2: 800.2 tCO2e",
      "800.2",
      "Scope2",
    ],
  ])(
    "leaves the scope inconclusive on the page %j quoted as %j",
    (text, quote, value, scope) => {
      const v = context(text, { value, scope, quote });
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual(VERIFIED);
      expect(v.fields.scope).toEqual(INCONCLUSIVE);
      expect(v.status).toBe("inconclusive");
    },
  );

  it("leaves the scope inconclusive when the amount follows another scope and a dash", () => {
    const v = context("Scope 1 - 1200.5 tCO2e - Scope 2 - 800.2 tCO2e", {
      value: "1200.5",
      scope: "Scope 2",
      quote: "1200.5 tCO2e - Scope 2",
    });
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
    expect(v.status).toBe("inconclusive");
  });

  it.each([
    [
      "900 tCO2e in 2021 and 950 tCO2e in 2022.",
      "2021 and 950 tCO2e",
      "950",
      "2021",
    ],
    ["2021: 900 tCO2e 2022: 950 tCO2e", "900 tCO2e 2022", "900", "2022"],
  ])(
    "leaves the year inconclusive on the page %j quoted as %j",
    (text, quote, value, year) => {
      const v = context(text, { value, scope: null, year, quote });
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.unit).toEqual(VERIFIED);
      expect(v.fields.year).toEqual(INCONCLUSIVE);
      expect(v.status).toBe("inconclusive");
    },
  );

  // Accepted: code cannot tell which amount a label in running text belongs to,
  // even when the reading is correct.
  it("leaves a correct scope inconclusive when its sentence holds a second scope and amount", () => {
    const text =
      "Scope 1 emissions were 900 tCO2e and Scope 2 emissions were 500 tCO2e.";
    const v = context(text, {
      value: "900",
      quote: "Scope 1 emissions were 900 tCO2e",
    });
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual(VERIFIED);
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
  });

  it("leaves a correct year inconclusive when its sentence holds a second year and amount", () => {
    const text = "Emissions were 900 tCO2e in 2021 and 950 tCO2e in 2022.";
    const v = context(text, {
      value: "950",
      scope: null,
      year: "2022",
      quote: "950 tCO2e in 2022",
    });
    expect(v.fields.year).toEqual(INCONCLUSIVE);
  });

  it.each([
    // The quote is the whole sentence.
    ["Scope 1 emissions were 900 tCO2e.", undefined, "900", "Scope 1", null],
    // The quote is a part of the sentence.
    [
      "Scope 1 emissions from buildings were 900 tCO2e in total.",
      "Scope 1 emissions from buildings were 900 tCO2e",
      "900",
      "Scope 1",
      null,
    ],
    [
      "In 2022, total emissions were 900 tCO2e.",
      undefined,
      "900",
      null,
      "2022",
    ],
    [
      "In 2022, Scope 1 emissions were 900 tCO2e in total.",
      "In 2022, Scope 1 emissions were 900 tCO2e",
      "900",
      "Scope 1",
      "2022",
    ],
    // Two sentences, each with one label and one amount.
    [
      "Scope 1 emissions were 900 tCO2e. Scope 2 emissions were 500 tCO2e.",
      "Scope 2 emissions were 500 tCO2e.",
      "500",
      "Scope 2",
      null,
    ],
    [
      "In 2021 emissions were 900 tCO2e. In 2022 emissions were 950 tCO2e.",
      "In 2021 emissions were 900 tCO2e.",
      "900",
      null,
      "2021",
    ],
    // Two lines, each with one label and one amount.
    [
      "Scope 1: 900 tCO2e\nScope 2: 500 tCO2e",
      "Scope 1: 900 tCO2e",
      "900",
      "Scope 1",
      null,
    ],
  ])(
    "verifies only the unit on the page %j quoted as %j",
    (text, quote, value, scope, year) => {
      const v = context(text, { value, scope, year, quote: quote ?? text });
      expect(v.fields.unit).toEqual(VERIFIED);
      if (scope !== null) expect(v.fields.scope).toEqual(INCONCLUSIVE);
      if (year !== null) expect(v.fields.year).toEqual(INCONCLUSIVE);
      expect(v.status).toBe("inconclusive");
    },
  );
});

describe("a table reference is the whole label of its row", () => {
  const header = "Scope 1 (tCO2e)";
  const referenced = (reference: string, label: string) =>
    verify(
      obs({
        value: "77.7",
        reference,
        quote: "77.7",
        kind: "table",
        locator: { rowLabel: label, columnHeader: header },
      }),
      pageMap({
        page: 1,
        text: "...",
        tables: [
          { id: "p1_t1", headers: ["Sector", header], rows: [[label, "77.7"]] },
        ],
      }),
    )[0];

  it.each([
    // The label cell prints more than the reference.
    ["I.1.1", "I.1.1 Residential buildings"],
    ["I.1.1", "I.1.1: Residential buildings"],
    ["I.1.1", "**I.1.1** Residential buildings"],
    ["I.1.1", "I.1.1 \u2013 Residential buildings (Scope 1)"],
    // A reference named inside the label is not the row's own reference.
    ["I.1.1", "Excluding I.1.1 Residential"],
    ["I.1.1", "Total without I.1.1"],
    ["I.1.2", "I.1.1 and I.1.2 buildings"],
    ["I.1.1", "Residential buildings (I.1.1)"],
    ["I.1", "I.1.1 Residential buildings"],
    // The row covers more than the claimed reference.
    ["I.4.1", "I.4.1/2/3"],
    ["I.1.1", "I.1.1 and I.1.2 buildings"],
    ["I.1.1", "I.1.1 I.1.2 buildings"],
    ["I.1.1", "I.1.1: Residential, with I.1.2"],
    ["I.1.1", "I.1.1-I.1.3 Stationary"],
    ["I.1.1", "I.1.1\u2013I.1.3 Stationary"],
    ["I.1.1", "I.1.1 - I.1.3 Stationary"],
    ["I.2.1", "I.2.1, I.2.2"],
    ["I.1.1", "I.1.1&I.1.2"],
    ["I.1.1", "I.1.1+I.1.2"],
    // Further references written as bare numbers.
    ["I.4.1", "I.4.1 / 2 / 3"],
    ["I.1.1", "I.1.1 and 2"],
    ["I.1.1", "I.1.1 to 3 buildings"],
  ])(
    "leaves the reference %j inconclusive for the row %j",
    (reference, label) => {
      const v = referenced(reference, label);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.reference).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(v.status).toBe("inconclusive");
    },
  );

  it.each([
    ["I.1.1", "I.1.1"],
    ["I.1.1", "**I.1.1**"],
    // The whole cell is the claim, whatever it combines.
    ["I.4.1/2/3", "I.4.1/2/3"],
  ])("verifies the reference %j for the row %j", (reference, label) => {
    const v = referenced(reference, label);
    expect(v.fields.reference).toEqual({
      status: "verified",
      method: "row_label",
    });
    expect(v.status).toBe("verified");
  });
});

describe("a reference on a combined row of a real OCR table", () => {
  const pages = buildPageText(
    [
      {
        page: 1,
        markdown: readFileSync(
          path.join(
            process.cwd(),
            "tests/fixtures/auckland-2021-ocr-excerpt.md",
          ),
          "utf8",
        ),
      },
    ],
    { documentPages: 1, producer: "test" },
  ).pages;
  const energyIndustries = (reference: string) =>
    verify(
      obs({
        value: "NO",
        valueKind: "notation",
        unit: null,
        reference,
        quote: "NO",
        kind: "table",
        locator: { rowLabel: "I.4.1/2/3", columnHeader: "Scope 1" },
      }),
      pages,
    )[0];

  it("leaves I.4.1 inconclusive on the row I.4.1/2/3", () => {
    const v = energyIndustries("I.4.1");
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(v.fields.reference).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("inconclusive");
  });

  it("verifies the whole cell I.4.1/2/3 as the reference", () => {
    expect(energyIndustries("I.4.1/2/3").fields.reference).toEqual({
      status: "verified",
      method: "row_label",
    });
  });
});

describe("an amount after a scope label and a dash, comma or slash", () => {
  const line = (text: string, value: string, scope: string, unit = "tCO2e") =>
    verify(
      obs({ value, unit, scope, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];
  const VERIFIED = { status: "verified", method: "in_quote" };
  const INCONCLUSIVE = {
    status: "inconclusive",
    issue: "visual_review_required",
  };

  // The digit of the scope does not change how the amount and its unit are
  // checked, whatever separator stands between.
  it.each([
    ["Scope 1, 1,200 tCO2e", "1,200", "Scope 1", "tCO2e"],
    ["Scope 1, 4,200 tCO2e", "4,200", "Scope 1", "tCO2e"],
    ["Scope 3 / 2,100 tCO2e", "2,100", "Scope 3", "tCO2e"],
    ["Scope 3 / 4,100 tCO2e", "4,100", "Scope 3", "tCO2e"],
    ["Scope1 - 1,200 tCO2e", "1,200", "Scope1", "tCO2e"],
    ["Scope1 - 4,200 tCO2e", "4,200", "Scope1", "tCO2e"],
    ["Scope 1: 1,200 tCO2e", "1,200", "Scope 1", "tCO2e"],
    ["Scope 1 -1,313 tCO2e", "-1,313", "Scope 1", "tCO2e"],
    ["Scope 1 -4,313 tCO2e", "-4,313", "Scope 1", "tCO2e"],
    ["Scope 1 - 1,200 tCO2e", "1,200", "Scope 1", "tCO2e"],
    ["Scope 1 - 4,200 tCO2e", "4,200", "Scope 1", "tCO2e"],
    ["Scope 1 \u2013 2,500 tCO2e", "2,500", "Scope 1", "tCO2e"],
    ["Scope 1 \u2013 4,500 tCO2e", "4,500", "Scope 1", "tCO2e"],
    ["Scope 2 - 3.5 MtCO2e", "3.5", "Scope 2", "MtCO2e"],
    ["Scope 2 - 4.5 MtCO2e", "4.5", "Scope 2", "MtCO2e"],
    ["Scope 1 - 1,956,185 tCO2e", "1,956,185", "Scope 1", "tCO2e"],
    ["Scope 1 - 12,200 tCO2e", "12,200", "Scope 1", "tCO2e"],
  ])(
    "verifies the amount and unit of %j claimed as %s",
    (text, value, scope, unit) => {
      const v = line(text, value, scope, unit);
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(v.fields.unit).toEqual(VERIFIED);
      expect(v.fields.scope).toEqual(INCONCLUSIVE);
      expect(v.status).toBe("inconclusive");
    },
  );

  // A space inside the amount may group its digits or not.
  it.each([
    ["Scope 1 \u2014 1 200 tCO2e", "1 200", "Scope 1", "tCO2e"],
    ["Scope 1 \u2014 4 200 tCO2e", "4 200", "Scope 1", "tCO2e"],
    ["Scope 1 - 2 900 tCO2e", "2 900", "Scope 1", "tCO2e"],
    ["Scope 1 / 2 900 tCO2e", "2 900", "Scope 1", "tCO2e"],
    ["Scope 1 -2 900 tCO2e", "-2 900", "Scope 1", "tCO2e"],
  ])("leaves %j inconclusive for the amount %s", (text, value, scope, unit) => {
    const v = line(text, value, scope, unit);
    expect(v.fields.value).toEqual(INCONCLUSIVE);
    expect(v.fields.unit).toEqual(INCONCLUSIVE);
    expect(v.fields.scope).toEqual(INCONCLUSIVE);
    expect(v.status).toBe("inconclusive");
  });

  // After a space, a hyphen glued to the digits is a minus sign, with either
  // first digit.
  it.each([
    ["Scope 1 -1,313 tCO2e", "1,313"],
    ["Scope 1 -4,313 tCO2e", "4,313"],
  ])("fails the unsigned amount in %j", (text, value) => {
    expect(line(text, value, "Scope 1", "tCO2e").fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  it.each([
    // Claimed as Scope 1 alone.
    ["Scope 1 and 2 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1+2 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1 + 2 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1, 2 and 3 emissions were 900 tCO2e", "Scope 1"],
    ["Scopes 1, 2 and 3 emissions were 900 tCO2e", "Scopes 1"],
    ["Scope 1 & Scope 2 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1-3 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1\u20133 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1/2 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1 to 3 emissions were 900 tCO2e", "Scope 1"],
    ["Scope 1-3: 900 tCO2e", "Scope 1"],
    ["Scope 1 and 2, 900 tCO2e", "Scope 1"],
    // The model reads the whole printed label as combined, in any language.
    ["Scope 1 and 2 emissions were 900 tCO2e", "Scope 1 and 2"],
    ["Escopo 1 e 2: 900 tCO2e", "Escopo 1 e 2"],
    ["Alcance 1 y 2: 900 tCO2e", "Alcance 1 y 2"],
  ])(
    "still leaves the scope of the combined label in %j inconclusive",
    (text, scope) => {
      const v = line(text, "900", scope, "tCO2e");
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.scope).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  // The label's last digit and the amount may be one space-grouped number.
  it.each([
    ["Scope 1-2 900 tCO2e", "Scope 1-2"],
    ["Scope 1/2 900 tCO2e", "Scope 1/2"],
    ["Scope 1\u20133 900 tCO2e", "Scope 1\u20133"],
    ["Scope 1-Scope 2 900 tCO2e", "Scope 1-Scope 2"],
    ["Escopos 1+2 900 tCO2e", "Escopos 1+2"],
  ])(
    "leaves the amount after the combined label in %j inconclusive",
    (text, scope) => {
      const v = line(text, "900", scope, "tCO2e");
      expect(v.fields.value).toEqual(INCONCLUSIVE);
      expect(v.fields.scope).toEqual(INCONCLUSIVE);
    },
  );
});

describe("a negative printed with any dash character", () => {
  const TYPOGRAPHIC = [
    "\u2010",
    "\u2011",
    "\u2012",
    "\u2013",
    "\u2014",
    "\u2015",
  ];
  const SIGNS = [...TYPOGRAPHIC, "-", "\u2212"];
  const FAILED = { status: "failed", issue: "number_not_in_quote" };
  const code = (sign: string) =>
    `U+${sign.charCodeAt(0).toString(16).padStart(4, "0")}`;
  const prose = (text: string, value: string) =>
    verify(
      obs({ value, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0];
  const header = "Scope 1 (tCO2e)";
  const cell = (printed: string, value: string) =>
    verify(
      obs({
        value,
        quote: printed,
        kind: "table",
        locator: { rowLabel: "Land", columnHeader: header },
      }),
      pageMap({
        page: 1,
        text: "...",
        tables: [
          {
            id: "p1_t1",
            headers: ["Sector", header],
            rows: [["Land", printed]],
          },
        ],
      }),
    )[0];

  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "does not verify the positive amount after the sign %s in prose",
    (_code, sign) => {
      const v = prose(
        `Scope 1 emissions from land were ${sign}1,313,386 tCO2e.`,
        "1,313,386",
      );
      expect(v.fields.value).toEqual(FAILED);
      expect(v.status).toBe("failed");
    },
  );

  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "verifies the amount copied with its sign %s in prose",
    (_code, sign) => {
      const v = prose(
        `Scope 1 emissions from land were ${sign}1,313,386 tCO2e.`,
        `${sign}1,313,386`,
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "in_quote",
      });
    },
  );

  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "does not verify the positive amount after the sign %s in a table cell",
    (_code, sign) => {
      const v = cell(`${sign}1,313,386`, "1,313,386");
      expect(v.fields.value).toEqual(FAILED);
      expect(v.status).toBe("failed");
    },
  );

  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "verifies the amount copied with its sign %s in a table cell",
    (_code, sign) => {
      const v = cell(`${sign}1,313,386`, `${sign}1,313,386`);
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "column_header",
      });
      expect(v.status).toBe("verified");
    },
  );

  // After a letter or a digit the grammar takes no dash as a sign.
  // Whether it joins a range, a label or a negative is the model's reading, here
  // an absolute amount.
  it.each(SIGNS.map((dash) => [code(dash), dash]))(
    "verifies the amount after %s and another number",
    (_code, dash) => {
      const v = prose(`Scope 1 emissions were 850${dash}900 tCO2e.`, "900");
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
    },
  );

  it.each(SIGNS.map((dash) => [code(dash), dash]))(
    "verifies the amount after %s glued to a word",
    (_code, dash) => {
      const v = prose(
        `Scope 1 emissions from land${dash}1,313,386 tCO2e.`,
        "1,313,386",
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
    },
  );

  it.each(TYPOGRAPHIC.map((dash) => [code(dash), dash]))(
    "verifies the amount after %s and a repeated unit",
    (_code, dash) => {
      const v = prose(
        `Scope 1 emissions were 0.75 tCO2e${dash}1.25 tCO2e.`,
        "1.25",
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
    },
  );

  // "CO2e-1.25" prints "2e-1", an exponent to the grammar, so 1.25 is no number.
  it.each(["-", "\u2212"].map((sign) => [code(sign), sign]))(
    "fails the amount after %s and a repeated unit that ends in a digit and an e",
    (_code, sign) => {
      const text = `Scope 1 emissions were 0.75 tCO2e${sign}1.25 tCO2e.`;
      expect(prose(text, "1.25").fields.value).toEqual(FAILED);
    },
  );

  // The exponent limit again: after any other letter or digit it is inconclusive.
  it.each(["-", "\u2212"].map((sign) => [code(sign), sign]))(
    "fails the amount claimed with %s as its sign after a digit and an e, the exponent limit",
    (_code, sign) => {
      const text = `Scope 1 emissions were 0.75 tCO2e${sign}1.25 tCO2e.`;
      expect(prose(text, `${sign}1.25`).fields.value).toEqual(FAILED);
    },
  );

  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "verifies the amount after the scope's digit and the separator %s",
    (_code, sign) => {
      const v = prose(`Scope 1 ${sign} 2,500 tCO2e`, "2,500");
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "in_quote",
      });
    },
  );

  // Glued to the digits after a space, a dash is a sign also after a label.
  it.each(SIGNS.map((sign) => [code(sign), sign]))(
    "reads %s glued to the digits after a label as a sign",
    (_code, sign) => {
      const text = `Scope 1 ${sign}2,500 tCO2e`;
      expect(prose(text, "2,500").fields.value).toEqual(FAILED);
      expect(prose(text, `${sign}2,500`).fields.value?.status).toBe("verified");
    },
  );
});

describe("a space joins a group of three digits only to a head of one to three", () => {
  const value = (text: string, claim: string) =>
    verify(
      obs({ value: claim, scope: null, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value;

  it.each([
    ["Total emissions 2022 850.2 tCO2e", "850.2"],
    ["2022 850 tCO2e", "850"],
    ["Total 12345 678 tCO2e", "678"],
  ])("verifies the number in %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it.each([
    ["Total emissions 2022 850.2 tCO2e", "2022 850.2"],
    ["2022 850 tCO2e", "2022 850"],
  ])("does not verify %j claimed as %j", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
  });

  // Joined or not, code cannot tell which number is meant.
  it.each([
    ["Total 12 345 tCO2e", "12 345"],
    ["Total 1 200 300 tCO2e", "1 200 300"],
    ["Total 999 850.2 tCO2e", "999 850.2"],
    ["Total 999 850.2 tCO2e", "850.2"],
    ["Total 12 345 tCO2e", "345"],
  ])("leaves %j claimed as %j inconclusive", (text, claim) => {
    expect(value(text, claim)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("agrees with containsWholeNumber", () => {
    expect(containsWholeNumber("2022 850 tCO2e", "850")).toBe(true);
    expect(containsWholeNumber("2022 850 tCO2e", "2022")).toBe(true);
    expect(containsWholeNumber("2022 850 tCO2e", "2022 850")).toBe(false);
    expect(containsWholeNumber("1 200 tCO2e", "200")).toBe(false);
  });
});

describe("the sign character of a negative copied by the model", () => {
  const MINUS = [
    "\u2010",
    "\u2011",
    "\u2012",
    "\u2013",
    "\u2014",
    "\u2015",
    "\u2212",
  ];
  const code = (sign: string) =>
    `U+${sign.charCodeAt(0).toString(16).padStart(4, "0")}`;
  // The page prints one sign character and the model writes the other.
  const pairs = MINUS.flatMap((sign) => [
    [`${code(sign)} on the page, hyphen-minus claimed`, sign, "-"],
    [`hyphen-minus on the page, ${code(sign)} claimed`, "-", sign],
  ]);
  const header = "Scope 1 (tCO2e)";

  it.each(pairs)(
    "verifies a negative in prose with %s",
    (_case, page, model) => {
      const text = `Scope 1 emissions from land were ${page}1,313,386 tCO2e.`;
      const [v] = verify(
        obs({ value: `${model}1,313,386`, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    },
  );

  it.each(pairs)(
    "verifies a negative in a table cell with %s",
    (_case, page, model) => {
      const printed = `${page}1,313,386`;
      const [v] = verify(
        obs({
          value: `${model}1,313,386`,
          quote: printed,
          kind: "table",
          locator: { rowLabel: "Land", columnHeader: header },
        }),
        pageMap({
          page: 1,
          text: "...",
          tables: [
            {
              id: "p1_t1",
              headers: ["Sector", header],
              rows: [["Land", printed]],
            },
          ],
        }),
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
      expect(v.fields.unit).toEqual({
        status: "verified",
        method: "column_header",
      });
      expect(v.status).toBe("verified");
    },
  );

  it.each(MINUS.map((sign) => [code(sign), sign]))(
    "still fails a sign %s the page does not print",
    (_code, sign) => {
      const text = "Scope 1 emissions from land were 1,313,386 tCO2e.";
      const [v] = verify(
        obs({ value: `${sign}1,313,386`, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "number_not_in_quote",
      });
    },
  );
});

// A quote is on the page when the normalized page text includes the normalized
// quote. Whitespace and OCR `*` marks are normalized; other typography (quote
// marks, dashes, a space the model dropped) is not, so such a quote is not found.
describe("a quote copied with other typography", () => {
  const onPage = (text: string) => pageMap({ page: 1, text, tables: [] });
  const NOT_ON_PAGE = { status: "failed", issue: "quote_not_on_page" };
  const UNSURE = { status: "inconclusive", issue: "visual_review_required" };

  it.each([
    [
      "a curly apostrophe",
      "Seattle\u2019s buildings: 1,200 tCO2e in Scope 1",
      "Seattle's buildings: 1,200 tCO2e in Scope 1",
    ],
    [
      "curly double quote marks",
      "\u201cBuildings\u201d: 1,200 tCO2e in Scope 1",
      '"Buildings": 1,200 tCO2e in Scope 1',
    ],
    [
      "a dash character",
      "Buildings \u2013 1,200 tCO2e in Scope 1",
      "Buildings - 1,200 tCO2e in Scope 1",
    ],
    [
      "a bullet character",
      "\u2022 Buildings: 1,200 tCO2e in Scope 1",
      "- Buildings: 1,200 tCO2e in Scope 1",
    ],
    [
      "a line break after a hyphen that the quote dropped",
      "Climate-\nresilient buildings: 1,200 tCO2e in Scope 1",
      "Climate-resilient buildings: 1,200 tCO2e in Scope 1",
    ],
    [
      "a space after punctuation that the quote dropped",
      "Seattle buildings: 1,200 tCO2e in Scope 1",
      "Seattle buildings:1,200 tCO2e in Scope 1",
    ],
    [
      "a space between two words that the quote dropped",
      "Seattle buildings: 1,200 tCO2e in Scope 1",
      "Seattle buildings: 1,200 tCO2e inScope 1",
    ],
    [
      "a changed digit",
      "Seattle's buildings: 1,280 tCO2e in Scope 1",
      "Seattle's buildings: 1,200 tCO2e in Scope 1",
    ],
  ])("does not find a quote that differs in %s", (_case, text, quote) => {
    const [v] = verify(obs({ quote }), onPage(text));
    expect(v.fields.value).toEqual(NOT_ON_PAGE);
    expect(v.fields.unit).toEqual(UNSURE);
  });

  it.each([
    [
      "a line break",
      "Seattle's buildings:\n1,200 tCO2e in Scope 1",
      "Seattle's buildings: 1,200 tCO2e in Scope 1",
    ],
    [
      "repeated spaces",
      "Seattle's  buildings:   1,200 tCO2e in Scope 1",
      "Seattle's buildings: 1,200 tCO2e in Scope 1",
    ],
    [
      "OCR emphasis marks",
      "**Seattle's buildings:** 1,200 tCO2e in Scope 1",
      "Seattle's buildings: 1,200 tCO2e in Scope 1",
    ],
  ])("verifies a quote that differs only in %s", (_case, text, quote) => {
    const [v] = verify(obs({ quote }), onPage(text));
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "normalized_text",
    });
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
  });

  it.each([
    [
      "a dash and a space as a minus sign",
      "-1,200",
      "Net change \u2013 1,200 tCO2e in Scope 1",
      "Net change -1,200 tCO2e in Scope 1",
    ],
    [
      "a minus sign as a hyphen",
      "1,200",
      "Net change: \u22121,200 tCO2e in Scope 1",
      "Net change: -1,200 tCO2e in Scope 1",
    ],
  ])("does not find a quote that writes %s", (_case, value, text, quote) => {
    const [v] = verify(obs({ value, quote }), onPage(text));
    expect(v.fields.value).toEqual(NOT_ON_PAGE);
  });

  const notation = (value: string, quote: string) =>
    obs({ value, valueKind: "notation", unit: null, scope: null, quote });

  const AMOUNT_ROW =
    "| Sector | tCO2e |\n| --- | --- |\n| Seattle\u2019s buildings | 1,200 |";
  const NOTATION_ROW =
    "| Sector | tCO2e |\n| --- | --- |\n| Seattle\u2019s waste | NE |";

  it.each([
    [
      "an amount quoted as in the table",
      AMOUNT_ROW,
      obs({ quote: "Seattle\u2019s buildings  | 1,200" }),
      UNSURE,
    ],
    [
      "an amount quoted with another apostrophe",
      AMOUNT_ROW,
      obs({ quote: "Seattle's buildings | 1,200" }),
      NOT_ON_PAGE,
    ],
    [
      "a notation quoted as in the table",
      NOTATION_ROW,
      notation("NE", "Seattle\u2019s waste  | NE"),
      UNSURE,
    ],
    [
      "a notation quoted with another apostrophe",
      NOTATION_ROW,
      notation("NE", "Seattle's waste | NE"),
      NOT_ON_PAGE,
    ],
  ])(
    "checks a prose quote that only a table prints: %s",
    (_case, text, output, expected) => {
      const [v] = verify(output, onPage(text));
      expect(v.fields.value).toEqual(expected);
    },
  );

  it.each([
    [
      "differs in typography",
      "not-estimated",
      "Seattle's waste sector: not-estimated",
      "Seattle\u2019s waste sector: not\u2010estimated",
    ],
    [
      "is not on the page",
      "NE",
      "Seattle's waste sector: NE",
      "Lagos waste sector: NE",
    ],
  ])("fails a notation whose quote %s", (_case, value, quote, text) => {
    const [v] = verify(notation(value, quote), onPage(text));
    expect(v.fields.value).toEqual(NOT_ON_PAGE);
  });
});

describe("context in running text", () => {
  const fields = (text: string, input: ObsInput = {}) =>
    verify(
      obs({ quote: text, ...input }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields;
  const UNSURE = { status: "inconclusive", issue: "visual_review_required" };

  it.each<[string, ObsInput]>([
    ["Scope 1 emissions were 1,200 tCO2e.", {}],
    ["Total Scope 1 emissions for the City of St. Louis were 1,200 tCO2e.", {}],
    [
      "Em 2022, as emissões de Escopo 1 foram de 1.200 tCO2e.",
      { value: "1.200", scope: "Escopo 1", scopeReading: "1" },
    ],
  ])("leaves the scope of %j inconclusive", (text, input) => {
    expect(fields(text, input).scope).toEqual(UNSURE);
  });

  it.each([
    ["In 2022, Scope 1 emissions were 1,200 tCO2e.", "2022"],
    ["Scope 1 emissions were 1,200 tCO2e in FY2022.", "FY2022"],
  ])("leaves the year of %j inconclusive", (text, year) => {
    expect(fields(text, { year }).year).toEqual(UNSURE);
  });

  it.each([
    "Scope 1 emissions were 1,200 tCO2e.",
    "In 2022, Scope 1 emissions were 1,200 tCO2e, up from 1,100 tCO2e in 2021.",
    "Scope 1 emissions fell 12% to 1,200 tCO2e in 2022.",
  ])("verifies the unit right after the value in %j", (text) => {
    expect(fields(text).unit).toEqual({
      status: "verified",
      method: "in_quote",
    });
  });

  it.each([
    "Total Scope 1 emissions (tCO2e): 1,200",
    "Scope 1 emissions were 1,200 tCO2eq.",
  ])("leaves the unit of %j inconclusive", (text) => {
    expect(fields(text).unit).toEqual(UNSURE);
  });

  it("leaves a unit inconclusive when its own quote does not overlap the value's quote", () => {
    const text =
      "Scope 1 emissions were 1,200 tCO2e. Scope 2: 800 tCO2e in 2021";
    const output = obs({
      quote: "Scope 1 emissions were 1,200 tCO2e",
      claimEvidence: { value: "ev_1", unit: "ev_2", scope: "ev_1" },
      extraEvidence: [
        {
          id: "ev_2",
          page: 1,
          printedPageLabel: null,
          kind: "text",
          quote: "tCO2e in 2021",
          locator: null,
        },
      ],
    });
    expect(
      verify(output, pageMap({ page: 1, text, tables: [] }))[0].fields.unit,
    ).toEqual(UNSURE);
  });
});

describe("attributes in a table", () => {
  // One row and two value columns; the value is in the second column.
  const outcomeOf = (
    [corner, own, other]: string[],
    rowLabel: string,
    attribute: "scope" | "year" | "rowLabel" | "reference",
    input: ObsInput,
  ) =>
    verify(
      obs({
        quote: "1,200",
        kind: "table",
        locator: { rowLabel, columnHeader: own },
        scope: null,
        ...input,
      }),
      pageMap({
        page: 1,
        text: "...",
        tables: [
          {
            id: "t1",
            headers: [corner, own, other],
            rows: [[rowLabel, "1,200", "800"]],
          },
        ],
      }),
    )[0].fields[attribute];
  const ROW_LABEL = { status: "verified", method: "row_label" };
  const COLUMN_HEADER = { status: "verified", method: "column_header" };
  const UNSURE = { status: "inconclusive", issue: "visual_review_required" };
  const FLAGGED = { status: "inconclusive", issue: "interpretation_flagged" };
  const EMISSIONS = ["Source", "Emissions (tCO2e)", "Share"];

  it.each([
    [
      "a scope that is the whole row label",
      EMISSIONS,
      "Scope 1",
      "scope",
      { scope: "Scope 1" },
      ROW_LABEL,
    ],
    [
      "a year that is the whole row label",
      EMISSIONS,
      "2022",
      "year",
      { year: "2022" },
      ROW_LABEL,
    ],
    [
      "a row label printed in the value's column header",
      ["Gas", "Residential (tCO2e)", "Commercial (tCO2e)"],
      "CO2",
      "rowLabel",
      { rowLabel: "Residential" },
      COLUMN_HEADER,
    ],
    [
      "a reference printed in the value's column header",
      ["Gas", "I.1.1 (tCO2e)", "I.2.1 (tCO2e)"],
      "CO2",
      "reference",
      { reference: "I.1.1" },
      COLUMN_HEADER,
    ],
    [
      "a scope that is part of the row label",
      EMISSIONS,
      "Scope 1 total",
      "scope",
      { scope: "Scope 1" },
      UNSURE,
    ],
    [
      "a scope printed in the header of another column",
      ["Sector", "Scope 2 (tCO2e)", "Scope 1 (tCO2e)"],
      "Residential",
      "scope",
      { scope: "Scope 1" },
      UNSURE,
    ],
    [
      "a combined scope printed in the value's column header",
      ["Sector", "Scope 1 + 2 (tCO2e)", "Scope 3 (tCO2e)"],
      "Residential",
      "scope",
      { scope: "Scope 1 + 2", scopeReading: "combined" },
      FLAGGED,
    ],
  ] as const)(
    "decides %s",
    (_case, headers, rowLabel, attribute, input, outcome) => {
      expect(outcomeOf([...headers], rowLabel, attribute, input)).toEqual(
        outcome,
      );
    },
  );
});
