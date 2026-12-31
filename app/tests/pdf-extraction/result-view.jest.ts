import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import type {
  CandidateOutput,
  ClaimOutcome,
  CoverageState,
  FieldStatus,
  Interpretation,
  IssueKind,
  ObservationStatus,
  RunRecord,
  StoredResult,
  Summary,
  UsageRecord,
} from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import {
  savedResponseName,
  type SavedResponse,
} from "@/backend/pdf-extraction/methods/replay";
import {
  buildPageText,
  type PageTextResult,
} from "@/backend/pdf-extraction/page-text";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import {
  runStatusFrom,
  toResultView,
} from "@/backend/pdf-extraction/result-view";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import { AFFIRMED_AMOUNT, numberReading } from "./fixtures/interpretations";

const FIELD = "ghgi.emissions_cell";
const PLAIN = "Scope 1 emissions were 1200 tCO2e.";
type Observation = CandidateOutput["observations"][number];
type Evidence = CandidateOutput["evidence"][number];

/** The stored result of the GHGI candidates, checked against the page text. */
function stored(candidates: unknown, pageText: PageTextResult): StoredResult {
  const parsed = parseCandidates(ghgiAdapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    pageText.pages,
    defaultTextMatch,
    ghgiAdapter,
    pageText.sourceArtifacts,
    pageText.documentPages,
  );
  return buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter: ghgiAdapter,
    parsed,
    verification,
    conversion: convertObservations(parsed, verification, ghgiAdapter),
    pageText,
    sourceArtifacts: pageText.sourceArtifacts,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
}

/** Markdown pages, page 1 first, of a document with `documentPages` pages. */
const pagesOf = (markdown: string[], documentPages = markdown.length) =>
  buildPageText(
    markdown.map((text, i) => ({ page: i + 1, markdown: text })),
    { documentPages, producer: "test" },
  );

const sentenceEvidence = (
  id: string,
  page: number,
  quote: string,
): Evidence => ({
  id,
  page,
  printedPageLabel: null,
  kind: "text",
  quote,
  locator: null,
});

/** A Scope 1 amount in tCO2e whose value, unit and scope cite one evidence item. */
const amount = (
  value: string,
  evidenceId: string,
  reading: Partial<Interpretation> = {},
): Observation => ({
  fieldId: FIELD,
  valueKind: "value",
  printed: {
    value,
    unit: "tCO2e",
    scale: null,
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
  interpretation: {
    ...AFFIRMED_AMOUNT,
    number: numberReading(value),
    ...reading,
  },
});

/** One amount read from the one sentence of a one-page document, searched in full. */
const oneSentence = (
  text: string,
  value: string,
  reading: Partial<Interpretation> = {},
) =>
  stored(
    {
      observations: [amount(value, "e1", reading)],
      evidence: [sentenceEvidence("e1", 1, text)],
      pagesReviewed: [{ fieldId: FIELD, pages: [1] }],
    },
    pagesOf([text]),
  );

/** No observation; `pages` null is no report for the field. */
const empty = (pages: number[] | null, documentPages = 1) =>
  stored(
    {
      observations: [],
      evidence: [],
      pagesReviewed: pages === null ? [] : [{ fieldId: FIELD, pages }],
    },
    pagesOf(["Nothing to report here."], documentPages),
  );

/** One value in a table whose two rows print the same label and value. */
const ambiguousCell = () => {
  const header = "Scope 1 (tCO2e)";
  const table = [
    `| Sector | ${header} |`,
    "| --- | --- |",
    "| Residential buildings | 1200 |",
    "| Residential buildings | 1200 |",
  ].join("\n");
  return stored(
    {
      observations: [amount("1200", "cell")],
      evidence: [
        {
          id: "cell",
          page: 1,
          printedPageLabel: null,
          kind: "table",
          quote: "1200",
          locator: { rowLabel: "Residential buildings", columnHeader: header },
        },
      ],
      pagesReviewed: [{ fieldId: FIELD, pages: [1] }],
    },
    pagesOf([table]),
  );
};

const FIXTURES = path.join(process.cwd(), "tests/pdf-extraction/fixtures");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const samplePages = pageTextFromOcrResult(
  read(path.join(FIXTURES, "sample-ocr.json")) as MistralOcrResult,
);
const recorded = (file: string) =>
  stored((read(file) as SavedResponse).envelope.data, samplePages);
const sampleResult = recorded(
  path.join(
    process.cwd(),
    "src/backend/pdf-extraction/methods/replay/responses",
    savedResponseName(
      "1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366",
      "ghgi.report_rows",
      "1.0.0",
    ),
  ),
);

const ZERO: Summary = {
  observations: 0,
  verified: 0,
  inconclusive: 0,
  failed: 0,
  accepted: 0,
  rejected: 0,
  undetermined: 0,
};

/** Every key of a JSON value, with its path and its value, depth first. */
function entriesOf(
  value: unknown,
  at = "",
): Array<{ path: string; key: string; value: unknown }> {
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const childPath = Array.isArray(value) ? `${at}[${key}]` : `${at}.${key}`;
    return [
      { path: childPath, key, value: child },
      ...entriesOf(child, childPath),
    ];
  });
}

