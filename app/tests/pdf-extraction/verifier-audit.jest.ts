/**
 * Tracks the verifier behaviours found in the audit of 23 Dec 2026 (CC-1413):
 * places where code reads the page again instead of checking what the model
 * returned. Each case pins what the code does today (`now`) next to the target
 * (`expected`). A fix changes `now` in the same commit, so the diff of this
 * file is the before and after. A case is open while `now` misses `expected`;
 * the test name says which. Case ids (A1, T1) match the team's tracker page.
 *
 * A1, A2, B1 to B3, B6 to B9, B14 and B15 are accepted: code has no rule about
 * how a number is written, so a value that its quote prints verifies, whether it
 * is the whole number or a part of it. B12, H19 and H32 are the same for a unit:
 * it verifies wherever the quote prints it. B10 stays `inconclusive`, because the
 * model reads a printed minus as positive.
 *
 * A claim verifies when the citation the model gave for it prints it. So B4, C1 to
 * C7 and C9 reach `verified`, their target since 29 Dec 2026 (it was
 * `inconclusive`), and A3 and D10 are accepted. C10 and C11 stay `inconclusive`:
 * in C10 the quote is not a whole header, and in C11 the scope cites the value's
 * cell and not the header that prints it. The same holds for the units of D6 and
 * D11.
 *
 * A `known` case is an accepted result: either only a reading mistake by the
 * model produces it, which only a second reading can catch, or the
 * model's reading is correct. `known` cases have no target. H15, H24,
 * H54 and H55 are retired ids, now the cases D10, B14, C9 and C10.
 *
 * Every input is written by hand, not captured from a model. The model's answer
 * is a reading mistake in A1 to A3, B7, B9, B10, B15, D10, D12, H1 to H3, H5,
 * H12 to H14, H16 to H20, H22, H23, H26 to H28, H30 to H33, H35 to H41, H43,
 * H46, H48 and H51 to H53, may be one in B8, B14, H21, H25, H29, H34 and H44,
 * and is correct in every other case. `stored` is the amount after unit
 * conversion.
 *
 * B8, B11, B13, B14 and H21 are one ambiguity: the dash in "Scope 1–850" or
 * "Scope 1-850" may be a sign or a joiner. The quote prints 850 and -850, so
 * either claim verifies, and which one is right is the model's reading.
 */
import { describe, expect, it } from "@jest/globals";
import type {
  CandidateOutput,
  ExtractionAdapter,
  FieldStatus,
  Interpretation,
  IssueCode,
} from "@/backend/pdf-extraction/contracts";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import { buildPageText } from "@/backend/pdf-extraction/page-text";
import { convertObservations } from "@/backend/pdf-extraction/pipeline";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_AMOUNT_IN_YEAR,
  AFFIRMED_TEXT,
  numberReading,
  scopeReading,
  unitReading,
  forTwoFields,
} from "./fixtures/interpretations";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

type Evidence = CandidateOutput["evidence"][number];
type Claim = "value" | "unit" | "scope" | "year" | "rowLabel" | "reference";
type Printed = { value: string } & Partial<Record<Claim, string>>;
type Outcome = Partial<Record<Claim, FieldStatus>> & {
  stored: string | null;
  issues?: IssueCode[];
};
/** The target for a claim: a status, or anything but `verified`. */
type Want = FieldStatus | "not_verified";
type Expected = Partial<Record<Claim, Want>> & { stored?: string | null };

interface AuditCase {
  id: string;
  /** The tracker to-do the case belongs to; a control has none. */
  todo?: string;
  title: string;
  /** Defaults to the GHGI adapter and its emissions field. */
  adapter?: ExtractionAdapter;
  fieldId?: string;
  page: string;
  /** Defaults to the whole page as a prose quote. */
  evidence?: Partial<Pick<Evidence, "kind" | "quote" | "locator">>;
  printed: Printed;
  /** The printed scale (`printed.scale`), which is no claim; none by default. */
  scale?: string;
  /** Where the case's reading differs from the careful one. */
  reading?: Partial<Interpretation>;
  /** Claims that cite another evidence item than the value's. */
  claimEvidence?: Partial<Record<Claim, string>>;
  extraEvidence?: Evidence[];
  /** The number the model reads, where it is not `numberReading` of the value. */
  number?: string;
  now: Outcome;
  /** Why a `known` result is accepted, in one sentence. */
  known?: string;
  /** Absent for a control, which only has to stay as it is, and a known case. */
  expected?: Expected;
}

const V = "verified";
const I = "inconclusive";
const T = "tCO2e";
const STORED_1200 = "1200 t_CO2e";

const REFERENCE_FIRST = [
  "| Ref | Sector | Scope 1 (tCO2e) |",
  "| --- | --- | --- |",
  "| I.1.1 | Residential buildings | 1,200 |",
  "| I.2.1 | Commercial buildings | 800 |",
].join("\n");
const REPEATED_ROW_LABEL = [
  "| Sector | Scope | tCO2e |",
  "| --- | --- | --- |",
  "| Residential | Scope 1 | 1,200 |",
  "| Residential | Scope 2 | 800 |",
  "| Commercial | Scope 1 | 500 |",
].join("\n");
const CAPTION = "Table 3: Emissions by sector (tCO2e)";
const UNIT_IN_CAPTION = [
  CAPTION,
  "",
  "| Sector | Scope 1 | Scope 2 |",
  "| --- | --- | --- |",
  "| Residential | 1,200 | 800 |",
  "| Commercial | 500 | 300 |",
].join("\n");
const UNIT_IN_OWN_COLUMN = [
  "| Sector | Emissions | Unit |",
  "| --- | --- | --- |",
  "| Residential | 1,200 | tCO2e |",
].join("\n");
const UNIT_GG = [
  "| Sector | Emissions (Gg CO2e) |",
  "| --- | --- |",
  "| Residential | 1,200 |",
].join("\n");
const UNIT_WITH_SCALE = [
  "| Sector | Emissions (thousand tonnes CO2e) |",
  "| --- | --- |",
  "| Residential | 1,200 |",
].join("\n");
const LABEL_FIRST = [
  "| Sector | Scope 1 (tCO2e) |",
  "| --- | --- |",
  "| Residential buildings | 1,200 |",
].join("\n");
const SPACE_GROUPED_CELL = [
  "| Sector | Scope 1 (tCO2e) |",
  "| --- | --- |",
  "| Residential buildings | 1 850 |",
].join("\n");

