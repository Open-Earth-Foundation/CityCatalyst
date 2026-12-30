import { describe, expect, it } from "@jest/globals";
import type {
  CandidateOutput,
  ExtractionAdapter,
  FieldOutcome,
  Interpretation,
  SourceArtifact,
  SourceArtifactType,
} from "@/backend/pdf-extraction/contracts";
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
  assignSourceArtifacts,
  originalDocumentOutcome,
} from "@/backend/pdf-extraction/provenance";
import { toResultView } from "@/backend/pdf-extraction/result-view";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import { ghgiAdapter } from "@/backend/pdf-extraction/host/citycatalyst";
import {
  AFFIRMED_AMOUNT,
  AFFIRMED_TEXT,
  forTwoFields,
  numberReading,
} from "./fixtures/interpretations";
import { twoFieldAdapter } from "./fixtures/two-field-adapter";

type Observation = CandidateOutput["observations"][number];
type Evidence = CandidateOutput["evidence"][number];

const PAGE = "Residential buildings: 1,200 tCO2e in Scope 1";

const artifact = (
  id: string,
  type: SourceArtifactType,
  page: number,
  more: Partial<SourceArtifact> = {},
): SourceArtifact => ({
  id,
  type,
  page,
  producer: "test",
  contentHash: "0".repeat(64),
  ...more,
});

const textEvidence = (id: string, page: number, quote: string): Evidence => ({
  id,
  page,
  printedPageLabel: null,
  kind: "text",
  quote,
  locator: null,
});

/** An affirmed Scope 1 amount in tCO2e; value, unit and scope cite `ev_1`. */
function amount(
  value: string,
  claimEvidence: Partial<Observation["claimEvidence"]> = {},
  interpretation: Partial<Interpretation> = {},
): Observation {
  return {
    fieldId: "ghgi.emissions_cell",
    valueKind: "value",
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
      value: "ev_1",
      unit: "ev_1",
      scope: "ev_1",
      year: null,
      rowLabel: null,
      reference: null,
      ...claimEvidence,
    },
    componentOf: null,
    group: null,
    interpretation: {
      ...AFFIRMED_AMOUNT,
      number: numberReading(value),
      ...interpretation,
    },
  };
}

/** OCR page text, one page per markdown string, from page 1. */
const ocrPages = (...markdown: string[]): PageTextResult =>
  buildPageText(
    markdown.map((text, index) => ({ page: index + 1, markdown: text })),
    { documentPages: markdown.length, producer: "test-ocr" },
  );

/**
 * The checked result when the method gave the model `sourceArtifacts`. Every
 * field is searched on every page, so only issues ask for processing.
 */
function check(
  observations: Observation[],
  evidence: Evidence[],
  pageText: PageTextResult,
  sourceArtifacts: SourceArtifact[] = pageText.sourceArtifacts,
  adapter: ExtractionAdapter = ghgiAdapter,
) {
  const everyPage = Array.from(
    { length: pageText.documentPages },
    (_, index) => index + 1,
  );
  const parsed = parseCandidates(adapter, {
    observations,
    evidence,
    pagesReviewed: adapter.fields.map((f) => ({
      fieldId: f.id,
      pages: everyPage,
    })),
  });
  const verification = verifyObservations(
    parsed.output,
    pageText.pages,
    defaultTextMatch,
    adapter,
    sourceArtifacts,
    pageText.documentPages,
  );
  return toResultView(
    buildCheckedResult({
      runId: "run-1",
      source: { documentId: "doc-1", version: 1 },
      adapter,
      parsed,
      verification,
      conversion: convertObservations(parsed, verification, adapter),
      pageText,
      sourceArtifacts,
      lineage: {
        rawOutputRef: "extraction:run-1:1",
        verificationRef: "verification:run-1:1",
        conversionRef: "conversion:run-1:1",
      },
    }),
  );
}