// What the view derives, and what PR 1 stored in its place.
const DERIVED_KEYS = [
  "summary",
  "extraction",
  "reviewRequired",
  "processingRequired",
  "pagesWithVerifiedEvidence",
  "modelReportedReviewed",
  "qualityStatus",
  "counts",
];
/** The paths of every derived field, at any depth. */
const derivedPaths = (result: unknown) =>
  entriesOf(result)
    .filter(
      ({ path: at, key }) =>
        DERIVED_KEYS.includes(key) || at.endsWith(".verification.status"),
    )
    .map(({ path: at }) => at);

/** Each claim's check against its artifact. */
const claimStatuses = (result: StoredResult) =>
  Object.fromEntries(
    Object.entries(result.observations[0].verification.fields).map(
      ([claim, outcome]) => [claim, outcome?.sourceArtifact.status],
    ),
  );

describe("the contract's worked examples", () => {
  // "Two models disagree on whether a value is per capita" needs a second
  // reading (PR 3).
  it("20 of 100 pages searched, 10 values that all check out: more processing, nobody asked", () => {
    const texts = Array.from(
      { length: 10 },
      (_, i) =>
        `Scope 1 emissions of district ${i + 1} were ${1001 + i} tCO2e.`,
    );
    const searched = Array.from({ length: 20 }, (_, i) => i + 1);
    const view = toResultView(
      stored(
        {
          observations: texts.map((_, i) => amount(`${1001 + i}`, `e${i + 1}`)),
          evidence: texts.map((text, i) =>
            sentenceEvidence(`e${i + 1}`, i + 1, text),
          ),
          pagesReviewed: [{ fieldId: FIELD, pages: searched }],
        },
        pagesOf(texts, 100),
      ),
    );
    expect(view.coverage.fields).toEqual([
      {
        fieldId: FIELD,
        coverage: "partial",
        pagesReported: searched,
        extraction: "found",
      },
    ]);
    expect(
      view.observations.map((o) => [
        o.verification.status,
        o.interpretation.statement,
        o.interpretation.quantity,
        o.acceptance,
      ]),
    ).toEqual(
      texts.map(() => ["verified", "affirmed", ["absolute"], "accepted"]),
    );
    expect(view.issues).toEqual([]);
    expect(view.summary).toEqual({
      ...ZERO,
      observations: 10,
      verified: 10,
      accepted: 10,
    });
    expect(view.coverage).toMatchObject({
      modelReportedReviewed: 20,
      pagesWithVerifiedEvidence: 10,
    });
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      true,
    ]);
  });

  // The contract's table shows these values inconclusive
  // (`interpretation_flagged`, kind `excluded`) with their unit and scope
  // verified: the core leaves a value whose reading the field does not accept
  // inconclusive, and the issue is `excluded`, so nobody looks again.
  it.each<[string, string, string, Partial<Interpretation>]>([
    [
      '"12 tCO2e for each resident" in an absolute emissions field',
      "Scope 1 emissions were 12 tCO2e for each resident.",
      "12",
      { quantity: ["per_unit"], reasonQuote: "for each resident" },
    ],
    [
      '"Emissions were NOT 1200 tCO2e"',
      "Scope 1 emissions were NOT 1200 tCO2e.",
      "1200",
      { statement: "negated", reasonQuote: "were NOT" },
    ],
  ])("%s: rejected, nothing left to do", (_case, text, value, reading) => {
    const result = oneSentence(text, value, reading);
    const view = toResultView(result);
    expect(view.coverage.fields).toEqual([
      {
        fieldId: FIELD,
        coverage: "complete",
        pagesReported: [1],
        extraction: "found",
      },
    ]);
    expect(claimStatuses(result)).toEqual({
      value: "inconclusive",
      unit: "verified",
      scope: "verified",
    });
    expect(view.observations[0].acceptance).toBe("rejected");
    expect(view.issues.map((i) => [i.code, i.kind])).toEqual([
      ["interpretation_flagged", "excluded"],
    ]);
    expect(view.summary).toEqual({
      ...ZERO,
      observations: 1,
      inconclusive: 1,
      rejected: 1,
    });
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      false,
    ]);
  });

  it("optional field, whole document searched, nothing found: nothing left to do", () => {
    const view = toResultView(empty([1, 2, 3], 3));
    expect(view.coverage.fields).toEqual([
      {
        fieldId: FIELD,
        coverage: "complete",
        pagesReported: [1, 2, 3],
        extraction: "not_found_in_scope",
      },
    ]);
    expect(view.observations).toEqual([]);
    expect(view.summary).toEqual(ZERO);
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      false,
    ]);
  });

  it("no observations, field never searched: more processing, nobody asked", () => {
    const view = toResultView(empty([]));
    expect(view.coverage.fields).toEqual([
      {
        fieldId: FIELD,
        coverage: "not_searched",
        pagesReported: [],
        extraction: "undetermined",
      },
    ]);
    expect(view.summary).toEqual(ZERO);
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      true,
    ]);
  });

  it("value in a table cell that needs visual review: accepted, more processing, nobody asked", () => {
    const result = ambiguousCell();
    const view = toResultView(result);
    expect(view.coverage.fields[0]).toMatchObject({
      coverage: "complete",
      extraction: "found",
    });
    expect(
      result.observations[0].verification.fields.value?.sourceArtifact,
    ).toEqual({ status: "inconclusive", issue: "visual_review_required" });
    const [o] = view.observations;
    expect(o.verification.status).toBe("inconclusive");
    expect([o.interpretation.statement, o.interpretation.quantity]).toEqual([
      "affirmed",
      ["absolute"],
    ]);
    expect(o.acceptance).toBe("accepted");
    expect(view.summary).toEqual({
      ...ZERO,
      observations: 1,
      inconclusive: 1,
      accepted: 1,
    });
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      true,
    ]);
  });
});