const BRACKETED_CELL = [
  "| Sector | Scope 1 (tCO2e) | Scope 2 (tCO2e) |",
  "| --- | --- | --- |",
  "| Land use | (196,407) | 800 |",
].join("\n");
const POPULATION_IN_THOUSANDS = [
  "| City | Population ('000) |",
  "| --- | --- |",
  "| Springfield | 125 |",
].join("\n");
const UNIT_THEN_SYMBOL_SCALE = [
  "| Sector | Emissions (tCO2e) (k) |",
  "| --- | --- |",
  "| Residential | 1,200 |",
].join("\n");
const UNIT_OF_THREE_WORDS = [
  "| Sector | Emisiones (toneladas métricas de CO2e) |",
  "| --- | --- |",
  "| Residential | 1,200 |",
].join("\n");
const BRACKETED_CELL_BY_YEAR = [
  "| Sector | 2021 (tCO2e) | 2022 (tCO2e) |",
  "| --- | --- | --- |",
  "| Land use | (196,407) | 800 |",
].join("\n");
const RANGE_CELL = [
  "| Sector | Scope 1 (tCO2e) | Scope 2 (tCO2e) |",
  "| --- | --- | --- |",
  "| Residential | 1,100-1,200 | 800 |",
].join("\n");
const LABEL_DIGIT_IN_ROW = [
  "| Sector | Scope 1 (tCO2e) |",
  "| --- | --- |",
  "| I.1.1 CH4 200 | 1,200 |",
].join("\n");

const cell = (rowLabel: string, columnHeader: string, quote = "1,200") => ({
  kind: "table" as const,
  quote,
  locator: { rowLabel, columnHeader },
});
const population = { adapter: twoFieldAdapter, fieldId: "population" };
const hazard = { adapter: twoFieldAdapter, fieldId: "hazard" };

