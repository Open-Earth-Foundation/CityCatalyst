import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
  summarize,
} from "@/backend/pdf-extraction/pipeline";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { buildCandidateSchema } from "@/backend/pdf-extraction/contracts";
import { SCOPE_READINGS } from "@/backend/pdf-extraction/adapters/ghgi-inventory/notation";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { savedResponseName } from "@/backend/pdf-extraction/methods/replay";
import type { SavedResponse } from "@/backend/pdf-extraction/methods/replay";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type {
  CandidateOutput,
  CheckedObservation,
  ExtractionAdapter,
  Interpretation,
  IssueDraft,
  NumberFormat,
  SourceRef,
} from "@/backend/pdf-extraction/contracts";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  scopeReading,
  signReading,
  unitReading,
} from "./fixtures/interpretations";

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
  hint?: "en-US" | "de-DE",
  source: SourceRef = { documentId: "doc-1", version: 1 },
  adapter: ExtractionAdapter = ghgiAdapter,
) {
  const parsed = parseCandidates(adapter, saved.envelope.data);
  const verification = verifyObservations(
    parsed.output,
    pt.pages,
    defaultTextMatch,
    adapter.fields,
  );
  const conversion = convertObservations(parsed, verification, adapter, hint);
  return buildCheckedResult({
    runId: "run-1",
    source,
    adapter,
    parsed,
    verification,
    conversion,
    pageText: pt,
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
    scope?: Interpretation["scope"],
    numberFormatHint?: "en-US" | "de-DE",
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
    const data: CandidateOutput = {
      observations: [
        {
          fieldId: "ghgi.emissions_cell",
          valueKind: "value",
          printed: claims,
          claimEvidence: {
            ...Object.fromEntries(adapter.claims.map((c) => [c, null])),
            value: valueEvidence.id,
            ...claimEvidence,
          },
          componentOf: null,
          group: null,
          interpretation: {
            ...(interpretation ?? {
              ...(printed.year == null
                ? AFFIRMED_AMOUNT
                : AFFIRMED_AMOUNT_IN_YEAR),
              sign: signReading(claims.value),
            }),
            scope: scope === undefined ? scopeReading(claims.scope) : scope,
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
      numberFormatHint,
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
    period: Interpretation["period"] = null,
  ): Interpretation => ({ ...AFFIRMED_AMOUNT, quantity, period });

  /** One prose observation whose scope claim cites the same sentence. */
  function scoped(
    scope: string | null,
    quote: string,
    adapter: ExtractionAdapter = ghgiAdapter,
    reading?: Interpretation["scope"],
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
    );
  }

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
      // The caller's format hint: "1,200" alone does not decide one.
      const [observation] = checkResult(
        quote,
        { id: "sentence", page: 1, kind: "text", quote },
        { value, scale, scope: null },
        { unit: "sentence" },
        [],
        ghgiAdapter,
        { ...AFFIRMED_AMOUNT, ...patch },
        undefined,
        "en-US",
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
        undefined,
        "en-US",
      ).observations[0];

    it("multiplies by the model's scale symbol in the header", () => {
      const observation = inTable(
        "Emissions (tCO2e) (k)",
        "1,200",
        { value: "1,200", scale: "k" },
        { multiplier: 1000 },
      );
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.verification.fields.unit?.status).toBe("verified");
      expect(observation.normalized).toEqual(
        expect.objectContaining({ value: "1200000", unit: "t_CO2e" }),
      );
    });

    it("verifies an amount in accounting brackets but stores nothing", () => {
      const observation = inTable(
        "Scope 1 (tCO2e)",
        "(196,407)",
        { value: "196,407" },
        { sign: "negative" },
      );
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.verification.fields.unit?.status).toBe("inconclusive");
      expect(observation.normalized).toBeNull();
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
        claims: ghgiAdapter.claims,
        scopeReadings: SCOPE_READINGS,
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
        "en-US",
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
        "en-US",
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
      expect(observation.verification.fields.unit).toEqual({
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

  it.each(["1.25E-03", "1.25e+03", "1.25e−03"])(
    "does not verify a mantissa quoted from %s",
    (cell) => {
      const observation = table(cell);
      expect(observation.verification.fields.value).toEqual({
        status: "failed",
        issue: "number_not_in_quote",
      });
      expect(observation.normalized).toBeNull();
    },
  );

  it("leaves a fully quoted scientific-notation amount inconclusive", () => {
    const observation = table("1.25E-03", { value: "1.25E-03" });
    expect(observation.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "ambiguous_number_format",
    });
    expect(observation.normalized).toBeNull();
  });

  it.each([
    ["missing", undefined, []],
    ["unknown", "unit", []],
    [
      "different column",
      "unit",
      [
        {
          id: "unit",
          page: 1,
          kind: "table",
          quote: "8.75",
          locator: { rowLabel, columnHeader: "Scope 2 (tCO2e)" },
        },
      ],
    ],
    [
      "different row",
      "unit",
      [
        {
          id: "unit",
          page: 1,
          kind: "table",
          quote: "33.5",
          locator: { rowLabel: "Commercial buildings", columnHeader: header },
        },
      ],
    ],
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
    ["text", "unit", [{ id: "unit", page: 1, kind: "text", quote: header }]],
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
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.verification.fields.unit?.status).toBe("inconclusive");
      expect(observation.normalized).toBeNull();
    },
  );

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

  it.each([
    "1.25 kt CO2e",
    "1.25 tCO2e per capita",
    "1.25 tCO2e x1000",
    "1.25 MWh",
  ])("does not inherit tCO2e from the header for %s", (cell) => {
    const observation = table(cell);
    expect(observation.verification.fields.unit?.status).not.toBe("verified");
    expect(observation.normalized).toBeNull();
  });

  it.each([
    ["1.25", "1.25", "1.25"],
    ["1.25 tCO2e", "1.25", "1.25"],
  ])("inherits a compatible table unit for %s", (cell, value, normalized) => {
    const observation = table(cell, { value });
    expect(observation.verification.status).toBe("verified");
    expect(observation.claimEvidence.unit).toBe("cell");
    expect(observation.normalized?.value).toBe(normalized);
  });

  it("leaves a unit the cell and its header print in two forms inconclusive", () => {
    // Code knows only the model's printed unit, "tonnes CO₂e"; that the
    // header's tCO2e is the same unit would be a reading.
    const observation = table("−1.250,50 tonnes CO₂e", {
      value: "−1.250,50",
      unit: "tonnes CO₂e",
    });
    expect(observation.verification.fields.value?.status).toBe("verified");
    expect(observation.verification.fields.unit).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(observation.normalized).toBeNull();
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

  it.each(["2022", "-2022", "2022.5"])(
    "does not use the emission amount %s to verify the reporting year",
    (value) => {
      const observation = prose(
        "Scope 1 emissions were " + value + " tCO2e",
        value,
      );
      expect(observation.verification.fields.year?.status).toBe("inconclusive");
      expect(observation.normalized?.value).toBe(value);
    },
  );

  it.each([
    "In 2022, Scope 1 emissions were 2022 tCO2e.",
    "Scope 1 emissions were 2022 tCO2e in 2022.",
  ])(
    "leaves the year inconclusive when the amount prints the same digits in %s",
    (quote) => {
      // Digits printed twice may be two quantities, and the unit follows only
      // one of them, so it cannot be tied to a single amount either.
      const observation = prose(quote);
      expect(observation.verification.fields.year?.status).toBe("inconclusive");
      expect(observation.verification.fields.unit?.status).toBe("inconclusive");
      expect(observation.normalized).toBeNull();
    },
  );

  it.each([
    "Scope 1 emissions were 2022 tCO2e, and removals were 2022 tCO2e.",
    "Scope 1 emissions were 2022 tCO2e, and removals were 2022 kg CO2e.",
  ])("does not assign a reporting year to a second amount in %s", (quote) => {
    expect(prose(quote).verification.fields.year?.status).toBe("inconclusive");
  });

  it("stores a decimal amount whose digits hold the reporting year, and leaves the year inconclusive", () => {
    const observation = prose(
      "Scope 1 emissions were 2022.5 tCO2e in 2022.",
      "2022.5",
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.normalized?.value).toBe("2022.5");
  });

  it.each([
    "In 2022 total Scope 1 emissions were 1.25 tCO2e.",
    "2022 Scope 1 emissions totaled 1.25 tCO2e.",
  ])(
    "stores the amount and leaves an introductory reporting year inconclusive in %s",
    (quote) => {
      const observation = prose(quote, "1.25");
      expect(observation.verification.fields.year?.status).toBe("inconclusive");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each([
    "Scope 1 emissions were 1.25 tCO2e and removals were 2022 kg CO2e.",
    "Scope 1 emissions were 1.25 tCO2e in 2022 kg CO2e.",
    "Scope 1 emissions were 1.25 tCO2e in 2022 and removals were 2022 kg CO2e.",
  ])(
    "stores the amount next to a second quantity that spells the claimed year in %s",
    (quote) => {
      const observation = prose(quote, "1.25");
      expect(observation.verification.fields.year?.status).toBe("inconclusive");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it.each([
    "Scope 1 emissions were 1.25 tCO2e for 2022 households.",
    "Scope 1 emissions were 1.25 tCO2e for 2022 Scope 1 facilities.",
  ])(
    "stores the amount next to a second quantity when the model claims no year in %s",
    (quote) => {
      const observation = prose(quote, "1.25", AFFIRMED_AMOUNT, null);
      expect(observation.verification.fields.year).toBeUndefined();
      expect(observation.verification.fields.unit?.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it("leaves digits the model wrongly claims as the reporting year inconclusive", () => {
    const observation = prose(
      "Scope 1 emissions were 1.25 tCO2e for 2022 households.",
      "1.25",
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.normalized?.value).toBe("1.25");
  });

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
      expect(observation.verification.fields.value).toEqual({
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
      expect(observation.verification.fields.unit?.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  // The digits of "10^3" are another number in the header.
  it.each([
    ["Scope 1 (tCO2e) / person", "verified", "1.25"],
    ["Scope 1 (tCO2e) (x 10^3)", "inconclusive", undefined],
  ])(
    "checks the unit under %s when the model reads an absolute amount",
    (columnHeader, unit, stored) => {
      const observation = table(
        "1.25",
        {},
        { scope: "cell", unit: "cell" },
        [],
        columnHeader,
      );
      expect(observation.verification.fields.unit?.status).toBe(unit);
      expect(observation.normalized?.value).toBe(stored);
    },
  );

  it.each(["", "different page", "repeated quote"])(
    "verifies a unit with its own evidence ID only for one shared prose occurrence (%s)",
    (ambiguity) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e in 2022.";
      const citation = { page: 1, kind: "text", quote } as const;
      const observation = check(
        ambiguity === "repeated quote" ? quote + "\n" + quote : quote,
        { ...citation, id: "sentence" },
        { year: "2022" },
        { scope: "scope", unit: "unit", year: "year" },
        [
          { ...citation, id: "scope" },
          {
            ...citation,
            id: "unit",
            page: ambiguity === "different page" ? 2 : 1,
          },
          { ...citation, id: "year" },
        ],
      );
      if (ambiguity) {
        expect(observation.verification.fields.unit?.status).toBe(
          "inconclusive",
        );
        expect(observation.normalized).toBeNull();
      } else {
        expect(observation.verification.fields.unit?.status).toBe("verified");
        expect(observation.claimEvidence.unit).toBe("unit");
        expect(observation.normalized?.value).toBe("1.25");
      }
    },
  );

  // The model reads the scale and what it is worth, in any language; code
  // checks the scale is printed right after the amount, and multiplies.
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
        { ...AFFIRMED_AMOUNT, multiplier: 1_000_000 },
      );
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.verification.fields.unit).toEqual({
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

  it("does not take a scale printed after the unit: it must follow the amount", () => {
    const quote = "Scope 1 emissions were 1.2 tCO2e (millions).";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { value: "1.2", unit: "tCO2e", scale: "millions" },
      { scope: "sentence", unit: "sentence" },
      [],
      { ...AFFIRMED_AMOUNT, multiplier: 1_000_000 },
    );
    expect(observation.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_unsupported",
    });
    expect(observation.normalized).toBeNull();
  });

  it("does not verify a unit printed after a scale the model left out", () => {
    const quote = "Scope 1 emissions were 1.2 million tCO2e.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { value: "1.2", unit: "tCO2e" },
      { scope: "sentence", unit: "sentence" },
    );
    expect(observation.verification.fields.unit?.status).toBe("inconclusive");
    expect(observation.normalized).toBeNull();
  });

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

  // Without the model's scale the header unit stays unread; "million tonnes"
  // is no unit: code reads no scale word.
  it.each([
    [{ unit: "tonnes CO2e" }, null],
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

  // A header scale counts only where it can scale the column: right before
  // the unit, right after it, or as the whole of a bracket group. Code finds
  // it by position and punctuation only.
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
    "does not take %j from Scope 1 (tCO2e) as the header's scale",
    (scale) => {
      const result = checkResult(
        [
          "| Sector | Scope 1 (tCO2e) |",
          "| --- | --- |",
          "| " + rowLabel + " | 1.25 |",
        ].join("\n"),
        {
          id: "cell",
          page: 1,
          kind: "table",
          quote: "1.25",
          locator: { rowLabel, columnHeader: "Scope 1 (tCO2e)" },
        },
        { unit: "tCO2e", scale },
        { scope: "cell", unit: "cell" },
        [],
        ghgiAdapter,
        { ...AFFIRMED_AMOUNT, multiplier: 1000 },
      );
      const [observation] = result.observations;
      expect(observation.verification.status).not.toBe("verified");
      expect(observation.normalized).toBeNull();
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          detail: expect.objectContaining({ check: "scale_not_in_quote" }),
        }),
      );
    },
  );

  it("accepts a header scale the model leaves out until the second reading (PR 3)", () => {
    // Accepted until PR 3: code reads no scale word, so 1.25 under
    // "Scope 1 tCO2e (thousands)" with no scale from the model is 1.25 t.
    const observation = scaledCell(
      "Scope 1 tCO2e (thousands)",
      "1.25",
      { unit: "tCO2e" },
      null,
    );
    expect(observation.verification.status).toBe("verified");
    expect(observation.normalized?.value).toBe("1.25");
  });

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
      expect(observation.verification.fields.value).toEqual({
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
      expect(observation.verification.fields.value).toEqual(value);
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
      expect(observation.verification.fields.unit?.status).toBe("verified");
      expect(observation.normalized?.value).toBe(normalized);
    },
  );

  it.each([
    ["Scope 1 (kt CO2e)", "1.25 tCO2e"],
    ["Scope 1 per capita", "1.25 tCO2e"],
    ["Scope 1 (thousand tonnes CO2e)", "1.25 tCO2e"],
    ["Scope 1 (million tonnes CO2e)", "1.25 tCO2e"],
  ])("blocks a cell unit contradicted by %s", (columnHeader, cell) => {
    const observation = table(
      cell,
      {},
      { scope: "cell", unit: "cell" },
      [],
      columnHeader,
    );
    expect(observation.verification.fields.unit?.status).not.toBe("verified");
    expect(observation.normalized).toBeNull();
  });

  it("leaves a cell's own unit under a worded header inconclusive (code reads no header word)", () => {
    // "Scope 1 per capita" would make "1.25 tCO2e" a rate.
    const observation = table(
      "1.25 tCO2e",
      { unit: "tCO2e" },
      { scope: "cell", unit: "cell" },
      [],
      "Scope 1",
    );
    expect(observation.verification.fields.unit?.status).toBe("inconclusive");
    expect(observation.normalized).toBeNull();
  });

  it("requires the printed unit in its own cell citation when the header has no unit", () => {
    const observation = table(
      "1.25 tonnes CO2e",
      {},
      { scope: "cell", unit: "cell" },
      [],
      "Scope 1",
    );
    expect(observation.verification.fields.unit?.status).toBe("inconclusive");
    expect(observation.normalized).toBeNull();
  });

  it.each([
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25 tCO2e",
      "",
      "verified",
    ],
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
      "inconclusive",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "1.25 tCO2e",
      " Removals were 1.25 tCO2e.",
      "inconclusive",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25 kt CO2e",
      "",
      "inconclusive",
    ],
    [
      "Scope 1 emissions were 1.25 tCO2e in 2022.",
      "Scope 1 emissions were 1.25",
      "",
      "inconclusive",
    ],
  ])(
    "checks the location and support of an independent unit quote %s / %s",
    (valueQuote, unitQuote, after, status) => {
      const observation = check(
        valueQuote + after,
        { id: "sentence", page: 1, kind: "text", quote: valueQuote },
        {},
        { unit: "unit", scope: "sentence" },
        [{ id: "unit", page: 1, kind: "text", quote: unitQuote }],
      );
      expect(observation.verification.fields.unit?.status).toBe(status);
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

  it("preserves an independently proven amount when the claimed year is unverified", () => {
    const unitQuote = "Scope 1 emissions were 1.25 tCO2e";
    const quote = unitQuote + " and removals were 2022 kg CO2e.";
    const observation = check(
      quote,
      { id: "sentence", page: 1, kind: "text", quote },
      { year: "2022" },
      { unit: "unit", scope: "sentence", year: "sentence" },
      [{ id: "unit", page: 1, kind: "text", quote: unitQuote }],
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.verification.fields.unit?.status).toBe("verified");
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("keeps the citations of a scope and a year from independent fragments and leaves both inconclusive", () => {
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
    expect(observation.verification.fields.scope?.status).toBe("inconclusive");
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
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
      expect(observation.verification.fields.value?.status).toBe(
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
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it("stores an upper bound the model reads as absolute, but no range endpoint in a table", () => {
    const bound = prose("Scope 1 emissions were <1.25 tCO2e in 2022.", "1.25");
    expect(bound.verification.fields.value?.status).toBe("verified");
    expect(bound.normalized?.value).toBe("1.25");
    // The cell holds more than the amount, so it prints no unit of its own.
    const interval = table("1.25–1.50");
    expect(interval.verification.fields.value?.status).toBe("verified");
    expect(interval.verification.fields.unit?.status).toBe("inconclusive");
    expect(interval.normalized).toBeNull();
  });

  // In a header, the digits of "^-1" and "−1" are another number.
  it.each([
    ["person⁻¹", "1.25"],
    ["person^-1", undefined],
    ["person−1", undefined],
  ])(
    "stores an amount per %s when the model reads it as absolute",
    (suffix, inHeader) => {
      const quote = "Scope 1 emissions were 1.25 tCO2e";
      const observation = check(
        quote + " " + suffix,
        { id: "sentence", page: 1, kind: "text", quote },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.fields.unit?.status).toBe("verified");
      expect(observation.normalized?.value).toBe("1.25");
      expect(
        table(
          "1.25",
          {},
          { scope: "cell", unit: "cell" },
          [],
          "Scope 1 (tCO2e " + suffix + ")",
        ).normalized?.value,
      ).toBe(inHeader);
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
      expect(observation.verification.fields.year).toEqual({
        status: "inconclusive",
        issue: "visual_review_required",
      });
      expect(observation.normalized?.value).toBe("1.25");
    },
  );

  it("leaves a publication year the model wrongly reads as the reporting period inconclusive", () => {
    const observation = prose(
      "Scope 1 emissions were 1.25 tCO2e according to the report published in 2022.",
      "1.25",
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
  });

  it("leaves a year printed twice inconclusive even when both are the same date", () => {
    const observation = prose(
      "In 2022, Scope 1 emissions were 1.25 tCO2e according to the report published in 2022.",
      "1.25",
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.verification.status).toBe("inconclusive");
  });

  it.each([
    "Scope 1 emissions in 2022 were 2022 t and the city total 1.25 tCO2e.",
    "In 2022 Scope 1 emissions were 2022 t, with 1.25 tCO2e from transport.",
    "In 2022 Scope 1 energy use was 2022 MWh and 1.25 tCO2e were emitted.",
  ])(
    "leaves the scope and the year inconclusive next to a second quantity with the year's digits in %s",
    (quote) => {
      const observation = prose(quote, "1.25");
      expect(observation.verification.fields.year?.status).toBe("inconclusive");
      expect(observation.verification.fields.scope?.status).toBe(
        "inconclusive",
      );
      expect(observation.verification.status).toBe("inconclusive");
    },
  );

  it("records the verification rule version", () => {
    expect(
      prose("In 2022, Scope 1 emissions were 1.25 tCO2e.", "1.25").verification
        .ruleVersion,
    ).toBe("7+3");
  });

  it("stores the amount and leaves a leading inventory year cited in an overlapping fragment inconclusive", () => {
    const emissions = "Scope 1 emissions were 1.25 tCO2e.";
    const sentence = "In 2022, " + emissions;
    const observation = check(
      sentence,
      { id: "measurement", page: 1, kind: "text", quote: emissions },
      { year: "2022" },
      { scope: "measurement", unit: "measurement", year: "year" },
      [{ id: "year", page: 1, kind: "text", quote: sentence }],
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("stores the amount and leaves a period introducing a city emissions statement inconclusive", () => {
    const observation = prose(
      "In 2022 the city reported Scope 1 emissions of 1.25 tCO2e.",
      "1.25",
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("does not take a year from another sentence of an overlapping quote", () => {
    const emissions = "Scope 1 emissions were 1.25 tCO2e.";
    const sentence = "The council voted in 2022. " + emissions;
    const observation = check(
      sentence,
      { id: "measurement", page: 1, kind: "text", quote: emissions },
      { year: "2022" },
      { scope: "measurement", unit: "measurement", year: "year" },
      [{ id: "year", page: 1, kind: "text", quote: sentence }],
    );
    expect(observation.verification.fields.year?.status).toBe("inconclusive");
    expect(observation.normalized?.value).toBe("1.25");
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
    expect(checked.interpretation.scope).toBe("combined");
    expect(checked.verification.fields.scope?.status).toBe("inconclusive");
    expect(checked.normalized?.value).toBe("1.25");
  });

  it("does not verify a single scope when the citation clips a compound label", () => {
    const quote = "Emissions were 1.25 tCO2e across Scope 1";
    const observation = check(
      quote + "+2.",
      { id: "sentence", page: 1, kind: "text", quote },
      {},
      { scope: "sentence", unit: "sentence" },
    );
    expect(observation.verification.fields.scope?.status).toBe("inconclusive");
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
    expect(observation.verification.fields.unit?.status).toBe("verified");
    expect(observation.verification.fields.scope?.issue).toBe(
      "scope_unresolved",
    );
    expect(observation.normalized?.value).toBe("1.25");
  });

  it.each([
    ["Scope 1+2", "Scope 1+2 emissions: 1.25 tCO2e"],
    ["Other", "Other emissions: 1.25 tCO2e here"],
    ["Scope 4", "Scope 4 emissions: 1.25 tCO2e"],
    ["Escopo 1+2", "Escopo 1+2 emissões: 1.25 tCO2e"],
  ])(
    "leaves the GHGI scope %j inconclusive as scope_unresolved",
    (scope, quote) => {
      const result = scoped(scope, quote);
      const [observation] = result.observations;
      expect(observation.verification.fields.value?.status).toBe("verified");
      expect(observation.verification.fields.scope).toEqual({
        status: "inconclusive",
        issue: "scope_unresolved",
      });
      expect(observation.verification.status).toBe("inconclusive");
      expect(result.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "scope_unresolved",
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
      "scope_unresolved",
    );
  });

  it("leaves a null scope without outcome or issue when the adapter has no scope check", () => {
    const result = scoped(null, "Scope 1 emissions: 1.25 tCO2e", {
      ...ghgiAdapter,
      checks: [],
    });
    expect(result.observations[0].verification.fields.scope).toBeUndefined();
    expect(result.issues.filter((i) => i.field === "scope")).toEqual([]);
  });

  it("never improves a field the verifier failed when a check flags it", () => {
    const flagScope = (observations: CheckedObservation[]): IssueDraft[] =>
      observations.map((o, i) => ({
        id: `i${i + 1}`,
        code: "scope_unresolved",
        observationId: o.observationId,
        field: "scope",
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
      { scope: "Scope 2" },
      { scope: "cell", unit: "cell" },
      [],
      { ...ghgiAdapter, checks: [flagScope] },
    );
    const [observation] = result.observations;
    expect(observation.verification.fields.scope?.status).toBe("failed");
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

  it.each([
    ["·capita⁻¹", "1.25"],
    ["⋅person^-1", undefined],
  ])(
    "stores an amount before the joined denominator %s when the model reads it as absolute",
    (suffix, inHeader) => {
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
      ).toBe(inHeader);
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
      expect(observation.verification.fields.value?.status).toBe(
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
      expect(observation.verification.fields.value).toEqual({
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
    { outerPipes: true, shortRow: false, hasProse: false },
    { outerPipes: true, shortRow: false, hasProse: true },
    { outerPipes: true, shortRow: true, hasProse: false },
    { outerPipes: false, shortRow: false, hasProse: false },
    { outerPipes: false, shortRow: true, hasProse: false },
    { outerPipes: false, shortRow: true, hasProse: true },
  ])(
    "requires a prose occurrence for text evidence (outer pipes $outerPipes, short row $shortRow, prose $hasProse)",
    ({ outerPipes, shortRow, hasProse }) => {
      const quote = "1.25 tCO2e | Scope 1 reported separately";
      const tableLines = [
        "Category | Scope 2 (kt CO2e) | Notes",
        "--- | --- | ---",
        "Buildings | " + quote,
        ...(shortRow ? ["Waste | 2.50"] : []),
      ].map((line) => (outerPipes ? "| " + line + " |" : line));
      const lines = [
        ...tableLines,
        ...(hasProse ? ["", "The narrative said " + quote + "."] : []),
      ];
      const observation = check(
        lines.join("\n"),
        {
          id: "sentence",
          page: 1,
          kind: "text",
          quote: hasProse ? quote.replace(" | ", "   | ") : quote,
        },
        {},
        { scope: "sentence", unit: "sentence" },
      );
      expect(observation.verification.fields.unit?.status).toBe(
        hasProse ? "verified" : "inconclusive",
      );
      expect(observation.normalized?.value).toBe(hasProse ? "1.25" : undefined);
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
        shortRow ? "inconclusive" : "verified",
      );
      expect(observation.normalized?.value).toBe(shortRow ? undefined : "1.25");
    },
  );

  const PUBLISHED_BEFORE =
    "In 2022, the city published its inventory, which put Scope 1 emissions at 1.25 tCO2e.";

  it("keeps an introductory publication date the model reads as another date separate from its inventory's measurements", () => {
    const observation = prose(
      PUBLISHED_BEFORE,
      "1.25",
      reading(["absolute"], "other"),
    );
    expect(observation.verification.fields.year).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(observation.normalized?.value).toBe("1.25");
  });

  it("leaves an introductory publication date the model wrongly reads as the reporting period inconclusive", () => {
    expect(
      prose(PUBLISHED_BEFORE, "1.25").verification.fields.year?.status,
    ).toBe("inconclusive");
  });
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
    const result = run(sampleResponse, pageText, undefined, requestSource);
    expect(result.source).toEqual({ documentId: "doc-1", version: 1 });
    expect(JSON.stringify(result)).not.toContain("X-Amz-Signature");
  });

  it("returns the Residential value verified, with evidence, normalized to tonnes", () => {
    const result = run(sampleResponse);
    const residential = result.observations.find((o) =>
      o.printed.rowLabel?.includes("Residential"),
    )!;
    expect(residential.verification.fields.value?.status).toBe("verified");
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

  it("keeps the printed amount, stores none and reports scope_unresolved for the unresolved-scope variant", () => {
    const result = run(unresolvedScopeResponse);
    const commercial = result.observations.find((o) =>
      o.printed.rowLabel?.includes("Commercial"),
    )!;
    expect(commercial.verification.fields.scope).toEqual({
      status: "inconclusive",
      issue: "scope_unresolved",
    });
    // "Scope1 850.2" may hold one space-grouped number: nothing is stored.
    expect(commercial.printed.value).toBe("850.2");
    expect(commercial.normalized).toBeNull();
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "scope_unresolved",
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
        state: "not_found_in_scope",
        pagesSearched: [1],
      },
    ]);
    // No issue asks for a person; searching again is more processing.
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  it("marks the field not_searched when the model reports no searched pages for it", () => {
    const saved = clone(sampleResponse);
    saved.envelope.data = { observations: [], evidence: [], pagesReviewed: [] };
    const result = run(saved);
    expect(result.qualityStatus).toBe("inconclusive");
    expect(result.coverage.fields).toEqual([
      {
        fieldId: "ghgi.emissions_cell",
        state: "not_searched",
        pagesSearched: [],
      },
    ]);
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
    });
  });

  it("marks the field found when the extractor returned a candidate", () => {
    expect(run(sampleResponse).coverage.fields).toEqual([
      { fieldId: "ghgi.emissions_cell", state: "found", pagesSearched: [1] },
    ]);
  });

  it("keeps coverage found when the only candidate fails verification", () => {
    // The model reads 850.2; the page prints 805.2.
    const saved = clone(sampleResponse);
    const data = saved.envelope.data as CandidateOutput;
    data.observations = [data.observations[1]];
    const pt: PageTextResult = {
      ...pageText,
      pages: new Map(
        [...pageText.pages].map(([n, p]) => [
          n,
          { ...p, text: p.text.replace("850.2", "805.2") },
        ]),
      ),
    };
    const result = run(saved, pt);
    expect(result.observations[0].printed.value).toBe("850.2");
    expect(result.observations[0].verification.status).toBe("failed");
    expect(result.coverage.fields).toEqual([
      { fieldId: "ghgi.emissions_cell", state: "found", pagesSearched: [1] },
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
        state: "found",
        pagesSearched: [1, 2, 3],
      },
    ]);
  });

  it("throws invalid_model_output when the candidates do not match the adapter schema", () => {
    expect(() => parseCandidates(ghgiAdapter, { rows: [] })).toThrow(
      expect.objectContaining({ code: "invalid_model_output" }),
    );
  });

  it("summarizes counts", () =>
    // Row labels in running text and one unresolved scope: all for more
    // processing, none for a person.
    expect(summarize(run(unresolvedScopeResponse))).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
      counts: { candidates: 4, verified: 0, inconclusive: 4 },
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
    const mismatch = result.issues.find((i) => i.code === "total_mismatch");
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

  it("does not let a section number in the page text flip a de-DE value to en-US", () => {
    const text = "Residential buildings Scope1 1.200,5 tCO2e\n## 2.1 Overview";
    const saved: SavedResponse = {
      ...sampleResponse,
      envelope: {
        data: {
          observations: [
            {
              fieldId: "ghgi.emissions_cell",
              valueKind: "value",
              printed: {
                value: "1.200,5",
                scale: null,
                unit: "tCO2e",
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
              interpretation: AFFIRMED_AMOUNT,
            },
          ],
          evidence: [
            {
              id: "e1",
              page: 1,
              printedPageLabel: null,
              kind: "text",
              quote: "Residential buildings Scope1 1.200,5 tCO2e",
              locator: null,
            },
          ],
          pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
        },
      },
    };
    const pt: PageTextResult = {
      pages: new Map([[1, { page: 1, text, tables: [] }]]),
      documentPages: 1,
      producer: "test",
    };
    const result = run(saved, pt);
    expect(result.observations[0].verification.fields.value?.status).toBe(
      "verified",
    );
    expect(result.observations[0].parsed).toMatchObject({
      value: "1200.5",
      numberFormat: "de-DE",
    });
    expect(result.observations[0].normalized?.value).toBe("1200.5");
  });
  describe("conversion chosen by the field", () => {
    const scopeRow = (
      value: string,
      unit: string | null,
      quote: string,
      unitRead = unitReading(unit),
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
              interpretation: { ...AFFIRMED_AMOUNT, unit: unitRead },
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
    const onPage = (text: string): PageTextResult => ({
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
        scopeRow("100.000,00", "kg CO2e", quote),
        onPage(quote),
      );
      const o = result.observations[0];
      expect(o.verification.fields.unit?.status).toBe("verified");
      expect(o.parsed).toEqual({
        value: "100000",
        unit: "kg_CO2e",
        numberFormat: "de-DE",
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
        "en-US",
        undefined,
        unconverted,
      );
      const o = result.observations[0];
      expect(o.parsed).toEqual({
        value: "125000",
        unit: null,
        numberFormat: "en-US",
      });
      expect(o.normalized).toBeNull();
      expect(o.verification.fields.value?.status).toBe("verified");
      // Only the scope is open, as any scope in running text.
      expect(result.issues.map((i) => i.field)).toEqual(["scope"]);
    });

    it("leaves the same unitless amount inconclusive for the GHGI field", () => {
      const quote = "Scope 1 emissions: 125,000";
      const o = run(scopeRow("125,000", null, quote), onPage(quote), "en-US")
        .observations[0];
      expect(o.verification.fields.unit).toEqual({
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
          "en-US",
          undefined,
          unconverted,
        );
        const o = result.observations[0];
        expect(o.verification.fields.value?.status).toBe("verified");
        expect(o.verification.fields.unit).toEqual(outcome);
        expect(o.parsed).toEqual({
          value: "125000",
          unit,
          numberFormat: "en-US",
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
    expect(first.verification.fields.unit).toEqual({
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

  describe("with a printed amount that has no deciding number format", () => {
    const ambiguousRun = (unit: string, quote: string) => {
      const saved = singleRow("1,200", unit, quote);
      return run(saved, textPage(quote));
    };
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
              interpretation: AFFIRMED_AMOUNT,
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
    const textPage = (text: string): PageTextResult => ({
      pages: new Map([[1, { page: 1, text, tables: [] }]]),
      documentPages: 1,
      producer: "test",
    });

    it("keeps the value verified, is inconclusive, and counts the page", () => {
      const result = ambiguousRun(
        "tCO2e",
        "Residential buildings Scope1 1,200 tCO2e",
      );
      const o = result.observations[0];
      expect(o.verification.fields.value?.status).toBe("verified");
      expect(o.verification.status).toBe("inconclusive");
      expect(o.normalized).toBeNull();
      expect(o.parsed).toBeNull();
      expect(result.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "ambiguous_number_format",
            observationId: "obs_1",
            field: "value",
          }),
        ]),
      );
      expect(result.coverage.pagesWithVerifiedEvidence).toBe(1);
      expect(result.qualityStatus).toBe("inconclusive");
    });

    it("does not convert when the value is verified but the unit is inconclusive, and adds no issue", () => {
      const parsed = parseCandidates(
        ghgiAdapter,
        singleRow("1200.5", "tCO2e", "Residential buildings 1200.5 tCO2e")
          .envelope.data,
      );
      const verification = verifyObservations(
        parsed.output,
        textPage("Residential buildings 1200.5 tCO2e").pages,
        defaultTextMatch,
        ghgiAdapter.fields,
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

describe("number format of a document whose amount the interpretation leaves inconclusive", () => {
  // The model reads "12,5 ... for each resident" as a per-resident amount, so
  // that value is inconclusive; it is still printed on the page and still shows
  // that the document writes a decimal comma.
  const PER_RESIDENT = {
    ...AFFIRMED_AMOUNT,
    quantity: ["per_unit"],
    reasonQuote: "for each resident",
  } as const;
  const PER_RESIDENT_SENTENCE =
    "Scope 1 emissions were 12,5 tCO2e for each resident.";
  const amount = (
    value: string,
    evidenceId: string,
    interpretation: CandidateOutput["observations"][number]["interpretation"],
  ) => ({
    fieldId: "ghgi.emissions_cell",
    valueKind: "value" as const,
    printed: {
      value,
      scale: null,
      unit: "tCO2e",
      scope: "Scope 1",
      year: null,
      rowLabel: null,
      reference: null,
    },
    claimEvidence: {
      value: evidenceId,
      unit: evidenceId,
      scope: evidenceId,
      year: null,
      rowLabel: null,
      reference: null,
    },
    componentOf: null,
    group: null,
    interpretation,
  });
  const evidence = (id: string, quote: string) => ({
    id,
    page: 1,
    printedPageLabel: null,
    kind: "text" as const,
    quote,
    locator: null,
  });
  /** A total and a neighbour amount, both on page 1. */
  const runWith = (
    total: { value: string; sentence: string },
    reading: CandidateOutput["observations"][number]["interpretation"],
    neighbour = { value: "12,5", sentence: PER_RESIDENT_SENTENCE },
    hint: NumberFormat = "en-US",
  ) => {
    const saved: SavedResponse = {
      ...sampleResponse,
      envelope: {
        data: {
          observations: [
            amount(total.value, "e1", AFFIRMED_AMOUNT),
            amount(neighbour.value, "e2", reading),
          ],
          evidence: [
            evidence("e1", total.sentence),
            evidence("e2", neighbour.sentence),
          ],
          pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
        },
      },
    };
    const text = `${total.sentence} ${neighbour.sentence}`;
    return run(
      saved,
      {
        pages: new Map([[1, { page: 1, text, tables: [] }]]),
        documentPages: 1,
        producer: "test",
      },
      hint,
    );
  };

  it("reads 1.200 as 1200 like an affirmed reading does, not as 1.2 from the caller's hint", () => {
    const total = {
      value: "1.200",
      sentence: "Residential Scope 1 emissions were 1.200 tCO2e.",
    };
    const flagged = runWith(total, PER_RESIDENT);
    expect(flagged.observations[1].verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "interpretation_flagged",
    });
    const [o] = flagged.observations;
    expect(o.parsed).toMatchObject({ value: "1200", numberFormat: "de-DE" });
    expect(o.normalized?.value).toBe("1200");
    expect(o.parsed).toEqual(
      runWith(total, AFFIRMED_AMOUNT).observations[0].parsed,
    );
  });

  it("still leaves the amounts inconclusive when the flagged amount's format conflicts with the others", () => {
    const total = {
      value: "1,200.5",
      sentence: "Residential Scope 1 emissions were 1,200.5 tCO2e.",
    };
    for (const perResident of [PER_RESIDENT, AFFIRMED_AMOUNT]) {
      const [o] = runWith(total, perResident).observations;
      expect(o.verification.status).toBe("inconclusive");
      expect(o.parsed).toBeNull();
      expect(o.normalized).toBeNull();
    }
  });

  // A limit symbol no longer holds 12.5 back, so it shows a decimal point,
  // which wins over the caller's de-DE (that would store 1.2 for 1,200).
  it.each([
    ["bound", "inconclusive"],
    ["absolute", "verified"],
  ] as const)(
    "counts a value proven printed as number-format evidence: < 12.5 read as %s (%s) makes 1,200 store 1200",
    (quantity, status) => {
      const [total, neighbour] = runWith(
        {
          value: "1,200",
          sentence: "Residential Scope 1 emissions were 1,200 tCO2e.",
        },
        { ...AFFIRMED_AMOUNT, quantity: [quantity] },
        {
          value: "12.5",
          sentence: "Transport Scope 1 emissions were < 12.5 tCO2e.",
        },
        "de-DE",
      ).observations;
      expect(neighbour.verification.fields.value?.status).toBe(status);
      expect(total.parsed).toMatchObject({ numberFormat: "en-US" });
      expect(total.normalized?.value).toBe("1200");
    },
  );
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
          interpretation: AFFIRMED_AMOUNT,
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
  const pt: PageTextResult = {
    pages: new Map([[1, { page: 1, text, tables: [] }]]),
    documentPages: 1,
    producer: "test",
  };

  it("flags the unknown reference field and the mismatched total", () => {
    const result = run(saved, pt);
    const [total, known, unknown] = result.observations;
    expect(result.issues.map((i) => [i.code, i.observationId])).toEqual(
      expect.arrayContaining([
        ["total_mismatch", "obs_1"],
        ["unknown_reference", "obs_3"],
      ]),
    );
    expect(total.verification.status).toBe("inconclusive");
    expect(total.verification.fields.value?.status).toBe("verified");
    expect(total.verification.fields.unit?.status).toBe("verified");
    expect(unknown.verification.fields.reference).toEqual({
      status: "inconclusive",
      issue: "unknown_reference",
    });
    expect(unknown.verification.status).toBe("inconclusive");
    // A prose reference is always inconclusive, but only the unknown code is
    // flagged unknown_reference.
    expect(known.verification.fields.reference).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(result.qualityStatus).toBe("inconclusive");
    expect(summarize(result)).toMatchObject({
      reviewRequired: false,
      processingRequired: true,
      counts: { verified: 0, inconclusive: 3 },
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
  const tablePage = (rows: Array<[string, string]>): PageTextResult => ({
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
  const prosePage = (text: string): PageTextResult => ({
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
        ...(row.valueKind === "notation" ? AFFIRMED_TEXT : AFFIRMED_AMOUNT),
        scope: scopeReading(row.scope === undefined ? "Scope 1" : row.scope),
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
      ["scope_unresolved", "scope"],
    ]);
    expect(result.observations[0].verification.status).toBe("inconclusive");
  });

  it("marks the field found when the only candidate is a notation", () => {
    const result = runRows(
      [{ value: "NO", valueKind: "notation", quote: "Waste: 850.2 tCO2e" }],
      prosePage("Waste: 850.2 tCO2e"),
    );
    expect(result.observations[0].verification.fields.value).toEqual({
      status: "failed",
      issue: "number_not_in_quote",
    });
    expect(result.coverage.fields).toEqual([
      { fieldId: FIELD, state: "found", pagesSearched: [1] },
    ]);
  });

  it("does not let a notation decide the number format", () => {
    // "1,5" would prove de-DE and read the amount as 1234; a notation that
    // prints a number never verifies either.
    const notationQuote = "Residential buildings: 1,5";
    const amountQuote = "Commercial buildings: 1.234 tCO2e";
    const result = runRows(
      [
        { value: "1,5", valueKind: "notation", quote: notationQuote },
        {
          value: "1.234",
          valueKind: "value",
          quote: amountQuote,
          unit: "tCO2e",
          scope: null,
        },
      ],
      prosePage(`${notationQuote}\n${amountQuote}`),
    );
    const [notation, amount] = result.observations;
    expect(notation.verification.fields.value).toEqual({
      status: "inconclusive",
      issue: "visual_review_required",
    });
    expect(amount.verification.fields.value?.status).toBe("verified");
    expect(amount.parsed).toBeNull();
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ambiguous_number_format",
          observationId: "obs_2",
        }),
      ]),
    );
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
      expect(o.verification.fields.value).toEqual({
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
            ...interpretation,
            scope: scopeReading(full.scope),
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
  // Every sentence below claims a scope, which running text never proves.
  const OPEN_SCOPE = ["visual_review_required", "scope", "processing"];
  const EXCLUDED_SCOPE = ["visual_review_required", "scope", "excluded"];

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
        "inconclusive",
        "failed",
        "inconclusive",
        "inconclusive",
      ]);
      expect(
        result.issues.map((i) => [i.code, i.observationId, i.kind]),
      ).toEqual([
        ["visual_review_required", "obs_1", "processing"],
        ["quote_not_on_page", "obs_2", "processing"],
        ["visual_review_required", "obs_2", "processing"],
        ["visual_review_required", "obs_2", "processing"],
        ["visual_review_required", "obs_3", "processing"],
        // "Scope1 410.8" may hold one space-grouped number.
        ["visual_review_required", "obs_4", "processing"],
        ["visual_review_required", "obs_4", "processing"],
        ["visual_review_required", "obs_4", "processing"],
      ]);
    });

    it("gives a scope the table gives to another column the kind processing", () => {
      const result = scope2Cell({ scope: "Scope 1" });
      expect(result.observations[0].verification.fields.scope?.status).toBe(
        "failed",
      );
      expect(kinds(result)).toContainEqual([
        "context_mismatch",
        "scope",
        "processing",
      ]);
      expect(new Set(result.issues.map((i) => i.kind))).toEqual(
        new Set(["processing"]),
      );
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
        "a negation of an unclear amount",
        "Scope 1 emissions were NOT 1200 tCO2e.",
        "1200",
        { statement: "negated", quantity: [] },
      ],
      [
        "an unclear statement about a per-resident amount",
        "Scope 1 emissions were 12 tCO2e for each resident.",
        "12",
        { statement: "unclear", quantity: ["per_unit"] },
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
      expect(result.observations[0].verification.fields.value?.status).toBe(
        "inconclusive",
      );
      expect(kinds(result)).toEqual([
        EXCLUDED_SCOPE,
        ["interpretation_flagged", "value", "excluded"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: false,
      });
    });
  });

  it("does not let a scale missing from the quote keep a per-resident amount from exclusion", () => {
    const result = sentence(
      "Scope 1 emissions were 12 tCO2e for each resident.",
      { value: "12", scale: "million" },
      { ...AFFIRMED_AMOUNT, quantity: ["per_unit"], multiplier: 1_000_000 },
    );
    expect(kinds(result)).toEqual([
      EXCLUDED_SCOPE,
      ["interpretation_unsupported", "value", "excluded"],
      ["interpretation_flagged", "value", "excluded"],
    ]);
    expect(flags(result)).toEqual({
      reviewRequired: false,
      processingRequired: false,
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
        ["scope_unresolved", "scope", "excluded"],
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
        EXCLUDED_SCOPE,
        ["interpretation_flagged", "value", "excluded"],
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
        OPEN_SCOPE,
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
        ["scope_unresolved", "scope", "processing"],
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
    ])("gives %s the kind processing", (_case, reading) => {
      const result = sentence(PLAIN, {}, { ...AFFIRMED_AMOUNT, ...reading });
      expect(kinds(result)).toEqual([
        OPEN_SCOPE,
        ["interpretation_flagged", "value", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it.each<[string, Interpretation["period"]]>([
      ["another date", "other"],
      ["an unclear date", "unclear"],
    ])("gives a year read as %s the kind processing", (_case, period) => {
      const result = sentence(
        "In 2023 Scope 1 emissions were 1200 tCO2e.",
        { year: "2023" },
        { ...AFFIRMED_AMOUNT, period },
      );
      expect(kinds(result)).toEqual([
        OPEN_SCOPE,
        ["visual_review_required", "year", "processing"],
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
        OPEN_SCOPE,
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
        OPEN_SCOPE,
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
        OPEN_SCOPE,
        ["unsupported_unit", "unit", "human_judgment"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: true,
        processingRequired: true,
      });
    });

    it("gives a missing unit the kind processing when another claim failed too", () => {
      const result = scope2Cell({ scope: "Scope 1", unit: null });
      expect(kinds(result)).toEqual(
        expect.arrayContaining([
          ["context_mismatch", "scope", "processing"],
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
    it("gives the scope and the row label in running text the kind processing", () => {
      const result = run(sampleResponse);
      // The second and fourth amounts follow "Scope1 " and may be the end of a
      // space-grouped number, so their other claims stay unproven too.
      const unproven = [
        ["scope", "rowLabel"],
        ["value", "unit", "scope", "rowLabel"],
        ["scope", "rowLabel"],
        ["value", "unit", "scope", "rowLabel"],
      ];
      expect(kinds(result)).toEqual(
        unproven
          .flat()
          .map((claim) => ["visual_review_required", claim, "processing"]),
      );
      expect(result.observations).toHaveLength(4);
      // Four inconclusive observations and nothing for a person to judge.
      expect(summarize(result)).toEqual({
        counts: { candidates: 4, verified: 0, inconclusive: 4, failed: 0 },
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("gives the scope of a sentence with two scopes and two amounts the kind processing", () => {
      const result = sentence(
        "Scope 1 emissions were 900 tCO2e and Scope 2 emissions were 500 tCO2e.",
        { value: "900" },
        AFFIRMED_AMOUNT,
        "Scope 1 emissions were 900 tCO2e",
      );
      expect(kinds(result)).toEqual([
        ["visual_review_required", "scope", "processing"],
      ]);
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("gives scope_unresolved the kind processing", () => {
      const result = run(unresolvedScopeResponse);
      expect(kinds(result)).toContainEqual([
        "scope_unresolved",
        "scope",
        "processing",
      ]);
      expect(new Set(result.issues.map((i) => i.kind))).toEqual(
        new Set(["processing"]),
      );
    });

    it("gives an unreadable number format the kind processing", () => {
      const result = sentence("Scope 1 emissions were 1,200 tCO2e.", {
        value: "1,200",
      });
      expect(kinds(result)).toEqual([
        OPEN_SCOPE,
        ["ambiguous_number_format", "value", "processing"],
      ]);
    });

    it("gives an unknown reference the kind processing", () => {
      const result = sentence("Z.9.9 Commercial Scope 1: 1200 tCO2e here.", {
        reference: "Z.9.9",
      });
      expect(kinds(result)).toEqual([
        OPEN_SCOPE,
        ["visual_review_required", "reference", "processing"],
        ["unknown_reference", "reference", "processing"],
      ]);
    });

    it("gives a total that its components do not add up to the kind processing", () => {
      const saved = clone(sampleResponse);
      (saved.envelope.data as CandidateOutput).observations[2].componentOf = 0;
      const mismatch = run(saved).issues.find(
        (i) => i.code === "total_mismatch",
      );
      expect(mismatch).toMatchObject({
        observationId: "obs_1",
        kind: "processing",
      });
    });
  });

  describe("summarize", () => {
    const empty = (pages: number[]) => {
      const saved = clone(sampleResponse);
      saved.envelope.data = {
        observations: [],
        evidence: [],
        pagesReviewed: pages.length > 0 ? [{ fieldId: FIELD, pages }] : [],
      };
      return run(saved);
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

    it("asks for processing, not for a person, when the result is empty", () => {
      const result = empty([1]);
      expect(result.qualityStatus).toBe("inconclusive");
      expect(flags(result)).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
    });

    it("asks for processing when a field was never searched", () => {
      expect(flags(empty([]))).toEqual({
        reviewRequired: false,
        processingRequired: true,
      });
      // The same with a verified observation of another field.
      const verified = scope2Cell({ scope: "Scope 2" });
      expect(
        flags({
          ...verified,
          coverage: {
            ...verified.coverage,
            fields: [
              ...verified.coverage.fields,
              { fieldId: "other", state: "not_searched", pagesSearched: [] },
            ],
          },
        }),
      ).toEqual({ reviewRequired: false, processingRequired: true });
    });

    it("gives every issue a kind", () => {
      for (const saved of [sampleResponse, unresolvedScopeResponse])
        for (const issue of run(saved).issues)
          expect(["human_judgment", "processing", "excluded"]).toContain(
            issue.kind,
          );
    });
  });
});