describe("an empty result", () => {
  it.each<[string, number[] | null]>([
    ["no report for the field", null],
    ["no page searched", []],
    ["the whole document searched", [1]],
  ])("with %s counts zeros and calls nothing verified", (_case, pages) => {
    const view = toResultView(empty(pages));
    expect(view.summary).toEqual(ZERO);
    expect(entriesOf(view).filter((e) => e.value === "verified")).toEqual([]);
  });
});

describe("the status of an observation", () => {
  const base = oneSentence(PLAIN, "1200");
  /** The base result with these checks against the artifact, every check against the document not run. */
  const withClaims = (
    claims: Record<string, FieldStatus>,
    issues: StoredResult["issues"] = [],
  ): StoredResult => ({
    ...base,
    observations: [
      {
        ...base.observations[0],
        verification: {
          ...base.observations[0].verification,
          fields: Object.fromEntries(
            Object.entries(claims).map(
              ([claim, status]): [string, ClaimOutcome] => [
                claim,
                {
                  sourceArtifact: { status },
                  originalDocument: { status: "not_checked" },
                },
              ],
            ),
          ),
        },
      },
    ],
    issues,
  });
  const statusOf = (result: StoredResult) =>
    toResultView(result).observations[0].verification.status;

  it("starts from a verified observation without issues", () => {
    expect(base.issues).toEqual([]);
    expect(statusOf(base)).toBe("verified");
  });

  it.each<[string, Record<string, FieldStatus>, ObservationStatus]>([
    [
      "every claim verified",
      { value: "verified", unit: "verified" },
      "verified",
    ],
    [
      "a claim whose check does not apply beside verified ones",
      { value: "verified", unit: "not_applicable" },
      "verified",
    ],
    [
      "one claim inconclusive",
      { value: "verified", unit: "verified", scope: "inconclusive" },
      "inconclusive",
    ],
    [
      "one claim not checked",
      { value: "verified", unit: "not_checked" },
      "inconclusive",
    ],
    [
      "a failed claim beside an inconclusive one",
      { value: "failed", unit: "inconclusive", scope: "verified" },
      "failed",
    ],
    [
      "a failed claim that is not the value",
      { value: "verified", scope: "failed" },
      "failed",
    ],
    [
      "no claim whose check applies",
      { unit: "not_applicable" },
      "inconclusive",
    ],
    ["no claim at all", {}, "inconclusive"],
  ])("is the worst claim: %s", (_case, claims, expected) => {
    expect(statusOf(withClaims(claims))).toBe(expected);
  });

  // A check that names no claim (a total its components do not add up to, a
  // `componentOf` that points at no other observation) leaves the claims as
  // verified on the page.
  it("is inconclusive when an issue names the observation, though every claim verified", () => {
    const issue = {
      id: "i1",
      code: "invalid_component" as const,
      kind: "processing" as const,
      observationId: "obs_1",
    };
    expect(statusOf(withClaims({ value: "verified" }, [issue]))).toBe(
      "inconclusive",
    );
    expect(
      statusOf(
        withClaims({ value: "verified" }, [
          { ...issue, observationId: "obs_2" },
        ]),
      ),
    ).toBe("verified");
  });
});

