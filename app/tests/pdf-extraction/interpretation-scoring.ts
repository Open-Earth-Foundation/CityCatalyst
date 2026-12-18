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
import { checkScopeResolved } from "@/backend/pdf-extraction/adapters/ghgi-inventory/checks";
import type {
  CandidateOutput,
  ClaimField,
  FieldStatus,
  Interpretation,
} from "@/backend/pdf-extraction/contracts";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";

export const LANGS = ["en", "pt", "es"] as const;
export type Lang = (typeof LANGS)[number];
export type Verdict = "verified" | "not_verified";

export type EvalCase = {
  id: string;
  /** The removed rule (or new example family) the sentence is about. */
  rule: string;
  lang: Lang;
  /** One sentence: it is the page and the cited quote. */
  pageText: string;
  candidate: Omit<CandidateOutput["observations"][number], "interpretation">;
  /** What a careful reader says about the sentence. */
  expectedInterpretation: Interpretation;
  /** What the observation should be given that reading. */
  expectedObservation: Verdict;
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
 * GHGI's scope check only knows "Scope 1-3", so every Portuguese or Spanish
 * row would stay inconclusive for that reason alone and hide what the reading
 * decides. The evaluation runs without it.
 */
const evalAdapter = {
  ...ghgiAdapter,
  checks: ghgiAdapter.checks.filter((check) => check !== checkScopeResolved),
};
if (evalAdapter.checks.length !== ghgiAdapter.checks.length - 1)
  throw new Error(
    "The evaluation adapter must drop exactly checkScopeResolved",
  );

/** Runs the case as a saved response and reports the observation's verdict. */
export function observationVerdict(
  c: EvalCase,
  interpretation: Interpretation,
): Verdict {
  const page: PageTextResult = {
    pages: new Map([[1, { page: 1, text: c.pageText, tables: [] }]]),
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
        kind: "text",
        quote: c.pageText,
        locator: null,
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
  return result.observations[0].verification.status === "verified"
    ? "verified"
    : "not_verified";
}

function tally(cases: EvalCase[], verdictOf: (c: EvalCase) => Verdict): Counts {
  return {
    cases: cases.length,
    wronglyAccepted: cases.filter(
      (c) =>
        verdictOf(c) === "verified" && c.expectedObservation !== "verified",
    ).length,
    wronglyRejected: cases.filter(
      (c) =>
        verdictOf(c) !== "verified" && c.expectedObservation === "verified",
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