const NOT_CHECKED = { status: "not_checked" };
const UNAVAILABLE = {
  sourceArtifact: {
    status: "inconclusive",
    issue: "source_artifact_unavailable",
  },
  originalDocument: NOT_CHECKED,
};

describe("assignSourceArtifacts", () => {
  const ev = textEvidence("ev_1", 2, PAGE);

  it("gives evidence the one artifact of its page and keeps the rest of it", () => {
    expect(
      assignSourceArtifacts(
        [ev],
        [artifact("p1-ocr", "ocr", 1), artifact("p2-ocr", "ocr", 2)],
      ),
    ).toEqual([{ ...ev, sourceArtifact: "p2-ocr" }]);
  });

  it.each<[string, SourceArtifact[]]>([
    ["no artifact", [artifact("p1-ocr", "ocr", 1)]],
    [
      "two artifacts",
      [artifact("p2-ocr", "ocr", 2), artifact("p2-text", "native_text", 2)],
    ],
  ])("gives null to evidence whose page has %s", (_case, artifacts) => {
    expect(assignSourceArtifacts([ev], artifacts)).toEqual([
      { ...ev, sourceArtifact: null },
    ]);
  });

  it("counts an artifact listed twice once", () => {
    const p2 = artifact("p2-ocr", "ocr", 2);
    expect(assignSourceArtifacts([ev], [p2, p2])).toEqual([
      { ...ev, sourceArtifact: "p2-ocr" },
    ]);
  });
});

describe("originalDocumentOutcome", () => {
  const verified: FieldOutcome = { status: "verified", method: "exact_cell" };
  const failed: FieldOutcome = {
    status: "failed",
    issue: "number_not_in_quote",
  };

  it.each(["native_text", "page_image"] as const)(
    "copies the check of an artifact of type %s, with method same_artifact",
    (type) => {
      const source = artifact("p1", type, 1);
      expect(originalDocumentOutcome(verified, source)).toEqual({
        status: "verified",
        method: "same_artifact",
      });
      expect(originalDocumentOutcome(failed, source)).toEqual({
        status: "failed",
        method: "same_artifact",
        issue: "number_not_in_quote",
      });
    },
  );

  it.each(["ocr", "ocr_corrected"] as const)(
    "has not checked the document behind an artifact of type %s",
    (type) => {
      expect(
        originalDocumentOutcome(verified, artifact("p1", type, 1)),
      ).toEqual(NOT_CHECKED);
    },
  );

  it("has not checked the document without an artifact", () => {
    expect(originalDocumentOutcome(verified, null)).toEqual(NOT_CHECKED);
  });

  it("gives not_applicable to the document check of a claim whose check does not apply", () => {
    expect(
      originalDocumentOutcome(
        { status: "not_applicable" },
        artifact("p1", "native_text", 1),
      ),
    ).toEqual({ status: "not_applicable" });
  });
});