describe("what the view asks for", () => {
  const verified = oneSentence(PLAIN, "1200");

  it("asks for nothing when every observation is verified and the field was searched in full", () => {
    const view = toResultView(verified);
    expect(view.summary).toEqual({
      ...ZERO,
      observations: 1,
      verified: 1,
      accepted: 1,
    });
    expect([view.reviewRequired, view.processingRequired]).toEqual([
      false,
      false,
    ]);
  });

  it.each<[IssueKind, boolean, boolean]>([
    ["human_judgment", true, false],
    ["processing", false, true],
    ["excluded", false, false],
  ])(
    "for an issue of kind %s: reviewRequired %s, processingRequired %s",
    (kind, reviewRequired, processingRequired) => {
      const view = toResultView({
        ...verified,
        issues: [
          { id: "i1", code: "unsupported_unit", kind, observationId: "obs_1" },
        ],
      });
      expect([view.reviewRequired, view.processingRequired]).toEqual([
        reviewRequired,
        processingRequired,
      ]);
    },
  );

  it.each<[string, number[] | null, number]>([
    ["no report for the field", null, 1],
    ["no page searched", [], 1],
    ["part of the document searched", [1], 5],
    ["only pages outside the document", [7], 1],
  ])(
    "asks for processing, not for a person, when the result is empty with %s",
    (_case, pages, documentPages) => {
      const view = toResultView(empty(pages, documentPages));
      expect([view.reviewRequired, view.processingRequired]).toEqual([
        false,
        true,
      ]);
    },
  );

  it.each<CoverageState>(["not_searched", "partial", "unknown"])(
    "asks for processing when another field's coverage is %s, beside a verified observation",
    (coverage) => {
      const view = toResultView({
        ...verified,
        coverage: {
          ...verified.coverage,
          fields: [
            ...verified.coverage.fields,
            { fieldId: "other", coverage, pagesReported: [] },
          ],
        },
      });
      expect(view.coverage.fields[1].extraction).toBe(
        coverage === "partial" ? "not_found_in_scope" : "undetermined",
      );
      expect([view.reviewRequired, view.processingRequired]).toEqual([
        false,
        true,
      ]);
    },
  );
});

