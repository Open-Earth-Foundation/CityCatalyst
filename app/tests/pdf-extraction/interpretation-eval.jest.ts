import { describe, expect, it } from "@jest/globals";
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
} from "@/backend/pdf-extraction/contracts";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";

/**
 * Recorded outcomes, for the same statements in English, Portuguese and
 * Spanish, of the verifier on the examples behind its former English text
 * rules (see fixtures/README.md). `expected` is what a
 * careful reader concludes for the field the rule decides,
 * `expectedObservation` for the whole observation, `current` what the
 * verifier returns today, and `observation` the observation's status and
 * issues today. A change in rule behaviour fails here until they are
 * re-recorded. A model run is scored on `expectedObservation` (see
 * fixtures/README.md).
 */
type Outcome = Partial<Record<ClaimField, FieldStatus>>;
type ObservationOutcome = { status: FieldStatus; issues: string[] };
type Case = {
  id: string;
  rule: string;
  decidedBy: string;
  incidental: boolean;
  lang: "en" | "pt" | "es";
  pageText: string;
  candidate: CandidateOutput["observations"][number];
  expected: Outcome;
  expectedObservation: "verified" | "not_verified";
  current: Outcome;
  observation: ObservationOutcome;
  gap: boolean;
};

const cases = JSON.parse(
  readFileSync(
    path.join(
      process.cwd(),
      "tests/pdf-extraction/fixtures/eval/interpretation-cases.json",
    ),
    "utf8",
  ),
) as Case[];

/** Runs the case as a saved response: the page is the sentence, so is the quote. */
function outcome(c: Case): {
  fields: Outcome;
  observation: ObservationOutcome;
} {
  const page: PageTextResult = {
    pages: new Map([[1, { page: 1, text: c.pageText, tables: [] }]]),
    documentPages: 1,
    producer: "test",
  };
  const candidates: CandidateOutput = {
    observations: [c.candidate],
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
  const parsed = parseCandidates(ghgiAdapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    page.pages,
    defaultTextMatch,
    ghgiAdapter.fields,
  );
  const result = buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter: ghgiAdapter,
    parsed,
    verification,
    conversion: convertObservations(parsed, verification, ghgiAdapter),
    pageText: page,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
  const [observation] = result.observations;
  return {
    fields: Object.fromEntries(
      Object.keys(c.expected).map((field) => [
        field,
        observation.verification.fields[field as ClaimField]?.status,
      ]),
    ),
    observation: {
      status: observation.verification.status,
      issues: result.issues.map((i) => i.code),
    },
  };
}

/** The rule's field is verified where a careful reader would not verify it. */
const wronglyVerified = (c: Case) =>
  Object.entries(c.current).some(
    ([field, status]) =>
      status === "verified" && c.expected[field as ClaimField] !== "verified",
  );

const LANGS = ["en", "pt", "es"] as const;

describe("recorded interpretation cases", () => {
  it.each(cases.map((c) => [c.id, c] as const))(
    "%s gives its recorded outcome",
    (_id, c) => {
      expect(outcome(c)).toEqual({
        fields: c.current,
        observation: c.observation,
      });
    },
  );

  it("marks a gap exactly where the recorded outcome is not the expected one", () => {
    const mislabeled = cases
      .filter(
        (c) =>
          c.gap !== (JSON.stringify(c.current) !== JSON.stringify(c.expected)),
      )
      .map((c) => c.id);
    expect(mislabeled).toEqual([]);
  });

  it("expects the whole observation verified only where it expects every recorded field verified", () => {
    expect(
      cases
        .filter(
          (c) =>
            !["verified", "not_verified"].includes(c.expectedObservation) ||
            (c.expectedObservation === "verified" &&
              Object.values(c.expected).some((s) => s !== "verified")),
        )
        .map((c) => c.id),
    ).toEqual([]);
  });

  it("marks a case incidental exactly where another guard decides it", () => {
    expect(
      cases.filter((c) => c.incidental !== (c.decidedBy !== c.rule)),
    ).toEqual([]);
  });

  it("has every example of every rule in every language", () => {
    const examples = new Set(cases.map((c) => c.id.replace(/\.[a-z]+$/, "")));
    for (const example of examples)
      expect(
        cases.filter((c) => c.id.startsWith(example + ".")).map((c) => c.lang),
      ).toEqual([...LANGS]);
    expect(new Set(cases.map((c) => c.rule))).toEqual(
      new Set([
        "RATE",
        "LIMIT_PREFIX",
        "EMISSIONS_SUBJECT",
        "SCOPE_AMOUNT_SUBJECT",
        "REPORTING_SUBJECT",
        "PUBLICATION_YEAR",
      ]),
    );
  });

  it("prints the gaps per language", () => {
    const lines = LANGS.map((lang) => {
      const all = cases.filter((c) => c.lang === lang);
      const gaps = all.filter((c) => c.gap).length;
      const incidental = all.filter((c) => c.incidental).length;
      const wrong = all.filter(wronglyVerified);
      // Held back only by issues that have nothing to do with the rule.
      const masked = wrong.filter(
        (c) => c.observation.status !== "verified",
      ).length;
      const observationGaps = all.filter(
        (c) =>
          (c.observation.status === "verified") !==
          (c.expectedObservation === "verified"),
      ).length;
      return (
        `${lang}: ${gaps} of ${all.length} differ from the expected outcome, ` +
        `${observationGaps} from the expected observation; ` +
        `${incidental} decided by another guard than their rule; ` +
        `${wrong.length} wrongly verified, ${masked} of them masked at observation level`
      );
    });
    console.log(`Interpretation rule gaps\n${lines.join("\n")}`);
    expect(lines).toHaveLength(LANGS.length);
  });
});
