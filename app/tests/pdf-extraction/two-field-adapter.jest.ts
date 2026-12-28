import { describe, expect, it } from "@jest/globals";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import {
  checkAdapterRegistration,
  loadAdapterPrompt,
} from "@/backend/pdf-extraction/registry";
import {
  ghgiAdapter,
  registry,
} from "@/backend/pdf-extraction/host/citycatalyst";
import type {
  CandidateOutput,
  Interpretation,
  NumberFormat,
} from "@/backend/pdf-extraction/contracts";
import type {
  PageTextResult,
  ParsedTable,
} from "@/backend/pdf-extraction/page-text";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  withoutScopeAndUnit,
} from "./fixtures/interpretations";

type Observation = CandidateOutput["observations"][number];
type Evidence = CandidateOutput["evidence"][number];

const PAGE =
  "The city had 125,000 residents in 2024. Flooding affects the eastern districts.";
const POPULATION_QUOTE = "The city had 125,000 residents in 2024.";
const HAZARD_QUOTE = "Flooding affects the eastern districts.";

const onPage = (text: string, tables: ParsedTable[] = []): PageTextResult => ({
  pages: new Map([[1, { page: 1, text, tables }]]),
  documentPages: 1,
  producer: "test",
});

function observation(
  fieldId: string,
  value: string,
  evidenceId: string,
  printed: { unit?: string | null; year?: string | null } = {},
): Observation {
  const claims = { value, unit: null, year: null, ...printed };
  const claimEvidence = Object.fromEntries(
    Object.entries(claims).map(([claim, text]) => [
      claim,
      text === null ? null : evidenceId,
    ]),
  );
  return {
    fieldId,
    valueKind: "value",
    printed: { ...claims, scale: null },
    claimEvidence,
    componentOf: null,
    group: null,
    // This adapter has no scope claim, so its reading has no scope.
    interpretation: withoutScopeAndUnit(
      fieldId === "hazard"
        ? AFFIRMED_TEXT
        : claims.year === null
          ? AFFIRMED_AMOUNT
          : AFFIRMED_AMOUNT_IN_YEAR,
    ),
  };
}

const textEvidence = (id: string, quote: string): Evidence => ({
  id,
  page: 1,
  printedPageLabel: null,
  kind: "text",
  quote,
  locator: null,
});

/** Both fields searched on page 1. */
const BOTH_ON_PAGE_1 = [
  { fieldId: "population", pages: [1] },
  { fieldId: "hazard", pages: [1] },
];

function run(
  candidates: unknown,
  pageText: PageTextResult = onPage(PAGE),
  hint?: NumberFormat,
) {
  const adapter = twoFieldAdapter;
  const parsed = parseCandidates(adapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    pageText.pages,
    defaultTextMatch,
    adapter.fields,
  );
  const conversion = convertObservations(parsed, verification, adapter, hint);
  return buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter,
    parsed,
    verification,
    conversion,
    pageText,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
}

const population = (printed?: { unit?: string | null; year?: string | null }) =>
  observation("population", "125,000", "ev_1", { year: "2024", ...printed });

function candidates(hazard: Observation, hazardQuote = HAZARD_QUOTE) {
  return {
    observations: [population(), hazard],
    evidence: [
      textEvidence("ev_1", POPULATION_QUOTE),
      textEvidence("ev_2", hazardQuote),
    ],
    pagesReviewed: BOTH_ON_PAGE_1,
  };
}

/** The hazard observation of a run, checked against one prose quote. */
const hazardIn = (value: string, quote: string, page = PAGE) =>
  run(
    {
      observations: [observation("hazard", value, "ev_1")],
      evidence: [textEvidence("ev_1", quote)],
      pagesReviewed: [{ fieldId: "hazard", pages: [1] }],
    },
    onPage(page),
  ).observations[0];

