import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
  summarize,
} from "@/backend/pdf-extraction/pipeline";
import { extractionState } from "@/backend/pdf-extraction/coverage";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { buildCandidateSchema } from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { savedResponseName } from "@/backend/pdf-extraction/methods/replay";
import type { SavedResponse } from "@/backend/pdf-extraction/methods/replay";
import {
  buildPageText,
  type PageTextResult,
} from "@/backend/pdf-extraction/page-text";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type {
  CandidateOutput,
  CheckedObservation,
  CoverageState,
  ExtractionAdapter,
  Interpretation,
  IssueDraft,
  SourceRef,
} from "@/backend/pdf-extraction/contracts";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  numberReading,
  scopeReading,
  signReading,
  unitReading,
} from "./fixtures/interpretations";
import { withOcrArtifacts } from "./fixtures/page-text";

const HASH = "1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366";
const FIXTURES = path.join(process.cwd(), "tests/pdf-extraction/fixtures");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

const sampleOcr = read(
  path.join(FIXTURES, "sample-ocr.json"),
) as MistralOcrResult;
const sampleResponse = read(
  path.join(
    process.cwd(),
    "src/backend/pdf-extraction/methods/replay/responses",
    savedResponseName(HASH, "ghgi.report_rows", "1.0.0"),
  ),
) as SavedResponse;
const unresolvedScopeResponse = read(
  path.join(FIXTURES, "sample-response.unresolved-scope.synthetic.json"),
) as SavedResponse;

const pageText = pageTextFromOcrResult(sampleOcr);
const lineage = {
  rawOutputRef: "extraction:run-1:1",
  verificationRef: "verification:run-1:1",
  conversionRef: "conversion:run-1:1",
};

function run(
  saved: SavedResponse,
  pt: PageTextResult = pageText,
  source: SourceRef = { documentId: "doc-1", version: 1 },
  adapter: ExtractionAdapter = ghgiAdapter,
) {
  const parsed = parseCandidates(adapter, saved.envelope.data);
  const verification = verifyObservations(
    parsed.output,
    pt.pages,
    defaultTextMatch,
    adapter,
    pt.sourceArtifacts,
    pt.documentPages,
  );
  const conversion = convertObservations(parsed, verification, adapter);
  return buildCheckedResult({
    runId: "run-1",
    source,
    adapter,
    parsed,
    verification,
    conversion,
    pageText: pt,
    sourceArtifacts: pt.sourceArtifacts,
    lineage,
  });
}

const clone = (saved: SavedResponse): SavedResponse =>
  JSON.parse(JSON.stringify(saved));

