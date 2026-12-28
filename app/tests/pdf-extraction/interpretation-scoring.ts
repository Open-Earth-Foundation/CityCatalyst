/**
 * Scores a model's interpretations against the evaluation cases. Test
 * support: it runs the real pipeline on the cited sentence and compares the
 * observation's outcome with the one a careful reader expects. It never calls
 * a model; the interpretations come from the caller (the recorded expected
 * readings in the test, or a saved model run).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import type {
  CandidateOutput,
  ClaimField,
  FieldStatus,
  Interpretation,
} from "@/backend/pdf-extraction/contracts";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

export const LANGS = ["en", "pt", "es"] as const;
export type Lang = (typeof LANGS)[number];
/**
 * `verified`: nothing is left open but a scope or a year in running text, which
 * code leaves inconclusive under any reading (see `observationVerdict`).
 * `wrong_value`: verified, but not as the amount a careful reading yields.
 */
export type Verdict = "verified" | "not_verified" | "wrong_value";

export type EvalCase = {
  id: string;
  /** The removed rule (or new example family) the sentence is about. */
  rule: string;
  lang: Lang;
  /** One sentence: it is the page and the cited quote, unless `cell` is set. */
  pageText: string;
  /** A table cell the value cites instead: the page is a one-row table. */
  cell?: { rowLabel: string; columnHeader: string; quote: string };
  candidate: Omit<CandidateOutput["observations"][number], "interpretation">;
  /** What a careful reader says about the sentence. */
  expectedInterpretation: Interpretation;
  /** What the observation should be given that reading. */
  expectedObservation: Exclude<Verdict, "wrong_value">;
  /** The amount that reading yields (`normalized`, else `parsed`), when checked. */
  expectedValue?: string;
  /**
   * What the removed word-based rules gave, recorded at d9f186dee: the field
   * outcomes of the field each rule decided and the observation's status and
   * issue codes. Null for examples added after the rules were removed.
   */
  regexBaseline: {
    current: Partial<Record<ClaimField, FieldStatus>>;
    observation: { status: FieldStatus; issues: string[] };
  } | null;
};

export type Counts = {
  cases: number;
  wronglyAccepted: number;
  wronglyRejected: number;
};
export type LanguageScore = Counts & {
  /** Cases the run gave no interpretation for; they are not counted above. */
  unscored: number;
  /** The removed rules on the cases that have a baseline. */
  regexBaseline: Counts;
};

export function loadCases(): EvalCase[] {
  return JSON.parse(
    readFileSync(
      path.join(
        process.cwd(),
        "tests/pdf-extraction/fixtures/eval/interpretation-cases.json",
      ),
      "utf8",
    ),
  ) as EvalCase[];
}

/**
 * The shipped GHGI adapter, scope check included: the check takes the scope
 * from the reading (`interpretation.scope`), so a Portuguese or Spanish row
 * ("Escopo 1", "Alcance 1") resolves like an English one. Population cases use
 * the two-field test adapter.
 */
const adapterFor = (c: EvalCase) =>
  c.candidate.fieldId === "population" ? twoFieldAdapter : ghgiAdapter;

/**
 * Runs the case as a saved response and reports the observation's verdict. Code
 * cannot tie a scope or a year in running text to its amount, whatever the
 * model reads, so that open claim says nothing about the reading and is left
 * out. An issue the reading itself raises on the claim still counts.
 */
export function observationVerdict(
  c: EvalCase,
  interpretation: Interpretation,
): Verdict {
  const evalAdapter = adapterFor(c);
  const tables = c.cell
    ? [
        {
          id: "t1",
          headers: ["Sector", c.cell.columnHeader],
          rows: [[c.cell.rowLabel, c.cell.quote]],
        },
      ]
    : [];
  const page: PageTextResult = {
    pages: new Map([[1, { page: 1, text: c.pageText, tables }]]),
    documentPages: 1,
    producer: "test",
  };
  const candidates: CandidateOutput = {
    observations: [{ ...c.candidate, interpretation }],
    evidence: [
      {
        id: "e1",
        page: 1,
        printedPageLabel: null,
        kind: c.cell ? "table" : "text",
        quote: c.cell?.quote ?? c.pageText,
        locator: c.cell
          ? { rowLabel: c.cell.rowLabel, columnHeader: c.cell.columnHeader }
          : null,
      },
    ],
    pagesReviewed: [{ fieldId: c.candidate.fieldId, pages: [1] }],
  };
  const parsed = parseCandidates(evalAdapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    page.pages,
    defaultTextMatch,
    evalAdapter.fields,
  );
  const result = buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter: evalAdapter,
    parsed,
    verification,
    conversion: convertObservations(parsed, verification, evalAdapter),
    pageText: page,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
  const [o] = result.observations;
  const open = result.issues.filter(
    (i) =>
      c.cell !== undefined ||
      i.code !== "visual_review_required" ||
      (i.field !== "scope" && i.field !== "year"),
  );
  if (open.length > 0) return "not_verified";
  const value = o.normalized?.value ?? o.parsed?.value;
  return c.expectedValue === undefined || value === c.expectedValue
    ? "verified"
    : "wrong_value";
}

function tally(cases: EvalCase[], verdictOf: (c: EvalCase) => Verdict): Counts {
  return {
    cases: cases.length,
    // A wrong amount that verifies is accepted wrongly too.
    wronglyAccepted: cases.filter((c) => {
      const verdict = verdictOf(c);
      return (
        verdict === "wrong_value" ||
        (verdict === "verified" && c.expectedObservation !== "verified")
      );
    }).length,
    wronglyRejected: cases.filter(
      (c) =>
        verdictOf(c) === "not_verified" && c.expectedObservation === "verified",
    ).length,
  };
}

/** The removed rules let a case through when the field they decided verified. */
const baselineVerdict = (c: EvalCase): Verdict =>
  Object.values(c.regexBaseline?.current ?? {}).every((s) => s === "verified")
    ? "verified"
    : "not_verified";

/**
 * Scores one interpretation per case id. An id that is not a case is an error
 * (a typo would otherwise score nothing); a case without an interpretation is
 * reported as `unscored`.
 */
export function scoreInterpretations(
  readings: Record<string, Interpretation>,
  cases: EvalCase[] = loadCases(),
): Record<Lang, LanguageScore> {
  const known = new Set(cases.map((c) => c.id));
  const unknown = Object.keys(readings).filter((id) => !known.has(id));
  if (unknown.length > 0)
    throw new Error(`Unknown case ids: ${unknown.join(", ")}`);
  return Object.fromEntries(
    LANGS.map((lang) => {
      const all = cases.filter((c) => c.lang === lang);
      const scored = all.filter((c) => readings[c.id] !== undefined);
      return [
        lang,
        {
          ...tally(scored, (c) => observationVerdict(c, readings[c.id])),
          unscored: all.length - scored.length,
          regexBaseline: tally(
            scored.filter((c) => c.regexBaseline !== null),
            baselineVerdict,
          ),
        },
      ];
    }),
  ) as Record<Lang, LanguageScore>;
}
