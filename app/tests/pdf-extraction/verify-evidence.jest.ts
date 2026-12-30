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
  ocrArtifacts,
  type PageText,
} from "@/backend/pdf-extraction/page-text";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
  summarize,
} from "@/backend/pdf-extraction/pipeline";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  numberReading,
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
  /** The model's number reading; defaults to the printed digits, with a decimal point. */
  number?: string | null;
  /** The model's unit reading; defaults to the one the printed unit names. */
  unitReading?: Interpretation["unit"];
}

/** Verifies against the pages as replay does: the model got every page's OCR text. */
const verify = (
  output: CandidateOutput,
  pages: Map<number, PageText>,
  adapter: ExtractionAdapter = ghgiAdapter,
) =>
  verifyObservations(
    output,
    pages,
    defaultTextMatch,
    adapter,
    ocrArtifacts(pages.values(), "test"),
  );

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
      number:
        input.number === undefined
          ? numberReading(printed.value)
          : input.number,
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
  it("verifies 1,200 with the unit and the scope that its quote prints", () => {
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
    expect(v.fields.scope).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.year).toBeUndefined();
    expect(v.status).toBe("verified");
    expect(v.issues).toEqual([]);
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
      issue: "interpretation_flagged",
    });
  });

  it("verifies the amount next to a Portuguese scope, and the scope", () => {
    const quote = "Escopo 1: 1.200 tCO2e";
    const [v] = verify(
      obs({ value: "1.200", quote, scope: "Escopo 1" }),
      pageMap({ page: 1, text: quote, tables: [] }),
    );
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_text",
    });
    expect(v.fields.scope).toEqual({ status: "verified", method: "in_quote" });
    expect(v.status).toBe("verified");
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
    expect(v.fields.scope).toEqual({ status: "verified", method: "in_quote" });
  });

  it("records quote_not_on_page for a quote that is not on its page", () => {
    const [v] = verify(
      obs({ quote: "Commercial buildings: 1,200 tCO2e in Scope 1" }),
      prose,
    );
    expect(v.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
  });

  // The model was given no text of such a page, so code cannot tell what it
  // read: the value is not checked against anything.
  it.each([0, -3, 5])(
    "leaves a value that cites page %i of a one-page document inconclusive, with source_artifact_unavailable",
    (page) => {
      const [v] = verify(obs({ page }), prose);
      expect(v.fields.value).toEqual({
        status: "inconclusive",
        issue: "source_artifact_unavailable",
      });
      expect(v.status).toBe("inconclusive");
    },
  );

  it.each(["value", "notation"] as const)(
    "records quote_not_on_page for a %s with an empty quote",
    (valueKind) => {
      const value = valueKind === "notation" ? "NE" : "1,200";
      const [v] = verify(obs({ value, valueKind, quote: " " }), prose);
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    },
  );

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

  it("verifies the amount, the unit and the label of a 9-character quote", () => {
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
      status: "verified",
      method: "in_quote",
    });
  });

  // Whether the label or the reference belongs to the amount is the model's
  // reading.
  it.each([
    ["Bus: 42 t", "42", { rowLabel: "Bus" }],
    ["Scope 1 Bus and Train: 17 t", "17", { rowLabel: "Train" }],
    ["Scope 1 Non-Residential: 40 t", "40", { rowLabel: "Residential" }],
    ["I.1.1 Residential Scope 1: 40 t", "40", { reference: "I.1.1" }],
  ])(
    "verifies the label or reference that %j prints",
    (quote, value, claim) => {
      const [v] = verify(
        obs({ value, unit: "t", scope: null, ...claim, quote }),
        pageMap({ page: 1, text: quote, tables: [] }),
      );
      for (const field of Object.keys(claim))
        expect(v.fields[field]).toEqual({
          status: "verified",
          method: "in_quote",
        });
      expect(v.status).toBe("verified");
    },
  );

  it("leaves a label inconclusive when its quote prints only the number", () => {
    const pages = pageMap({
      page: 1,
      text: "Fleet emissions\nBus: 42 t",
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

// A unit or scale is confirmed by a whole token of its citation. Here the unit
// cites the value's quote or cell.
describe("a unit or scale in the citation", () => {
  const inProse = (quote: string, input: ObsInput) =>
    verify(
      obs({ scope: null, quote, ...input }),
      pageMap({ page: 1, text: quote, tables: [] }),
    )[0];
  const inCell = (cell: string, columnHeader: string) =>
    verify(
      obs({
        scope: null,
        kind: "table",
        quote: cell,
        locator: { rowLabel: "Residential", columnHeader },
      }),
      pageMap({
        page: 1,
        text: "...",
        tables: [
          {
            id: "t1",
            headers: ["Sector", columnHeader],
            rows: [["Residential", cell]],
          },
        ],
      }),
    )[0].fields.unit;
  const NOT_CONFIRMED = {
    status: "inconclusive",
    issue: "visual_review_required",
  };

  it.each([
    ["Bus was 5 tonnes", "t"],
    ["Bus was 5 tCO2e", "tCO2"],
    // The superscript is a digit, so it is glued to the letter before it.
    ["The park has 5 m²", "m"],
  ])("does not confirm the unit of %j as %j", (quote, unit) => {
    const v = inProse(quote, { value: "5", unit });
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual(NOT_CONFIRMED);
  });

  it.each([
    ["1,200 tCO2e", "Scope 1", { status: "verified", method: "exact_cell" }],
    [
      "1,200",
      "Scope 1 (tCO2e)",
      { status: "verified", method: "column_header" },
    ],
    [
      "1,200 (a)",
      "Scope 1 (tCO2e)",
      { status: "verified", method: "column_header" },
    ],
    ["1,200 kg", "Scope 1", NOT_CONFIRMED],
  ])("checks the unit tCO2e of the cell %j under %j", (cell, header, unit) => {
    expect(inCell(cell, header)).toEqual(unit);
  });

  it.each([
    ["Población: 5 milhões", "5", "mil", false],
    ["Population (x1000): 5", "5", "000", false],
    ["The city has 12k residents", "12", "k", true],
    ["Population (millions): 5", "5", "millions", true],
  ])("checks the scale of %j, %s, as %j", (quote, value, scale, confirmed) => {
    const v = inProse(quote, {
      value,
      scale,
      unit: null,
      interpretation: { ...AFFIRMED_AMOUNT, multiplier: 1000 },
    });
    expect(v.fields.value?.status).toBe(
      confirmed ? "verified" : "inconclusive",
    );
    expect(v.issues.map((i) => i.detail?.check)).toEqual(
      confirmed ? [] : ["scale_not_in_quote"],
    );
  });
});

describe("verifyObservations, prose context", () => {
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
      issue: "quote_not_on_page",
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

  it("verifies a negative that is the whole cell", () => {
    expect(valueInCell("-1,200", "-1,200")).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  it("verifies a value that is the whole cell without its marks", () => {
    expect(valueInCell("1,**200**", "1,200")).toEqual({
      status: "verified",
      method: "exact_cell",
    });
  });

  it("fails a value whose quote is not where its locator says", () => {
    for (const locator of [
      { rowLabel: "Residential", columnHeader: null },
      { rowLabel: "Industrial", columnHeader: "Scope 1 (tCO2e)" },
    ]) {
      const [v] = verify(cellObs({ locator }), pages);
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    }
  });

  it("fails a value that its located cell prints but its quote does not name", () => {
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
      status: "failed",
      issue: "quote_not_on_page",
    });
  });

  describe("when the locator names two cells", () => {
    const header = "Scope 1 (tCO2e)";
    const twoCells = (second: string) => [
      {
        id: "p1_t1",
        headers: ["Sector", header, header],
        rows: [["Commercial", "1,200", second]],
      },
    ];
    const twoRows = (second: string) => [
      {
        id: "p1_t1",
        headers: ["Sector", header],
        rows: [
          ["Commercial", "1,200"],
          ["Commercial", second],
        ],
      },
    ];
    const twoTables = (second: string) =>
      ["1,200", second].map((cell, i) => ({
        id: "p1_t" + (i + 1),
        headers: ["Sector", header],
        rows: [["Commercial", cell]],
      }));
    const value = (tables: ParsedTable[]) =>
      verify(
        cellObs({ locator: { rowLabel: "Commercial", columnHeader: header } }),
        pageMap({ page: 1, text: "...", tables }),
      )[0].fields.value;

    it.each([
      ["two columns", twoCells],
      ["two rows", twoRows],
      ["two tables", twoTables],
    ])("the quote picks one of %s, unless both print it", (_name, tables) => {
      expect(value(tables("1,300"))).toEqual({
        status: "verified",
        method: "exact_cell",
      });
      expect(value(tables("1,200"))).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    });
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

  it("fails a table value when the page has no parsed table", () => {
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
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(v.fields.scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(v.status).toBe("failed");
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
      status: "failed",
      issue: "quote_not_on_page",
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

  // The value verifies whatever symbols its cell prints. Its scope cites that
  // cell, so the header of another column does not count.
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

describe("verifyObservations, a number in brackets or in a scope label", () => {
  const value = (text: string, claim: string, scope: string | null = null) =>
    verify(
      obs({ value: claim, scope, unit: null, quote: text }),
      pageMap({ page: 1, text, tables: [] }),
    )[0].fields.value;

  // Whether that digit is the amount is the model's reading.
  it("verifies a value that is the digit of the printed scope", () => {
    expect(
      value("Scope 1 emissions total: 1,200 tCO2e", "1", "Scope 1"),
    ).toEqual({ status: "verified", method: "exact_text" });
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

  it("verifies the scope only under a reading the adapter accepts", () => {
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
});

describe("verifyObservations, unit and rate of a value (R22)", () => {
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
  ])("verifies a unit printed in the value's quote: %j", (text, value) => {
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

  it.each([["1,200 (tCO2e)"], ["1,200 tCO2e/cap"]])(
    "verifies tCO2e in the cell %j that prints it, whatever stands next to it",
    (cell) => {
      expect(inTable("Scope 1 (tCO2e)", cell, {})).toEqual({
        status: "verified",
        method: "exact_cell",
      });
    },
  );

  // Whatever else the cell prints: the model reads the table, code checks that
  // the header of the value's column prints the unit.
  const COLUMN_HEADER = { status: "verified", method: "column_header" };
  it.each([["1,200 kg"], ["1,200 *a*"]])(
    "verifies tCO2e for the cell %j under a tCO2e header",
    (cell) => {
      expect(inTable("Scope 1 (tCO2e)", cell, {})).toEqual(COLUMN_HEADER);
    },
  );

  const EXACT_CELL = { status: "verified", method: "exact_cell" };
  it.each([
    ["1.2 thousand", "1.2", "thousand", 1000, COLUMN_HEADER],
    ["1,200 kg", "1,200", "kg", 1000, COLUMN_HEADER],
    ["1.2 million tCO2e", "1.2", "million", 1_000_000, EXACT_CELL],
    ["+1,200", "1,200", null, null, COLUMN_HEADER],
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

  it("verifies a unit the cell prints too when its claim cites only the header", () => {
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
    ).toEqual(COLUMN_HEADER);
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

describe("the shape of a year claim", () => {
  // Code reads no shape: whether the text is a year is the model's reading.
  it.each([["FY2022"], ["2022/23"], ["Scope 1"]])(
    "verifies the year claim %j that its quote prints",
    (year) => {
      const text = `Scope 1 emissions were 1.25 tCO2e in ${year}.`;
      const [v] = verify(
        obs({ value: "1.25", year, quote: text }),
        pageMap({ page: 1, text, tables: [] }),
      );
      expect(v.fields.year).toEqual({
        status: "verified",
        method: "in_quote",
      });
    },
  );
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

  // Accepted: code only checks that the citation prints the unit.
  it("verifies a unit the page continues past the quote end", () => {
    const v = check(
      "Residential Scope 1 1,200 tCO2e in total",
      "Residential Scope 1 1,200 tCO2",
      "1,200",
      "tCO2",
    );
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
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
    expect(v.fields.scope).toEqual({ status: "verified", method: "in_quote" });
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

  it.each<[string, string | null]>([
    ["Residential buildings 2022: NE", null],
    ["Scope 1: NE", "Scope 1"],
  ])("verifies the notation of %j next to a number", (text, scope) => {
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
    ).toEqual({ status: "verified", method: "in_quote" });
  });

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

  it("verifies a notation printed twice in its quote", () => {
    const quote = "Residential: NE; Commercial: NE";
    const [v] = verify(notation("NE", quote), onPage(quote));
    expect(v.fields.value).toEqual({ status: "verified", method: "in_quote" });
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

  // A notation replaces an amount, so a unit printed with it describes none.
  it("gives a unit claimed with a notation not_applicable, with no issue", () => {
    const quote = "Residential buildings: NE tCO2e";
    const [v] = verify(notation("NE", quote, { unit: "tCO2e" }), onPage(quote));
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.unit).toEqual({ status: "not_applicable" });
    expect(v.status).toBe("verified");
    expect(v.issues).toEqual([]);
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
      ["", "Industrial", "NE"],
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
                  ["Industrial", "NE"],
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

    it("verifies the notation with half a locator when one cell prints it", () => {
      const [v] = verify(
        cell({ rowLabel: "Residential", columnHeader: null }),
        pages,
      );
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_cell",
      });
    });

    it("fails a notation whose quote is not the located cell", () => {
      const [v] = verify(
        cell({ rowLabel: "Commercial", columnHeader: header }),
        pages,
      );
      expect(v.fields.value).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
    });
  });
});

describe("a row label in the label cell of its row", () => {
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
    ["On-Road Transportation", "3400.2", null],
    ["Transportation", "5000.5", "Transportation"],
    ["I.1 Residential buildings", "1200.5", "I.1 Residential buildings"],
    // A part of the cell: what it stands for is the model's reading.
    ["Residential buildings", "1200.5", "I.1 Residential buildings"],
    ["Residential", "850.2", "1. Residential"],
    ["Total", "9999.9", "2022 Total"],
    // Accepted: the page gives Transportation as 5000.5, not 3400.2.
    ["Transportation", "3400.2", "On-Road Transportation"],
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

  it("leaves a label that only another row prints inconclusive", () => {
    const v = labelled("410.8", "Transportation", "2. Waste");
    expect(v.fields.value?.status).toBe("verified");
    expect(v.fields.rowLabel).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
  });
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
    ["Scope 1 emissions were 1200.5tCO2e."],
    ["Scope 1 emissions of CO2 and CH4 were 1200.5 tCO2e."],
  ])("verifies the unit and the scope in %j", (text) => {
    const v = context(text);
    expect(v.fields.unit).toEqual({ status: "verified", method: "in_quote" });
    expect(v.fields.scope).toEqual({ status: "verified", method: "in_quote" });
    expect(v.status).toBe("verified");
  });
});

describe("the scope and the year of an amount in running text", () => {
  // The quote is the whole page, or a part of a sentence, a line or a list.
  it.each<[string, string, string, string | null, string | null]>([
    [
      "In 2022, total emissions were 900 tCO2e.",
      "In 2022, total emissions were 900 tCO2e.",
      "900",
      null,
      "2022",
    ],
    [
      "Scope 1, the largest source, emitted 900 tCO2e.",
      "Scope 1, the largest source, emitted 900 tCO2e.",
      "900",
      "Scope 1",
      null,
    ],
    [
      "In 2022, Scope 1 emissions were 900 tCO2e in total.",
      "In 2022, Scope 1 emissions were 900 tCO2e",
      "900",
      "Scope 1",
      "2022",
    ],
    [
      "Scope 1 emissions were 900 tCO2e and Scope 2 emissions were 500 tCO2e.",
      "Scope 1 emissions were 900 tCO2e",
      "900",
      "Scope 1",
      null,
    ],
    [
      "Emissions were 900 tCO2e in 2021 and 950 tCO2e in 2022.",
      "950 tCO2e in 2022",
      "950",
      null,
      "2022",
    ],
    [
      "Scope 1: 1200.5 tCO2e\nScope 2: 800.2 tCO2e",
      "Scope 2: 800.2 tCO2e",
      "800.2",
      "Scope 2",
      null,
    ],
  ])(
    "verifies them on the page %j quoted as %j",
    (text, quote, value, scope, year) => {
      const [v] = verify(
        obs({ value, scope, year, quote }),
        pageMap({ page: 1, text, tables: [] }),
      );
      const verified = { status: "verified", method: "in_quote" };
      expect(v.fields).toEqual({
        value: { status: "verified", method: "exact_text" },
        unit: verified,
        ...(scope !== null && { scope: verified }),
        ...(year !== null && { year: verified }),
      });
      expect(v.status).toBe("verified");
    },
  );
});

describe("a reference in the label cell of its row", () => {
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
    ["I.1.1", "**I.1.1**"],
    ["I.4.1/2/3", "I.4.1/2/3"],
    // The label cell prints more than the reference. Whether it is the row's own
    // reference is the model's reading.
    ["I.1.1", "I.1.1: Residential buildings"],
    ["I.1.1", "Residential buildings (I.1.1)"],
    ["I.1.1", "Excluding I.1.1 Residential"],
    ["I.1.2", "I.1.1 and I.1.2 buildings"],
    ["I.1.1", "I.1.1\u2013I.1.3 Stationary"],
    ["I.1", "I.1.1 Residential buildings"],
  ])("verifies the reference %j for the row %j", (reference, label) => {
    const v = referenced(reference, label);
    expect(v.fields.reference).toEqual({
      status: "verified",
      method: "row_label",
    });
    expect(v.status).toBe("verified");
  });

  it.each([
    ["I.1.1", "I.1.12 Residential buildings"],
    ["I.1.1", "II.1.1 On-road transportation"],
  ])(
    "leaves the reference %j inconclusive for the row %j, which prints a longer one",
    (reference, label) => {
      const v = referenced(reference, label);
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.reference).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
    },
  );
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

  it("verifies I.4.1 on the row I.4.1/2/3", () => {
    const v = energyIndustries("I.4.1");
    expect(v.fields.value).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(v.fields.reference).toEqual({
      status: "verified",
      method: "row_label",
    });
    expect(v.status).toBe("verified");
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
    ["Scope 1 \u2014 1 200 tCO2e", "1 200", "Scope 1", "tCO2e"],
    ["Scope 1 \u2014 4 200 tCO2e", "4 200", "Scope 1", "tCO2e"],
    ["Scope 1 - 2 900 tCO2e", "2 900", "Scope 1", "tCO2e"],
    ["Scope 1 / 2 900 tCO2e", "2 900", "Scope 1", "tCO2e"],
    ["Scope 1 -2 900 tCO2e", "-2 900", "Scope 1", "tCO2e"],
  ])(
    "verifies the amount, unit and scope of %j claimed as %s",
    (text, value, scope, unit) => {
      const v = line(text, value, scope, unit);
      expect(v.fields.value).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(v.fields.unit).toEqual(VERIFIED);
      expect(v.fields.scope).toEqual(VERIFIED);
      expect(v.status).toBe("verified");
    },
  );

  it.each([
    // The model reads the whole printed label as combined, in any language.
    ["Scope 1 and 2 emissions were 900 tCO2e", "Scope 1 and 2"],
    ["Escopo 1 e 2: 900 tCO2e", "Escopo 1 e 2"],
    ["Alcance 1 y 2: 900 tCO2e", "Alcance 1 y 2"],
    ["Scope 1-2 900 tCO2e", "Scope 1-2"],
    ["Scope 1/2 900 tCO2e", "Scope 1/2"],
    ["Scope 1\u20133 900 tCO2e", "Scope 1\u20133"],
    ["Scope 1-Scope 2 900 tCO2e", "Scope 1-Scope 2"],
    ["Escopos 1+2 900 tCO2e", "Escopos 1+2"],
  ])(
    "leaves the scope of the combined label in %j inconclusive",
    (text, scope) => {
      const v = line(text, "900", scope, "tCO2e");
      expect(v.fields.value?.status).toBe("verified");
      expect(v.fields.scope).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
    },
  );

  // Accepted: the quote prints it, and a careful model reads the label as combined.
  it.each([
    ["Scope 1 and 2 emissions were 900 tCO2e", "Scope 1"],
    ["Scopes 1, 2 and 3 emissions were 900 tCO2e", "Scopes 1"],
    ["Scope 1\u20133 emissions were 900 tCO2e", "Scope 1"],
  ])(
    "verifies one scope claimed from the combined label in %j",
    (text, scope) => {
      expect(line(text, "900", scope).fields.scope).toEqual(VERIFIED);
    },
  );
});

describe("a negative printed with any dash character", () => {
  const SIGNS = [
    "\u2010",
    "\u2011",
    "\u2012",
    "\u2013",
    "\u2014",
    "\u2015",
    "-",
    "\u2212",
  ];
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
      "a dash after a digit as a hyphen",
      "-850",
      "Scope 1\u2013850 tCO2e",
      "Scope 1-850 tCO2e",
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
      { status: "verified", method: "normalized_text" },
    ],
    [
      "an amount quoted with another apostrophe",
      AMOUNT_ROW,
      obs({ quote: "Seattle's buildings | 1,200" }),
      NOT_ON_PAGE,
    ],
    [
      "an amount that the quoted row does not print",
      AMOUNT_ROW,
      obs({ value: "1,800", quote: "Seattle\u2019s buildings | 1,200" }),
      { status: "failed", issue: "number_not_in_quote" },
    ],
    [
      "a notation quoted as in the table",
      NOTATION_ROW,
      notation("NE", "Seattle\u2019s waste  | NE"),
      { status: "verified", method: "in_quote" },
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
    [
      "is invented, for one with a digit",
      "850",
      "invented 850",
      "Lagos waste sector: 850",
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
  const IN_QUOTE = { status: "verified", method: "in_quote" };

  it.each<[string, ObsInput]>([
    ["Scope 1 emissions were 1,200 tCO2e.", {}],
    ["Total Scope 1 emissions for the City of St. Louis were 1,200 tCO2e.", {}],
    [
      "Em 2022, as emissões de Escopo 1 foram de 1.200 tCO2e.",
      { value: "1.200", scope: "Escopo 1", scopeReading: "1" },
    ],
  ])("verifies the scope of %j", (text, input) => {
    expect(fields(text, input).scope).toEqual(IN_QUOTE);
  });

  it.each([
    ["In 2022, Scope 1 emissions were 1,200 tCO2e.", "2022"],
    ["Scope 1 emissions were 1,200 tCO2e in FY2022.", "FY2022"],
  ])("verifies the year of %j", (text, year) => {
    expect(fields(text, { year }).year).toEqual(IN_QUOTE);
  });

  it.each([
    "Scope 1 emissions were 1,200 tCO2e.",
    "In 2022, Scope 1 emissions were 1,200 tCO2e, up from 1,100 tCO2e in 2021.",
    "Scope 1 emissions fell 12% to 1,200 tCO2e in 2022.",
    "Total Scope 1 emissions (tCO2e): 1,200",
  ])("verifies the unit the quote prints in %j", (text) => {
    expect(fields(text).unit).toEqual(IN_QUOTE);
  });

  it("leaves the unit of a quote that prints it only inside a longer word inconclusive", () => {
    expect(fields("Scope 1 emissions were 1,200 tCO2eq.").unit).toEqual(UNSURE);
  });

  it("verifies a unit whose claim cites another quote of the page", () => {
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
    ).toEqual({ status: "verified", method: "in_quote" });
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
      ROW_LABEL,
    ],
    [
      "a scope printed only in the header of another column",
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

/** The checked result of the output, with its issues, flags and stored amounts. */
const checked = (output: CandidateOutput, markdown: string[]) => {
  const pageText = buildPageText(
    markdown.map((text, i) => ({ page: i + 1, markdown: text })),
    { documentPages: markdown.length, producer: "test" },
  );
  const parsed = parseCandidates(ghgiAdapter, output);
  const verification = verify(parsed.output, pageText.pages);
  const result = buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter: ghgiAdapter,
    parsed,
    verification,
    conversion: convertObservations(parsed, verification, ghgiAdapter),
    pageText,
    sourceArtifacts: pageText.sourceArtifacts,
    lineage: { rawOutputRef: "", verificationRef: "", conversionRef: "" },
  });
  return {
    // The check against the OCR text each claim was read from.
    fields: result.observations.map((o) =>
      Object.fromEntries(
        Object.entries(o.verification.fields).map(([claim, outcome]) => [
          claim,
          outcome?.sourceArtifact,
        ]),
      ),
    ),
    status: result.observations.map((o) => o.verification.status),
    stored: result.observations.map((o) => o.normalized?.value ?? null),
    issues: result.issues,
    processingRequired: summarize(result).processingRequired,
  };
};

/** The evidence item that a claim other than the value cites. */
const citation = (
  quote: string,
  kind: Evidence["kind"],
  locator: Evidence["locator"] = null,
  page = 1,
): Evidence => ({
  id: "ev_2",
  page,
  printedPageLabel: null,
  kind,
  quote,
  locator,
});

describe("a claim follows its citation", () => {
  const UNSURE = { status: "inconclusive", issue: "visual_review_required" };
  const verified = (method: string) => ({ status: "verified", method });
  const SENTENCE = "In 2022, Scope 1 emissions were 1,200 tCO2e.";
  const TABLE = [
    "Table 3: Emissions by sector (tCO2e)",
    "",
    "| 2022 | Emissions | Scope 1 (tCO2e) |",
    "| --- | --- | --- |",
    "| Scope 1 total | 1,200 | 900 |",
    "| I.1.1 Residential buildings | 500 | 300 |",
  ].join("\n");
  const inCell = (rowLabel: string, columnHeader: string, value: string) => ({
    value,
    quote: value,
    kind: "table" as const,
    locator: { rowLabel, columnHeader },
    unit: null,
    scope: null,
  });
  /** The outcome of the claims, each citing the given item unless it is null. */
  const outcomes = (
    pages: string[],
    value: ObsInput,
    claims: Partial<Record<string, string>>,
    cited: Evidence | null,
  ) =>
    checked(
      obs({
        ...value,
        ...claims,
        ...(cited && {
          claimEvidence: {
            value: "ev_1",
            ...Object.fromEntries(Object.keys(claims).map((c) => [c, "ev_2"])),
          },
          extraEvidence: [cited],
        }),
      }),
      pages,
    );

  it.each([
    ["Scope 1", verified("in_quote")],
    ["Scope 12", UNSURE],
  ])("checks the scope %j and the year of one sentence", (scope, outcome) => {
    const { fields } = outcomes(
      [SENTENCE],
      { quote: SENTENCE, scopeReading: "1" },
      { scope, year: "2022" },
      null,
    );
    expect(fields[0].scope).toEqual(outcome);
    expect(fields[0].year).toEqual(verified("in_quote"));
  });

  it("does not take Scope 1 from Scope 12", () => {
    const text = "Scope 12 emissions were 1,200 tCO2e.";
    const { fields } = outcomes([text], { quote: text }, {}, null);
    expect(fields[0].scope).toEqual(UNSURE);
  });

  it("verifies a year cited from a heading of another page", () => {
    const { fields } = outcomes(
      ["Inventory Year 2022", "Contents", "Emissions were 1,200 tCO2e."],
      { quote: "Emissions were 1,200 tCO2e.", page: 3, scope: null },
      { year: "2022" },
      citation("Inventory Year 2022", "text"),
    );
    expect(fields[0].year).toEqual(verified("in_quote"));
  });

  it.each([
    ["is not on its page", "Scope 1 emissions", 1, UNSURE],
    ["is on another page than the cited one", "Scope 1 total", 2, UNSURE],
    // The model was given no text of page 9.
    [
      "cites a page the document does not have",
      "Scope 1 total",
      9,
      { status: "inconclusive", issue: "source_artifact_unavailable" },
    ],
    ["is empty", "", 1, UNSURE],
  ])(
    "leaves a scope whose quote %s inconclusive",
    (_case, quote, page, outcome) => {
      const { fields } = outcomes(
        ["Scope 1 total\nEmissions were 1,200 tCO2e.", "Annex"],
        { quote: "Emissions were 1,200 tCO2e." },
        { scope: "Scope 1" },
        citation(quote, "text", null, page),
      );
      expect(fields[0].scope).toEqual(outcome);
    },
  );

  const SCOPE_1_TOTAL = inCell("Scope 1 total", "Emissions", "1,200");
  const RESIDENTIAL = inCell("I.1.1 Residential buildings", "Emissions", "500");
  it.each<[string, ObsInput, Record<string, string>, Evidence, string]>([
    [
      "a scope in a row label",
      SCOPE_1_TOTAL,
      { scope: "Scope 1" },
      citation("Scope 1 total", "table", {
        rowLabel: "Scope 1 total",
        columnHeader: null,
      }),
      "row_label",
    ],
    [
      "a reference in a row label",
      RESIDENTIAL,
      { reference: "I.1.1" },
      citation("I.1.1 Residential buildings", "table"),
      "row_label",
    ],
    [
      "a year in the header of the row labels",
      RESIDENTIAL,
      { year: "2022" },
      citation("2022", "table", { rowLabel: null, columnHeader: "2022" }),
      "column_header",
    ],
  ])("verifies %s", (_case, value, claims, cited, method) => {
    const { fields } = outcomes([TABLE], value, claims, cited);
    for (const claim of Object.keys(claims))
      expect(fields[0][claim]).toEqual(verified(method));
  });

  // The value's own evidence item: its row and its column locate the label and
  // the header. Half a locator is enough when one cell has the quote.
  it.each<[string, Evidence["locator"]]>([
    [
      "a full locator",
      {
        rowLabel: "I.1.1 Residential buildings",
        columnHeader: "Scope 1 (tCO2e)",
      },
    ],
    [
      "a row only",
      { rowLabel: "I.1.1 Residential buildings", columnHeader: null },
    ],
    ["a column only", { rowLabel: null, columnHeader: "Scope 1 (tCO2e)" }],
    ["no locator", null],
  ])(
    "verifies the claims that cite the value's cell with %s",
    (_case, locator) => {
      const { fields, stored } = outcomes(
        [TABLE],
        { ...inCell("", "", "300"), locator },
        { unit: "tCO2e", scope: "Scope 1", rowLabel: "Residential buildings" },
        null,
      );
      expect(fields[0]).toEqual({
        value: verified("exact_cell"),
        unit: verified("column_header"),
        scope: verified("column_header"),
        rowLabel: verified("row_label"),
      });
      expect(stored).toEqual(["300"]);
    },
  );

  it.each([
    ["a header", "Scope 1 (tCO2e)", null, "Emissions"],
    ["a row label", "Scope 1 total", "I.1.1 Residential buildings", null],
    ["a cell's row", "900", "I.1.1 Residential buildings", null],
    ["a cell's column", "900", null, "Emissions"],
  ])(
    "leaves a scope inconclusive when the locator disagrees with %s",
    (_case, quote, rowLabel, columnHeader) => {
      const { fields } = outcomes(
        [TABLE],
        RESIDENTIAL,
        { scope: "Scope 1" },
        citation(quote, "table", { rowLabel, columnHeader }),
      );
      expect(fields[0].scope).toEqual(UNSURE);
    },
  );

  it("does not take an empty quote for an empty cell of the table", () => {
    const { fields } = outcomes(
      ["| Sector | Scope 1 | Note |\n| --- | --- | --- |\n| Bus | 1,200 | |"],
      inCell("Bus", "Scope 1", "1,200"),
      { rowLabel: "Bus" },
      citation("", "table"),
    );
    expect(fields[0].value).toEqual(verified("exact_cell"));
    expect(fields[0].rowLabel).toEqual(UNSURE);
  });

  it("verifies a unit cited from the table's caption and stores the amount", () => {
    const { fields, stored } = outcomes(
      [TABLE],
      RESIDENTIAL,
      { unit: "tCO2e" },
      citation("Table 3: Emissions by sector (tCO2e)", "text"),
    );
    expect(fields[0].unit).toEqual(verified("in_quote"));
    expect(stored).toEqual(["500"]);
  });

  it("verifies a unit that only its own quote prints and stores the amount", () => {
    const { fields, stored } = outcomes(
      ["Scope 1 emissions were 1.25 tCO2e in 2022."],
      { value: "1.25", quote: "Scope 1 emissions were 1.25" },
      { unit: "tCO2e" },
      citation("1.25 tCO2e", "text"),
    );
    expect(fields[0].unit).toEqual(verified("in_quote"));
    expect(stored).toEqual(["1.25"]);
  });
});

// Mirco's examples (review of PR 3527). The GHGI prompt asks for the shortest
// quote that stands on its own, so that a swapped scope shows.
describe("the quote of one amount in a sentence with two", () => {
  const TWO = "In 2022, Scope 1 was 1,200 tCO2e and Scope 2 was 800 tCO2e.";
  const FIRST = "Scope 1 was 1,200 tCO2e";
  const SECOND = "Scope 2 was 800 tCO2e";

  it("verifies each amount with its own short quote and the year with another", () => {
    for (const [value, scope, quote, stored] of [
      ["1,200", "Scope 1", FIRST, "1200"],
      ["800", "Scope 2", SECOND, "800"],
    ]) {
      const result = checked(
        obs({
          value,
          scope,
          quote,
          year: "2022",
          claimEvidence: {
            value: "ev_1",
            unit: "ev_1",
            scope: "ev_1",
            year: "ev_2",
          },
          extraEvidence: [citation("In 2022", "text")],
        }),
        [TWO],
      );
      expect(result.status).toEqual(["verified"]);
      expect(result.stored).toEqual([stored]);
    }
  });

  it("fails 800 as Scope 1 when it cites the passage of Scope 1", () => {
    const { fields, stored, processingRequired } = checked(
      obs({ value: "800", scope: "Scope 1", quote: FIRST }),
      [TWO],
    );
    expect(fields[0].value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(stored).toEqual([null]);
    expect(processingRequired).toBe(true);
  });

  it("leaves Scope 1 open when 800 cites the passage of Scope 2", () => {
    const { fields, stored, processingRequired } = checked(
      obs({ value: "800", scope: "Scope 1", quote: SECOND }),
      [TWO],
    );
    expect(fields[0].scope).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(stored).toEqual(["800"]);
    expect(processingRequired).toBe(true);
  });
});

// Accepted until an evaluation on real reports measures such an error (spec of
// CC-1413, part 3): code does not judge whether the model tied a claim to the
// right value. Wrongly paired parts are in crva-like-adapter.jest.ts.
describe("accepted results of the claim rule", () => {
  it("two scopes the model swapped, with no issue left for a second reading", () => {
    const text =
      "Scope 1 emissions were 1,200 tCO2e and Scope 2 emissions were 800 tCO2e.";
    const output = obs({ quote: text, value: "1,200", scope: "Scope 2" });
    output.observations.push(observation({ value: "800", scope: "Scope 1" }));
    const { status, stored, issues, processingRequired } = checked(output, [
      text,
    ]);
    expect(status).toEqual(["verified", "verified"]);
    expect(stored).toEqual(["1200", "800"]);
    expect(issues).toEqual([]);
    expect(processingRequired).toBe(false);
  });

  it("a swap in a sentence that only its last word pairs", () => {
    const text =
      "Scope 1 and Scope 2 emissions were 1,200 and 800 tCO2e, respectively.";
    const { status, stored } = checked(
      obs({ quote: text, value: "800", scope: "Scope 1" }),
      [text],
    );
    expect(status).toEqual(["verified"]);
    expect(stored).toEqual(["800"]);
  });

  it.each<[string, ObsInput, string]>([
    ["scope", { scope: "Scope 2" }, "1200"],
    ["unit", { scope: "Scope 1", unit: "kg CO2e" }, "1.2"],
  ])(
    "the %s of the next column, cited from its header",
    (claim, input, amount) => {
      const { fields, status, stored } = checked(
        obs({
          ...input,
          quote: "1,200",
          kind: "table",
          locator: { rowLabel: "Bus", columnHeader: "Scope 1 (tCO2e)" },
          claimEvidence: {
            value: "ev_1",
            unit: "ev_1",
            scope: "ev_1",
            [claim]: "ev_2",
          },
          extraEvidence: [citation("Scope 2 (kg CO2e)", "table")],
        }),
        [
          "| Source | Scope 1 (tCO2e) | Scope 2 (kg CO2e) |\n| --- | --- | --- |\n| Bus | 1,200 | 800 |",
        ],
      );
      expect(fields[0][claim]).toEqual({
        status: "verified",
        method: "column_header",
      });
      expect(status).toEqual(["verified"]);
      expect(stored).toEqual([amount]);
    },
  );

  it("a scale counted twice, in the multiplier and in the unit reading", () => {
    const columnHeader = "Emissions (thousand tonnes CO2e)";
    const { fields, stored } = checked(
      obs({
        quote: "1,200",
        kind: "table",
        locator: { rowLabel: "Bus", columnHeader },
        scope: null,
        unit: "thousand tonnes CO2e",
        unitReading: "kt_CO2e",
        scale: "thousand",
        interpretation: { ...AFFIRMED_AMOUNT, multiplier: 1000 },
      }),
      [`| Source | ${columnHeader} |\n| --- | --- |\n| Bus | 1,200 |`],
    );
    expect(fields[0].value?.status).toBe("verified");
    // The document says 1,200,000 t.
    expect(stored).toEqual(["1200000000"]);
  });

  it("a notation cut out of a longer word at the end of its quote", () => {
    const { fields, stored } = checked(
      obs({
        value: "NE",
        valueKind: "notation",
        unit: null,
        scope: null,
        quote: "Residential buildings: NE",
      }),
      ["Residential buildings: NEW"],
    );
    expect(fields[0].value).toEqual({ status: "verified", method: "in_quote" });
    expect(stored).toEqual([null]);
  });
});

describe("table citation by row and column texts", () => {
  // The shapes that real OCR gave for stacked headers, a title row and a row
  // label in the second column (Philadelphia, Seattle and Toronto reports).
  const STACKED = [
    "| Source | 2022 (MT CO2e) | | | |",
    "| --- | --- | --- | --- | --- |",
    "| | Scope 1 | Scope 2 | Scope 3 | Total |",
    "| Railways | 185,427.05 | | 46,301.99 | |",
    "| Incineration and Open Burning | | | 4,528.14 | |",
  ].join("\n");
  const TITLE_ROW = [
    "| Expanded GHG Emissions Summary Table | | | |",
    "| --- | --- | --- | --- |",
    "| Category (mt CO2e) | 2008 | 2020 | 2022 |",
    "| Commercial | 825,000 | 817,000 | 895,000 |",
    "| Heating Oil | 8,000 | 1,000 | 1,000 |",
    "| Residential | 607,000 | 530,000 | 546,000 |",
    "| Heating Oil | 109,000 | 61,000 | 48,000 |",
  ].join("\n");
  const LABEL_IN_SECOND_COLUMN = [
    "| Sector | Emission sources | 1990 GHG Emissions (tCO2e) | 2020 GHG Emissions (tCO2e) |",
    "| --- | --- | --- | --- |",
    "| Stationary energy | Residential buildings | 5,134,821 | 4,546,707 |",
    "| | Commercial buildings | 5,632,007 | 2,575,758 |",
  ].join("\n");

  const pageOf = (markdown: string) =>
    buildPageText([{ page: 1, markdown }], {
      documentPages: 1,
      producer: "test",
    }).pages;
  const cited = (
    quote: string,
    rowLabel: string | null,
    columnHeader: string | null,
    more: ObsInput = {},
  ) =>
    obs({
      value: quote,
      unit: null,
      scope: null,
      page: 1,
      kind: "table",
      quote,
      locator: { rowLabel, columnHeader },
      ...more,
    });
  const valueOf = (output: CandidateOutput, markdown: string) =>
    verify(output, pageOf(markdown))[0].fields.value;

  const VERIFIED = { status: "verified", method: "exact_cell" };
  const NOT_THERE = { status: "failed", issue: "quote_not_on_page" };
  const SEVERAL = { status: "inconclusive", issue: "visual_review_required" };

  it("verifies a cell under a header in the second row", () => {
    expect(
      valueOf(
        cited("4,528.14", "Incineration and Open Burning", "Scope 3"),
        STACKED,
      ),
    ).toEqual(VERIFIED);
  });

  it("fails when the locator names the merged upper header of another column", () => {
    expect(
      valueOf(
        cited("4,528.14", "Incineration and Open Burning", "2022 (MT CO2e)"),
        STACKED,
      ),
    ).toEqual(NOT_THERE);
  });

  it("tells one amount in two columns apart by the header", () => {
    expect(valueOf(cited("1,000", "Heating Oil", "2022"), TITLE_ROW)).toEqual(
      VERIFIED,
    );
    expect(valueOf(cited("1,000", "Heating Oil", "2020"), TITLE_ROW)).toEqual(
      VERIFIED,
    );
  });

  it("is inconclusive when the column is not given and the row prints the amount twice", () => {
    expect(valueOf(cited("1,000", "Heating Oil", null), TITLE_ROW)).toEqual(
      SEVERAL,
    );
  });

  it("tells a repeated row label apart by the quote", () => {
    expect(valueOf(cited("48,000", "Heating Oil", "2022"), TITLE_ROW)).toEqual(
      VERIFIED,
    );
  });

  it("finds the row label in the second column", () => {
    expect(
      valueOf(
        cited(
          "2,575,758",
          "Commercial buildings",
          "2020 GHG Emissions (tCO2e)",
        ),
        LABEL_IN_SECOND_COLUMN,
      ),
    ).toEqual(VERIFIED);
  });

  it("fails for a label that only another row prints", () => {
    expect(
      valueOf(
        cited(
          "2,575,758",
          "Residential buildings",
          "2020 GHG Emissions (tCO2e)",
        ),
        LABEL_IN_SECOND_COLUMN,
      ),
    ).toEqual(NOT_THERE);
  });

  it("fails for a header that the column prints only below the value", () => {
    // "8,000" is the cell under "825,000" in the 2008 column.
    expect(valueOf(cited("825,000", "Commercial", "8,000"), TITLE_ROW)).toEqual(
      NOT_THERE,
    );
  });

  it("takes an empty locator part as the first cell of the row or the top cell of the column", () => {
    // As before this rule: an empty part equals only an empty label or header.
    expect(valueOf(cited("4,528.14", "", "Scope 3"), STACKED)).toEqual(
      NOT_THERE,
    );
    expect(
      valueOf(cited("4,528.14", "Incineration and Open Burning", " "), STACKED),
    ).toEqual(VERIFIED);
    expect(
      valueOf(
        cited("2,575,758", "Commercial buildings", ""),
        LABEL_IN_SECOND_COLUMN,
      ),
    ).toEqual(NOT_THERE);
  });

  it("is inconclusive for the same cell in two tables of the page", () => {
    expect(
      valueOf(
        cited("4,528.14", "Incineration and Open Burning", "Scope 3"),
        `${STACKED}\n\nText between the tables.\n\n${STACKED}`,
      ),
    ).toEqual(SEVERAL);
  });

  it("confirms a scope in the header that the locator names", () => {
    const [v] = verify(
      cited("4,528.14", "Incineration and Open Burning", "Scope 3", {
        scope: "Scope 3",
      }),
      pageOf(STACKED),
    );
    expect(v.fields.scope).toEqual({
      status: "verified",
      method: "column_header",
    });
  });

  it("confirms a year in the header that the locator names", () => {
    const [v] = verify(
      cited("895,000", "Commercial", "2022", { year: "2022" }),
      pageOf(TITLE_ROW),
    );
    expect(v.fields.year).toEqual({
      status: "verified",
      method: "column_header",
    });
  });

  it("confirms a unit and a year in the merged upper header, cited as an item of its own", () => {
    const header = {
      id: "ev_2",
      page: 1,
      printedPageLabel: null,
      kind: "table" as const,
      quote: "2022 (MT CO2e)",
      locator: null,
    };
    const [v] = verify(
      cited("4,528.14", "Incineration and Open Burning", "Scope 3", {
        unit: "MT CO2e",
        unitReading: "t_CO2e",
        year: "2022",
        claimEvidence: { value: "ev_1", unit: "ev_2", year: "ev_2" },
        extraEvidence: [header],
      }),
      pageOf(STACKED),
    );
    expect(v.fields.unit).toEqual({
      status: "verified",
      method: "column_header",
    });
    expect(v.fields.year).toEqual({
      status: "verified",
      method: "column_header",
    });
  });

  it("leaves such a header item unfound when it carries the locator of the value", () => {
    const header = {
      id: "ev_2",
      page: 1,
      printedPageLabel: null,
      kind: "table" as const,
      quote: "Scope 3",
      locator: {
        rowLabel: "Incineration and Open Burning",
        columnHeader: "Scope 3",
      },
    };
    const [v] = verify(
      cited("4,528.14", "Incineration and Open Burning", "Scope 3", {
        scope: "Scope 3",
        claimEvidence: { value: "ev_1", scope: "ev_2" },
        extraEvidence: [header],
      }),
      pageOf(STACKED),
    );
    expect(v.fields.scope).toEqual(SEVERAL);
    const [found] = verify(
      cited("4,528.14", "Incineration and Open Burning", "Scope 3", {
        scope: "Scope 3",
        claimEvidence: { value: "ev_1", scope: "ev_2" },
        extraEvidence: [{ ...header, locator: null }],
      }),
      pageOf(STACKED),
    );
    expect(found.fields.scope).toEqual(VERIFIED);
  });

  it("is inconclusive when another row prints the label as data and the same amount", () => {
    // Accepted: "Transport" is the sector of one row and the sub-sector of the
    // other, and both print 100. Code does not decide which cell is the label.
    const table = [
      "| Sector | Sub-sector | Scope 1 (tCO2e) |",
      "| --- | --- | --- |",
      "| Transport | Road | 100 |",
      "| Waste | Transport | 100 |",
    ].join("\n");
    expect(
      valueOf(cited("100", "Transport", "Scope 1 (tCO2e)"), table),
    ).toEqual(SEVERAL);
    expect(valueOf(cited("100", "Road", "Scope 1 (tCO2e)"), table)).toEqual(
      VERIFIED,
    );
  });

  it("confirms a row label in the second column", () => {
    const [v] = verify(
      cited("2,575,758", "Commercial buildings", "2020 GHG Emissions (tCO2e)", {
        rowLabel: "Commercial buildings",
      }),
      pageOf(LABEL_IN_SECOND_COLUMN),
    );
    expect(v.fields.rowLabel).toEqual({
      status: "verified",
      method: "row_label",
    });
  });
});