describe("the two-field test adapter", () => {
  it("is not registered in the production registry", () => {
    expect(() => registry.getAdapter("test.two_fields", "1.0.0")).toThrow(
      "not registered",
    );
  });

  it("registers soundly and loads its prompt after the provenance prompt", () => {
    expect(checkAdapterRegistration(twoFieldAdapter)).toEqual([]);
    const { text, resourceHashes } = loadAdapterPrompt(twoFieldAdapter);
    expect(text.indexOf("Every claim you return")).toBe(0);
    expect(text).toContain("`hazard`: the name of a climate hazard");
    expect(Object.keys(resourceHashes)).toEqual([
      "core:prompts/provenance.md",
      "prompt.md",
    ]);
  });

  it("verifies a number field and a text field and keeps both field IDs", () => {
    const result = run(
      candidates(observation("hazard", "Flooding", "ev_2")),
      onPage(PAGE),
      "en-US",
    );
    const [pop, hazard] = result.observations;
    expect(result.observations.map((o) => o.fieldId)).toEqual([
      "population",
      "hazard",
    ]);
    expect(pop.verification.fields.value?.status).toBe("verified");
    expect(pop.verification.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(pop.parsed).toEqual({
      value: "125000",
      unit: null,
      numberFormat: "en-US",
    });
    expect(pop.normalized).toBeNull();
    expect(hazard.verification.status).toBe("verified");
    expect(hazard.verification.fields.value).toEqual({
      status: "verified",
      method: "in_quote",
    });
    expect(hazard.parsed).toBeNull();
    expect(hazard.normalized).toBeNull();
    expect(result.coverage.fields).toEqual([
      { fieldId: "population", state: "found", pagesSearched: [1] },
      { fieldId: "hazard", state: "found", pagesSearched: [1] },
    ]);
    // Only the year is open, as any year in running text.
    expect(result.issues.map((i) => [i.observationId, i.field])).toEqual([
      ["obs_1", "year"],
    ]);
    expect(result.qualityStatus).toBe("inconclusive");
  });

  it("verifies the unit claim residents of the unconverted population (R50)", () => {
    const result = run(
      {
        ...candidates(observation("hazard", "Flooding", "ev_2")),
        observations: [
          population({ unit: "residents" }),
          observation("hazard", "Flooding", "ev_2"),
        ],
      },
      onPage(PAGE),
      "en-US",
    );
    const pop = result.observations[0];
    expect(pop.verification.fields.value?.status).toBe("verified");
    expect(pop.verification.fields.unit).toEqual({
      status: "verified",
      method: "in_quote",
    });
    expect(pop.parsed?.unit).toBe("residents");
  });

  it("does not let a text value decide the number format of population", () => {
    // "1.000,5" proves de-DE on its own. Read as a number it would turn the
    // en-US 125,000 into 125.
    const page = "The city had 125,000 residents in 2024. Hazard code 1.000,5.";
    const result = run(
      candidates(
        observation("hazard", "1.000,5", "ev_2"),
        "Hazard code 1.000,5.",
      ),
      onPage(page),
      "en-US",
    );
    const [pop, hazard] = result.observations;
    expect(hazard.verification.fields.value?.status).toBe("verified");
    expect(pop.parsed).toEqual({
      value: "125000",
      unit: null,
      numberFormat: "en-US",
    });
  });

  it("rejects an observation with a GHGI field ID", () => {
    expect(() =>
      run(candidates(observation("ghgi.emissions_cell", "Flooding", "ev_2"))),
    ).toThrow(expect.objectContaining({ code: "invalid_model_output" }));
  });

  it("rejects a scope claim, which this adapter does not declare", () => {
    const hazard = observation("hazard", "Flooding", "ev_2");
    expect(() =>
      run(
        candidates({
          ...hazard,
          printed: { ...hazard.printed, scope: null },
        }),
      ),
    ).toThrow(expect.objectContaining({ code: "invalid_model_output" }));
  });
});

describe("coverage per field", () => {
  const longDocument: PageTextResult = { ...onPage(PAGE), documentPages: 20 };

  it("separates a field searched without a find from a field never searched", () => {
    const result = run(
      {
        observations: [],
        evidence: [],
        pagesReviewed: [{ fieldId: "hazard", pages: [17] }],
      },
      longDocument,
    );
    expect(result.coverage.fields).toEqual([
      { fieldId: "population", state: "not_searched", pagesSearched: [] },
      { fieldId: "hazard", state: "not_found_in_scope", pagesSearched: [17] },
    ]);
    expect(result.coverage.modelReportedReviewed).toBe(1);
  });

  it("marks a field with a candidate found even when it reports no searched pages", () => {
    const result = run(
      {
        observations: [population()],
        evidence: [textEvidence("ev_1", POPULATION_QUOTE)],
        pagesReviewed: [
          { fieldId: "hazard", pages: [2, 1] },
          { fieldId: "hazard", pages: [1, 17] },
        ],
      },
      longDocument,
    );
    expect(result.coverage.fields).toEqual([
      { fieldId: "population", state: "found", pagesSearched: [] },
      {
        fieldId: "hazard",
        state: "not_found_in_scope",
        pagesSearched: [1, 2, 17],
      },
    ]);
    expect(result.coverage.modelReportedReviewed).toBe(3);
  });

  it("counts a page once when two fields searched it", () => {
    const result = run(
      {
        observations: [],
        evidence: [],
        pagesReviewed: [
          { fieldId: "population", pages: [1] },
          { fieldId: "hazard", pages: [1, 2] },
        ],
      },
      longDocument,
    );
    expect(result.coverage.modelReportedReviewed).toBe(2);
  });
});

describe("a notation on a field that does not accept one", () => {
  it.each([
    ["population", POPULATION_QUOTE],
    ["hazard", HAZARD_QUOTE],
  ])("rejects a notation for %s as invalid model output", (fieldId, quote) => {
    expect(() =>
      run({
        observations: [
          { ...observation(fieldId, "NE", "ev_1"), valueKind: "notation" },
        ],
        evidence: [textEvidence("ev_1", quote)],
        pagesReviewed: BOTH_ON_PAGE_1,
      }),
    ).toThrow(expect.objectContaining({ code: "invalid_model_output" }));
  });
});

describe("text values in prose", () => {
  it.each([
    ["洪水", "主な災害は洪水です。"],
    ["Flood", "Flooding is the main hazard."],
    ["Flood", "Flood damage and Flood risk rose."],
  ])("verifies %j because %j contains it", (value, quote) => {
    expect(hazardIn(value, quote, quote).verification.fields.value).toEqual({
      status: "verified",
      method: "in_quote",
    });
  });

  it("leaves a value the quote does not contain inconclusive", () => {
    const quote = "Drought is the main hazard.";
    expect(hazardIn("Flood", quote, quote).verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it.each([[""], [" "]])("does not verify the empty value %j", (value) => {
    expect(hazardIn(value, HAZARD_QUOTE).verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("never verifies a hazard the quote does not name", () => {
    const o = hazardIn("Drought", HAZARD_QUOTE);
    expect(o.verification.fields.value?.status).not.toBe("verified");
    expect(o.verification.status).not.toBe("verified");
  });

  it("verifies a word the quote cuts out of a longer word", () => {
    expect(hazardIn("Flood", "Flood").verification.fields.value).toEqual({
      status: "verified",
      method: "in_quote",
    });
  });

  it("verifies a value the quote names twice", () => {
    const page = "Flooding in the east, Flooding in the west.";
    expect(hazardIn("Flooding", page, page).verification.fields.value).toEqual({
      status: "verified",
      method: "in_quote",
    });
  });

  it("fails a quote that is not on the page", () => {
    expect(
      hazardIn("Flooding", "Flooding affects the north.").verification.fields
        .value,
    ).toEqual({ status: "failed", issue: "quote_not_on_page" });
  });

  it("matches across OCR whitespace and emphasis, as quotes do", () => {
    const page = "**Flooding**  affects\nthe eastern districts.";
    expect(
      hazardIn("Flooding", HAZARD_QUOTE, page).verification.fields.value,
    ).toEqual({ status: "verified", method: "in_quote" });
  });

  it("verifies a part of a word that a line-break hyphen splits", () => {
    // OCR prints "Flooding" broken over two lines; normalized, "Flood- ing".
    const page = "Flood-\ning affects the eastern districts.";
    for (const [value, quote] of [
      ["Flood", "Flood-\ning affects"],
      ["Flood", "Flood-"],
      ["ing", "Flood-\ning affects"],
    ]) {
      expect(hazardIn(value, quote, page).verification.fields.value).toEqual({
        status: "verified",
        method: "in_quote",
      });
    }
  });

  // A space between two letters separates words: joining or splitting them can
  // reverse the meaning, so such a quote is not found and a second reading looks.
  it.each([
    ["nowhere", "Flood risk is nowhere.", "Flood risk is now here."],
    ["now here", "Flood risk is now here.", "Flood risk is nowhere."],
  ])(
    "does not verify %s from a quote whose words differ",
    (value, quote, page) => {
      expect(hazardIn(value, quote, page).verification.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    },
  );

  it("verifies Flood in the hyphenated compound Flood-prone", () => {
    const quote = "Flood-prone districts lie to the east.";
    expect(hazardIn("Flood", quote, quote).verification.fields.value).toEqual({
      status: "verified",
      method: "in_quote",
    });
  });

  it("leaves a prose quote found only inside a table cell inconclusive", () => {
    const page =
      "Hazards by district.\n\n| District | Main hazard |\n| --- | --- |\n| East | Flooding |";
    const o = run(
      {
        observations: [observation("hazard", "Flooding", "ev_1")],
        evidence: [textEvidence("ev_1", "Flooding")],
        pagesReviewed: [{ fieldId: "hazard", pages: [1] }],
      },
      onPage(page, [
        {
          id: "t1",
          headers: ["District", "Main hazard"],
          rows: [["East", "Flooding"]],
        },
      ]),
    ).observations[0];
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("ignores other numbers in the quote, which do not change a name", () => {
    const quote = "Flooding affects 3 districts.";
    expect(
      hazardIn("Flooding", quote, quote).verification.fields.value,
    ).toEqual({ status: "verified", method: "in_quote" });
  });
});

describe("text values in a table", () => {
  const table: ParsedTable = {
    id: "t1",
    headers: ["District", "Main hazard"],
    rows: [
      ["East", "Flooding"],
      ["West", "Flooding risk"],
    ],
  };
  const page = onPage(
    "| District | Main hazard |\n| --- | --- |\n| East | Flooding |\n| West | Flooding risk |",
    [table],
  );
  const hazardCell = (
    value: string,
    quote: string,
    locator: Evidence["locator"],
    pageText: PageTextResult = page,
  ) =>
    run(
      {
        observations: [observation("hazard", value, "ev_1")],
        evidence: [
          {
            id: "ev_1",
            page: 1,
            printedPageLabel: null,
            kind: "table",
            quote,
            locator,
          },
        ],
        pagesReviewed: [{ fieldId: "hazard", pages: [1] }],
      },
      pageText,
    ).observations[0].verification.fields.value;

  it("verifies the one cell a full locator points to when it equals the value", () => {
    expect(
      hazardCell("Flooding", "Flooding", {
        rowLabel: "East",
        columnHeader: "Main hazard",
      }),
    ).toEqual({ status: "verified", method: "exact_cell" });
  });

  it("leaves a quote without a full locator inconclusive", () => {
    expect(
      hazardCell("Flooding", "Flooding", {
        rowLabel: "East",
        columnHeader: null,
      }),
    ).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });

  it("does not verify a value that is only part of the located cell", () => {
    expect(
      hazardCell("Flooding", "Flooding risk", {
        rowLabel: "West",
        columnHeader: "Main hazard",
      }),
    ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
  });

  it("does not verify Flood in a cell that holds Flooding", () => {
    expect(
      hazardCell("Flood", "Flooding", {
        rowLabel: "East",
        columnHeader: "Main hazard",
      }),
    ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
  });

  it("does not verify a quote taken from another row than the locator", () => {
    expect(
      hazardCell("Flooding", "Flooding", {
        rowLabel: "West",
        columnHeader: "Main hazard",
      }),
    ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
  });

  it.each([
    [
      "two rows with the same label",
      [
        {
          id: "t1",
          headers: ["District", "Main hazard"],
          rows: [
            ["East", "Flooding"],
            ["East", "Flooding"],
          ],
        },
      ],
    ],
    [
      "two tables",
      ["t1", "t2"].map((id) => ({
        id,
        headers: ["District", "Main hazard"],
        rows: [["East", "Flooding"]],
      })),
    ],
  ])(
    "leaves a full locator that matches more than one cell (%s) inconclusive",
    (_, tables) => {
      expect(
        hazardCell(
          "Flooding",
          "Flooding",
          { rowLabel: "East", columnHeader: "Main hazard" },
          onPage("| District | Main hazard |", tables),
        ),
      ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
    },
  );
});

describe("an unconverted population amount", () => {
  // What the symbols and words around the number say (a scale, a share, a
  // range) is the model's reading; code only checks that the number is printed.
  const populationIn = (
    value: string,
    evidence: Evidence,
    page: string,
    tables: ParsedTable[] = [],
  ) =>
    run(
      {
        observations: [observation("population", value, "ev_1")],
        evidence: [evidence],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage(page, tables),
      "en-US",
    ).observations[0];

  // Each is a reading mistake: the model leaves the scale, share or range out.
  it.each([
    ["1.2", "The city had 1.2k residents", "The city had 1.2k residents."],
    ["1.2", "The city had 1.2", "The city had 1.2k residents in 2024."],
    ["125", "Population ('000): 125", "Population ('000): 125"],
    ["125", "Population (x1000): 125", "Population (x1000): 125"],
    ["12.5", "Share: 12.5% of residents", "Share: 12.5% of residents"],
    ["12.5", "Share (%): 12.5", "Share (%): 12.5"],
    ["100", "Use was 100 MWh – 200 MWh.", "Use was 100 MWh – 200 MWh."],
  ])(
    "verifies %s in %j read as an absolute amount without a scale",
    (value, quote, page) => {
      const o = populationIn(value, textEvidence("ev_1", quote), page);
      expect(o.verification.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(o.parsed?.value).toBe(value);
    },
  );

  /** One population amount in its own sentence, read as the model reads it. */
  const populationRead = (
    quote: string,
    quantity: Interpretation["quantity"],
  ) =>
    run(
      {
        observations: [
          {
            ...observation("population", "100", "ev_1"),
            interpretation: {
              ...withoutScopeAndUnit(AFFIRMED_AMOUNT),
              quantity,
            },
          },
        ],
        evidence: [textEvidence("ev_1", quote)],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage(quote),
      "en-US",
    ).observations[0];

  it.each([
    "Use was 100 MWh to 200 MWh per year.",
    "From 100 residents to 200 residents.",
    "Use was 100 MWh – 200 MWh.",
  ])("leaves the range the model reads in %j inconclusive", (quote) => {
    const o = populationRead(quote, ["range"]);
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    expect(o.verification.status).not.toBe("verified");
  });

  it.each([
    ["1.2", "The city had 1.2 million residents.", "million residents"],
    ["125", "A cidade tinha 125 mil habitantes.", "mil habitantes"],
  ])(
    "verifies %s in %j when the model reports the scale with the unit (code reads no scale word)",
    (value, quote, unit) => {
      const o = run(
        {
          observations: [observation("population", value, "ev_1", { unit })],
          evidence: [textEvidence("ev_1", quote)],
          pagesReviewed: [{ fieldId: "population", pages: [1] }],
        },
        onPage(quote),
        "en-US",
      ).observations[0];
      expect(o.verification.fields.unit).toEqual({
        status: "verified",
        method: "in_quote",
      });
      expect(o.verification.status).toBe("verified");
    },
  );

  it.each([
    "Share: 100 per cent of residents.",
    "Share: 100% of residents.",
    "Share (%): 100",
  ])("leaves the share the model reads in %j inconclusive", (quote) => {
    const o = populationRead(quote, ["share"]);
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
  });

  it("verifies an amount followed by a scale word the model left out of the unit (code reads no scale word)", () => {
    const o = populationRead("The city had 100 million residents.", [
      "absolute",
    ]);
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("verifies a range joined by a word when the model reads an absolute amount", () => {
    const o = populationRead("From 100 residents to 200 residents.", [
      "absolute",
    ]);
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("verifies a cell under the header Population ('000) when the model leaves the scale out", () => {
    const header = "Population ('000)";
    const o = populationIn(
      "125",
      {
        id: "ev_1",
        page: 1,
        printedPageLabel: null,
        kind: "table",
        quote: "125",
        locator: { rowLabel: "Springfield", columnHeader: header },
      },
      `| City | ${header} |\n| --- | --- |\n| Springfield | 125 |`,
      [{ id: "t1", headers: ["City", header], rows: [["Springfield", "125"]] }],
    );
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(o.parsed?.value).toBe("125");
  });

  it.each([
    ["125", "Class K: 125 schools"],
    ["125000", "Stav k roku 2023: 125000 obyvatel"],
    ["12.5", "Share of residents: 12.5%"],
  ])("verifies %s in %j", (value, quote) => {
    const o = populationIn(value, textEvidence("ev_1", quote), quote);
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
  });

  it("verifies a plain count without a unit", () => {
    const o = populationIn(
      "125,000",
      textEvidence("ev_1", POPULATION_QUOTE),
      PAGE,
    );
    expect(o.verification.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(o.verification.status).toBe("verified");
  });
});

describe("a scale printed in words (read by the model, multiplied by code)", () => {
  /**
   * Population 5 with the scale and multiplier the model reports. Code reads
   * no scale word: it checks that the model's scale is printed in the quote
   * and multiplies by the model's multiplier.
   */
  const scaled = (
    quote: string,
    scale: string | null,
    multiplier: number | null,
    page = quote,
  ) =>
    run(
      {
        observations: [
          {
            ...observation("population", "5", "ev_1"),
            printed: { value: "5", unit: null, year: null, scale },
            interpretation: {
              ...withoutScopeAndUnit(AFFIRMED_AMOUNT),
              multiplier,
            },
          },
        ],
        evidence: [textEvidence("ev_1", quote)],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage(page),
    );
  const MIRCO_EXAMPLES = [
    ["Population: 5 million.", "million"],
    ["Población: 5 millones.", "millones"],
    ["População: 5 milhões.", "milhões"],
  ];

  it.each(MIRCO_EXAMPLES)(
    "verifies %j as 5,000,000 when the model reports the scale %j",
    (quote, scale) => {
      const result = scaled(quote, scale, 1_000_000);
      const [o] = result.observations;
      expect(o.verification.status).toBe("verified");
      expect(o.verification.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(o.printed.scale).toBe(scale);
      expect(o.interpretation.multiplier).toBe(1_000_000);
      expect(o.parsed).toEqual({
        value: "5000000",
        unit: null,
        numberFormat: "none",
      });
      expect(result.issues).toEqual([]);
    },
  );

  it.each(MIRCO_EXAMPLES)(
    "does not verify %j when the quote leaves out the scale %j",
    (page, scale) => {
      const quote = page.slice(0, page.indexOf("5") + 1);
      const result = scaled(quote, scale, 1_000_000, page);
      const [o] = result.observations;
      expect(o.verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_unsupported",
      });
      expect(o.verification.status).toBe("inconclusive");
      expect(o.parsed).toBeNull();
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: "interpretation_unsupported",
          kind: "processing",
          field: "value",
          detail: expect.objectContaining({
            check: "scale_not_in_quote",
            multiplier: 1_000_000,
          }),
        }),
      ]);
    },
  );

  it("does not take a unit in brackets in a population header as its scale", () => {
    const header = "Population 2020 (residents)";
    const result = run(
      {
        observations: [
          {
            ...observation("population", "5", "ev_1"),
            printed: { value: "5", unit: null, year: null, scale: "residents" },
            interpretation: {
              ...withoutScopeAndUnit(AFFIRMED_AMOUNT),
              multiplier: 1_000_000,
            },
          },
        ],
        evidence: [
          {
            id: "ev_1",
            page: 1,
            printedPageLabel: null,
            kind: "table",
            quote: "5",
            locator: { rowLabel: "Springfield", columnHeader: header },
          },
        ],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage(`| City | ${header} |\n| --- | --- |\n| Springfield | 5 |`, [
        { id: "t1", headers: ["City", header], rows: [["Springfield", "5"]] },
      ]),
    );
    expect(result.observations[0].parsed).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        detail: expect.objectContaining({ check: "scale_not_in_quote" }),
      }),
    );
  });

  it("leaves a scale in a population header, which code cannot place, inconclusive", () => {
    const header = "Population ('000)";
    const result = run(
      {
        observations: [
          {
            ...observation("population", "125", "ev_1"),
            printed: { value: "125", unit: null, year: null, scale: "'000" },
            interpretation: {
              ...withoutScopeAndUnit(AFFIRMED_AMOUNT),
              multiplier: 1000,
            },
          },
        ],
        evidence: [
          {
            id: "ev_1",
            page: 1,
            printedPageLabel: null,
            kind: "table",
            quote: "125",
            locator: { rowLabel: "Springfield", columnHeader: header },
          },
        ],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage(`| City | ${header} |\n| --- | --- |\n| Springfield | 125 |`, [
        { id: "t1", headers: ["City", header], rows: [["Springfield", "125"]] },
      ]),
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_unsupported",
    });
    expect(o.parsed).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        detail: expect.objectContaining({ check: "scale_not_in_quote" }),
      }),
    );
  });

  it("verifies a scale printed right after the amount: 5 mil is 5000", () => {
    const [o] = scaled("Población: 5 mil.", "mil", 1000).observations;
    expect(o.verification.status).toBe("verified");
    expect(o.parsed?.value).toBe("5000");
  });

  // The scale has to scale this amount: it must follow the amount, with only
  // whitespace between.
  it.each([
    ["Población: 5 distritos y 3 millones de turistas.", "millones"],
    ["Población: 5 millones.", "Población"],
  ])(
    "does not take a scale that does not follow the amount: %j, %j",
    (quote, scale) => {
      const result = scaled(quote, scale, 1_000_000);
      const [o] = result.observations;
      expect(o.verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_unsupported",
      });
      expect(o.parsed).toBeNull();
      expect(result.issues).toEqual([
        expect.objectContaining({
          detail: expect.objectContaining({ check: "scale_not_in_quote" }),
        }),
      ]);
    },
  );

  it.each([
    ["an empty scale", "", "ev_1"],
    ["a value that cites no evidence", "millones", "missing"],
  ])("finds no support for %s", (_, scale, evidenceId) => {
    const result = run(
      {
        observations: [
          {
            ...observation("population", "5", evidenceId),
            printed: { value: "5", unit: null, year: null, scale },
            interpretation: {
              ...withoutScopeAndUnit(AFFIRMED_AMOUNT),
              multiplier: 1_000_000,
            },
          },
        ],
        evidence: [textEvidence("ev_1", "Población: 5 millones.")],
        pagesReviewed: [{ fieldId: "population", pages: [1] }],
      },
      onPage("Población: 5 millones."),
    );
    expect(result.observations[0].parsed).toBeNull();
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: "interpretation_unsupported",
        detail: expect.objectContaining({ check: "scale_not_in_quote" }),
      }),
    );
  });

  it("does not take a scale cut out of a longer word: mil in milhões", () => {
    const [o] = scaled("População: 5 milhões.", "mil", 1000).observations;
    expect(o.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_unsupported",
    });
    expect(o.parsed).toBeNull();
  });

  it.each([
    [
      "a scale without a multiplier",
      "millones",
      null,
      "scale_without_multiplier",
    ],
    [
      "a multiplier without a scale",
      null,
      1_000_000,
      "multiplier_without_scale",
    ],
  ] as const)(
    "leaves %s inconclusive for a second reading",
    (_, scale, multiplier, check) => {
      const result = scaled("Población: 5 millones.", scale, multiplier);
      const [o] = result.observations;
      expect(o.verification.fields.value).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(o.parsed).toBeNull();
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: "interpretation_flagged",
          kind: "processing",
          detail: expect.objectContaining({ check }),
        }),
      ]);
    },
  );

  it.each([1, 1_500_000, 0.001, -1000, 1e15, "1000000"])(
    "rejects the multiplier %j as invalid model output",
    (multiplier) => {
      expect(() =>
        scaled("Población: 5 millones.", "millones", multiplier as number),
      ).toThrow(expect.objectContaining({ code: "invalid_model_output" }));
    },
  );

  it("accepts a scale the model leaves out until the second reading (PR 3): 5 millones verifies 5", () => {
    // Accepted until PR 3: code reads no scale word, so a scale the model
    // leaves out is for the second, independent reading to catch.
    const [o] = scaled("Población: 5 millones.", null, null).observations;
    expect(o.verification.status).toBe("verified");
    expect(o.parsed?.value).toBe("5");
  });
});

describe("two-field adapter, digits glued to a label", () => {
  // "CO2" is a gas formula and "I.1" a GPC reference to a GHGI reader, but the
  // digits glued to the letters may also start a space-grouped number
  // ("2 125,000", "1 125,000"). Code does not decide which, for any adapter.
  const valueIn = (
    fields: typeof twoFieldAdapter.fields,
    fieldId: string,
    quote: string,
  ) =>
    verifyObservations(
      {
        observations: [
          {
            fieldId,
            valueKind: "value",
            printed: { value: "125,000" },
            claimEvidence: { value: "ev_1" },
            componentOf: null,
            group: null,
            interpretation: withoutScopeAndUnit(AFFIRMED_AMOUNT),
          },
        ],
        evidence: [textEvidence("ev_1", quote)],
        pagesReviewed: [],
      },
      onPage(quote).pages,
      defaultTextMatch,
      fields,
    )[0].fields.value;

  it.each([
    ["Sensor CO2 125,000 readings"],
    ["District I.1 125,000 residents"],
  ])(
    "leaves the amount in %j inconclusive for the population field",
    (quote) => {
      expect(valueIn(twoFieldAdapter.fields, "population", quote)).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );

  it.each([
    ["Sensor CO2 125,000 readings"],
    ["District I.1 125,000 residents"],
  ])("leaves the amount in %j inconclusive for the GHGI field", (quote) => {
    expect(valueIn(ghgiAdapter.fields, "ghgi.emissions_cell", quote)).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
});

describe("two-field adapter, no scope claim", () => {
  it("loads a prompt that says nothing about scopes", () => {
    const { text } = loadAdapterPrompt(twoFieldAdapter);
    expect(text).not.toMatch(/scope/i);
  });

  it("keeps the scope reading in the GHGI prompt", () => {
    const { text } = loadAdapterPrompt(ghgiAdapter);
    expect(text).toContain("`interpretation.scope`");
  });
});
