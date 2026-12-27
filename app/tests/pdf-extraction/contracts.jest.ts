import { describe, expect, it } from "@jest/globals";
import * as z from "zod/v4";
import {
  acceptsNotation,
  candidateEvidenceSchema,
  buildCandidateSchema,
  CONTRACT_VERSION,
  ExtractionStageError,
  extractionRequestSchema,
  type FailureCode,
  toSourceRef,
} from "@/backend/pdf-extraction/contracts";
import {
  AFFIRMED_AMOUNT,
  withoutScopeAndUnit,
} from "./fixtures/interpretations";

const validRequest = {
  contractVersion: "1",
  requestingModule: "ghgi",
  ingestItemId: "item_41",
  idempotencyKey: "02df9383-aeed-4523-86b8-33c085e01851",
  source: {
    documentId: "9b2f6c1e-7d4a-4f0b-8a55-0c1d2e3f4a5b",
    version: 1,
  },
  requestedCategories: ["inventory_emissions"],
  documentType: "inventory_report",
  scope: { mode: "full_document" },
  context: { reportingYear: 2024, inventoryBoundary: "citywide" },
};

const validEvidence = {
  id: "ev_1",
  page: 3,
  printedPageLabel: null,
  kind: "text",
  quote: "Total emissions were 1,200 tCO2e",
  locator: null,
};

