import { describe, expect, it } from "@jest/globals";
import * as z from "zod/v4";
import {
  candidateEvidenceSchema,
  buildCandidateSchema,
  CONTRACT_VERSION,
  ExtractionStageError,
  extractionRequestSchema,
  toSourceRef,
} from "@/backend/pdf-extraction/contracts";

const validRequest = {
  contractVersion: "1",
  requestingModule: "ghgi",
  ingestItemId: "item_41",
  idempotencyKey: "02df9383-aeed-4523-86b8-33c085e01851",
  source: {
    documentId: "9b2f6c1e-7d4a-4f0b-8a55-0c1d2e3f4a5b",
    version: 1,
    url: "https://bucket.s3.amazonaws.com/inventory.pdf?X-Amz-Signature=abc",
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

  it("requires an HTTPS source URL", () => {
    const withUrl = (url: unknown) =>
      extractionRequestSchema.safeParse({
        ...validRequest,
        source: { ...validRequest.source, url },
      }).success;
    expect(withUrl(undefined)).toBe(false);
    expect(withUrl("http://bucket.s3.amazonaws.com/inventory.pdf")).toBe(false);
    expect(withUrl("file:///etc/passwd")).toBe(false);
    expect(withUrl("not a url")).toBe(false);
  });

  it("rejects source URLs that could reach a host other than the named storage host", () => {
    const withUrl = (url: string) =>
      extractionRequestSchema.safeParse({
        ...validRequest,
        source: { ...validRequest.source, url },
      }).success;
    expect(withUrl("https://1.2.3.4/inventory.pdf")).toBe(false);
    expect(withUrl("https://[::1]/inventory.pdf")).toBe(false);
    expect(withUrl("https://localhost/inventory.pdf")).toBe(false);
    expect(
      withUrl("https://user:pw@bucket.s3.amazonaws.com/inventory.pdf"),
    ).toBe(false);
    expect(withUrl("https://bucket.s3.amazonaws.com:8443/inventory.pdf")).toBe(
      false,
    );
    expect(
      withUrl(`https://bucket.s3.amazonaws.com/${"a".repeat(5000)}.pdf`),
    ).toBe(false);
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
    fieldIds: ["stationary_energy.total"],
    claims: ["value", "unit", "scope", "year", "rowLabel", "reference"],
  });

  it("accepts a candidate output and rejects one missing printed fields", () => {
    const observation = {
      fieldId: "stationary_energy.total",
      printed: {
        value: "1,200",
        unit: "tCO2e",
        scope: null,
        year: "2024",
        rowLabel: null,
        reference: null,
      },
      claimEvidence: { value: "ev_1" },
      componentOf: null,
    };
    const output = {
      observations: [observation],
      evidence: [validEvidence],
      pagesReviewed: [3],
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
      ["rowLabel", "reference", "scope", "unit", "value", "year"].sort(),
    );
  });

  it("builds printed from the declared claims only", () => {
    const schema = buildCandidateSchema({
      fieldIds: ["a"],
      claims: ["value", "year"],
    });
    const observation = (printed: object) => ({
      observations: [
        {
          fieldId: "a",
          printed,
          claimEvidence: { value: "ev_1" },
          componentOf: null,
        },
      ],
      evidence: [],
      pagesReviewed: [],
    });
    expect(
      schema.safeParse(observation({ value: "1", year: null })).success,
    ).toBe(true);
    expect(schema.safeParse(observation({ value: "1" })).success).toBe(false);
    expect(
      schema.safeParse(observation({ value: "1", year: null, unit: "t" }))
        .success,
    ).toBe(false);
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
