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
import {
  ccTextMatch,
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { savedResponseName } from "@/backend/pdf-extraction/methods/replay";
import type { SavedResponse } from "@/backend/pdf-extraction/methods/replay";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type { SourceRef } from "@/backend/pdf-extraction/contracts";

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
) {
  const parsed = parseCandidates(ghgiAdapter, saved.envelope.data);
  const verification = verifyObservations(parsed.output, pt.pages, ccTextMatch);
  const conversion = convertObservations(
    parsed,
    verification,
    pt.pages,
    ghgiAdapter,
    hint,
  );
  return buildCheckedResult({
    runId: "run-1",
    source,
    adapter: ghgiAdapter,
    parsed,
    verification,
    conversion,
    pageText: pt,
    lineage,
  });
}

const clone = (saved: SavedResponse): SavedResponse =>
  JSON.parse(JSON.stringify(saved));

describe("pipeline", () => {
  it("never copies the signed source URL into the result", () => {
    // The request's source carries a signed URL, a bearer credential. A caller
    // that passes it through as the SourceRef must not leak it into the result.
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

  it("keeps the amount and reports scope_unresolved for the unresolved-scope variant", () => {
    const result = run(unresolvedScopeResponse);
    const commercial = result.observations.find((o) =>
      o.printed.rowLabel?.includes("Commercial"),
    )!;
    expect(commercial.verification.fields.scope).toEqual({
      status: "needs_review",
      issue: "scope_unresolved",
    });
    expect(commercial.normalized?.value).toBe("850.2");
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "scope_unresolved",
          observationId: commercial.observationId,
          field: "scope",
        }),
      ]),
    );
    expect(result.qualityStatus).toBe("needs_review");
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
      pagesReviewed: [1],
    };
    const result = run(saved);
    expect(result.observations).toEqual([]);
    expect(result.qualityStatus).toBe("verified");
    expect(result.coverage.pagesWithVerifiedEvidence).toBe(0);
  });

  it("throws invalid_model_output when the candidates do not match the adapter schema", () => {
    expect(() => parseCandidates(ghgiAdapter, { rows: [] })).toThrow(
      expect.objectContaining({ code: "invalid_model_output" }),
    );
  });

  it("summarizes counts", () =>
    expect(summarize(run(unresolvedScopeResponse))).toMatchObject({
      reviewRequired: true,
      counts: { needsReview: 1 },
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

  it("takes the field ID from the adapter, not the candidate", () => {
    const result = run(sampleResponse);
    expect(result.observations.length).toBeGreaterThan(0);
    for (const o of result.observations) {
      expect(o.fieldId).toBe("ghgi.emissions_cell");
    }
  });

  it("copies componentOf from the candidate", () => {
    const saved = clone(sampleResponse);
    (
      saved.envelope.data as {
        observations: Array<{ componentOf: number | null }>;
      }
    ).observations[1].componentOf = 0;
    const result = run(saved);
    expect(result.observations.map((o) => o.componentOf)).toEqual([
      null,
      0,
      null,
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
      observations: Array<{ printed: { unit: string } }>;
      evidence: Array<{ id: string; quote: string }>;
    };
    data.observations[0].printed.unit = "tCO2";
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
              fieldId: "row_1",
              printed: {
                value: "1.200,5",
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
                rowLabel: "e1",
              },
              componentOf: null,
            },
          ],
          evidence: [
            {
              id: "e1",
              page: 1,
              printedPageLabel: null,
              kind: "text",
              quote: "Residential buildings Scope1 1.200,5 tCO2e",
            },
          ],
          pagesReviewed: [1],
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
  it("needs review, with an issue, when the unit is null", () => {
    const saved = clone(sampleResponse);
    (
      saved.envelope.data as {
        observations: Array<{ printed: { unit: string | null } }>;
      }
    ).observations[0].printed.unit = null;
    const result = run(saved);
    const first = result.observations[0];
    expect(first.verification.fields.unit).toEqual({
      status: "needs_review",
      issue: "unsupported_unit",
    });
    expect(first.verification.status).toBe("needs_review");
    expect(first.parsed).toBeNull();
    expect(first.normalized).toBeNull();
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unsupported_unit",
          observationId: "obs_1",
          field: "unit",
        }),
      ]),
    );
    expect(summarize(result).reviewRequired).toBe(true);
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
              fieldId: "row_1",
              printed: {
                value,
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
                rowLabel: "e1",
              },
              componentOf: null,
            },
          ],
          evidence: [
            {
              id: "e1",
              page: 1,
              printedPageLabel: null,
              kind: "text",
              quote,
            },
          ],
          pagesReviewed: [1],
        },
      },
    });
    const textPage = (text: string): PageTextResult => ({
      pages: new Map([[1, { page: 1, text, tables: [] }]]),
      documentPages: 1,
      producer: "test",
    });

    it("keeps the value verified, needs review, and counts the page", () => {
      const result = ambiguousRun(
        "tCO2e",
        "Residential buildings Scope1 1,200 tCO2e",
      );
      const o = result.observations[0];
      expect(o.verification.fields.value?.status).toBe("verified");
      expect(o.verification.status).toBe("needs_review");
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
      expect(result.qualityStatus).toBe("needs_review");
    });

    it("does not convert when the value is verified but the unit needs review, and adds no issue", () => {
      const parsed = parseCandidates(
        ghgiAdapter,
        singleRow("1200.5", "tCO2e", "Residential buildings 1200.5 tCO2e")
          .envelope.data,
      );
      const verification = verifyObservations(
        parsed.output,
        textPage("Residential buildings 1200.5 tCO2e").pages,
        ccTextMatch,
      ).map((v) => ({
        ...v,
        fields: { ...v.fields, unit: { status: "needs_review" as const } },
      }));
      const conversion = convertObservations(
        parsed,
        verification,
        new Map(),
        ghgiAdapter,
      );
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
          fieldId: `row_${i + 1}`,
          printed: {
            value,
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
            ...(reference ? { reference: `e${i}` } : {}),
          },
          componentOf,
        })),
        evidence: quotes.map((quote, i) => ({
          id: `e${i}`,
          page: 1,
          printedPageLabel: null,
          kind: "text",
          quote,
        })),
        pagesReviewed: [1],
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
    expect(total.verification.status).toBe("needs_review");
    expect(total.verification.fields.value?.status).toBe("verified");
    expect(total.verification.fields.unit?.status).toBe("verified");
    expect(unknown.verification.fields.reference).toEqual({
      status: "needs_review",
      issue: "unknown_reference",
    });
    expect(unknown.verification.status).toBe("needs_review");
    expect(known.verification.status).toBe("verified");
    expect(known.verification.fields.reference?.status).toBe("verified");
    expect(result.qualityStatus).toBe("needs_review");
    expect(summarize(result)).toMatchObject({
      reviewRequired: true,
      counts: { verified: 1, needsReview: 2 },
    });
  });
});
