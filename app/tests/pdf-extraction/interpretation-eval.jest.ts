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
 * Recorded outcomes of the English text rules in verify-evidence.ts for the
 * same statements in English, Portuguese and Spanish. `expected` is what a
 * careful reader concludes, `current` what the verifier returns today. A change
 * in rule behaviour fails here until `current` is re-recorded, which makes it
 * the baseline for the model's interpretation before the rules are removed.
 */
type Outcome = Partial<Record<ClaimField, FieldStatus>>;
type Case = {
  id: string;
  rule: string;
  lang: "en" | "pt" | "es";
  pageText: string;
  observation: CandidateOutput["observations"][number];
  expected: Outcome;
  current: Outcome;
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
function outcome(c: Case): Outcome {
  const page: PageTextResult = {
    pages: new Map([[1, { page: 1, text: c.pageText, tables: [] }]]),
    documentPages: 1,
    producer: "test",
  };
  const candidates: CandidateOutput = {
    observations: [c.observation],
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
    pagesReviewed: [{ fieldId: c.observation.fieldId, pages: [1] }],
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
  return Object.fromEntries(
    Object.keys(c.expected).map((field) => [
      field,
      observation.verification.fields[field as ClaimField]?.status,
    ]),
  );
}

const LANGS = ["en", "pt", "es"] as const;

describe("recorded interpretation cases", () => {
  it.each(cases.map((c) => [c.id, c] as const))(
    "%s gives its recorded outcome",
    (_id, c) => {
      expect(outcome(c)).toEqual(c.current);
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
      const gaps = all.filter((c) => c.gap);
      // The worst gap: a field verified that a reader would send to review.
      const wronglyVerified = gaps.filter((c) =>
        Object.entries(c.current).some(
          ([field, status]) =>
            status === "verified" &&
            c.expected[field as ClaimField] !== "verified",
        ),
      ).length;
      return `${lang}: ${gaps.length} of ${all.length} cases differ from the expected outcome, ${wronglyVerified} verified where they should not be`;
    });
    console.log(`Interpretation rule gaps\n${lines.join("\n")}`);
    expect(lines).toHaveLength(LANGS.length);
  });
});