describe("provenance in the checked result", () => {
  it("verifies a value read from OCR against that text and leaves the document not_checked", () => {
    const pageText = ocrPages(PAGE);
    const result = check(
      [amount("1,200")],
      [textEvidence("ev_1", 1, PAGE)],
      pageText,
    );
    const [o] = result.observations;
    expect(o.verification.fields).toEqual({
      value: {
        sourceArtifact: { status: "verified", method: "exact_text" },
        originalDocument: NOT_CHECKED,
      },
      unit: {
        sourceArtifact: { status: "verified", method: "in_quote" },
        originalDocument: NOT_CHECKED,
      },
      scope: {
        sourceArtifact: { status: "verified", method: "in_quote" },
        originalDocument: NOT_CHECKED,
      },
    });
    // `not_checked` is no failure: the observation keeps its first check.
    expect(o.verification.status).toBe("verified");
    expect(result.summary).toMatchObject({ observations: 1, verified: 1 });
    expect(result.evidence.map((e) => e.sourceArtifact)).toEqual(["p1-ocr"]);
    expect(result.sourceArtifacts).toEqual(pageText.sourceArtifacts);
    expect(result.issues).toEqual([]);
    expect(result.processingRequired).toBe(false);
  });

  it.each(["native_text", "page_image"] as const)(
    "copies the check of a value read from %s to the document, with method same_artifact",
    (type) => {
      const source = artifact("p1-source", type, 1);
      const result = check(
        [amount("1,200")],
        [textEvidence("ev_1", 1, PAGE)],
        ocrPages(PAGE),
        [source],
      );
      expect(result.observations[0].verification.fields.value).toEqual({
        sourceArtifact: { status: "verified", method: "exact_text" },
        originalDocument: { status: "verified", method: "same_artifact" },
      });
      expect(result.evidence[0].sourceArtifact).toBe("p1-source");
      expect(result.sourceArtifacts).toEqual([source]);
    },
  );

  describe("evidence without a single artifact for its page", () => {
    const pageText = ocrPages(PAGE);

    it.each<[string, SourceArtifact[]]>([
      ["no artifact", []],
      [
        "two artifacts",
        [artifact("p1-ocr", "ocr", 1), artifact("p1-text", "native_text", 1)],
      ],
    ])(
      "leaves every claim that cites evidence with %s for its page inconclusive",
      (_case, artifacts) => {
        const result = check(
          [amount("1,200")],
          [textEvidence("ev_1", 1, PAGE)],
          pageText,
          artifacts,
        );
        const [o] = result.observations;
        expect(o.verification.fields).toEqual({
          value: UNAVAILABLE,
          unit: UNAVAILABLE,
          scope: UNAVAILABLE,
        });
        expect(o.verification.status).toBe("inconclusive");
        expect(result.evidence[0].sourceArtifact).toBeNull();
        expect(result.issues.map((i) => [i.code, i.field, i.kind])).toEqual([
          ["source_artifact_unavailable", "value", "processing"],
          ["source_artifact_unavailable", "unit", "processing"],
          ["source_artifact_unavailable", "scope", "processing"],
        ]);
        expect(result.processingRequired).toBe(true);
      },
    );

    it("raises source_artifact_unavailable before any text check", () => {
      // Neither the quote nor the value is on the page.
      const quote = "Commercial buildings: 1,800 tCO2e in Scope 1";
      const result = check(
        [amount("1,900")],
        [textEvidence("ev_1", 1, quote)],
        pageText,
        [],
      );
      expect(result.observations[0].verification.fields.value).toEqual(
        UNAVAILABLE,
      );
      expect(result.issues.map((i) => i.code)).not.toContain(
        "quote_not_on_page",
      );
    });

    it("asks for processing even when the field rejects the reading", () => {
      const result = check(
        [amount("1,200", {}, { statement: "negated" })],
        [textEvidence("ev_1", 1, PAGE)],
        pageText,
        [],
      );
      expect(
        result.issues
          .filter((i) => i.code === "source_artifact_unavailable")
          .map((i) => [i.field, i.kind]),
      ).toEqual([
        ["value", "processing"],
        ["unit", "processing"],
        ["scope", "processing"],
      ]);
    });

    it("leaves only the claim whose own citation has no artifact inconclusive", () => {
      const twoPages = ocrPages(PAGE, "Scope 1 total");
      const page1 = twoPages.sourceArtifacts.filter((a) => a.page === 1);
      const result = check(
        [amount("1,200", { scope: "ev_2" })],
        [
          textEvidence("ev_1", 1, PAGE),
          textEvidence("ev_2", 2, "Scope 1 total"),
        ],
        twoPages,
        page1,
      );
      const { fields } = result.observations[0].verification;
      expect(fields.value).toEqual({
        sourceArtifact: { status: "verified", method: "exact_text" },
        originalDocument: NOT_CHECKED,
      });
      expect(fields.scope).toEqual(UNAVAILABLE);
      expect(result.evidence.map((e) => e.sourceArtifact)).toEqual([
        "p1-ocr",
        null,
      ]);
      expect(result.sourceArtifacts).toEqual(page1);
    });
  });

  describe("a cited page and the end of the document", () => {
    // The model named a page that does not exist: its quote is on no page.
    it("keeps a value that cites a page past the end of the document failed, with quote_not_on_page", () => {
      const result = check(
        [amount("1,200")],
        [textEvidence("ev_1", 2, PAGE)],
        ocrPages(PAGE),
      );
      const [o] = result.observations;
      const unsure = {
        sourceArtifact: {
          status: "inconclusive",
          issue: "visual_review_required",
        },
        originalDocument: NOT_CHECKED,
      };
      expect(o.verification.fields).toEqual({
        value: {
          sourceArtifact: { status: "failed", issue: "quote_not_on_page" },
          originalDocument: NOT_CHECKED,
        },
        unit: unsure,
        scope: unsure,
      });
      expect(o.verification.status).toBe("failed");
      expect(result.evidence[0].sourceArtifact).toBeNull();
      expect(result.issues.map((i) => i.code)).not.toContain(
        "source_artifact_unavailable",
      );
    });

    // The page exists, but the method has no text of it to check against.
    it("leaves a value that cites a page inside the document with no artifact inconclusive, with source_artifact_unavailable", () => {
      const twoPages = buildPageText([{ page: 1, markdown: PAGE }], {
        documentPages: 2,
        producer: "test-ocr",
      });
      const result = check(
        [amount("1,200")],
        [textEvidence("ev_1", 2, PAGE)],
        twoPages,
      );
      const [o] = result.observations;
      expect(o.verification.fields).toEqual({
        value: UNAVAILABLE,
        unit: UNAVAILABLE,
        scope: UNAVAILABLE,
      });
      expect(o.verification.status).toBe("inconclusive");
      expect(result.evidence[0].sourceArtifact).toBeNull();
      expect(result.issues.map((i) => [i.code, i.field, i.kind])).toEqual([
        ["source_artifact_unavailable", "value", "processing"],
        ["source_artifact_unavailable", "unit", "processing"],
        ["source_artifact_unavailable", "scope", "processing"],
      ]);
    });
  });

  describe("a check that does not apply", () => {
    const quote = "Scope 1 residential buildings: NE tCO2e";
    const notation: Observation = {
      fieldId: "ghgi.emissions_cell",
      valueKind: "notation",
      printed: {
        value: "NE",
        scale: null,
        unit: "tCO2e",
        scope: "Scope 1",
        year: null,
        rowLabel: null,
        reference: null,
      },
      claimEvidence: {
        value: "ev_1",
        unit: "ev_1",
        scope: "ev_1",
        year: null,
        rowLabel: null,
        reference: null,
      },
      componentOf: null,
      group: null,
      interpretation: { ...AFFIRMED_TEXT, unit: "t_CO2e" },
    };

    it("gives the unit of a notation not_applicable and leaves the notation verified", () => {
      const result = check(
        [notation],
        [textEvidence("ev_1", 1, quote)],
        ocrPages(quote),
      );
      const [o] = result.observations;
      expect(o.verification.fields.unit).toEqual({
        sourceArtifact: { status: "not_applicable" },
        originalDocument: { status: "not_applicable" },
      });
      expect(o.verification.fields.value?.sourceArtifact).toEqual({
        status: "verified",
        method: "in_quote",
      });
      expect(o.verification.status).toBe("verified");
      expect(result.issues).toEqual([]);
    });

    it("gives the unit of a notation not_applicable even when its artifact is missing", () => {
      const result = check(
        [notation],
        [textEvidence("ev_1", 1, quote)],
        ocrPages(quote),
        [],
      );
      expect(result.observations[0].verification.fields.unit).toEqual({
        sourceArtifact: { status: "not_applicable" },
        originalDocument: { status: "not_applicable" },
      });
    });

    it("gives a notation with no printed unit no unit outcome", () => {
      const noUnit: Observation = {
        ...notation,
        printed: { ...notation.printed, unit: null },
        claimEvidence: { ...notation.claimEvidence, unit: null },
        interpretation: AFFIRMED_TEXT,
      };
      const result = check(
        [noUnit],
        [textEvidence("ev_1", 1, quote)],
        ocrPages(quote),
      );
      expect(result.observations[0].verification.fields.unit).toBeUndefined();
    });

    it("gives the unit printed with a text value not_applicable", () => {
      const text = "Flooding affects 12 km of the coast.";
      const hazard: Observation = {
        fieldId: "hazard",
        valueKind: "value",
        printed: { value: "Flooding", unit: "km", scale: null, year: null },
        claimEvidence: { value: "ev_1", unit: "ev_1", year: null },
        componentOf: null,
        group: null,
        interpretation: forTwoFields(AFFIRMED_TEXT),
      };
      const result = check(
        [hazard],
        [textEvidence("ev_1", 1, text)],
        ocrPages(text),
        undefined,
        twoFieldAdapter,
      );
      const [o] = result.observations;
      expect(o.verification.fields.unit?.sourceArtifact).toEqual({
        status: "not_applicable",
      });
      expect(o.verification.status).toBe("verified");
    });
  });

  it("lists each artifact once, however many evidence items cite it", () => {
    const pageText = ocrPages(
      PAGE,
      "Commercial buildings: 900 tCO2e in Scope 1",
    );
    const [p1, p2] = pageText.sourceArtifacts;
    const result = check(
      [
        amount("1,200", { unit: "ev_2", scope: "ev_2" }),
        amount("900", { value: "ev_3", unit: "ev_3", scope: "ev_3" }),
      ],
      [
        textEvidence("ev_1", 1, "1,200 tCO2e"),
        textEvidence("ev_2", 1, PAGE),
        textEvidence("ev_3", 2, "Commercial buildings: 900 tCO2e in Scope 1"),
      ],
      pageText,
      [p1, p2, p1],
    );
    expect(result.sourceArtifacts).toEqual([p1, p2]);
    expect(result.evidence.map((e) => e.sourceArtifact)).toEqual([
      "p1-ocr",
      "p1-ocr",
      "p2-ocr",
    ]);
  });

  it("verifies 1,700 read from the corrected OCR and leaves the document, which says 1,200, not_checked", () => {
    // The contract's example: the PDF prints 1,200, OCR read 1,800 and a model
    // corrected it to 1,700. The method gave the model the corrected text.
    const header = "Scope 1 (tCO2e)";
    const corrected = [
      `| Sector | ${header} |`,
      "| --- | --- |",
      "| Residential buildings | 1,700 |",
    ].join("\n");
    const pageText = buildPageText([{ page: 14, markdown: corrected }], {
      documentPages: 14,
      producer: "test-ocr",
    });
    const fixed = artifact("p14-ocr-fixed", "ocr_corrected", 14, {
      producer: "test-corrector",
      contentHash: pageText.sourceArtifacts[0].contentHash,
      derivedFrom: "p14-ocr",
    });
    const result = check(
      [amount("1,700")],
      [
        {
          id: "ev_1",
          page: 14,
          printedPageLabel: null,
          kind: "table",
          quote: "1,700",
          locator: { rowLabel: "Residential buildings", columnHeader: header },
        },
      ],
      pageText,
      [fixed],
    );
    const [o] = result.observations;
    expect(o.verification.fields.value).toEqual({
      sourceArtifact: { status: "verified", method: "exact_cell" },
      originalDocument: NOT_CHECKED,
    });
    expect(o.verification.status).toBe("verified");
    expect(o.normalized?.value).toBe("1700");
    expect(result.evidence[0].sourceArtifact).toBe("p14-ocr-fixed");
    expect(result.sourceArtifacts).toEqual([fixed]);
  });
});