describe("the coverage of the view", () => {
  // PR 1 also counted a reported page outside the document, which
  // `pagesReported` leaves out.
  it("counts each page of the document that any field reports once", () => {
    const view = toResultView(
      stored(
        {
          observations: [],
          evidence: [],
          pagesReviewed: [
            { fieldId: FIELD, pages: [3, 1] },
            { fieldId: FIELD, pages: [1, 2, 7, 0] },
          ],
        },
        pagesOf(["Nothing to report here."], 3),
      ),
    );
    expect(view.coverage.modelReportedReviewed).toBe(3);
  });

  it("counts each page cited by a verified value once, and no page of another value", () => {
    const pages = [
      PLAIN,
      "Scope 1 emissions were 800 tCO2e in May and 900 tCO2e in June.",
      "Scope 1 emissions were 1300 tCO2e.",
      "Scope 1 emissions were NOT 1400 tCO2e.",
    ];
    const view = toResultView(
      stored(
        {
          observations: [
            amount("1200", "e1"),
            amount("800", "e2"),
            amount("900", "e2"),
            // Not in its quote: failed.
            amount("1800", "e3"),
            // A reading the field does not accept: inconclusive.
            amount("1400", "e4", { statement: "negated" }),
          ],
          evidence: pages.map((text, i) =>
            sentenceEvidence(`e${i + 1}`, i + 1, text),
          ),
          pagesReviewed: [{ fieldId: FIELD, pages: [1, 2, 3, 4] }],
        },
        pagesOf(pages),
      ),
    );
    expect(view.observations.map((o) => o.verification.status)).toEqual([
      "verified",
      "verified",
      "verified",
      "failed",
      "inconclusive",
    ]);
    expect(view.coverage.pagesWithVerifiedEvidence).toBe(2);
  });
});

const CASES: Array<[string, StoredResult]> = [
  ["the recorded sample response", sampleResult],
  [
    "the unresolved-scope variant",
    recorded(
      path.join(FIXTURES, "sample-response.unresolved-scope.synthetic.json"),
    ),
  ],
  ["an empty result", empty([1])],
  ["an amount that is not in its quote", oneSentence(PLAIN, "1800")],
  [
    "a rejected reading",
    oneSentence("Scope 1 emissions were 12 tCO2e for each resident.", "12", {
      quantity: ["per_unit"],
    }),
  ],
  ["a table cell that needs visual review", ambiguousCell()],
];

describe("the stored result", () => {
  it.each(CASES)(
    "of %s stores no derived field, at any depth",
    (_case, result) => {
      expect(derivedPaths(result)).toEqual([]);
    },
  );

  it("is told apart from its view, whose derived fields the walk finds", () => {
    expect(derivedPaths(toResultView(sampleResult))).toEqual(
      expect.arrayContaining([
        ".observations[0].verification.status",
        ".observations[3].verification.status",
        ".coverage.modelReportedReviewed",
        ".coverage.pagesWithVerifiedEvidence",
        ".coverage.fields[0].extraction",
        ".summary",
        ".reviewRequired",
        ".processingRequired",
      ]),
    );
  });

  it("keeps what each field's coverage stores and nothing more", () => {
    expect(sampleResult.coverage).toEqual({
      requestedScope: "full_document",
      documentPages: 1,
      fields: [{ fieldId: FIELD, coverage: "complete", pagesReported: [1] }],
    });
  });
});