const CASES: AuditCase[] = [
  // 1. Wrong verified: the model's own text is erased from the evidence.
  {
    id: "A1",
    todo: "T1",
    title: "a scope that swallows a digit of the amount",
    page: "Scope 1: 1 850 tCO2e",
    printed: { value: "850", unit: T, scope: "Scope 1: 1" },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, scope: V, stored: "850 t_CO2e" },
  },
  {
    id: "A2",
    todo: "T1",
    title: "the same without the colon",
    page: "Scope 1 1 850 tCO2e",
    printed: { value: "850", unit: T, scope: "Scope 1 1" },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, scope: V, stored: "850 t_CO2e" },
  },
  {
    id: "A3",
    todo: "T2",
    title: "a row label that covers the other amount and year",
    page: "2021: 1,200 tCO2e, 2022: 800 tCO2e",
    printed: {
      value: "800",
      unit: T,
      year: "2021",
      rowLabel: "1,200 tCO2e, 2022",
    },
    now: { value: V, unit: V, year: V, rowLabel: V, stored: "800 t_CO2e" },
    known:
      "Accepted: the quote prints the year and the label. Which amount they belong to is the model's reading, and here it is the mistake.",
  },

  // 2. Number boundary.
  {
    id: "B1",
    todo: "T3",
    title: "a fuel name that ends in digits",
    page: "Diesel S10 500 tCO2e",
    printed: { value: "500", unit: T },
    known:
      "Accepted: code has no rule about how a number is written. The model's reading is correct.",
    now: { value: V, unit: V, stored: "500 t_CO2e" },
  },
  {
    id: "B2",
    todo: "T3",
    title: "another fuel name that ends in digits",
    page: "Gasolina E27 850 tCO2e",
    printed: { value: "850", unit: T },
    known:
      "Accepted: code has no rule about how a number is written. The model's reading is correct.",
    now: { value: V, unit: V, stored: "850 t_CO2e" },
  },
  {
    id: "B3",
    todo: "T3",
    title: "a district name that ends in a digit",
    ...population,
    page: "District A1 125,000 residents",
    printed: { value: "125,000" },
    known:
      "Accepted: code has no rule about how a number is written. The model's reading is correct.",
    now: { value: V, stored: null },
  },
  {
    id: "B4",
    todo: "T4",
    title: "a dash between a year and the amount",
    page: "2022 – 1,200 tCO2e",
    printed: { value: "1,200", unit: T, year: "2022" },
    now: { value: V, unit: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, year: V },
  },
  {
    id: "B5",
    todo: "T5",
    title: "a dash between a numbered label and the amount",
    page: "Zone 3 - 1,200 tCO2e",
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
    expected: { value: V, unit: V },
  },
  {
    id: "B6",
    todo: "T3",
    title: "a space-grouped amount in running text",
    page: "Scope 1: 1 850 tCO2e",
    printed: { value: "1 850", unit: T, scope: "Scope 1" },
    known:
      "Accepted: code has no rule about how a number is written. The model's reading is correct.",
    now: { value: V, unit: V, scope: V, stored: "1850 t_CO2e" },
  },
  {
    id: "B7",
    todo: "T3",
    title: "a piece of an amount grouped by two spaces",
    page: "Total: 1  850 tCO2e",
    printed: { value: "850", unit: T },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, stored: "850 t_CO2e" },
  },
  {
    id: "B8",
    todo: "T3",
    title: "a dash after the scope's digit claimed as a sign",
    page: "Scope 1–850 tCO2e",
    printed: { value: "–850", unit: T, scope: "Scope 1" },
    reading: { sign: "negative" },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, scope: V, stored: "-850 t_CO2e" },
  },
  {
    id: "B9",
    todo: "T3",
    title: "a piece of an amount grouped by an apostrophe",
    page: "Total: 1'850 tCO2e",
    printed: { value: "850", unit: T },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, stored: "850 t_CO2e" },
  },

  {
    id: "B10",
    todo: "T4",
    title: "a dash after the scope's digit, the sign read as positive",
    page: "Scope 1–850 tCO2e",
    printed: { value: "–850", unit: T, scope: "Scope 1" },
    reading: { sign: "positive" },
    now: { value: I, unit: V, scope: V, stored: null },
    expected: { value: I },
  },

  {
    id: "B11",
    todo: "T5",
    title: "a dash after the scope's digit, the amount read without it",
    page: "Scope 1–850 tCO2e",
    printed: { value: "850", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: "850 t_CO2e" },
    expected: { value: V, stored: "850 t_CO2e" },
  },
  {
    id: "B12",
    todo: "T4",
    title: "an amount in accounting brackets",
    page: "Land use: (196,407) tCO2e",
    printed: { value: "196,407", unit: T },
    reading: { sign: "negative" },
    known:
      "Accepted: code only checks that the citation prints it. The model's reading is correct.",
    now: { value: V, unit: V, stored: "-196407 t_CO2e" },
  },

  {
    id: "B13",
    todo: "T5",
    title: "a hyphen after the scope's digit, the amount read without it",
    page: "Scope 1-850 tCO2e",
    printed: { value: "850", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: "850 t_CO2e" },
    expected: { value: V, stored: "850 t_CO2e" },
  },
  {
    id: "B14",
    todo: "T3",
    title: "a hyphen after the scope's digit claimed as a sign",
    page: "Scope 1-850 tCO2e",
    printed: { value: "-850", unit: T, scope: "Scope 1" },
    reading: { sign: "negative" },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, scope: V, stored: "-850 t_CO2e" },
  },
  {
    id: "B15",
    todo: "T3",
    title: "a hyphen after a unit that ends in e",
    page: "0.75 tCO2e-1.25 tCO2e",
    printed: { value: "1.25", unit: T },
    known: "Accepted: code has no rule about how a number is written.",
    now: { value: V, unit: V, stored: "1.25 t_CO2e" },
  },

  // 3. Sentence reading.
  {
    id: "C1",
    todo: "T5",
    title: "a second amount in the sentence",
    page: "In 2022, Scope 1 emissions were 1,200 tCO2e, up from 1,100 tCO2e in 2021.",
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "2022" },
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C2",
    todo: "T5",
    title: "a percentage in the sentence",
    page: "Scope 1 emissions fell 12% to 1,200 tCO2e in 2022.",
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "2022" },
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C3",
    todo: "T6",
    title: "an abbreviated place name",
    page: "Total Scope 1 emissions for the City of St. Louis were 1,200 tCO2e.",
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "C4",
    todo: "T6",
    title: "an abbreviation before the amount",
    page: "Scope 1 emissions were approx. 1,200 tCO2e in 2022.",
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "2022" },
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C5",
    todo: "T7",
    title: "a fiscal year",
    page: "Scope 1 emissions were 1,200 tCO2e in FY2022.",
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "FY2022" },
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C6",
    todo: "T7",
    title: "a year that spans two",
    page: "Scope 1 emissions were 1,200 tCO2e in 2022/23.",
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "2022/23" },
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C7",
    todo: "T5",
    title: "a sentence with one amount, one scope and one year",
    page: "Em 2022, as emissões de Escopo 1 foram de 1.200 tCO2e.",
    printed: { value: "1.200", unit: T, scope: "Escopo 1", year: "2022" },
    number: "1200",
    now: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, scope: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C8",
    todo: "T7",
    title: "a table year that is not four digits",
    page: [
      "| Sector | FY2022 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "FY2022 (tCO2e)"),
    printed: { value: "1,200", unit: T, year: "FY2022" },
    now: { value: V, unit: V, year: V, stored: STORED_1200 },
    expected: { year: V },
  },
  {
    id: "C9",
    todo: "T7",
    title: "a table year that is the header of the row-label column",
    page: [
      "| FY2022 | Scope 1 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)"),
    printed: { value: "1,200", unit: T, year: "FY2022" },
    claimEvidence: { year: "ev_2" },
    extraEvidence: [
      {
        id: "ev_2",
        page: 1,
        printedPageLabel: null,
        kind: "table",
        quote: "FY2022",
        locator: { rowLabel: null, columnHeader: "FY2022" },
      },
    ],
    now: { value: V, unit: V, year: V, stored: STORED_1200 },
    expected: { value: V, unit: V, year: V, stored: STORED_1200 },
  },
  {
    id: "C10",
    todo: "T7",
    title:
      "a table year printed in two column headers and quoted without the rest of the header",
    page: [
      "| Sector | FY2022 Scope 1 | FY2022 Scope 2 |",
      "| --- | --- | --- |",
      "| Residential buildings | 1,200 | 800 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "FY2022 Scope 1"),
    printed: { value: "1,200", unit: T, year: "FY2022" },
    claimEvidence: { year: "ev_2" },
    extraEvidence: [
      {
        id: "ev_2",
        page: 1,
        printedPageLabel: null,
        kind: "table",
        quote: "FY2022",
        locator: { rowLabel: null, columnHeader: "FY2022 Scope 1" },
      },
    ],
    // No header prints the unit, so it is inconclusive and nothing is stored.
    now: { value: V, unit: I, year: I, stored: null },
    expected: { value: V, year: I },
  },
  {
    id: "C11",
    todo: "T5",
    title: "a scope printed over the row labels, next to columns for the years",
    page: [
      "| Scope 1 emissions (tCO2e) | 2021 | 2022 |",
      "| --- | --- | --- |",
      "| Residential | 1,200 | 1,100 |",
    ].join("\n"),
    evidence: cell("Residential", "2021"),
    printed: { value: "1,200", unit: T, scope: "Scope 1", year: "2021" },
    // The unit is open like D11: only the row-label column's header prints it.
    now: { value: V, unit: I, scope: I, year: V, stored: null },
    expected: { value: V, scope: I, year: V },
  },

  // 4. Unit.
  {
    id: "D1",
    todo: "T8",
    title: "a unit written in Portuguese",
    page: "Em 2022, as emissões de Escopo 1 foram de 1.200 toneladas de CO2e.",
    printed: {
      value: "1.200",
      unit: "toneladas de CO2e",
      scope: "Escopo 1",
      year: "2022",
    },
    number: "1200",
    reading: { unit: "t_CO2e" },
    now: {
      value: V,
      unit: V,
      scope: V,
      year: V,
      stored: STORED_1200,
    },
    expected: { stored: STORED_1200 },
  },
  {
    id: "D2",
    todo: "T8",
    // Metric tons, as inventories from the United States write them.
    title: "a unit written MT CO2e",
    page: "Scope 1 emissions were 1,200 MT CO2e in 2022.",
    printed: {
      value: "1,200",
      unit: "MT CO2e",
      scope: "Scope 1",
      year: "2022",
    },
    reading: { unit: "t_CO2e" },
    now: {
      value: V,
      unit: V,
      scope: V,
      year: V,
      stored: STORED_1200,
    },
    expected: { stored: STORED_1200 },
  },
  {
    id: "D3",
    todo: "T8",
    title: "a unit written with a joining word",
    page: "Scope 1 emissions were 1,200 tonnes of CO2e in 2022.",
    printed: {
      value: "1,200",
      unit: "tonnes of CO2e",
      scope: "Scope 1",
      year: "2022",
    },
    reading: { unit: "t_CO2e" },
    now: {
      value: V,
      unit: V,
      scope: V,
      year: V,
      stored: STORED_1200,
    },
    expected: { stored: STORED_1200 },
  },
  {
    id: "D4",
    todo: "T9",
    title: "a unit printed before the amount",
    page: "Total Scope 1 emissions (tCO2e): 1,200",
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
    expected: { unit: V, stored: STORED_1200 },
  },
  {
    id: "D5",
    todo: "T9",
    title: "a unit printed only in the table caption",
    page: UNIT_IN_CAPTION,
    evidence: cell("Residential", "Scope 1"),
    printed: {
      value: "1,200",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential",
    },
    claimEvidence: { unit: "ev_2" },
    extraEvidence: [
      {
        id: "ev_2",
        page: 1,
        printedPageLabel: null,
        kind: "text",
        quote: CAPTION,
        locator: null,
      },
    ],
    now: { value: V, unit: V, scope: V, rowLabel: V, stored: STORED_1200 },
    expected: { unit: V, stored: STORED_1200 },
  },
  {
    id: "D6",
    todo: "T9",
    title: "a unit printed in its own column",
    page: UNIT_IN_OWN_COLUMN,
    evidence: cell("Residential", "Emissions"),
    printed: { value: "1,200", unit: T, rowLabel: "Residential" },
    now: { value: V, unit: I, rowLabel: V, stored: null },
    expected: { unit: V, stored: STORED_1200 },
  },
  {
    id: "D7",
    todo: "T8",
    // 1 Gg is 1,000 t.
    title: "a header unit in gigagrams",
    page: UNIT_GG,
    evidence: cell("Residential", "Emissions (Gg CO2e)"),
    printed: { value: "1,200", unit: "Gg CO2e", rowLabel: "Residential" },
    reading: { unit: "kt_CO2e" },
    now: { value: V, unit: V, rowLabel: V, stored: "1200000 t_CO2e" },
    expected: { stored: "1200000 t_CO2e" },
  },
  {
    id: "D8",
    todo: "T10",
    title: "the unit of a field without conversion",
    ...population,
    page: "The city had 125,000 residents in 2024.",
    printed: { value: "125,000", unit: "residents", year: "2024" },
    now: { value: V, unit: V, year: V, stored: null },
    expected: { unit: V },
  },
  {
    id: "D9",
    todo: "T9",
    title: "a header unit of three words",
    page: UNIT_OF_THREE_WORDS,
    evidence: cell("Residential", "Emisiones (toneladas métricas de CO2e)"),
    printed: { value: "1,200", unit: "toneladas métricas de CO2e" },
    reading: { unit: "t_CO2e" },
    now: { value: V, unit: V, stored: STORED_1200 },
    expected: { unit: V },
  },

  {
    id: "D10",
    todo: "T8",
    title: "the scale reported in the unit and as a scale",
    page: UNIT_WITH_SCALE,
    evidence: cell("Residential", "Emissions (thousand tonnes CO2e)"),
    printed: { value: "1,200", unit: "thousand tonnes CO2e" },
    scale: "thousand",
    reading: { unit: "kt_CO2e", multiplier: 1000 },
    known:
      "Accepted: code does not compare the scale with the unit. The model counts the scale twice, so the amount is stored 1000 times too large.",
    now: { value: V, unit: V, stored: "1200000000 t_CO2e" },
  },
  {
    id: "D11",
    todo: "T9",
    title: "a unit that only the row-label column's header prints",
    page: [
      "| Sector (tCO2e) | 2021 | 2022 |",
      "| --- | --- | --- |",
      "| Residential buildings | 1,200 | 1,100 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "2021"),
    printed: { value: "1,200", unit: T, year: "2021" },
    now: { value: V, unit: I, year: V, stored: null },
    expected: { unit: V },
  },
  {
    id: "D12",
    todo: "T9",
    title: "a cell that prints another unit than its header",
    page: [
      "| Sector | Scope 1 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 kg |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)", "1,200 kg"),
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
    known:
      "Accepted: code only checks that the cited cell or header prints the unit. Which of the two units applies is the model's reading.",
  },

  // 5. Symbol guards.
  {
    id: "E1",
    todo: "T11",
    title: "a label with a lone K",
    ...population,
    page: "Class K: 125 schools",
    printed: { value: "125" },
    now: { value: V, stored: null },
    expected: { value: V },
  },
  {
    id: "E2",
    todo: "T11",
    title: "a Czech sentence with the word k",
    ...population,
    // No space in the amount: a space-grouped one is inconclusive anyway.
    page: "Stav k roku 2023: 125000 obyvatel",
    printed: { value: "125000" },
    now: { value: V, stored: null },
    expected: { value: V },
  },

  // 6. Tables.
  {
    id: "F1",
    todo: "T12",
    title: "a reference column first, row located by the sector",
    page: REFERENCE_FIRST,
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)"),
    printed: {
      value: "1,200",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential buildings",
      reference: "I.1.1",
    },
    // The sector is found in the second column of the row; the reference in
    // the first column is not what the locator names, so it stays open.
    now: {
      value: V,
      unit: V,
      scope: V,
      rowLabel: V,
      reference: I,
      stored: STORED_1200,
    },
    expected: { value: V, unit: V, scope: V, rowLabel: V, reference: V },
  },
  {
    id: "F2",
    todo: "T12",
    title: "a reference column first, row located by the reference",
    page: REFERENCE_FIRST,
    evidence: cell("I.1.1", "Scope 1 (tCO2e)"),
    printed: {
      value: "1,200",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential buildings",
      reference: "I.1.1",
    },
    now: {
      value: V,
      unit: V,
      scope: V,
      rowLabel: I,
      reference: V,
      stored: STORED_1200,
    },
    expected: { rowLabel: V },
  },
  {
    id: "F3",
    todo: "T13",
    title: "a row label printed on two rows",
    page: REPEATED_ROW_LABEL,
    evidence: cell("Residential", "tCO2e"),
    printed: { value: "1,200", unit: T, rowLabel: "Residential" },
    now: { value: V, unit: V, rowLabel: V, stored: STORED_1200 },
    expected: { value: V, unit: V, rowLabel: V },
  },
  {
    id: "F4",
    todo: "T12",
    title: "a reference and a label in one cell",
    page: [
      "| Sector | Scope 1 (tCO2e) |",
      "| --- | --- |",
      "| I.1.1 Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("I.1.1 Residential buildings", "Scope 1 (tCO2e)"),
    printed: {
      value: "1,200",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential buildings",
      reference: "I.1.1",
    },
    now: {
      value: V,
      unit: V,
      scope: V,
      rowLabel: V,
      reference: V,
      stored: STORED_1200,
    },
    expected: { rowLabel: V, reference: V },
  },

  // 7. Text values.
  {
    id: "G1",
    todo: "T14",
    title: "a word in a language without spaces",
    ...hazard,
    page: "主な災害は洪水です。",
    printed: { value: "洪水" },
    now: { value: V, stored: null },
    expected: { value: V },
  },

  // 8. Known results of stages 1, 2 and 2b. Stage 1 (H1 to H12): the scope's text
  // hides no digit of an amount, and the scope's own digit is a number like any
  // other. Stage 2 (H13, H14, H16 to H23, H26 to H28 and H30): the model's unit,
  // quantity, scale and sign readings decide; code reads no unit word and no
  // symbol around a number. H25 and H29: a text value is checked by presence.
  // H19, H32 and H37 to H39: a unit in running text verifies wherever the quote
  // prints it. H33 and H40 to H43: a claim verifies in the header of the value's
  // column, whatever else the header prints. H34 to H36 and H44 to H51: code does
  // not read the units of a column header, nor the place of a scale in it. H6: a
  // reference verifies in a longer label cell. H52 and H53: code does not read the shape
  // of a year. H23, H30, H31 and H53: a scope or a year that cites
  // the value's cell is inconclusive when only another column's header prints it.
  {
    id: "H1",
    title: "the end of a range after a gas formula",
    known:
      "No range guard is left (it already missed 850, glued to a label's digit); a careful model reads this as a range.",
    page: "Emissions CO2 850 – 1,200 tCO2e",
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H2",
    title: "the end of a range after a reference",
    known:
      "No range guard is left (it already missed 200, glued to a label's digit); a careful model reads this as a range. The guard for another number next to a unit in running text is gone too, so the unit verifies and the amount is stored.",
    page: "Row I.1 200 - 850.2 tCO2e",
    printed: { value: "850.2", unit: T },
    now: { value: V, unit: V, stored: "850.2 t_CO2e" },
  },
  {
    id: "H3",
    title: "the end of a range after a glued scope",
    known:
      "No range guard is left (it already missed 850, glued to a label's digit); a careful model reads this as a range. The guard for another number next to a unit in running text is gone too, so the unit verifies and the amount is stored.",
    page: "Residential Scope1 850 – 1,200 tCO2e",
    printed: { value: "1,200", unit: T, scope: "Scope1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "H4",
    title: "an amount joined to its scope by a dash",
    known:
      "The quote prints 1,200 and its unit, and the model's reading is correct.",
    page: "Scope1–1,200 tCO2e",
    printed: { value: "1,200", unit: T, scope: "Scope1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "H5",
    title: "the last digit of a scope range",
    known:
      "The quote prints the digit; a careful model does not take a scope's digit for the amount.",
    page: "Scope1–3 emissions: 1,200 tCO2e",
    printed: { value: "3", scope: "Scope1" },
    now: {
      value: V,
      scope: V,
      stored: null,
      issues: ["unsupported_unit"],
    },
  },
  {
    id: "H6",
    title: "a reference on a row that also prints a gas formula and a number",
    known:
      "The label cell prints the reference, and the model's reading is correct.",
    page: LABEL_DIGIT_IN_ROW,
    evidence: cell("I.1.1 CH4 200", "Scope 1 (tCO2e)"),
    printed: { value: "1,200", unit: T, scope: "Scope 1", reference: "I.1.1" },
    now: { value: V, unit: V, scope: V, reference: V, stored: STORED_1200 },
  },
  {
    id: "H7",
    title: "an amount that starts with the scope's digit",
    known:
      "Erasing the scope no longer cuts 1,200, which the page prints whole.",
    page: "Scope 1,200",
    printed: { value: "1,200", scope: "Scope 1" },
    now: { value: V, scope: V, stored: null, issues: ["unsupported_unit"] },
  },
  {
    id: "H8",
    title: "a decimal that starts with the scope's digit",
    known: "Erasing the scope no longer cuts 1.5, which the page prints whole.",
    page: "Scope 1.5",
    printed: { value: "1.5", scope: "Scope 1" },
    now: { value: V, scope: V, stored: null, issues: ["unsupported_unit"] },
  },
  {
    id: "H9",
    title: "an amount after a decimal that starts with the scope's digit",
    known: "The quote prints 850.",
    page: "Scope 2,2 850",
    printed: { value: "850", scope: "Scope 2" },
    now: { value: V, scope: V, stored: null, issues: ["unsupported_unit"] },
  },
  {
    id: "H10",
    title: "a year next to an amount repeated after a gas formula",
    known:
      "The amount is printed twice, and its unit and year once, all in the quote.",
    page: "Total 850 tCO2e with CH4 850 in 2022",
    printed: { value: "850", unit: T, year: "2022" },
    now: { value: V, unit: V, year: V, stored: "850 t_CO2e" },
  },
  {
    id: "H11",
    title: "an amount printed alone and also in a range after a gas formula",
    known:
      "No range guard is left (it already missed the 850 of the range), and the total of 850 is a correct reading. The guard for another number next to a unit in running text is gone too, so the unit verifies and the amount is stored.",
    page: "Emissions CO2 850 – 1,200 tCO2e. Total: 850 tCO2e",
    printed: { value: "850", unit: T },
    now: { value: V, unit: V, stored: "850 t_CO2e" },
  },
  {
    id: "H12",
    title: "the digit of the scope claimed as the amount",
    known:
      "The scope's text is no longer erased, so its digit is a printed number; a careful model does not take it for the amount.",
    page: "Scope 1 emissions total: 1,200 tCO2e",
    printed: { value: "1", scope: "Scope 1" },
    now: {
      value: V,
      scope: V,
      stored: null,
      issues: ["unsupported_unit"],
    },
  },
  {
    id: "H13",
    title: "the start of a range whose unit is printed in two forms",
    known:
      "No range guard is left (it knew the second unit only through the removed word lists); a correct reading is a range, which the field does not accept. The guard for another number next to a unit in running text is gone too, so the unit verifies and the amount is stored.",
    page: "Scope 1 emissions were 1.2 t CO2e – 1.5 tonnes CO2e.",
    printed: { value: "1.2", unit: "t CO2e", scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: "1.2 t_CO2e" },
  },
  {
    id: "H14",
    title: "a unit cut short, on a field without conversion",
    known:
      "Accepted: code only checks that the citation prints it. Whether it is the whole unit is the model's reading.",
    ...population,
    page: "The city emitted 125,000 t CO2e.",
    printed: { value: "125,000", unit: "t" },
    now: { value: V, unit: V, stored: null },
  },
  {
    id: "H16",
    title: "a header scale left inside the unit and read as tonnes",
    known:
      "With the word lists gone the model's unit reading picks the factor, and here the model reads thousand tonnes as tonnes and reports no scale.",
    page: UNIT_WITH_SCALE,
    evidence: cell("Residential", "Emissions (thousand tonnes CO2e)"),
    printed: { value: "1,200", unit: "thousand tonnes CO2e" },
    reading: { unit: "t_CO2e" },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H17",
    title: "a rate left inside the unit and read as tonnes",
    known:
      "With the word lists gone the model's unit reading picks the factor, and here the model reads a rate per person as tonnes and as an absolute amount.",
    page: "Residential emissions were 1,200 tCO2e/cap.",
    printed: { value: "1,200", unit: "tCO2e/cap" },
    reading: { unit: "t_CO2e", quantity: ["absolute"] },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H18",
    title: "a unit without the CO2e basis read as tonnes CO2e",
    known:
      "With the word lists gone the model's unit reading picks the factor, and here the model reads tonnes as tonnes CO2e, a basis the page does not print.",
    page: "Residential emissions were 1,200 tonnes.",
    printed: { value: "1,200", unit: "tonnes" },
    reading: { unit: "t_CO2e" },
    now: { value: V, unit: V, stored: STORED_1200 },
  },

  {
    id: "H19",
    title: "a range read as one amount",
    page: "Range 1,200 – 1,500 tCO2e",
    printed: { value: "1,200", unit: T },
    known:
      "Accepted: code only checks that the citation prints it. A careful model reads this as a range, which the field does not accept.",
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H20",
    title: "a limit read as an amount",
    known:
      "The limit guard (`LIMIT_PREFIX`) is removed; a careful model reads this as a bound, which the field does not accept.",
    page: "Emissions: < 50 tCO2e",
    printed: { value: "50", unit: T },
    now: { value: V, unit: V, stored: "50 t_CO2e" },
  },
  {
    id: "H21",
    title: "a minus applied to a value printed without one",
    known:
      "The range guard (`RANGE_JOIN`) is removed and code applies the model's sign; whether the dash is a minus is the model's reading. The guard for another number next to a unit in running text is gone too, so the unit verifies and the amount is stored.",
    page: "Scope 1–850 tCO2e",
    printed: { value: "850", unit: T, scope: "Scope 1" },
    reading: { sign: "negative" },
    now: { value: V, unit: V, scope: V, stored: "-850 t_CO2e" },
  },
  {
    id: "H22",
    title: "a header scale the model leaves out",
    known:
      "The scale guard for a field without conversion (`scaleSignal` in the cell's headers) is removed; a careful model returns the scale, as in H47.",
    ...population,
    page: POPULATION_IN_THOUSANDS,
    evidence: cell("Springfield", "Population ('000)", "125"),
    printed: { value: "125" },
    now: { value: V, stored: null },
  },

  {
    id: "H23",
    title: "a scope from another column than the bracketed amount",
    known:
      "The scope cites the value's cell, and neither the cell, its row label nor its column header prints it, so it is inconclusive. The model's scope is the mistake.",
    page: BRACKETED_CELL,
    evidence: cell("Land use", "Scope 1 (tCO2e)", "(196,407)"),
    printed: { value: "196,407", unit: T, scope: "Scope 2" },
    reading: { sign: "negative" },
    now: { value: V, unit: V, scope: I, stored: "-196407 t_CO2e" },
  },

  {
    id: "H25",
    title: "a hazard that is only a part of the printed word",
    known:
      "The whole-word rule for text values is gone, and presence does not tell a word from a part of one.",
    ...hazard,
    page: "Flooding is the main hazard.",
    printed: { value: "Flood" },
    now: { value: V, stored: null },
  },
  {
    id: "H26",
    title: "a rate symbol after the unit, read as an absolute amount",
    known:
      "The guard for a rate symbol after the unit (`RATE`) is removed; here the model reads an amount per person as absolute, and a careful model reads it as `per_unit`, which the field does not accept.",
    page: "Residential: 1,200 tCO2e/person",
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H27",
    title: "a symbol scale in the header the model leaves out",
    known:
      "The guard for a scale symbol next to a header's unit (`SCALED`) is removed; here the model leaves out the (k), so the amount is stored 1000 times too small.",
    page: UNIT_THEN_SYMBOL_SCALE,
    evidence: cell("Residential", "Emissions (tCO2e) (k)"),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H28",
    title: "a percentage read as an amount, on a field without conversion",
    known:
      "The guard for a percent sign after the amount (`PERCENT_AFTER`) is removed; here the model reads a share as absolute, and a careful model reads it as `share`, which the field does not accept.",
    ...population,
    page: "Share of residents: 12.5%",
    printed: { value: "12.5" },
    now: { value: V, stored: null },
  },
  {
    id: "H29",
    title: "a hazard printed twice in its quote",
    known:
      "The rule that a text value occurs once in its quote is gone; if the model took the word from the wrong place, presence does not show it.",
    ...hazard,
    page: "Flood damage and Flood risk rose.",
    printed: { value: "Flood" },
    now: { value: V, stored: null },
  },
  {
    id: "H30",
    title: "a year from another column than the bracketed amount",
    known:
      "The year cites the value's cell, and neither the cell, its row label nor its column header prints it, so it is inconclusive. The model's year is the mistake.",
    page: BRACKETED_CELL_BY_YEAR,
    evidence: cell("Land use", "2021 (tCO2e)", "(196,407)"),
    printed: { value: "196,407", unit: T, year: "2022" },
    reading: { sign: "negative" },
    now: { value: V, unit: V, year: I, stored: "-196407 t_CO2e" },
  },
  {
    id: "H31",
    title: "a scope from another column than the end of a hyphen range",
    known:
      "The cell prints the value. The scope cites the value's cell, and neither the cell, its row label nor its column header prints it, so it is inconclusive. The model's scope is the mistake, and so is reading the end of a range as one amount, which is stored.",
    page: RANGE_CELL,
    evidence: cell("Residential", "Scope 1 (tCO2e)", "1,100-1,200"),
    printed: { value: "1,200", unit: T, scope: "Scope 2" },
    now: { value: V, unit: V, scope: I, stored: STORED_1200 },
  },
  {
    id: "H32",
    title: "the digit of a negative exponent claimed as the amount",
    page: "850 tCO2e person-1",
    printed: { value: "1", unit: T },
    known:
      "Accepted: code only checks that the citation prints it. Taking the digit of an exponent for the amount is the model's mistake, as in H12.",
    now: { value: V, unit: V, stored: "1 t_CO2e" },
  },
  {
    id: "H33",
    title: "a column header that names two scopes",
    page: [
      "| Sector | Scope 1 + 2 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 + 2 (tCO2e)"),
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
    known:
      "The other-number guard is removed. A careful model reads a combined scope, which the field does not accept.",
  },
  {
    id: "H34",
    title: "a column header that prints two units",
    known:
      "The header unit rule is removed. Which of the two units the column uses is the model's reading.",
    page: [
      "| Sector | Emissions (tCO2e / ktCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Emissions (tCO2e / ktCO2e)"),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H35",
    title: "a scale word in the header that the model leaves out",
    known:
      "The header unit rule is removed. Leaving out the scale is the model's mistake.",
    page: UNIT_WITH_SCALE,
    evidence: cell("Residential", "Emissions (thousand tonnes CO2e)"),
    printed: { value: "1,200", unit: "tonnes CO2e" },
    reading: { unit: "t_CO2e" },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H36",
    title: "a scale word that is elsewhere in the header",
    known:
      "The header scale rule is removed. A careful model reads an amount per thousand residents, not a scaled amount.",
    page: [
      "| Sector | Emissions per thousand residents (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell(
      "Residential buildings",
      "Emissions per thousand residents (tCO2e)",
    ),
    printed: { value: "1,200", unit: T },
    scale: "thousand",
    reading: { multiplier: 1000 },
    now: { value: V, unit: V, stored: "1200000 t_CO2e" },
  },
  {
    id: "H37",
    title: "the digit of a combined scope claimed as the amount",
    known:
      "The quote prints the 2 and the unit; a careful model does not take a scope's digit for the amount, as in H12.",
    page: "Emissions for Scope 1+2 tCO2e.",
    printed: { value: "2", unit: T },
    now: { value: V, unit: V, stored: "2 t_CO2e" },
  },
  {
    id: "H38",
    title: "a scale in digits after the unit that the model leaves out",
    known:
      "The guard for another number next to a unit in running text saw the 000 of the scale and is gone; a careful model returns the scale.",
    page: "Residential 1,200 tCO2e ('000)",
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H39",
    title: "the start of a range that repeats its scale and unit",
    known:
      "The guard for another number next to a unit in running text saw the end of the range and is gone; a careful model reads this as a range, which the field does not accept.",
    page: "Scope 1 emissions were 1.2 million tonnes CO2e – 1.5 million tonnes CO2e.",
    printed: { value: "1.2", unit: "tonnes CO2e" },
    scale: "million",
    reading: { multiplier: 1_000_000 },
    now: { value: V, unit: V, stored: "1200000 t_CO2e" },
  },
  {
    id: "H40",
    title: "a header scale in digits that the model leaves out",
    known:
      "The other-number guard saw the 000 of the scale in the header and is gone; a careful model returns the scale.",
    page: [
      "| Sector | Scope 1 ('000 tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 ('000 tCO2e)"),
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "H41",
    title: "a header rate with a negative exponent read as an absolute amount",
    known:
      "The other-number guard saw the 1 of the exponent in the header and is gone; a careful model reads the amount as `per_unit`, which the field does not accept.",
    page: [
      "| Sector | Scope 1 (tCO2e person^-1) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (tCO2e person^-1)"),
    printed: { value: "1,200", unit: T, scope: "Scope 1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "H42",
    title: "a column header that names the claimed scope and excludes another",
    known:
      "The other-label guard (`printsOtherLabel`) is gone; the scope is in the header of the value's column, and the model's reading is correct.",
    page: [
      "| Sector | Scope1 excluding Scope2 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope1 excluding Scope2 (tCO2e)"),
    printed: { value: "1,200", unit: T, scope: "Scope1" },
    now: { value: V, unit: V, scope: V, stored: STORED_1200 },
  },
  {
    id: "H43",
    title: "a column header that names two years",
    known:
      "The other-number guard saw the other year in the header and is gone; a careful model does not read one year as the period of a column that covers two.",
    page: [
      "| Sector | 2021 and 2022 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "2021 and 2022 (tCO2e)"),
    printed: { value: "1,200", unit: T, year: "2022" },
    now: { value: V, unit: V, year: V, stored: STORED_1200 },
  },
  {
    id: "H44",
    title:
      "a cell that prints another unit than its header, claimed from the cell",
    known:
      "The header unit rule is removed. The cell prints the claimed unit; which of the two units is right is the model's reading.",
    page: [
      "| Sector | Scope 1 (kt CO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 tCO2e |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (kt CO2e)", "1,200 tCO2e"),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H45",
    title: "a cell that prints its own unit under a header without one",
    known:
      "The header unit rule and the borrowing rule are removed, and the model's reading is correct.",
    page: [
      "| Sector | Scope 1 |",
      "| --- | --- |",
      "| Residential buildings | 1,200 tCO2e |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1", "1,200 tCO2e"),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H46",
    title: "the scope's digit in the header claimed as the scale",
    known:
      "The header scale rule is removed, so any whole token of the column header counts; a careful model does not take a scope's digit for a scale.",
    page: [
      "| Sector | Scope 1 (tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)"),
    printed: { value: "1,200", unit: T },
    scale: "1",
    reading: { multiplier: 1000 },
    now: { value: V, unit: V, stored: "1200000 t_CO2e" },
  },
  {
    id: "H47",
    title: "a scale in the header of a field without conversion",
    known:
      "The header scale rule, which needed a unit mark, is removed, and the model's reading is correct.",
    ...population,
    page: POPULATION_IN_THOUSANDS,
    evidence: cell("Springfield", "Population ('000)", "125"),
    printed: { value: "125" },
    scale: "'000",
    reading: { multiplier: 1000 },
    now: { value: V, stored: null },
  },
  {
    id: "H48",
    title: "a header scale glued to letters that the model leaves out",
    known:
      "The header unit rule is removed; a careful model returns the scale.",
    page: [
      "| Sector | Scope 1 (000s tCO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Scope 1 (000s tCO2e)"),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H49",
    title: "a unit in the cell that the field does not list",
    known:
      "`modelUnit` is removed, so the unit verifies where it is printed. The model's reading is correct, and the amount is reported as `unsupported_unit`, as in running text.",
    page: [
      "| Sector | Energy (MWh) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 MWh |",
    ].join("\n"),
    evidence: cell("Residential buildings", "Energy (MWh)", "1,200 MWh"),
    printed: { value: "1,200", unit: "MWh" },
    reading: { unit: "other" },
    now: {
      value: V,
      unit: V,
      stored: null,
      issues: ["unsupported_unit"],
    },
  },
  {
    id: "H50",
    title: "a unit that the cell and its header print in two forms",
    known:
      "The header unit rule is removed, and the model's reading is correct.",
    page: [
      "| Sector | Scope 1 (tonnes CO2e) |",
      "| --- | --- |",
      "| Residential buildings | 1,200 tCO2e |",
    ].join("\n"),
    evidence: cell(
      "Residential buildings",
      "Scope 1 (tonnes CO2e)",
      "1,200 tCO2e",
    ),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H51",
    title: "a cell with its own unit under a per capita header",
    known:
      "The header unit rule and the borrowing rule are removed; a careful model reads the amount as `per_unit`, which the field does not accept.",
    page: [
      "| Sector | Scope 1 per capita |",
      "| --- | --- |",
      "| Residential buildings | 1,200 tCO2e |",
    ].join("\n"),
    evidence: cell(
      "Residential buildings",
      "Scope 1 per capita",
      "1,200 tCO2e",
    ),
    printed: { value: "1,200", unit: T },
    now: { value: V, unit: V, stored: STORED_1200 },
  },
  {
    id: "H52",
    title: "a table year that is no year",
    known:
      "The four-digit rule for a year claim is removed; a careful model does not take a scope for a year.",
    page: LABEL_FIRST,
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)"),
    printed: { value: "1,200", unit: T, year: "Scope 1" },
    now: { value: V, unit: V, year: V, stored: STORED_1200 },
  },
  {
    id: "H53",
    title: "a table year that is not four digits, taken from another column",
    known:
      "The year cites the value's cell, and neither the cell, its row label nor its column header prints it, so it is inconclusive. The model's year is the mistake.",
    page: [
      "| Sector | FY2022 (tCO2e) | FY2021 (tCO2e) |",
      "| --- | --- | --- |",
      "| Bus | 1,200 | 800 |",
    ].join("\n"),
    evidence: cell("Bus", "FY2022 (tCO2e)"),
    printed: { value: "1,200", unit: T, year: "FY2021" },
    now: { value: V, unit: V, year: I, stored: STORED_1200 },
  },

  // Controls: a fix must leave these as they are.
  {
    id: "OK1",
    title: "a space-grouped amount alone in a table cell",
    page: SPACE_GROUPED_CELL,
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)", "1 850"),
    printed: {
      value: "1 850",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential buildings",
    },
    now: { value: V, unit: V, scope: V, rowLabel: V, stored: "1850 t_CO2e" },
  },
  {
    id: "OK3",
    title: "a table with the row label first",
    page: LABEL_FIRST,
    evidence: cell("Residential buildings", "Scope 1 (tCO2e)"),
    printed: {
      value: "1,200",
      unit: T,
      scope: "Scope 1",
      rowLabel: "Residential buildings",
    },
    now: { value: V, unit: V, scope: V, rowLabel: V, stored: STORED_1200 },
  },
  {
    id: "OK4",
    title: "a text value between spaces",
    ...hazard,
    page: "Flooding affects the eastern districts.",
    printed: { value: "Flooding" },
    now: { value: V, stored: null },
  },
];

/** The reading a careful model gives the case: affirmed, absolute, reporting. */
function interpretation(c: AuditCase, textValue: boolean): Interpretation {
  const base = textValue
    ? AFFIRMED_TEXT
    : {
        ...(c.printed.year === undefined
          ? AFFIRMED_AMOUNT
          : AFFIRMED_AMOUNT_IN_YEAR),
        number: c.number ?? numberReading(c.printed.value),
      };
  const reading =
    c.adapter === undefined
      ? {
          ...base,
          readings: {
            ...base.readings,
            scope: scopeReading(c.printed.scope),
          },
          unit: unitReading(c.printed.unit),
        }
      : forTwoFields(base);
  return { ...reading, ...c.reading };
}

/** What verification and unit conversion make of the case today. */
function outcome(c: AuditCase): Outcome {
  const adapter = c.adapter ?? ghgiAdapter;
  const fieldId = c.fieldId ?? adapter.fields[0].id;
  const field = adapter.fields.find((f) => f.id === fieldId)!;
  const claims = Object.keys(c.printed) as Claim[];
  const output: CandidateOutput = {
    observations: [
      {
        fieldId,
        valueKind: "value",
        printed: { ...c.printed, scale: c.scale ?? null },
        claimEvidence: Object.fromEntries(
          claims.map((claim) => [claim, c.claimEvidence?.[claim] ?? "ev_1"]),
        ),
        componentOf: null,
        group: null,
        interpretation: interpretation(c, field.valueKind === "text"),
      },
    ],
    evidence: [
      {
        id: "ev_1",
        page: 1,
        printedPageLabel: null,
        kind: "text",
        quote: c.page,
        locator: null,
        ...c.evidence,
      },
      ...(c.extraEvidence ?? []),
    ],
    pagesReviewed: [],
  };
  const { pages, sourceArtifacts, documentPages } = buildPageText(
    [{ page: 1, markdown: c.page }],
    { documentPages: 1, producer: "test" },
  );
  const verification = verifyObservations(
    output,
    pages,
    defaultTextMatch,
    adapter,
    sourceArtifacts,
    documentPages,
  );
  const [conversion] = convertObservations(
    { output, observationIds: ["obs_1"] },
    verification,
    adapter,
  );
  const statuses = Object.fromEntries(
    Object.entries(verification[0].fields).map(([claim, o]) => [
      claim,
      o?.status,
    ]),
  ) as Partial<Record<Claim, FieldStatus>>;
  const { normalized, issues } = conversion;
  return {
    ...statuses,
    stored: normalized ? `${normalized.value} ${normalized.unit}` : null,
    ...(issues.length > 0 ? { issues: issues.map((i) => i.code) } : {}),
  };
}

/** Whether an outcome reaches the target of its case. */
function meets(outcome: Outcome, expected: Expected): boolean {
  return Object.entries(expected).every(([key, want]) => {
    const got = outcome[key as keyof Outcome] ?? null;
    return want === "not_verified" ? got !== V : got === want;
  });
}

const label = (c: AuditCase) =>
  c.known !== undefined
    ? "known"
    : c.expected === undefined
      ? "control"
      : `${c.todo} ${meets(c.now, c.expected) ? "fixed" : "open"}`;

describe("verifier audit", () => {
  it.each(CASES.map((c) => [`${c.id} (${label(c)}): ${c.title}`, c] as const))(
    "%s",
    (_name, c) => {
      expect(outcome(c)).toEqual(c.now);
    },
  );
});