describe("PDF extraction contracts", () => {
  it("accepts the architecture doc request payload", () => {
    const parsed = extractionRequestSchema.safeParse(validRequest);
    expect(parsed.success).toBe(true);
    expect(CONTRACT_VERSION).toBe("1");
  });

  it("rejects an empty category list and a non-UUID idempotency key", () => {
    expect(
      extractionRequestSchema.safeParse({
        ...validRequest,
        requestedCategories: [],
      }).success,
    ).toBe(false);
    expect(
      extractionRequestSchema.safeParse({
        ...validRequest,
        idempotencyKey: "not-a-uuid",
      }).success,
    ).toBe(false);
  });

  it("takes the document by reference and rejects a leftover source.url", () => {
    expect(extractionRequestSchema.safeParse(validRequest).success).toBe(true);
    const withUrl = extractionRequestSchema.safeParse({
      ...validRequest,
      source: {
        ...validRequest.source,
        url: "https://bucket.s3.amazonaws.com/inventory.pdf?X-Amz-Signature=abc",
      },
    });
    expect(withUrl.success).toBe(false);
  });

  it("requires a UUID documentId and a positive integer version", () => {
    const withSource = (source: unknown) =>
      extractionRequestSchema.safeParse({ ...validRequest, source }).success;
    expect(withSource({ documentId: "doc-1", version: 1 })).toBe(false);
    expect(withSource({ documentId: validRequest.source.documentId })).toBe(
      false,
    );
    expect(
      withSource({ documentId: validRequest.source.documentId, version: 0 }),
    ).toBe(false);
  });

  it("has no source_url_expired failure code", () => {
    const code: FailureCode = "source_unavailable";
    expect(code).toBe("source_unavailable");
    // @ts-expect-error The caller no longer supplies a URL that could expire.
    const removed: FailureCode = "source_url_expired";
    expect(removed).toBeDefined();
  });

  it("toSourceRef keeps only documentId and version", () => {
    expect(toSourceRef(validRequest.source)).toEqual({
      documentId: validRequest.source.documentId,
      version: 1,
    });
  });

  it("rejects a non-integer evidence page", () => {
    expect(
      candidateEvidenceSchema.safeParse({ ...validEvidence, page: 1.5 })
        .success,
    ).toBe(false);
    expect(candidateEvidenceSchema.safeParse(validEvidence).success).toBe(true);
  });

  const candidateOutputSchema = buildCandidateSchema({
    fields: [{ id: "stationary_energy.total", valueKind: "number" }],
    claims: ["value", "unit", "scope", "year", "rowLabel", "reference"],
    scopeReadings: ["1", "2", "3", "combined", "unclear"],
  });

  it("accepts a candidate output and rejects one missing printed fields", () => {
    const observation = {
      fieldId: "stationary_energy.total",
      valueKind: "value",
      printed: {
        value: "1,200",
        scale: null,
        unit: "tCO2e",
        scope: null,
        year: "2024",
        rowLabel: null,
        reference: null,
      },
      claimEvidence: {
        value: "ev_1",
        unit: "ev_1",
        scope: null,
        year: "ev_1",
        rowLabel: null,
        reference: null,
      },
      componentOf: null,
      group: null,
      // No field of this schema has a conversion, so it reads no unit.
      interpretation: { ...withoutScopeAndUnit(AFFIRMED_AMOUNT), scope: null },
    };
    const output = {
      observations: [observation],
      evidence: [validEvidence],
      pagesReviewed: [{ fieldId: "stationary_energy.total", pages: [3] }],
    };
    expect(candidateOutputSchema.safeParse(output).success).toBe(true);
    const { printed: _printed, ...rest } = observation;
    expect(
      candidateOutputSchema.safeParse({ ...output, observations: [rest] })
        .success,
    ).toBe(false);
  });

  it("converts the candidate schema to a strict JSON Schema", () => {
    const json = z.toJSONSchema(candidateOutputSchema) as JsonSchemaNode;
    expect(json.type).toBe("object");
    const observation = json.properties.observations.items;
    expect(json.additionalProperties).toBe(false);
    expect(observation.additionalProperties).toBe(false);
    expect(observation.properties.printed.additionalProperties).toBe(false);
    expect(observation.properties.printed.required.sort()).toEqual(
      // `scale` is no claim: every adapter's printed has it.
      [
        "rowLabel",
        "reference",
        "scale",
        "scope",
        "unit",
        "value",
        "year",
      ].sort(),
    );
  });

  it("builds printed from the declared claims only", () => {
    const schema = buildCandidateSchema({
      fields: [{ id: "a", valueKind: "number" }],
      claims: ["value", "year"],
    });
    const observation = (printed: object) => ({
      observations: [
        {
          fieldId: "a",
          valueKind: "value",
          printed,
          claimEvidence: { value: "ev_1", year: null },
          componentOf: null,
          group: null,
          interpretation: withoutScopeAndUnit(AFFIRMED_AMOUNT),
        },
      ],
      evidence: [],
      pagesReviewed: [],
    });
    expect(
      schema.safeParse(observation({ value: "1", scale: null, year: null }))
        .success,
    ).toBe(true);
    expect(
      schema.safeParse(observation({ value: "1", scale: null })).success,
    ).toBe(false);
    expect(
      schema.safeParse(observation({ value: "1", year: null })).success,
    ).toBe(false);
    expect(
      schema.safeParse(
        observation({ value: "1", scale: null, year: null, unit: "t" }),
      ).success,
    ).toBe(false);
  });

  it("asks for scope readings with the scope claim, and only with it", () => {
    const fields = [{ id: "a", valueKind: "number" }] as const;
    expect(() =>
      buildCandidateSchema({ fields, claims: ["value", "scope"] }),
    ).toThrow("scopeReadings");
    expect(() =>
      buildCandidateSchema({
        fields,
        claims: ["value"],
        scopeReadings: ["1"],
      }),
    ).toThrow("scopeReadings");
  });

  it("exposes the failure code on ExtractionStageError", () => {
    const error = new ExtractionStageError("source_changed", "hash differs");
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("source_changed");
    expect(error.name).toBe("ExtractionStageError");
    expect(error.message).toBe("hash differs");
  });
});

// Loose view of the generated JSON Schema, enough to read it in assertions.
type JsonSchemaNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("acceptsNotation", () => {
  it("accepts notations only for a field that lists at least one key", () => {
    const field = { id: "a", valueKind: "number" } as const;
    expect(acceptsNotation(field)).toBe(false);
    expect(acceptsNotation({ ...field, notations: [] })).toBe(false);
    expect(acceptsNotation({ ...field, notations: ["NE"] })).toBe(true);
  });
});