describe("checked evidence for a single observation", () => {
  const header = "Scope 1 (tCO2e)";
  const rowLabel = "Residential buildings";
  type Observation = CandidateOutput["observations"][number];
  /** Evidence as a test writes it; `checkResult` sets the strict fields it leaves out to null. */
  type Evidence = Omit<
    CandidateOutput["evidence"][number],
    "printedPageLabel" | "locator"
  > &
    Partial<
      Pick<CandidateOutput["evidence"][number], "printedPageLabel" | "locator">
    >;

  function checkResult(
    markdown: string,
    valueEvidence: Evidence,
    printed: Partial<Observation["printed"]>,
    claimEvidence: Observation["claimEvidence"],
    otherEvidence: Evidence[] = [],
    adapter: ExtractionAdapter = ghgiAdapter,
    interpretation?: Interpretation,
    /** The model's scope reading; defaults to the one the printed scope names. */
    scope?: string | null,
    /** The model's unit reading; defaults to the one the printed unit names. */
    unit?: Interpretation["unit"],
  ) {
    const claims = {
      value: "1.25",
      scale: null,
      unit: "tCO2e",
      scope: "Scope 1",
      year: null,
      rowLabel: null,
      reference: null,
      ...printed,
    };
    const reading = interpretation ?? {
      ...(printed.year == null ? AFFIRMED_AMOUNT : AFFIRMED_AMOUNT_IN_YEAR),
      sign: signReading(claims.value),
    };
    const data: CandidateOutput = {
      observations: [
        {
          fieldId: "ghgi.emissions_cell",
          valueKind: "value",
          printed: claims,
          claimEvidence: {
            unit: null,
            ...Object.fromEntries(adapter.attributes.map((a) => [a.id, null])),
            value: valueEvidence.id,
            ...claimEvidence,
          },
          componentOf: null,
          group: null,
          interpretation: {
            number: numberReading(claims.value),
            ...reading,
            readings: {
              ...reading.readings,
              scope: scope === undefined ? scopeReading(claims.scope) : scope,
            },
            unit: unit === undefined ? unitReading(claims.unit) : unit,
          },
        },
      ],
      evidence: [valueEvidence, ...otherEvidence].map((e) => ({
        printedPageLabel: null,
        locator: null,
        ...e,
      })),
      pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
    };
    const pages = pageTextFromOcrResult({
      ...sampleOcr,
      markdown: "<!-- page: 1 -->\n" + markdown,
    });
    return run(
      { ...sampleResponse, envelope: { data } },
      pages,
      undefined,
      adapter,
    );
  }

  function check(
    markdown: string,
    valueEvidence: Evidence,
    printed: Partial<Observation["printed"]>,
    claimEvidence: Observation["claimEvidence"],
    otherEvidence: Evidence[] = [],
    interpretation?: Interpretation,
  ) {
    return checkResult(
      markdown,
      valueEvidence,
      printed,
      claimEvidence,
      otherEvidence,
      ghgiAdapter,
      interpretation,
    ).observations[0];
  }

  /** The model's reading of an amount of the given kinds. */
  const reading = (
    quantity: Interpretation["quantity"],
    year: string | null = null,
  ): Interpretation => ({
    ...AFFIRMED_AMOUNT,
    quantity,
    readings: { scope: "1", year },
  });

  /** One prose observation whose scope claim cites the same sentence. */
  function scoped(
    scope: string | null,
    quote: string,
    adapter: ExtractionAdapter = ghgiAdapter,
    reading?: string | null,
  ) {
    return checkResult(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { scope },
      scope === null
        ? { unit: "sentence" }
        : { scope: "sentence", unit: "sentence" },
      [],
      adapter,
      undefined,
      reading,
    );
  }

  function table(
    cell: string,
    printed: Partial<Observation["printed"]> = {},
    claimEvidence: Observation["claimEvidence"] = {
      scope: "cell",
      unit: "cell",
    },
    otherEvidence: Evidence[] = [],
    columnHeader = header,
    interpretation?: Interpretation,
  ) {
    const text = [
      "| Sector | " + columnHeader + " | Scope 2 (tCO2e) |",
      "| --- | --- | --- |",
      "| " + rowLabel + " | " + cell + " | 8.75 |",
      "| Commercial buildings | 33.5 | 100 |",
    ].join("\n");
    return check(
      text,
      {
        id: "cell",
        page: 1,
        kind: "table",
        quote: cell,
        locator: { rowLabel, columnHeader },
      },
      printed,
      claimEvidence,
      otherEvidence,
      interpretation,
    );
  }

  // Mirco's example (review of PR 3527): the amount is printed elsewhere on the
  // page, but nowhere does the page print the quote.
  it.each([
    ["text", "850"],
    ["text", "1850"],
    ["table", "850"],
    ["table", "1850"],
  ] as const)(
    "sends an invented %s quote to another reading when the page prints %s elsewhere",
    (kind, lights) => {
      const markdown = [
        "| Sector | Scope 1 (tCO2e) |",
        "| --- | --- |",
        "| Residential | 1200 |",
        "",
        "Streetlights installed: " + lights + ".",
      ].join("\n");
      const result = checkResult(
        markdown,
        {
          id: "invented",
          page: 1,
          kind,
          quote: "850 per resident",
          locator:
            kind === "table"
              ? { rowLabel: "Residential", columnHeader: "Scope 1 (tCO2e)" }
              : null,
        },
        { value: "850", scope: null },
        { unit: "invented" },
        [],
        ghgiAdapter,
        reading(["per_unit"]),
      );
      const [observation] = result.observations;
      expect(observation.verification.fields.value?.sourceArtifact).toEqual({
        status: "failed",
        issue: "quote_not_on_page",
      });
      expect(observation.normalized).toBeNull();
      expect(new Set(result.issues.map(({ kind }) => kind))).toEqual(
        new Set(["processing"]),
      );
    },
  );

  describe("a scale printed only in the caption of a table", () => {
    const caption = "Tabela 3: Emissões, em milhares de tCO2e";
    const page = [
      caption,
      "",
      "| Setor | 2022 |",
      "| --- | --- |",
      "| Edifícios residenciais | 1.200 |",
      "| Transporte | 800 |",
    ].join("\n");
    const printed = {
      value: "1.200",
      scale: "milhares",
      scope: null,
      year: "2022",
      rowLabel: "Edifícios residenciais",
    };
    const thousands: Interpretation = {
      ...AFFIRMED_AMOUNT_IN_YEAR,
      number: "1200",
      multiplier: 1000,
    };

    it("verifies when the value cites the passage from the caption to the value", () => {
      const quote = page.slice(0, page.indexOf("1.200") + "1.200".length);
      const { verification, normalized } = check(
        page,
        { id: "passage", page: 1, kind: "text", quote },
        printed,
        { unit: "passage", year: "passage", rowLabel: "passage" },
        [],
        thousands,
      );
      expect(verification.fields).toMatchObject({
        value: { sourceArtifact: { status: "verified", method: "exact_text" } },
        unit: { sourceArtifact: { status: "verified", method: "in_quote" } },
        year: { sourceArtifact: { status: "verified", method: "in_quote" } },
        rowLabel: {
          sourceArtifact: { status: "verified", method: "in_quote" },
        },
      });
      expect(normalized).toMatchObject({ value: "1200000", unit: "t_CO2e" });
    });

    it("stays inconclusive when the value cites only its cell", () => {
      const locator = {
        rowLabel: "Edifícios residenciais",
        columnHeader: "2022",
      };
      const { verification, normalized } = check(
        page,
        { id: "cell", page: 1, kind: "table", quote: "1.200", locator },
        printed,
        { unit: "caption", year: "cell", rowLabel: "cell" },
        [{ id: "caption", page: 1, kind: "text", quote: caption }],
        thousands,
      );
      expect(verification.fields.value?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "interpretation_unsupported",
      });
      expect(normalized).toBeNull();
    });
  });

  // The four checks: the quote is on the page, the value is in it, the reading
  // has the value's digits, and the unit is in the quote; then code does the
  // math.
  describe("the four checks on a number", () => {
    /** One prose amount, its unit read as tonnes and its sign as printed. */
    const amount = (quote: string, value: string, number: string | null) =>
      checkResult(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value, scope: null },
        { unit: "sentence" },
        [],
        ghgiAdapter,
        { ...AFFIRMED_AMOUNT, sign: signReading(value), number },
        undefined,
        "t_CO2e",
      ).observations[0];
    const FLAGGED = { status: "inconclusive", issue: "interpretation_flagged" };
    const NOT_IN_QUOTE = { status: "failed", issue: "number_not_in_quote" };

    it.each([
      ["Emissions were 1,200 tCO2e.", "1,200", "1200", "1200"],
      ["Emissions were 100\n000 tCO2e.", "100\n000", "100000", "100000"],
      ["As emissões foram de 1.200,50 tCO2e.", "1.200,50", "1200.50", "1200.5"],
      ["Emissions (tCO2e) were 1,200.", "1,200", "1200", "1200"],
      ["Emissions were 1,200tCO2e.", "1,200", "1200", "1200"],
      ["Removals were −1,200 tCO2e.", "-1,200", "1200", "-1200"],
    ])("stores %j printed as %j", (quote, value, number, stored) => {
      const { verification, normalized } = amount(quote, value, number);
      expect(verification.fields.value?.sourceArtifact).toEqual({
        status: "verified",
        method: "exact_text",
      });
      expect(verification.fields.unit?.sourceArtifact).toEqual({
        status: "verified",
        method: "in_quote",
      });
      expect(normalized?.value).toBe(stored);
    });

    it.each([
      ["Emissions were 1,200 tCO2e.", "1,800", "1800", NOT_IN_QUOTE, false],
      ["Emissions were 1,200 tCO2e.", "", null, NOT_IN_QUOTE, false],
      ["Emissions were 1,200 tCO2e.", "1,200", "1300", FLAGGED, true],
      ["Emissions were 1,200 tCO2e.", "1,200", null, FLAGGED, true],
      ["Emissions were NE tCO2e.", "NE", null, FLAGGED, true],
      [
        "Emissions were 1,200 MtCO2e.",
        "1,200",
        "1200",
        { status: "verified", method: "exact_text" },
        false,
      ],
    ])(
      "stores nothing for %j printed as %j and read as %j",
      (quote, value, number, outcome, unitVerified) => {
        const observation = amount(quote, value, number);
        expect(observation.verification.fields.value?.sourceArtifact).toEqual(
          outcome,
        );
        expect(
          observation.verification.fields.unit?.sourceArtifact.status,
        ).toBe(unitVerified ? "verified" : "inconclusive");
        expect(observation.parsed).toBeNull();
        expect(observation.normalized).toBeNull();
      },
    );

    // Accepted until an evaluation on real reports measures such an error (spec
    // of CC-1413, "Accepted results"): code has no rule about how a number is
    // written, so each of these wrong amounts verifies and is stored.
    describe("accepted results: a wrong number that verifies", () => {
      const expectStored = (
        quote: string,
        value: string,
        number: string,
        stored: string,
      ) => {
        const { verification, normalized } = amount(quote, value, number);
        expect(verification.fields.value?.sourceArtifact.status).toBe(
          "verified",
        );
        expect(verification.fields.unit?.sourceArtifact.status).toBe(
          "verified",
        );
        expect(normalized?.value).toBe(stored);
      };

      it("the start of a space-grouped number", () => {
        expectStored("Emissions were 100 000 tCO2e.", "100", "100", "100");
      });

      it("the end of a space-grouped number", () => {
        expectStored("Emissions were 100 000 tCO2e.", "000", "000", "0");
      });

      it("a number without its minus sign", () => {
        expectStored("Emissions were -1,200 tCO2e.", "1,200", "1200", "1200");
      });

      it("a thousands mark read as a decimal mark", () => {
        expectStored(
          "As emissões foram de 1.200 tCO2e.",
          "1.200",
          "1.200",
          "1.2",
        );
      });

      it("a scale the model leaves out", () => {
        expectStored("Emissions were 1.2 million tCO2e.", "1.2", "1.2", "1.2");
      });

      it("a unit that belongs to another amount of the quote", () => {
        expectStored(
          "Waste was 1,200 kg and emitted 5 tCO2e.",
          "1,200",
          "1200",
          "1200",
        );
      });

      it.each([
        ["the header's unit, when the cell prints another one", "1,200"],
        ["the same, with the whole cell copied as the value", "1,200 kg"],
      ])("%s", (_name, value) => {
        const { verification, normalized } = table(
          "1,200 kg",
          { value, scope: null },
          { unit: "header" },
          [
            {
              id: "header",
              page: 1,
              kind: "table",
              quote: header,
              locator: { rowLabel: null, columnHeader: header },
            },
          ],
          header,
          { ...AFFIRMED_AMOUNT, number: "1200" },
        );
        expect(verification.fields.value?.sourceArtifact.status).toBe(
          "verified",
        );
        expect(verification.fields.unit?.sourceArtifact).toEqual({
          status: "verified",
          method: "column_header",
        });
        expect(normalized).toMatchObject({ value: "1200", unit: "t_CO2e" });
      });
    });
  });

  describe("the sign reading is applied once", () => {
    it.each<[string, string, Partial<Interpretation>, string | null, string]>([
      ["Removals: 1,200 tCO2e", "1,200", { sign: "negative" }, null, "-1200"],
      ["Removals: -1,200 tCO2e", "-1,200", { sign: "negative" }, null, "-1200"],
      [
        "Removals: 5 millones tCO2e",
        "5",
        { sign: "negative", multiplier: 1_000_000 },
        "millones",
        "-5000000",
      ],
      ["Emissions: 1,200 tCO2e", "1,200", { sign: "positive" }, null, "1200"],
    ])("%s", (quote, value, patch, scale, normalized) => {
      const [observation] = checkResult(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value, scale, scope: null },
        { unit: "sentence" },
        [],
        ghgiAdapter,
        { ...AFFIRMED_AMOUNT, ...patch },
      ).observations;
      expect(observation.normalized).toEqual(
        expect.objectContaining({ value: normalized, unit: "t_CO2e" }),
      );
    });
  });

  describe("symbols the model reads in a table", () => {
    const inTable = (
      columnHeader: string,
      cell: string,
      printed: Partial<Observation["printed"]>,
      patch: Partial<Interpretation>,
    ) =>
      checkResult(
        `| Sector | ${columnHeader} |\n| --- | --- |\n| Residential | ${cell} |`,
        {
          id: "cell",
          page: 1,
          kind: "table",
          quote: cell,
          locator: { rowLabel: "Residential", columnHeader },
        },
        { scope: null, ...printed },
        { unit: "cell" },
        [],
        ghgiAdapter,
        { ...AFFIRMED_AMOUNT, ...patch },
      ).observations[0];

    it("multiplies by the model's scale symbol in the header", () => {
      const observation = inTable(
        "Emissions (tCO2e) (k)",
        "1,200",
        { value: "1,200", scale: "k" },
        { multiplier: 1000 },
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized).toEqual(
        expect.objectContaining({ value: "1200000", unit: "t_CO2e" }),
      );
    });

    it("stores an amount in accounting brackets with its header's unit", () => {
      const observation = inTable(
        "Scope 1 (tCO2e)",
        "(196,407)",
        { value: "196,407" },
        { sign: "negative" },
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("-196407");
    });
  });

  describe("the unit reading picks the conversion", () => {
    const [ghgiField] = ghgiAdapter.fields;
    const TONNES = { rule: "identity@1", places: 0 };
    const fields = [
      {
        ...ghgiField,
        conversion: {
          ...ghgiField.conversion!,
          rules: new Map([["t_CO2e", TONNES]]),
        },
      },
      {
        id: "test.energy",
        valueKind: "number" as const,
        conversion: { target: "MWh", rules: new Map([["MWh", TONNES]]) },
      },
    ];
    const twoConversions: ExtractionAdapter = {
      ...ghgiAdapter,
      fields,
      outputSchema: buildCandidateSchema({
        fields,
        attributes: ghgiAdapter.attributes,
      }),
    };
    const sentence = (
      reading: Interpretation["unit"],
      adapter: ExtractionAdapter = ghgiAdapter,
    ) => {
      const quote = "Scope 1 emissions were 1,200 tCO2e.";
      return checkResult(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value: "1,200" },
        { scope: "sentence", unit: "sentence" },
        [],
        adapter,
        undefined,
        undefined,
        reading,
      ).observations[0];
    };

    it("converts an amount under a header in gigagrams as kilotonnes", () => {
      const columnHeader = "Emissions (Gg CO2e)";
      const [observation] = checkResult(
        `| Sector | ${columnHeader} |\n| --- | --- |\n| Residential | 1,200 |`,
        {
          id: "cell",
          page: 1,
          kind: "table",
          quote: "1,200",
          locator: { rowLabel: "Residential", columnHeader },
        },
        { value: "1,200", unit: "Gg CO2e", scope: null },
        { unit: "cell" },
        [],
        ghgiAdapter,
        undefined,
        undefined,
        "kt_CO2e",
      ).observations;
      expect(observation.normalized).toEqual({
        value: "1200000",
        unit: "t_CO2e",
        rule: "kt_to_t@1",
      });
    });

    it.each([
      ["a unit no field lists", "other", ghgiAdapter],
      ["a unit only another field lists", "MWh", twoConversions],
    ])("stores nothing for %s", (_what, reading, adapter) => {
      const observation = sentence(reading, adapter);
      expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "unsupported_unit",
      });
      expect(observation.parsed).toBeNull();
      expect(observation.normalized).toBeNull();
    });

    it("converts by the same adapter's own unit", () => {
      expect(sentence("t_CO2e", twoConversions).normalized).toEqual({
        value: "1200",
        unit: "t_CO2e",
        rule: "identity@1",
      });
    });
  });

  it.each([
    ["missing", undefined, []],
    ["unknown", "unit", []],
    [
      "different page",
      "unit",
      [
        {
          id: "unit",
          page: 2,
          kind: "table",
          quote: "1.25",
          locator: { rowLabel, columnHeader: header },
        },
      ],
    ],
    [
      "duplicated ID",
      "unit",
      [
        { id: "unit", page: 1, kind: "table", quote: "8.75", locator: null },
        { id: "unit", page: 1, kind: "table", quote: header, locator: null },
      ],
    ],
  ] satisfies [string, string | undefined, Evidence[]][])(
    "leaves a table unit with %s evidence inconclusive",
    (_case, unit, otherEvidence) => {
      const observation = table(
        "1.25",
        {},
        { scope: "cell", ...(unit ? { unit } : {}) },
        otherEvidence,
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "inconclusive",
      );
      expect(observation.normalized).toBeNull();
    },
  );

  it.each<[string, Evidence, string]>([
    [
      "a cell of another column",
      {
        id: "unit",
        page: 1,
        kind: "table",
        quote: "8.75",
        locator: { rowLabel, columnHeader: "Scope 2 (tCO2e)" },
      },
      "column_header",
    ],
    [
      "a cell of another row",
      {
        id: "unit",
        page: 1,
        kind: "table",
        quote: "33.5",
        locator: { rowLabel: "Commercial buildings", columnHeader: header },
      },
      "column_header",
    ],
    [
      "the header as text",
      { id: "unit", page: 1, kind: "text", quote: header },
      "in_quote",
    ],
  ])("verifies a table unit that cites %s", (_case, unit, method) => {
    const observation = table("1.25", {}, { scope: "cell", unit: "unit" }, [
      unit,
    ]);
    expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
      status: "verified",
      method,
    });
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("keeps the evidence IDs for a verified table header and row label", () => {
    const observation = table(
      "1.25",
      { rowLabel },
      {
        scope: "header",
        unit: "header",
        rowLabel: "row",
      },
      [
        {
          id: "header",
          page: 1,
          kind: "table",
          quote: header,
          locator: { rowLabel: null, columnHeader: header },
        },
        {
          id: "row",
          page: 1,
          kind: "table",
          quote: rowLabel,
          locator: { rowLabel, columnHeader: "Sector" },
        },
      ],
    );
    expect(observation.verification.status).toBe("verified");
    expect(observation.claimEvidence).toEqual({
      value: "cell",
      unit: "header",
      scope: "header",
      year: null,
      rowLabel: "row",
      reference: null,
    });
  });

  // Accepted: which of two printed units applies is the model's reading.
  it.each(["1.25 kt CO2e", "1.25 MWh"])(
    "takes tCO2e from the header for %s when the model reads that one",
    (cell) => {
      const observation = table(cell);
      expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
        status: "verified",
        method: "column_header",
      });
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  // Whether the amount is a rate or scaled is the model's reading.
  it.each(["1.25 tCO2e per capita", "1.25 tCO2e x1000"])(
    "takes tCO2e from the cell %s, which prints it",
    (cell) => {
      const observation = table(cell);
      expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
        status: "verified",
        method: "exact_cell",
      });
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each([
    ["1.25", "1.25", "1.25"],
    ["1.25 tCO2e", "1.25", "1.25"],
  ])("inherits a compatible table unit for %s", (cell, value, normalized) => {
    const observation = table(cell, { value });
    expect(observation.verification.status).toBe("verified");
    expect(observation.claimEvidence.unit).toBe("cell");
    expect(observation.normalized?.value).toBe(normalized);
  });

  it("verifies a unit the cell and its header print in two forms", () => {
    // The cell prints the claimed unit; the header is not read for it.
    const observation = table(
      "−1.250,50 tonnes CO₂e",
      { value: "−1.250,50", unit: "tonnes CO₂e" },
      undefined,
      undefined,
      undefined,
      { ...AFFIRMED_AMOUNT, sign: "negative", number: "1250.50" },
    );
    expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(observation.normalized?.value).toBe("-1250.5");
  });

  function prose(
    quote: string,
    value = "2022",
    interpretation?: Interpretation,
    year: string | null = "2022",
  ) {
    return check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { value, year },
      year === null
        ? { scope: "sentence", unit: "sentence" }
        : { scope: "sentence", unit: "sentence", year: "sentence" },
      [],
      interpretation,
    );
  }

  // Accepted: the quote prints the year. Whether those digits are a year, an
  // amount or a count, and whose year it is, is the model's reading.
  it.each([
    ["In 2022, Scope 1 emissions were 2022 tCO2e.", "2022"],
    ["Scope 1 emissions were 2022 tCO2e", "2022"],
    ["Scope 1 emissions were 2022.5 tCO2e", "2022.5"],
    ["Scope 1 emissions were 2022.5 tCO2e in 2022.", "2022.5"],
    ["In 2022 total Scope 1 emissions were 1.25 tCO2e.", "1.25"],
    [
      "Scope 1 emissions were 1.25 tCO2e and removals were 2022 kg CO2e.",
      "1.25",
    ],
    ["Scope 1 emissions were 1.25 tCO2e for 2022 households.", "1.25"],
    [
      "In 2022 Scope 1 energy use was 2022 MWh and 1.25 tCO2e were emitted.",
      "1.25",
    ],
  ])("verifies the year 2022 that %j prints and stores %s", (quote, value) => {
    const observation = prose(quote, value);
    expect(observation.verification.fields.year?.sourceArtifact).toEqual({
      status: "verified",
      method: "in_quote",
    });
    expect(observation.verification.status).toBe("verified");
    expect(observation.normalized?.value).toBe(value);
  });

  it.each([
    "Scope 1 emissions were 1.25 tCO2e for 2022 households.",
    "Scope 1 emissions were 1.25 tCO2e for 2022 Scope 1 facilities.",
  ])(
    "stores the amount next to a second quantity when the model claims no year in %s",
    (quote) => {
      const observation = prose(quote, "1.25", AFFIRMED_AMOUNT, null);
      expect(
        observation.verification.fields.year?.sourceArtifact,
      ).toBeUndefined();
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each(["(per capita)", "– per capita", ")/person", "person⁻¹"])(
    "leaves the per-unit amount the model reads past the quote in %s inconclusive",
    (qualifier) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e";
      const observation = check(
        quote + " " + qualifier,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
        [],
        reading(["per_unit"]),
      );
      expect(observation.verification.fields.value?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(observation.normalized).toBeNull();
    },
  );

  it.each([")/person", "(x 10^3)", "[× 10³]", "(10^3)"])(
    "stores the amount before %s when the model reads it as absolute, without a scale",
    (qualifier) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e";
      const observation = check(
        quote + " " + qualifier,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each(["Scope 1 (tCO2e) / person", "Scope 1 (tCO2e) (x 10^3)"])(
    "stores the amount under %s when the model reads it as absolute, without a scale",
    (columnHeader) => {
      const observation = table(
        "1.25",
        {},
        { scope: "cell", unit: "cell" },
        [],
        columnHeader,
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each(["", "different page", "repeated quote"])(
    "verifies a unit with its own evidence ID only on the value's page (%s)",
    (variant) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e in 2022.";
      const citation = { page: 1, kind: "text", quote } as const;
      const observation = check(
        variant === "repeated quote" ? quote + "\n" + quote : quote,
        { ...citation, id: "sentence" },
        { year: "2022" },
        { scope: "scope", unit: "unit", year: "year" },
        [
          { ...citation, id: "scope" },
          {
            ...citation,
            id: "unit",
            page: variant === "different page" ? 2 : 1,
          },
          { ...citation, id: "year" },
        ],
      );
      if (variant === "different page") {
        expect(
          observation.verification.fields.unit?.sourceArtifact.status,
        ).toBe("inconclusive");
        expect(observation.normalized).toBeNull();
      } else {
        expect(
          observation.verification.fields.unit?.sourceArtifact.status,
        ).toBe("verified");
        expect(observation.claimEvidence.unit).toBe("unit");
        expect(observation.normalized?.value).toBe("1.25");
      }
    },
  );

  // The model reads the scale and what it is worth, in any language; code
  // checks that the quote prints the scale, and multiplies.
  it.each([
    ["Scope 1 emissions were 1.2 million tCO2e.", "1.2", "million", "tCO2e"],
    [
      "Scope 1 emissions were 1.2 million tonnes CO2e.",
      "1.2",
      "million",
      "tonnes CO2e",
    ],
    [
      "As emissões de Escopo 1 foram 1,2 milhões tCO2e.",
      "1,2",
      "milhões",
      "tCO2e",
    ],
    [
      "Las emisiones de Alcance 1 fueron 1,2 millones tCO2e.",
      "1,2",
      "millones",
      "tCO2e",
    ],
  ])(
    "converts %j with the scale the model reads to 1200000 t",
    (quote, value, scale, unit) => {
      const scope = quote.match(/(?:Scope|Escopo|Alcance) 1/)![0];
      const observation = check(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value, scale, unit, scope },
        { scope: "sentence", unit: "sentence" },
        [],
        { ...AFFIRMED_AMOUNT, number: "1.2", multiplier: 1_000_000 },
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
        status: "verified",
        method: "in_quote",
      });
      expect(observation.parsed?.value).toBe("1200000");
      expect(observation.normalized).toEqual({
        value: "1200000",
        unit: "t_CO2e",
        rule: "identity@1",
      });
    },
  );

  /** 1.25 in the Scope 1 column of a one-row table under `header`. */
  const scaledCell = (
    header: string,
    cell: string,
    printed: Partial<Observation["printed"]>,
    multiplier: number | null,
  ) =>
    checkResult(
      [
        "| Sector | " + header + " |",
        "| --- | --- |",
        "| " + rowLabel + " | " + cell + " |",
      ].join("\n"),
      {
        id: "cell",
        page: 1,
        kind: "table",
        quote: cell,
        locator: { rowLabel, columnHeader: header },
      },
      { value: "1.25", ...printed },
      { scope: "cell", unit: "cell" },
      [],
      ghgiAdapter,
      { ...AFFIRMED_AMOUNT, multiplier },
    ).observations[0];
  const MILLION_HEADER = "Scope 1 (million tonnes CO2e)";

  // A scale in the cited column header scales the cell: the model reports it,
  // code finds it as whole words in the header and multiplies.
  it.each([
    [MILLION_HEADER, "1.25"],
    [MILLION_HEADER, "1.25 million tonnes CO2e"],
    ["Escopo 1 (milhões tCO2e)", "1.25"],
  ])("converts %s over %j with the scale the model reads", (header, cell) => {
    const scale = header.match(/\((\S+)/)![1];
    const unit = header.includes("tonnes") ? "tonnes CO2e" : "tCO2e";
    const observation = scaledCell(
      header,
      cell,
      { unit, scale, scope: header.slice(0, header.indexOf(" (")) },
      1_000_000,
    );
    expect(observation.verification.status).toBe("verified");
    expect(observation.normalized).toEqual({
      value: "1250000",
      unit: "t_CO2e",
      rule: "identity@1",
    });
  });

  // "million tonnes" is no unit the field lists, and "thousand" is not printed.
  it.each([
    [{ unit: "million tonnes CO2e" }, null],
    [{ unit: "tonnes CO2e", scale: "thousand" }, 1000],
  ])(
    "does not convert 1.25 under Scope 1 (million tonnes CO2e) read as %j",
    (printed, multiplier) => {
      const observation = scaledCell(
        MILLION_HEADER,
        "1.25",
        printed,
        multiplier,
      );
      expect(observation.verification.status).not.toBe("verified");
      expect(observation.normalized).toBeNull();
    },
  );

  // The model's scale counts anywhere in the cited column header, as a whole
  // token. Whether it scales the column is the model's reading.
  it.each([
    ["Scope 1 tCO2e (thousands)", "thousands"],
    ["Scope 1 (thousands) (tCO2e)", "thousands"],
    ["Scope 1 [thousands] (tCO2e)", "thousands"],
  ])("converts 1.25 under %s with the scale %j to 1250 t", (header, scale) => {
    const observation = scaledCell(
      header,
      "1.25",
      { unit: "tCO2e", scale },
      1000,
    );
    expect(observation.verification.status).toBe("verified");
    expect(observation.normalized?.value).toBe("1250");
  });

  it.each(["Scope", "1"])(
    "takes %j from Scope 1 (tCO2e) as the scale the model says it is",
    (scale) => {
      const observation = scaledCell(
        "Scope 1 (tCO2e)",
        "1.25",
        { unit: "tCO2e", scale },
        1000,
      );
      expect(observation.verification.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1250");
    },
  );

  it("does not take a part of a header word as the scale", () => {
    const observation = scaledCell(
      "Scope 1 (tCO2e, thousands)",
      "1.25",
      { unit: "tCO2e", scale: "thousand" },
      1000,
    );
    expect(observation.verification.fields.value?.sourceArtifact).toEqual({
      status: "inconclusive",
      issue: "interpretation_unsupported",
    });
    expect(observation.normalized).toBeNull();
  });

  // Accepted until PR 3: code reads no scale word, so 1.25 under
  // "Scope 1 tCO2e (thousands)" with no scale from the model is 1.25 t.
  it.each([
    ["Scope 1 tCO2e (thousands)", "tCO2e"],
    [MILLION_HEADER, "tonnes CO2e"],
  ])(
    "accepts a scale in %j that the model leaves out until the second reading (PR 3)",
    (header, unit) => {
      const observation = scaledCell(header, "1.25", { unit }, null);
      expect(observation.verification.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each([
    ["1,200", "t", "1,200 t – 1,500 tonnes CO2e"],
    ["1.2", "t CO2e", "1.2 t CO2e – 1.5 tonnes CO2e"],
  ])(
    "verifies %s %s at the start of the range %s when the model reads an absolute amount",
    (value, unit, range) => {
      const quote = `Scope 1 emissions were ${range}.`;
      const observation = check(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value, unit },
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.fields.value?.sourceArtifact).toEqual({
        status: "verified",
        method: "exact_text",
      });
    },
  );

  it.each<[Interpretation["quantity"], object, string | undefined]>([
    [["absolute"], { status: "verified", method: "exact_text" }, "1200000"],
    [
      ["range"],
      { status: "inconclusive", issue: "interpretation_flagged" },
      undefined,
    ],
  ])(
    "follows the reading %j of amounts that repeat their scale and unit",
    (quantity, value, stored) => {
      const quote =
        "Scope 1 emissions were 1.2 million tonnes CO2e – 1.5 million tonnes CO2e.";
      const observation = check(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value: "1.2", unit: "tonnes CO2e", scale: "million" },
        { scope: "sentence", unit: "sentence" },
        [],
        { ...AFFIRMED_AMOUNT, quantity, multiplier: 1_000_000 },
      );
      expect(observation.verification.fields.value?.sourceArtifact).toEqual(
        value,
      );
      expect(observation.normalized?.value).toBe(stored);
    },
  );

  it.each([["2022", "1.25 tCO2e", "tCO2e", "1.25"]])(
    "verifies the supported unit in %s with cell %s",
    (columnHeader, cell, unit, normalized) => {
      const observation = table(
        cell,
        { unit },
        { scope: "cell", unit: "cell" },
        [],
        columnHeader,
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe(normalized);
    },
  );

  it.each([
    ["Scope 1 (kt CO2e)", "1.25 tCO2e"],
    ["Scope 1 per capita", "1.25 tCO2e"],
    ["Scope 1 (thousand tonnes CO2e)", "1.25 tCO2e"],
    ["Scope 1 (million tonnes CO2e)", "1.25 tCO2e"],
    ["Scope 1", "1.25 tCO2e"],
  ])("verifies a cell's own unit under %s", (columnHeader, cell) => {
    const observation = table(
      cell,
      {},
      { scope: "cell", unit: "cell" },
      [],
      columnHeader,
    );
    expect(observation.verification.fields.unit?.sourceArtifact).toEqual({
      status: "verified",
      method: "exact_cell",
    });
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("requires the printed unit in its own cell citation when the header has no unit", () => {
    const observation = table(
      "1.25 tonnes CO2e",
      {},
      { scope: "cell", unit: "cell" },
      [],
      "Scope 1",
    );
    expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
      "inconclusive",
    );
    expect(observation.normalized).toBeNull();
  });

  it.each([
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25 tCO2e",
      "",
      "verified",
    ],
    // Only the unit's own citation prints it, not the value's quote.
    [
      "Scope 1 emissions were 1.25",
      "1.25 tCO2e",
      " tCO2e in 2022.",
      "verified",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Removals were 1.25 tCO2e.",
      " Removals were 1.25 tCO2e.",
      "verified",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "1.25 tCO2e",
      " Removals were 1.25 tCO2e.",
      "verified",
    ],
    // The unit's own citation is not on the page, or does not print the unit.
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25 kt CO2e",
      "",
      "inconclusive",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Removals were 1.25 tCO2e.",
      "",
      "inconclusive",
    ],
    ["Scope 1 emissions were 1.25 tCO2e in 2022.", "", "", "inconclusive"],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25",
      "",
      "inconclusive",
    ],
  ])(
    "looks for the unit in the quote its claim cites: %s / %s",
    (valueQuote, unitQuote, after, status) => {
      const observation = check(
        valueQuote + after,
        { id: "sentence", page: 1, kind: "text", quote: valueQuote },
        {},
        { unit: "unit", scope: "sentence" },
        [{ id: "unit", page: 1, kind: "text", quote: unitQuote }],
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        status,
      );
      expect(observation.normalized?.value).toBe(
        status === "verified" ? "1.25" : undefined,
      );
    },
  );

  it("does not convert the per-unit amount the model reads after an independent unit quote", () => {
    const valueQuote = "Scope 1 emissions were 1.25 tCO2e";
    const observation = check(
      valueQuote + " (per capita).",
      { id: "sentence", page: 1, kind: "text", quote: valueQuote },
      {},
      { unit: "unit", scope: "sentence" },
      [{ id: "unit", page: 1, kind: "text", quote: "1.25 tCO2e" }],
      reading(["per_unit"]),
    );
    expect(observation.verification.status).toBe("inconclusive");
    expect(observation.normalized).toBeNull();
  });

  it("verifies a unit and a year that cite two overlapping quotes", () => {
    const unitQuote = "Scope 1 emissions were 1.25 tCO2e";
    const quote = unitQuote + " and removals were 2022 kg CO2e.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { year: "2022" },
      { unit: "unit", scope: "sentence", year: "sentence" },
      [{ id: "unit", page: 1, kind: "text", quote: unitQuote }],
    );
    expect(observation.verification.fields.year?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("verifies a scope and a year from independent fragments and keeps their citations", () => {
    const quote = "Scope 1 emissions were 1.25 tCO2e in 2022.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { year: "2022" },
      { unit: "sentence", scope: "scope", year: "year" },
      [
        {
          id: "scope",
          page: 1,
          kind: "text",
          quote: "Scope 1 emissions were 1.25",
        },
        { id: "year", page: 1, kind: "text", quote: "1.25 tCO2e in 2022." },
      ],
    );
    expect(observation.verification.fields.scope?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.verification.fields.year?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.claimEvidence).toMatchObject({
      scope: "scope",
      year: "year",
    });
  });

  it.each<[string, string, Interpretation["quantity"]]>([
    [
      "Scope 1 emissions were between 0.75 and ",
      "Scope 1 emissions were between 0.75 and 1.25 tCO2e in 2022.",
      ["range"],
    ],
    ["Scope 1 emissions were < ", "1.25 tCO2e in 2022.", ["bound"]],
    ["Scope 1 emissions were at least ", "1.25 tCO2e in 2022.", ["bound"]],
    ["Scope 1 emissions were 0.75–", "1.25 tCO2e in 2022.", ["range"]],
  ])(
    "keeps a bound unconverted when cited after %s",
    (before, valueQuote, quantity) => {
      const unitQuote = "1.25 tCO2e in 2022.";
      const observation = check(
        before + unitQuote,
        { id: "sentence", page: 1, kind: "text", quote: valueQuote },
        { year: "2022" },
        { scope: "sentence", unit: "unit", year: "sentence" },
        [{ id: "unit", page: 1, kind: "text", quote: unitQuote }],
        reading(quantity, "reporting"),
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "inconclusive",
      );
      expect(observation.normalized).toBeNull();
    },
  );

  it.each(["Scope 1 emissions were < ", "Scope 1 emissions were 0.75–"])(
    "verifies the amount cited after %s when the model reads an absolute amount",
    (before) => {
      const quote = "1.25 tCO2e in 2022.";
      const observation = check(
        before + quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { year: "2022" },
        { unit: "sentence", year: "sentence" },
        [],
        reading(["absolute"], "reporting"),
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it("stores an upper bound and a range endpoint the model reads as absolute", () => {
    const bound = prose("Scope 1 emissions were <1.25 tCO2e in 2022.", "1.25");
    expect(bound.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(bound.normalized?.value).toBe("1.25");
    const interval = table("1.25–1.50");
    expect(interval.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(interval.verification.fields.unit?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(interval.normalized?.value).toBe("1.25");
  });

  it.each(["person⁻¹", "person^-1", "person−1"])(
    "stores an amount per %s when the model reads it as absolute",
    (suffix) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e";
      const observation = check(
        quote + " " + suffix,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.normalized?.value).toBe("1.25");
      expect(
        table(
          "1.25",
          {},
          { scope: "cell", unit: "cell" },
          [],
          "Scope 1 (tCO2e " + suffix + ")",
        ).normalized?.value,
      ).toBe("1.25");
    },
  );

  it.each(["published in 2022", "published in the year 2022"])(
    "preserves the exact amount when the model reads %s as another date",
    (publication) => {
      const observation = prose(
        "Scope 1 emissions were 1.25 tCO2e according to the report " +
          publication +
          ".",
        "1.25",
        reading(["absolute"], "other"),
      );
      expect(observation.verification.fields.year?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "interpretation_flagged",
      });
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  // Accepted: which date a printed year is, is the model's reading.
  it("verifies a publication year the model wrongly reads as the reporting period", () => {
    const observation = prose(
      "Scope 1 emissions were 1.25 tCO2e according to the report published in 2022.",
      "1.25",
    );
    expect(observation.verification.fields.year?.sourceArtifact.status).toBe(
      "verified",
    );
  });

  it("records the verification rule version", () => {
    expect(
      prose("In 2022, Scope 1 emissions were 1.25 tCO2e.", "1.25").verification
        .ruleVersion,
    ).toBe("13+4");
  });

  // The model reads the whole printed label as combined, in any language.
  it.each([
    "Scope 1 + Scope2",
    "Scope1 and Scope2",
    "Escopo 1 e Escopo 2",
    "Alcance 1 y 2",
  ])("does not verify an individual scope for %s", (scope) => {
    const quote = scope + " emissions were 1.25 tCO2e.";
    const checked = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { scope },
      { scope: "sentence", unit: "sentence" },
    );
    expect(checked.interpretation.readings?.scope).toBe("combined");
    expect(checked.verification.fields.scope?.sourceArtifact.status).toBe(
      "inconclusive",
    );
    expect(checked.normalized?.value).toBe("1.25");
  });

  // Accepted: the quote prints the scope, and a careful model reads the label as
  // combined.
  it("verifies a single scope when the citation clips a compound label", () => {
    const quote = "Emissions were 1.25 tCO2e across Scope 1";
    const observation = check(
      quote + "+2.",
      { id: "sentence", page: 1, kind: "text", quote },
      {},
      { scope: "sentence", unit: "sentence" },
    );
    expect(observation.verification.fields.scope?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("retains the amount and unit when a compound scope is unresolved", () => {
    const quote = "Scope 1+2 emissions were 1.25 tCO2e.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { scope: "Scope 1+2" },
      { scope: "sentence", unit: "sentence" },
    );
    expect(observation.verification.fields.unit?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(observation.verification.fields.scope?.sourceArtifact.issue).toBe(
      "ghgi.scope_unresolved",
    );
    expect(observation.normalized?.value).toBe("1.25");
  });

  it.each([
    ["Scope 1+2", "Scope 1+2 emissions: 1.25 tCO2e"],
    ["Other", "Other emissions: 1.25 tCO2e here"],
    ["Scope 4", "Scope 4 emissions: 1.25 tCO2e"],
    ["Escopo 1+2", "Escopo 1+2 emissões: 1.25 tCO2e"],
  ])(
    "leaves the GHGI scope %j inconclusive as ghgi.scope_unresolved",
    (scope, quote) => {
      const result = scoped(scope, quote);
      const [observation] = result.observations;
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(observation.verification.fields.scope?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "ghgi.scope_unresolved",
      });
      expect(observation.verification.status).toBe("inconclusive");
      expect(result.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "ghgi.scope_unresolved",
            observationId: "obs_1",
            field: "scope",
          }),
        ]),
      );
    },
  );

  it.each([
    ["Scope 1"],
    ["scope1"],
    [" SCOPE 3 "],
    ["Escopo 1"],
    ["Alcance 2"],
    ["1"],
  ])("accepts the GHGI scope %j", (scope) => {
    const quote = `Residential ${scope.trim()} emissions: 1.25 tCO2e`;
    expect(scoped(scope, quote).issues.map((i) => i.code)).not.toContain(
      "ghgi.scope_unresolved",
    );
  });

  it("leaves a null scope without outcome or issue when the adapter has no scope check", () => {
    const result = scoped(null, "Scope 1 emissions: 1.25 tCO2e", {
      ...ghgiAdapter,
      checks: [],
    });
    expect(
      result.observations[0].verification.fields.scope?.sourceArtifact,
    ).toBeUndefined();
    expect(result.issues.filter((i) => i.field === "scope")).toEqual([]);
  });

  it("never improves a field the verifier failed when a check flags it", () => {
    const flagValue = (observations: CheckedObservation[]): IssueDraft[] =>
      observations.map((o, i) => ({
        id: `i${i + 1}`,
        code: "visual_review_required",
        observationId: o.observationId,
        field: "value",
      }));
    const text = [
      "| Sector | Scope 1 (tCO2e) | Scope 2 (tCO2e) |",
      "| --- | --- | --- |",
      "| " + rowLabel + " | 1.25 | 8.75 |",
    ].join("\n");
    const result = checkResult(
      text,
      {
        id: "cell",
        page: 1,
        kind: "table",
        quote: "1.25",
        locator: { rowLabel, columnHeader: "Scope 1 (tCO2e)" },
      },
      { value: "9.99" },
      { scope: "cell", unit: "cell" },
      [],
      { ...ghgiAdapter, checks: [flagValue] },
    );
    const [observation] = result.observations;
    expect(observation.verification.fields.value?.sourceArtifact).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(observation.verification.status).toBe("failed");
  });

  it("stores a digit the model takes from a compound scope label for the amount", () => {
    const quote = "Emissions for Scope 1+2 tCO2e.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { value: "2", scope: null },
      { unit: "sentence" },
    );
    expect(observation.normalized?.value).toBe("2");
  });

  it.each(["·capita⁻¹", "⋅person^-1"])(
    "stores an amount before the joined denominator %s when the model reads it as absolute",
    (suffix) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e";
      const observation = check(
        quote + suffix,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.normalized?.value).toBe("1.25");
      expect(
        table(
          "1.25",
          {},
          { scope: "cell", unit: "cell" },
          [],
          "Scope 1 (tCO2e" + suffix + ")",
        ).normalized?.value,
      ).toBe("1.25");
    },
  );

  it.each<[string, Interpretation["quantity"]]>([
    ["exceeded ", ["bound"]],
    ["was over ", ["bound"]],
    ["were 0.75 tCO2e to ", ["range"]],
    ["were 0.75 tCO2e–", ["range"]],
  ])(
    "leaves a value preceded by %s inconclusive even when the quote starts at the number",
    (before, quantity) => {
      const quote = "1.25 tCO2e.";
      const observation = check(
        "Scope 1 emissions " + before + quote,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { unit: "sentence" },
        [],
        reading(quantity),
      );
      expect(observation.verification.fields.value?.sourceArtifact.status).toBe(
        "inconclusive",
      );
      expect(observation.normalized).toBeNull();
    },
  );

  it.each([
    ["LIMIT_PREFIX", "Scope 1 emissions were at least 1.25 tCO2e."],
    ["BETWEEN_JOIN", "Scope 1 emissions were between 0.75 and 1.25 tCO2e."],
    ["RANGE_JOIN", "Scope 1 emissions were 0.75 to 1.25 tCO2e."],
    ["REPEATED_UNIT_JOIN", "Scope 1 emissions were 0.75 tCO2e to 1.25 tCO2e."],
    ["REPEATED_UNIT_JOIN", "Scope 1 emissions were 0.75 tCO2e–1.25 tCO2e."],
  ])(
    "verifies the amount when the model reads an absolute amount where %s left it inconclusive",
    (_rule, quote) => {
      const observation = check(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { unit: "sentence" },
      );
      expect(observation.verification.fields.value?.sourceArtifact).toEqual({
        status: "verified",
        method: "exact_text",
      });
    },
  );

  it("does not turn the reporting year of a preceding amount into a range endpoint", () => {
    const quote = "to 1.25 tCO2e in 2022.";
    const observation = check(
      "Scope 1 emissions fell from 1.50 tCO2e in 2020 " + quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { year: "2022", scope: null },
      { unit: "sentence", year: "sentence" },
    );
    expect(observation.normalized?.value).toBe("1.25");
  });

  it.each([
    { outerPipes: true, shortRow: false },
    { outerPipes: true, shortRow: true },
    { outerPipes: false, shortRow: false },
    { outerPipes: false, shortRow: true },
  ])(
    "verifies text evidence that a table prints (outer pipes $outerPipes, short row $shortRow)",
    ({ outerPipes, shortRow }) => {
      const quote = "1.25 tCO2e | Scope 1 reported separately";
      const tableLines = [
        "Category | Scope 2 (kt CO2e) | Notes",
        "--- | --- | ---",
        "Buildings | " + quote,
        ...(shortRow ? ["Waste | 2.50"] : []),
      ].map((line) => (outerPipes ? "| " + line + " |" : line));
      const observation = check(
        tableLines.join("\n"),
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each([false, true])(
    "verifies a cell in an OCR table without outer pipes only when every row aligns (short row %s)",
    (shortRow) => {
      const markdown = [
        "Category | Scope 1 (tCO2e) | Notes",
        "--- | --- | ---",
        "Buildings | 1.25 | Stationary energy",
        shortRow ? "Waste | 2.50" : "Waste | 2.50 | Solid waste",
      ].join("\n");
      const observation = check(
        markdown,
        {
          id: "cell",
          page: 1,
          kind: "table",
          quote: "1.25",
          locator: { rowLabel: "Buildings", columnHeader: "Scope 1 (tCO2e)" },
        },
        {},
        { unit: "cell", scope: "cell" },
      );
      expect(observation.verification.status).toBe(
        shortRow ? "failed" : "verified",
      );
      expect(observation.normalized?.value).toBe(shortRow ? undefined : "1.25");
    },
  );
});

describe("pipeline", () => {
  it("copies only the document reference into the result", () => {
    // A source object that somehow carries extra fields (a download credential,
    // say) must not leak them into the result.
    const requestSource = {
      documentId: "doc-1",
      version: 1,
      url: "https://bucket.s3.amazonaws.com/inventory.pdf?X-Amz-Signature=abc",
    };
    const result = run(sampleResponse, pageText, requestSource);
    expect(result.source).toEqual({ documentId: "doc-1", version: 1 });
    expect(JSON.stringify(result)).not.toContain("X-Amz-Signature");
  });

  it("returns the Residential value verified, with evidence, normalized to tonnes", () => {
    const result = run(sampleResponse);
    const residential = result.observations.find((o) =>
      o.printed.rowLabel?.includes("Residential"),
    )!;
    expect(residential.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(residential.normalized).toEqual({
      value: "1200.5",
      unit: "t_CO2e",
      rule: "identity@1",
    });
    const evidence = result.evidence.find(
      (e) => e.id === residential.claimEvidence.value,
    )!;
    expect(evidence).toMatchObject({
      documentId: "doc-1",
      version: 1,
      page: 1,
    });
  });

  it("stores the printed amount and reports ghgi.scope_unresolved for the unresolved-scope variant", () => {
    const result = run(unresolvedScopeResponse);
    const commercial = result.observations.find((o) =>
      o.printed.rowLabel?.includes("Commercial"),
    )!;
    expect(commercial.verification.fields.scope?.sourceArtifact).toEqual({
      status: "inconclusive",
      issue: "ghgi.scope_unresolved",
    });
    expect(commercial.normalized?.value).toBe("850.2");
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ghgi.scope_unresolved",
          observationId: commercial.observationId,
          field: "scope",
        }),
      ]),
    );
    expect(result.qualityStatus).toBe("inconclusive");
  });

  it("assigns the same observation IDs on every run of the same response", () => {
    expect(
      run(sampleResponse).observations.map((o) => o.observationId),
    ).toEqual(run(sampleResponse).observations.map((o) => o.observationId));
    expect(run(sampleResponse).observations[0].observationId).toBe("obs_1");
  });

  it("returns every candidate, including a failed one", () => {
    const saved = clone(sampleResponse);
    const data = saved.envelope.data as {
      observations: Array<{ printed: { value: string } }>;
    };
    data.observations[0].printed.value = "9999.5";
    const result = run(saved);
    expect(result.observations).toHaveLength(data.observations.length);
    expect(result.observations[0].normalized).toBeNull();
    expect(result.observations[0].parsed).toBeNull();
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "number_not_in_quote",
          observationId: "obs_1",
        }),
      ]),
    );
  });

  it("completes with zero observations for an empty candidate list", () => {
    const saved = clone(sampleResponse);
    saved.envelope.data = {
      observations: [],
      evidence: [],
      pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
    };
    const result = run(saved);
    expect(result.observations).toEqual([]);
    // Nothing was checked, so nothing can be called verified.
    expect(result.qualityStatus).toBe("inconclusive");
    expect(result.coverage.pagesWithVerifiedEvidence).toBe(0);
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "complete",
        pagesReported: [1],
      },
    ]);
    expect(extractionState(result.coverage.fields[0], 0)).toBe(
      "not_found_in_scope",
    );
    // The whole document was searched and nothing found: nothing is left to
    // do.
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: false,
    });
  });

  it("marks the field coverage unknown when the model reports nothing for it", () => {
    const saved = clone(sampleResponse);
    saved.envelope.data = { observations: [], evidence: [], pagesReviewed: [] };
    const result = run(saved);
    expect(result.qualityStatus).toBe("inconclusive");
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "unknown",
        pagesReported: [],
      },
    ]);
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  it("marks the field not_searched when the model reports no searched pages for it", () => {
    const saved = clone(sampleResponse);
    saved.envelope.data = {
      observations: [],
      evidence: [],
      pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [] }],
    };
    const result = run(saved);
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "not_searched",
        pagesReported: [],
      },
    ]);
    expect(extractionState(result.coverage.fields[0], 0)).toBe("undetermined");
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  it("marks the field coverage complete when the model searched every page", () => {
    expect(run(sampleResponse).coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "complete",
        pagesReported: [1],
      },
    ]);
  });

  it("marks the field coverage partial, and asks for processing, when the model searched part of the document", () => {
    const result = run(sampleResponse, { ...pageText, documentPages: 5 });
    expect(result.observations).toHaveLength(4);
    expect(result.issues).toEqual([]);
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "partial",
        pagesReported: [1],
      },
    ]);
    // Every value checks out, but four pages were never searched.
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
      counts: { candidates: 4, verified: 4 },
    });
  });

  it("drops the pages outside the document from what the field reports", () => {
    const saved = clone(sampleResponse);
    (saved.envelope.data as CandidateOutput).pagesReviewed = [
      { fieldId: "ghgi.emissions_cell", pages: [0, 1, 7] },
    ];
    const result = run(saved);
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "complete",
        pagesReported: [1],
      },
    ]);
  });

  it("marks the field coverage unknown when every page it reports is outside the document", () => {
    const saved = clone(sampleResponse);
    (saved.envelope.data as CandidateOutput).pagesReviewed = [
      { fieldId: "ghgi.emissions_cell", pages: [7] },
    ];
    expect(run(saved).coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "unknown",
        pagesReported: [],
      },
    ]);
  });

  it("keeps coverage apart from verification when the only candidate fails", () => {
    // The model reads 850.2; the page prints 805.2.
    const saved = clone(sampleResponse);
    const data = saved.envelope.data as CandidateOutput;
    data.observations = [data.observations[1]];
    const pt: PageTextResult = withOcrArtifacts({
      ...pageText,
      pages: new Map(
        [...pageText.pages].map(([n, p]) => [
          n,
          { ...p, text: p.text.replace("850.2", "805.2") },
        ]),
      ),
    });
    const result = run(saved, pt);
    expect(result.observations[0].printed.value).toBe("850.2");
    expect(result.observations[0].verification.status).toBe("failed");
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "complete",
        pagesReported: [1],
      },
    ]);
  });

  it("counts a page once when one field reports it in several entries", () => {
    const saved = clone(sampleResponse);
    (saved.envelope.data as CandidateOutput).pagesReviewed = [
      { fieldId: "ghgi.emissions_cell", pages: [3, 1] },
      { fieldId: "ghgi.emissions_cell", pages: [1, 2] },
    ];
    const result = run(saved, { ...pageText, documentPages: 3 });
    expect(result.coverage.modelReportedReviewed).toBe(3);
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        coverage: "complete",
        pagesReported: [1, 2, 3],
      },
    ]);
  });

  it("throws invalid_model_output when the candidates do not match the adapter schema", () => {
    expect(() => parseCandidates(ghgiAdapter, { rows: [] })).toThrow(
      expect.objectContaining({ code: "invalid_model_output" }),
    );
  });

  it("summarizes counts", () =>
    // One unresolved scope: for more processing, not for a person.
    expect(summarize(run(unresolvedScopeResponse))).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
      counts: { candidates: 4, verified: 3, inconclusive: 1 },
    }));

  it("counts distinct pages cited by a verified value", () => {
    expect(run(sampleResponse).coverage).toMatchObject({
      pagesWithVerifiedEvidence: 1,
      documentPages: 1,
    });
  });

  it("renumbers issue IDs i1..in", () => {
    const ids = run(unresolvedScopeResponse).issues.map((i) => i.id);
    expect(ids).toEqual(ids.map((_, i) => `i${i + 1}`));
  });

  it("keeps each observation's field ID", () => {
    const result = run(sampleResponse);
    expect(result.observations.length).toBeGreaterThan(0);
    for (const o of result.observations) {
      expect(o.fieldId).toBe("ghgi.emissions_cell");
    }
  });

  it("throws invalid_model_output for a field ID the adapter does not declare", () => {
    const saved = clone(sampleResponse);
    (saved.envelope.data as CandidateOutput).observations[0].fieldId = "row_1";
    expect(() => parseCandidates(ghgiAdapter, saved.envelope.data)).toThrow(
      expect.objectContaining({ code: "invalid_model_output" }),
    );
  });

  it("throws invalid_model_output for a printed key the adapter does not declare", () => {
    const saved = clone(sampleResponse);
    Object.assign(
      (saved.envelope.data as CandidateOutput).observations[0].printed,
      { extra: "x" },
    );
    expect(() => parseCandidates(ghgiAdapter, saved.envelope.data)).toThrow(
      expect.objectContaining({ code: "invalid_model_output" }),
    );
  });

  it("copies componentOf from the candidate", () => {
    const saved = clone(sampleResponse);
    (
      saved.envelope.data as {
        observations: Array<{ componentOf: number | null }>;
      }
    ).observations[2].componentOf = 0;
    const result = run(saved);
    expect(result.observations.map((o) => o.componentOf)).toEqual([
      null,
      null,
      0,
      null,
    ]);
    const mismatch = result.issues.find(
      (i) => i.code === "ghgi.total_mismatch",
    );
    expect(mismatch).toMatchObject({ observationId: "obs_1" });
    expect(mismatch?.id).toMatch(/^i\d+$/);
    expect(result.issues.map((i) => i.id)).toEqual(
      result.issues.map((_, i) => `i${i + 1}`),
    );
  });

  it("gives unsupported_unit for a verified unit that is not a CO2e unit, without throwing", () => {
    const saved = clone(sampleResponse);
    const data = saved.envelope.data as {
      observations: Array<{
        printed: { unit: string };
        interpretation: Interpretation;
      }>;
      evidence: Array<{ id: string; quote: string }>;
    };
    data.observations[0].printed.unit = "tCO2";
    data.observations[0].interpretation.unit = "other";
    data.evidence[0].quote = data.evidence[0].quote.replace("tCO2e", "tCO2");
    const pt = {
      ...pageText,
      pages: new Map(
        [...pageText.pages].map(([n, p]) => [
          n,
          { ...p, text: p.text.replace("1200.5 tCO2e", "1200.5 tCO2") },
        ]),
      ),
    };
    const result = run(saved, pt);
    const first = result.observations[0];
    expect(first.normalized).toBeNull();
    expect(first.verification.status).not.toBe("verified");
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unsupported_unit",
          observationId: "obs_1",
        }),
      ]),
    );
  });
  describe("conversion chosen by the field", () => {
    const scopeRow = (
      value: string,
      unit: string | null,
      quote: string,
      unitRead = unitReading(unit),
      number = numberReading(value),
    ): SavedResponse => ({
      ...sampleResponse,
      envelope: {
        data: {
          observations: [
            {
              fieldId: "ghgi.emissions_cell",
              valueKind: "value",
              printed: {
                value,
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
              interpretation: {
                ...AFFIRMED_AMOUNT,
                number,
                unit: unitRead,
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
          pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
        },
      },
    });
    const onPage = (text: string): PageTextResult =>
      withOcrArtifacts({
        pages: new Map([[1, { page: 1, text, tables: [] }]]),
        documentPages: 1,
        producer: "test",
      });
    // The real two-field test adapter comes later; this one keeps the GHGI
    // schema, prompt and scope notation but its field converts nothing.
    const { conversion: _conversion, ...ghgiField } = ghgiAdapter.fields[0];
    const unconverted: ExtractionAdapter = {
      ...ghgiAdapter,
      fields: [ghgiField],
    };

    it("converts 100.000,00 kg CO2e to 100 t_CO2e through the GHGI field", () => {
      const quote = "Scope 1 emissions: 100.000,00 kg CO2e";
      const result = run(
        scopeRow("100.000,00", "kg CO2e", quote, undefined, "100000.00"),
        onPage(quote),
      );
      const o = result.observations[0];
      expect(o.verification.fields.unit?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(o.parsed).toEqual({
        value: "100000",
        unit: "kg_CO2e",
      });
      expect(o.normalized).toEqual({
        value: "100",
        unit: "t_CO2e",
        rule: "kg_to_t@1",
      });
    });

    it("keeps the parsed number and no normalized value for a field without conversion", () => {
      const quote = "Scope 1 emissions: 125,000";
      const result = run(
        scopeRow("125,000", null, quote),
        onPage(quote),
        undefined,
        unconverted,
      );
      const o = result.observations[0];
      expect(o.parsed).toEqual({
        value: "125000",
        unit: null,
      });
      expect(o.normalized).toBeNull();
      expect(o.verification.fields.value?.sourceArtifact.status).toBe(
        "verified",
      );
      expect(result.issues).toEqual([]);
    });

    it("leaves the same unitless amount inconclusive for the GHGI field", () => {
      const quote = "Scope 1 emissions: 125,000";
      const o = run(scopeRow("125,000", null, quote), onPage(quote))
        .observations[0];
      expect(o.verification.fields.unit?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "unsupported_unit",
      });
      expect(o.parsed).toBeNull();
    });

    it.each([
      ["MWh", { status: "verified", method: "in_quote" }],
      ["kWh", { status: "inconclusive", issue: "visual_review_required" }],
    ] as const)(
      "keeps the unit %s as text and verifies it only as printed for a field without conversion",
      (unit, outcome) => {
        const quote = "Scope 1 emissions: 125,000 MWh";
        const result = run(
          scopeRow("125,000", unit, quote, null),
          onPage(quote),
          undefined,
          unconverted,
        );
        const o = result.observations[0];
        expect(o.verification.fields.value?.sourceArtifact.status).toBe(
          "verified",
        );
        expect(o.verification.fields.unit?.sourceArtifact).toEqual(outcome);
        expect(o.verification.status).toBe(outcome.status);
        expect(o.parsed).toEqual({
          value: "125000",
          unit,
        });
        expect(o.normalized).toBeNull();
      },
    );
  });

  it("is inconclusive, with an issue, when the unit is null", () => {
    const saved = clone(sampleResponse);
    const [observation] = (saved.envelope.data as CandidateOutput).observations;
    observation.printed.unit = null;
    observation.interpretation.unit = null;
    const result = run(saved);
    const first = result.observations[0];
    expect(first.verification.fields.unit?.sourceArtifact).toEqual({
      status: "inconclusive",
      issue: "unsupported_unit",
    });
    expect(first.verification.status).toBe("inconclusive");
    expect(first.parsed).toBeNull();
    expect(first.normalized).toBeNull();
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unsupported_unit",
          observationId: "obs_1",
          field: "unit",
          kind: "processing",
        }),
      ]),
    );
    // A missing unit is for another reading to find, not for a person.
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  describe("with a verified value whose unit is inconclusive", () => {
    const singleRow = (
      value: string,
      unit: string,
      quote: string,
    ): SavedResponse => ({
      ...sampleResponse,
      envelope: {
        data: {
          observations: [
            {
              fieldId: "ghgi.emissions_cell",
              valueKind: "value",
              printed: {
                value,
                scale: null,
                unit,
                scope: "Scope1",
                year: null,
                rowLabel: "Residential buildings",
                reference: null,
              },
              claimEvidence: {
                value: "e1",
                unit: "e1",
                scope: "e1",
                year: null,
                rowLabel: "e1",
                reference: null,
              },
              componentOf: null,
              group: null,
              interpretation: { ...AFFIRMED_AMOUNT, number: value },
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
          pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
        },
      },
    });
    const textPage = (text: string): PageTextResult =>
      withOcrArtifacts({
        pages: new Map([[1, { page: 1, text, tables: [] }]]),
        documentPages: 1,
        producer: "test",
      });

    it("does not convert and adds no issue", () => {
      const parsed = parseCandidates(
        ghgiAdapter,
        singleRow("1200.5", "tCO2e", "Residential buildings 1200.5 tCO2e")
          .envelope.data,
      );
      const page = textPage("Residential buildings 1200.5 tCO2e");
      const verification = verifyObservations(
        parsed.output,
        page.pages,
        defaultTextMatch,
        ghgiAdapter,
        page.sourceArtifacts,
        page.documentPages,
      ).map((v) => ({
        ...v,
        fields: { ...v.fields, unit: { status: "inconclusive" as const } },
      }));
      const conversion = convertObservations(parsed, verification, ghgiAdapter);
      expect(conversion[0]).toMatchObject({
        parsed: null,
        normalized: null,
        issues: [],
      });
    });
  });
});

describe("adapter check issues reach the status (R26)", () => {
  const text =
    "Total Scope 1 emissions: 100 tCO2e in 2022.\nI.1.1 Residential Scope 1: 40 tCO2e here.\nZ.9.9 Commercial Scope 1: 35 tCO2e here.";
  const quotes = [
    "Total Scope 1 emissions: 100 tCO2e",
    "I.1.1 Residential Scope 1: 40 tCO2e",
    "Z.9.9 Commercial Scope 1: 35 tCO2e",
  ];
  const rows: Array<[string, number | null, string | null]> = [
    ["100", null, null],
    ["40", 0, "I.1.1"],
    ["35", 0, "Z.9.9"],
  ];
  const saved: SavedResponse = {
    ...sampleResponse,
    envelope: {
      data: {
        observations: rows.map(([value, componentOf, reference], i) => ({
          fieldId: "ghgi.emissions_cell",
          valueKind: "value",
          printed: {
            value,
            scale: null,
            unit: "tCO2e",
            scope: "Scope 1",
            year: null,
            rowLabel: null,
            reference,
          },
          claimEvidence: {
            value: `e${i}`,
            unit: `e${i}`,
            scope: `e${i}`,
            year: null,
            rowLabel: null,
            reference: reference ? `e${i}` : null,
          },
          componentOf,
          group: null,
          interpretation: { ...AFFIRMED_AMOUNT, number: value },
        })),
        evidence: quotes.map((quote, i) => ({
          id: `e${i}`,
          page: 1,
          printedPageLabel: null,
          kind: "text",
          quote,
          locator: null,
        })),
        pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
      },
    },
  };
  const pt: PageTextResult = withOcrArtifacts({
    pages: new Map([[1, { page: 1, text, tables: [] }]]),
    documentPages: 1,
    producer: "test",
  });

  it("flags the unknown reference field and the mismatched total", () => {
    const result = run(saved, pt);
    const [total, known, unknown] = result.observations;
    expect(result.issues.map((i) => [i.code, i.observationId])).toEqual(
      expect.arrayContaining([
        ["ghgi.total_mismatch", "obs_1"],
        ["ghgi.unknown_reference", "obs_3"],
      ]),
    );
    expect(total.verification.status).toBe("inconclusive");
    expect(total.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(total.verification.fields.unit?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(unknown.verification.fields.reference?.sourceArtifact).toEqual({
      status: "inconclusive",
      issue: "ghgi.unknown_reference",
    });
    expect(unknown.verification.status).toBe("inconclusive");
    expect(known.verification.fields.reference?.sourceArtifact).toEqual({
      status: "verified",
      method: "in_quote",
    });
    expect(result.qualityStatus).toBe("inconclusive");
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
      counts: { verified: 1, inconclusive: 2 },
    });
  });
});

describe("a reported notation instead of a number", () => {
  const FIELD = "ghgi.emissions_cell";
  const HEADER = "Scope 1 (tCO2e)";
  interface Row {
    value: string;
    valueKind: "value" | "notation";
    quote: string;
    kind?: "text" | "table";
    unit?: string | null;
    scope?: string | null;
  }
  const tablePage = (rows: Array<[string, string]>): PageTextResult =>
    withOcrArtifacts({
      pages: new Map([
        [
          1,
          {
            page: 1,
            text: "...",
            tables: [{ id: "t1", headers: ["Sector", HEADER], rows }],
          },
        ],
      ]),
      documentPages: 1,
      producer: "test",
    });
  const prosePage = (text: string): PageTextResult =>
    withOcrArtifacts({
      pages: new Map([[1, { page: 1, text, tables: [] }]]),
      documentPages: 1,
      producer: "test",
    });
  const candidates = (rows: Row[]): CandidateOutput => ({
    observations: rows.map((row, i) => ({
      fieldId: FIELD,
      valueKind: row.valueKind,
      printed: {
        value: row.value,
        scale: null,
        unit: row.unit ?? null,
        scope: row.scope === undefined ? "Scope 1" : row.scope,
        year: null,
        rowLabel: null,
        reference: null,
      },
      claimEvidence: {
        value: `e${i}`,
        unit: row.unit ? `e${i}` : null,
        scope: row.scope === null ? null : `e${i}`,
        year: null,
        rowLabel: null,
        reference: null,
      },
      componentOf: null,
      group: null,
      interpretation: {
        ...(row.valueKind === "notation"
          ? AFFIRMED_TEXT
          : { ...AFFIRMED_AMOUNT, number: numberReading(row.value) }),
        readings: {
          scope: scopeReading(row.scope === undefined ? "Scope 1" : row.scope),
          year: null,
        },
        unit: unitReading(row.unit),
      },
    })),
    evidence: rows.map((row, i) => ({
      id: `e${i}`,
      page: 1,
      printedPageLabel: null,
      kind: row.kind ?? "text",
      quote: row.quote,
      locator:
        row.kind === "table"
          ? { rowLabel: "Residential", columnHeader: HEADER }
          : null,
    })),
    pagesReviewed: [{ fieldId: FIELD, pages: [1] }],
  });
  const runRows = (
    rows: Row[],
    pt: PageTextResult,
    adapter: ExtractionAdapter = ghgiAdapter,
  ) =>
    run(
      { ...sampleResponse, envelope: { data: candidates(rows) } },
      pt,
      undefined,
      adapter,
    );
  const notationCell: Row = {
    value: "NE",
    valueKind: "notation",
    quote: "NE",
    kind: "table",
  };

  it("keeps a verified notation without parsing or converting it", () => {
    const result = runRows([notationCell], tablePage([["Residential", "NE"]]));
    const [o] = result.observations;
    expect(o.notation).toBe("NE");
    expect(o.parsed).toBeNull();
    expect(o.normalized).toBeNull();
    expect(o.verification.status).toBe("verified");
    // A number without a unit would raise unsupported_unit; a notation has none.
    expect(result.issues).toEqual([]);
    expect(result.coverage.pagesWithVerifiedEvidence).toBe(1);
  });

  it("gives a number observation no notation", () => {
    const { observations } = run(sampleResponse);
    expect(observations.length).toBeGreaterThan(0);
    for (const o of observations) expect(o.notation).toBeNull();
  });

  it("still applies the scope check to a notation", () => {
    const result = runRows(
      [{ ...notationCell, scope: null }],
      tablePage([["Residential", "NE"]]),
    );
    expect(result.issues.map((i) => [i.code, i.field])).toEqual([
      ["ghgi.scope_unresolved", "scope"],
    ]);
    expect(result.observations[0].verification.status).toBe("inconclusive");
  });

  it("marks the field found when the only candidate is a notation", () => {
    const result = runRows(
      [{ value: "NO", valueKind: "notation", quote: "Waste: 850.2 tCO2e" }],
      prosePage("Waste: 850.2 tCO2e"),
    );
    expect(
      result.observations[0].verification.fields.value?.sourceArtifact,
    ).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(result.coverage.fields).toEqual([
      { fieldId: FIELD, coverage: "complete", pagesReported: [1] },
    ]);
    expect(
      extractionState(result.coverage.fields[0], result.observations.length),
    ).toBe("found");
  });

  it("never verifies an amount labelled as a notation", () => {
    const table = runRows(
      [{ ...notationCell, value: "850.2", quote: "850.2" }],
      tablePage([["Residential", "850.2"]]),
    );
    const quote = "Scope 1 Residential buildings: 850.2";
    const prose = runRows(
      [{ value: "850.2", valueKind: "notation", quote }],
      prosePage(quote),
    );
    for (const result of [table, prose]) {
      const [o] = result.observations;
      expect(o.verification.fields.value?.sourceArtifact).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(o.verification.status).not.toBe("verified");
    }
  });

  it("rejects a notation on a field that does not accept notations", () => {
    const withoutNotations: ExtractionAdapter = {
      ...ghgiAdapter,
      fields: ghgiAdapter.fields.map(({ notations: _n, ...field }) => field),
    };
    expect(() =>
      parseCandidates(withoutNotations, candidates([notationCell])),
    ).toThrow(expect.objectContaining({ code: "invalid_model_output" }));
    expect(() =>
      parseCandidates(ghgiAdapter, candidates([notationCell])),
    ).not.toThrow();
  });
});

describe("who resolves an issue: its kind, reviewRequired and processingRequired", () => {
  type Observation = CandidateOutput["observations"][number];
  const FIELD = "ghgi.emissions_cell";
  const HEADERS = ["Sector", "Scope 1 (tCO2e)", "Scope 2 (tCO2e)"];

  const runOne = (
    markdown: string,
    printed: Partial<Observation["printed"]>,
    evidence: Omit<CandidateOutput["evidence"][number], "id" | "page">,
    interpretation: Interpretation,
  ) => {
    const { scale = null, ...full } = {
      value: "1200",
      unit: "tCO2e",
      scope: "Scope 1",
      year: null,
      rowLabel: null,
      reference: null,
      ...printed,
    };
    const data: CandidateOutput = {
      observations: [
        {
          fieldId: FIELD,
          valueKind: "value",
          printed: { ...full, scale },
          claimEvidence: Object.fromEntries(
            Object.entries(full).map(([claim, text]) => [
              claim,
              text === null ? null : "e1",
            ]),
          ),
          componentOf: null,
          group: null,
          // The scope and unit readings name what is printed.
          interpretation: {
            number: numberReading(full.value),
            ...interpretation,
            readings: {
              ...interpretation.readings,
              scope: scopeReading(full.scope),
            },
            unit: unitReading(full.unit),
          },
        },
      ],
      evidence: [{ id: "e1", page: 1, ...evidence }],
      pagesReviewed: [{ fieldId: FIELD, pages: [1] }],
    };
    return run(
      { ...sampleResponse, envelope: { data } },
      pageTextFromOcrResult({
        ...sampleOcr,
        markdown: "<!-- page: 1 -->\n" + markdown,
      }),
    );
  };

  /** One observation whose claims all cite the quoted sentence. */
  const sentence = (
    text: string,
    printed: Partial<Observation["printed"]> = {},
    interpretation: Interpretation = AFFIRMED_AMOUNT,
    quote = text,
  ) =>
    runOne(
      text,
      printed,
      { printedPageLabel: null, kind: "text", quote, locator: null },
      interpretation,
    );

  /** One observation read from the Scope 2 cell of a one-row table. */
  const scope2Cell = (printed: Partial<Observation["printed"]>) =>
    runOne(
      [
        `| ${HEADERS.join(" | ")} |`,
        "| --- | --- | --- |",
        "| Residential buildings | 1200 | 8.75 |",
      ].join("\n"),
      { value: "8.75", ...printed },
      {
        printedPageLabel: null,
        kind: "table",
        quote: "8.75",
        locator: {
          rowLabel: "Residential buildings",
          columnHeader: HEADERS[2],
        },
      },
      AFFIRMED_AMOUNT,
    );

  const kinds = (result: ReturnType<typeof run>) =>
    result.issues.map((i) => [i.code, i.field, i.kind]);
  const flags = (result: ReturnType<typeof run>) => {
    const { reviewRequired, processingRequired } = summarize(result);
    return { reviewRequired, processingRequired };
  };
  const PLAIN = "Scope 1 emissions were 1200 tCO2e.";

  // The first reading was wrong about the value; the document may still hold
  // it, so a second reading looks again.
  describe("a failed observation asks for another reading", () => {
    it.each([
      ["a number that is not in its quote", PLAIN, "1800"],
      [
        "a number copied without its separator",
        "Scope 1 emissions were 1,200 tCO2e.",
        "1200",
      ],
    ])("gives every issue of %s the kind processing", (_case, text, value) => {
      const result = sentence(text, { value });
      expect(result.observations[0].verification.status).toBe("failed");
      expect(kinds(result)).toEqual([
        ["number_not_in_quote", "value", "processing"],
        ["visual_review_required", "unit", "processing"],
        ["visual_review_required", "scope", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    // The citation was not found; the page does not contradict the value.
    it("gives every issue of a quote that is not on the page the kind processing", () => {
      const result = sentence(
        PLAIN,
        {},
        AFFIRMED_AMOUNT,
        "Scope 1 was 1200 tCO2e.",
      );
      expect(result.observations[0].verification.status).toBe("failed");
      expect(kinds(result)).toEqual([
        ["quote_not_on_page", "value", "processing"],
        ["visual_review_required", "unit", "processing"],
        ["visual_review_required", "scope", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    /** The sample rows without their row labels: each verifies on page 1. */
    const sampleRows = (
      count: number,
      wrongPage: (index: number) => boolean,
      value?: string,
    ) => {
      const saved = clone(sampleResponse);
      const data = saved.envelope.data as CandidateOutput;
      data.observations = data.observations.slice(0, count).map((o) => ({
        ...o,
        printed: {
          ...o.printed,
          rowLabel: null,
          value: value ?? o.printed.value,
        },
        claimEvidence: { ...o.claimEvidence, rowLabel: null },
      }));
      data.evidence = data.evidence
        .slice(0, count)
        .map((e, index) => (wrongPage(index) ? { ...e, page: 2 } : e));
      return run(saved);
    };

    it("asks for processing when every observation cites the wrong page", () => {
      const result = sampleRows(3, () => true);
      expect(result.observations.map((o) => o.verification.status)).toEqual([
        "failed",
        "failed",
        "failed",
      ]);
      expect(
        result.issues
          .filter((i) => i.code === "quote_not_on_page")
          .map((i) => [i.observationId, i.kind]),
      ).toEqual([
        ["obs_1", "processing"],
        ["obs_2", "processing"],
        ["obs_3", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("asks for processing when every observation failed on its number", () => {
      const result = sampleRows(4, () => false, "999.9");
      expect(result.observations.map((o) => o.verification.status)).toEqual([
        "failed",
        "failed",
        "failed",
        "failed",
      ]);
      expect(
        result.issues
          .filter((i) => i.code === "number_not_in_quote")
          .map((i) => i.kind),
      ).toEqual(["processing", "processing", "processing", "processing"]);
      expect(new Set(result.issues.map((i) => i.kind))).toEqual(
        new Set(["processing"]),
      );
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("gives one wrong page the kind processing when no other observation failed", () => {
      const result = sampleRows(4, (index) => index === 1);
      expect(result.observations.map((o) => o.verification.status)).toEqual([
        "verified",
        "failed",
        "verified",
        "verified",
      ]);
      expect(
        result.issues.map((i) => [i.code, i.observationId, i.kind]),
      ).toEqual([
        ["quote_not_on_page", "obs_2", "processing"],
        ["visual_review_required", "obs_2", "processing"],
        ["visual_review_required", "obs_2", "processing"],
      ]);
    });
  });

  describe("an interpretation the field does not accept is excluded", () => {
    it.each<[string, string, string, Partial<Interpretation>]>([
      [
        "a per-resident amount",
        "Scope 1 emissions were 12 tCO2e for each resident.",
        "12",
        { quantity: ["per_unit"] },
      ],
      [
        "a negation",
        "Scope 1 emissions were NOT 1200 tCO2e.",
        "1200",
        { statement: "negated" },
      ],
      [
        "a condition",
        "Scope 1 emissions would be 1200 tCO2e under the plan.",
        "1200",
        { statement: "conditional" },
      ],
      [
        "an approximate amount",
        "Scope 1 emissions were approximately 12 tCO2e.",
        "12",
        { quantity: ["absolute", "approximate"] },
      ],
    ])("excludes %s", (_case, text, value, reading) => {
      const result = sentence(
        text,
        { value },
        { ...AFFIRMED_AMOUNT, ...reading },
      );
      expect(
        result.observations[0].verification.fields.value?.sourceArtifact.status,
      ).toBe("inconclusive");
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "excluded"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });
  });

  // Code found the scale unsupported, so it does not reject the reading: a
  // second reading looks again (see `acceptanceOf`).
  it("keeps a per-resident amount whose scale is missing from the quote for processing", () => {
    const result = sentence(
      "Scope 1 emissions were 12 tCO2e for each resident.",
      { value: "12", scale: "million" },
      { ...AFFIRMED_AMOUNT, quantity: ["per_unit"], multiplier: 1_000_000 },
    );
    expect(result.observations[0].acceptance).toBe("undetermined");
    expect(kinds(result)).toEqual([
      ["interpretation_unsupported", "value", "processing"],
      ["interpretation_flagged", "value", "processing"],
    ]);
    expect(flags(result)).toEqual({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  describe("an observation whose reading is rejected is left out", () => {
    const PER_RESIDENT = "Emissions were 12 tCO2e for each resident.";

    it("excludes its other issues too", () => {
      const result = sentence(
        PER_RESIDENT,
        { value: "12", scope: null },
        { ...AFFIRMED_AMOUNT, quantity: ["per_unit"] },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "excluded"],
        ["ghgi.scope_unresolved", "scope", "excluded"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });

    it("excludes a negation whose cited words are in the quote", () => {
      const result = sentence(
        "Scope 1 emissions were NOT 1200 tCO2e.",
        {},
        { ...AFFIRMED_AMOUNT, statement: "negated", reasonQuote: "were NOT" },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "excluded"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });

    // The year attribute accepts only the period the value covers.
    it("excludes a value whose printed year is read as another date", () => {
      const result = sentence(
        "In 2023 Scope 1 emissions were 1200 tCO2e.",
        { year: "2023" },
        { ...AFFIRMED_AMOUNT, readings: { scope: "1", year: "other" } },
      );
      expect(result.observations[0].acceptance).toBe("rejected");
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "year", "excluded"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });

    // Code found the model's reason unsupported, so it has cause to doubt the
    // rejection: a second reading looks again.
    it("does not treat a negation whose cited words are not in the quote as rejected", () => {
      const result = sentence(
        PLAIN,
        {},
        { ...AFFIRMED_AMOUNT, statement: "negated", reasonQuote: "were NOT" },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_unsupported", "value", "processing"],
        ["interpretation_flagged", "value", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("keeps them for processing when the reading is only unclear", () => {
      const result = sentence(
        PER_RESIDENT,
        { value: "12", scope: null },
        { ...AFFIRMED_AMOUNT, statement: "unclear" },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "processing"],
        ["ghgi.scope_unresolved", "scope", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    // The words that made the model reject the reading are not on the page,
    // so the rejection rests on a quote code could not find: the page may
    // hold a valid absolute amount, and a second reading looks again.
    it("keeps a rejected reading for processing when its citation was not found", () => {
      const result = sentence(
        "Scope 1 emissions were 1200 tCO2e.",
        { value: "1200" },
        { ...AFFIRMED_AMOUNT, quantity: ["per_unit"] },
        "Scope 1 emissions were 1200 tCO2e for each resident.",
      );
      expect(result.observations[0].verification.status).toBe("failed");
      expect(new Set(result.issues.map((i) => i.kind))).toEqual(
        new Set(["processing"]),
      );
      expect(kinds(result)).toContainEqual([
        "quote_not_on_page",
        "value",
        "processing",
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });
  });

  describe("an uncertain interpretation needs more processing", () => {
    it.each<[string, Partial<Interpretation>]>([
      ["an unclear statement", { statement: "unclear" }],
      ["an empty quantity set", { quantity: [] }],
      ["a missing quantity on an amount", { quantity: null }],
      [
        "an unclear statement with no quantity",
        { statement: "unclear", quantity: [] },
      ],
      // A reading the rule needs is uncertain, so nothing is rejected.
      [
        "a negation of an amount of no kind",
        { statement: "negated", quantity: [] },
      ],
      [
        "an unclear statement about a per-resident amount",
        { statement: "unclear", quantity: ["per_unit"] },
      ],
    ])("gives %s the kind processing", (_case, reading) => {
      const result = sentence(PLAIN, {}, { ...AFFIRMED_AMOUNT, ...reading });
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("gives a year read as unclear the kind processing", () => {
      const result = sentence(
        "In 2023 Scope 1 emissions were 1200 tCO2e.",
        { year: "2023" },
        { ...AFFIRMED_AMOUNT, readings: { scope: "1", year: "unclear" } },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "year", "processing"],
      ]);
    });

    it("gives a reason quote that is not in the cited quote the kind processing", () => {
      const result = sentence(
        PLAIN,
        {},
        {
          ...AFFIRMED_AMOUNT,
          reasonQuote: "for each resident",
        },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_unsupported", "value", "processing"],
      ]);
    });
  });

  describe("a unit the field cannot convert", () => {
    // Another reading can find a unit printed elsewhere (a caption, a header).
    it("gives a missing unit the kind processing", () => {
      const result = sentence("Scope 1 emissions were 1,200.", {
        value: "1,200",
        unit: null,
      });
      expect(kinds(result)).toEqual([
        ["unsupported_unit", "unit", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("gives a printed unit the model reads as one the field does not list the kind human_judgment", () => {
      const result = sentence("Scope 1 emissions were 1200 tCO2.", {
        unit: "tCO2",
      });
      expect(kinds(result)).toEqual([
        ["unsupported_unit", "unit", "human_judgment"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: true,
        processingRequired: false,
      });
    });

    it("gives a missing unit the kind processing when another claim is open too", () => {
      const result = scope2Cell({ scope: "Scope 1", unit: null });
      expect(kinds(result)).toEqual(
        expect.arrayContaining([
          ["visual_review_required", "scope", "processing"],
          ["unsupported_unit", "unit", "processing"],
        ]),
      );
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });
  });

  describe("every other unproven claim needs more processing", () => {
    it("gives a scope that its citation does not print the kind processing", () => {
      const result = scope2Cell({ scope: "Scope 1" });
      expect(
        result.observations[0].verification.fields.scope?.sourceArtifact.status,
      ).toBe("inconclusive");
      expect(kinds(result)).toEqual([
        ["visual_review_required", "scope", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("leaves nothing to process when each row prints its claims in the quote they cite", () => {
      const result = run(sampleResponse);
      expect(result.issues).toEqual([]);
      expect(summarize(result)).toEqual({
        counts: { candidates: 4, verified: 4, inconclusive: 0, failed: 0 },
        reviewRequired: false,
        processingRequired: false,
      });
    });

    it("gives ghgi.scope_unresolved the kind processing", () => {
      const result = run(unresolvedScopeResponse);
      expect(kinds(result)).toContainEqual([
        "ghgi.scope_unresolved",
        "scope",
        "processing",
      ]);
      expect(new Set(result.issues.map((i) => i.kind))).toEqual(
        new Set(["processing"]),
      );
    });

    it("gives a number the model cannot read the kind processing", () => {
      const result = sentence(
        "Scope 1 emissions were 1,200 tCO2e.",
        { value: "1,200" },
        { ...AFFIRMED_AMOUNT, number: null },
      );
      expect(kinds(result)).toEqual([
        ["interpretation_flagged", "value", "processing"],
      ]);
    });

    it("gives an unknown reference the kind processing", () => {
      const result = sentence("Z.9.9 Commercial Scope 1: 1200 tCO2e here.", {
        reference: "Z.9.9",
      });
      expect(kinds(result)).toEqual([
        ["ghgi.unknown_reference", "reference", "processing"],
      ]);
    });

    it("gives a total that its components do not add up to the kind processing", () => {
      const saved = clone(sampleResponse);
      (saved.envelope.data as CandidateOutput).observations[2].componentOf = 0;
      const mismatch = run(saved).issues.find(
        (i) => i.code === "ghgi.total_mismatch",
      );
      expect(mismatch).toMatchObject({
        observationId: "obs_1",
        kind: "processing",
      });
    });
  });

  describe("summarize", () => {
    /** An empty result; `pages` null is no report for the field. */
    const empty = (pages: number[] | null, documentPages = 1) => {
      const saved = clone(sampleResponse);
      saved.envelope.data = {
        observations: [],
        evidence: [],
        pagesReviewed: pages === null ? [] : [{ fieldId: FIELD, pages }],
      };
      return run(saved, { ...pageText, documentPages });
    };

    it("asks for nothing when every observation is verified and every field was searched", () => {
      const result = scope2Cell({ scope: "Scope 2" });
      expect(result.issues).toEqual([]);
      expect(summarize(result)).toEqual({
        counts: { candidates: 1, verified: 1, inconclusive: 0, failed: 0 },
        reviewRequired: false,
        processingRequired: false,
      });
    });

    it("asks for nothing when the result is empty and the whole document was searched", () => {
      const result = empty([1]);
      expect(result.qualityStatus).toBe("inconclusive");
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });

    it.each<[string, number[] | null, number]>([
      ["no report for the field", null, 1],
      ["no page searched", [], 1],
      ["part of the document searched", [1], 5],
      ["only pages outside the document", [7], 1],
    ])(
      "asks for processing, not for a person, when the result is empty with %s",
      (_case, pages, documentPages) => {
        expect(flags(empty(pages, documentPages))).toEqual({
          reviewRequired: false,
          processingRequired: true,
        });
      },
    );

    it.each<CoverageState>(["not_searched", "partial", "unknown"])(
      "asks for processing when another field's coverage is %s, beside a verified observation",
      (coverage) => {
        const verified = scope2Cell({ scope: "Scope 2" });
        expect(
          flags({
            ...verified,
            coverage: {
              ...verified.coverage,
              fields: [
                ...verified.coverage.fields,
                { fieldId: "other", coverage, pagesReported: [] },
              ],
            },
          }),
        ).toEqual({ reviewRequired: false, processingRequired: true });
      },
    );

    it("gives every issue a kind", () => {
      for (const saved of [sampleResponse, unresolvedScopeResponse])
        for (const issue of run(saved).issues)
          expect(["human_judgment", "processing", "excluded"]).toContain(
            issue.kind,
          );
    });
  });
});

describe("componentOf", () => {
  const observationCount = sampleResponse.envelope.data.observations.length;
  /** The recorded response with `componentOf` set by position; the rest stays as recorded. */
  const withComponentOf = (componentOf: Record<number, number>) => {
    const saved = clone(sampleResponse);
    for (const [index, total] of Object.entries(componentOf))
      saved.envelope.data.observations[Number(index)].componentOf = total;
    return run(saved);
  };
  const invalid = (result: ReturnType<typeof run>) =>
    result.issues.filter((issue) => issue.code === "invalid_component");
  const statuses = (result: ReturnType<typeof run>) =>
    result.observations.map((o) => o.verification.status);
  const baseline = run(sampleResponse);

  it("starts from a recorded response whose second observation is verified", () => {
    expect(observationCount).toBeGreaterThanOrEqual(3);
    expect(statuses(baseline)[1]).toBe("verified");
    expect(invalid(baseline)).toEqual([]);
  });

  it("reports an index past the end and keeps the other observations", () => {
    const result = withComponentOf({ 1: observationCount });
    expect(invalid(result)).toEqual([
      expect.objectContaining({
        code: "invalid_component",
        kind: "processing",
        observationId: "obs_2",
        detail: { check: "out_of_range", componentOf: observationCount },
      }),
    ]);
    expect(invalid(result)[0].field).toBeUndefined();
    const [, second] = result.observations;
    expect(second.verification.status).toBe("inconclusive");
    expect(second.verification.fields.value?.sourceArtifact.status).toBe(
      "verified",
    );
    expect(statuses(result).filter((_, index) => index !== 1)).toEqual(
      statuses(baseline).filter((_, index) => index !== 1),
    );
  });

  it("reports a negative index", () => {
    expect(invalid(withComponentOf({ 1: -1 }))[0].detail).toEqual({
      check: "out_of_range",
      componentOf: -1,
    });
  });

  it("reports an observation that points at itself", () => {
    expect(invalid(withComponentOf({ 1: 1 }))).toEqual([
      expect.objectContaining({
        observationId: "obs_2",
        detail: { check: "own_position", componentOf: 1 },
      }),
    ]);
  });

  it("raises no total mismatch for a broken reference", () => {
    for (const total of [observationCount, 1]) {
      const { issues } = withComponentOf({ 1: total });
      expect(issues.map((issue) => issue.code)).not.toContain(
        "ghgi.total_mismatch",
      );
    }
  });

  it("leaves a reference to another observation alone", () => {
    expect(invalid(withComponentOf({ 1: 0 }))).toEqual([]);
  });

  it("does not flag two observations that point at each other", () => {
    expect(invalid(withComponentOf({ 0: 1, 1: 0 }))).toEqual([]);
  });
});

describe("a table with several years", () => {
  // The request asks for one inventory year (`context.reportingYear`), but no
  // code selects it yet: the model reading that does is planned for PR 3. Until
  // then every year of the table comes back, each value with its own year.
  const page = buildPageText(
    [
      {
        page: 1,
        markdown: [
          "| Expanded GHG Emissions Summary Table | | | |",
          "| --- | --- | --- | --- |",
          "| Category (mt CO2e) | 2008 | 2020 | 2022 |",
          "| Commercial | 825,000 | 817,000 | 895,000 |",
          "| Total (mtCO2e) | 6,098,900 | 5,003,200 | 5,674,100 |",
        ].join("\n"),
      },
    ],
    { documentPages: 1, producer: "test" },
  );
  const total = (id: string, value: string, year: string) => ({
    observation: {
      fieldId: "ghgi.emissions_cell",
      valueKind: "value" as const,
      printed: {
        value,
        scale: null,
        unit: "mt CO2e",
        scope: null,
        year,
        rowLabel: "Total (mtCO2e)",
        reference: null,
      },
      claimEvidence: {
        value: id,
        unit: "unit",
        scope: null,
        year: id,
        rowLabel: id,
        reference: null,
      },
      componentOf: null as number | null,
      group: null,
      interpretation: {
        ...AFFIRMED_AMOUNT_IN_YEAR,
        number: numberReading(value),
        unit: "t_CO2e",
        readings: { scope: null, year: "reporting" },
      },
    },
    evidence: {
      id,
      page: 1,
      printedPageLabel: null,
      kind: "table" as const,
      quote: value,
      locator: { rowLabel: "Total (mtCO2e)", columnHeader: year },
    },
  });
  // A 2020 value that the model ties to the 2022 total: the total check has to
  // skip it, since its year is not the total's.
  const otherYear = total("e3", "817,000", "2020");
  otherYear.observation.printed.rowLabel = "Commercial";
  otherYear.observation.componentOf = 1;
  otherYear.evidence.locator = { rowLabel: "Commercial", columnHeader: "2020" };
  const rows = [
    total("e1", "5,003,200", "2020"),
    total("e2", "5,674,100", "2022"),
    otherYear,
  ];
  const result = run(
    {
      ...sampleResponse,
      envelope: {
        data: {
          observations: rows.map((row) => row.observation),
          // The unit is printed once, in the corner cell over the row labels.
          evidence: [
            ...rows.map((row) => row.evidence),
            {
              id: "unit",
              page: 1,
              printedPageLabel: null,
              kind: "table" as const,
              quote: "Category (mt CO2e)",
              locator: null,
            },
          ],
          pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
        },
      },
    },
    page,
  );

  it("returns the value of each year with its own year confirmed", () => {
    expect(
      result.observations.map((o) => [
        o.printed.year,
        o.verification.fields.value?.sourceArtifact.status,
        o.verification.fields.year?.sourceArtifact.status,
      ]),
    ).toEqual([
      ["2020", "verified", "verified"],
      ["2022", "verified", "verified"],
      ["2020", "verified", "verified"],
    ]);
  });

  it("neither excludes the other year nor raises an issue about the year", () => {
    expect(result.issues.map((issue) => issue.kind)).not.toContain("excluded");
    expect(result.issues.map((issue) => issue.field)).not.toContain("year");
  });

  it("does not add a value of another year to a total", () => {
    // 817,000 is far from the total: summed, it would be a mismatch.
    expect(result.observations.map((o) => o.normalized?.value)).toEqual([
      "5003200",
      "5674100",
      "817000",
    ]);
    expect(result.observations[2].componentOf).toBe(1);
    expect(result.issues.map((issue) => issue.code)).not.toContain(
      "ghgi.total_mismatch",
    );
  });
});