describe("toResultView", () => {
  /** Freezes every object of the value, so that changing one throws. */
  const deepFreeze = <T>(value: T): T => {
    if (value !== null && typeof value === "object") {
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    }
    return value;
  };

  it.each(CASES)(
    "of %s gives the same view every time, from the result or its JSON, and changes neither",
    (_case, result) => {
      const json = JSON.stringify(result);
      const copy = deepFreeze(JSON.parse(json) as StoredResult);
      const first = toResultView(copy);
      expect(JSON.stringify(toResultView(copy))).toBe(JSON.stringify(first));
      expect(toResultView(result)).toEqual(first);
      expect(JSON.stringify(copy)).toBe(json);
      expect(JSON.stringify(result)).toBe(json);
    },
  );
});

describe("runStatusFrom", () => {
  const QUEUED_AT = "2026-12-30T10:00:00.000Z";
  const queued: RunRecord = {
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter: { id: "ghgi.report_rows", version: "1.0.0" },
    status: "queued",
    queuedAt: new Date(QUEUED_AT),
    startedAt: null,
    completedAt: null,
    errorCode: null,
    errorMessage: null,
    usage: null,
  };
  const startedAt = new Date("2026-12-30T10:00:02.000Z");
  const completedAt = new Date("2026-12-30T10:00:07.500Z");
  const usage: UsageRecord = {
    model: "test-model",
    promptTokens: 1200,
    completionTokens: 300,
    estimatedCostUsd: "0.008100",
    priceTableVersion: "1",
  };

  it("reports a queued run, with nothing derived and no reference yet", () => {
    expect(runStatusFrom(queued, null)).toEqual({
      runId: "run-1",
      source: { documentId: "doc-1", version: 1 },
      adapter: { id: "ghgi.report_rows", version: "1.0.0" },
      status: "queued",
      resultRef: null,
      reviewRequired: null,
      processingRequired: null,
      summary: null,
      coverage: null,
      failure: null,
      timings: {
        queuedAt: QUEUED_AT,
        startedAt: null,
        completedAt: null,
        queueWaitMs: null,
        activeMs: null,
      },
      usage: null,
    });
  });

  it("reports how long a running run waited, and no active time until it ends", () => {
    expect(
      runStatusFrom({ ...queued, status: "running", startedAt }, null).timings,
    ).toEqual({
      queuedAt: QUEUED_AT,
      startedAt: startedAt.toISOString(),
      completedAt: null,
      queueWaitMs: 2000,
      activeMs: null,
    });
  });

  it("derives the summary, the flags and the coverage of a completed run from its stored result", () => {
    const result = ambiguousCell();
    const view = toResultView(result);
    const status = runStatusFrom(
      { ...queued, status: "completed", startedAt, completedAt, usage },
      result,
    );
    expect(status).toEqual({
      ...runStatusFrom(queued, null),
      status: "completed",
      resultRef: "extraction-result:run-1",
      reviewRequired: false,
      processingRequired: true,
      summary: view.summary,
      coverage: view.coverage,
      timings: {
        queuedAt: QUEUED_AT,
        startedAt: startedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        queueWaitMs: 2000,
        activeMs: 5500,
      },
      usage,
    });
    expect(status).not.toHaveProperty("counts");
  });

  it("reports the failure of a failed run, with no reference to a result", () => {
    const status = runStatusFrom(
      {
        ...queued,
        status: "failed",
        startedAt,
        completedAt,
        errorCode: "no_saved_response",
        errorMessage: "No saved response for the document",
      },
      null,
    );
    expect(status).toMatchObject({
      status: "failed",
      resultRef: null,
      summary: null,
      failure: {
        code: "no_saved_response",
        message: "No saved response for the document",
      },
    });
  });

  it("reports a failed run without a recorded error as an internal error, with no active time when it never started", () => {
    const status = runStatusFrom(
      { ...queued, status: "failed", completedAt },
      null,
    );
    expect(status.failure).toEqual({
      code: "internal_error",
      message: expect.any(String),
    });
    expect(status.timings).toMatchObject({ queueWaitMs: null, activeMs: null });
  });

  it("copies only the reference fields of the source", () => {
    const source = {
      documentId: "doc-1",
      version: 1,
      url: "https://example.test/signed",
    };
    expect(runStatusFrom({ ...queued, source }, null).source).toEqual({
      documentId: "doc-1",
      version: 1,
    });
  });
});
