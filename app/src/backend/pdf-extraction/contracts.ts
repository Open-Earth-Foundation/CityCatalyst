// Shared contracts for the PDF extraction service. Files in this folder import
// each other by relative path and nothing from the rest of the app.
import * as z from "zod/v4";

export const CONTRACT_VERSION = "1";
export const CLAIM_FIELDS = [
  "value",
  "unit",
  "scope",
  "year",
  "rowLabel",
  "reference",
] as const;
export type ClaimField = (typeof CLAIM_FIELDS)[number];
export type FieldStatus = "verified" | "needs_review" | "failed";
export type IssueCode =
  | "quote_not_on_page"
  | "number_not_in_quote"
  | "context_mismatch"
  | "ambiguous_number_format"
  | "unsupported_unit"
  | "scope_unresolved"
  | "visual_review_required"
  | "unknown_reference"
  | "total_mismatch";
export type NumberFormat = "en-US" | "de-DE";
export type JobStatus = "queued" | "running" | "completed" | "failed";
export type FailureCode =
  | "no_saved_response"
  | "invalid_model_output"
  | "source_unavailable"
  // The signed URL was refused (HTTP 401 or 403), usually because it expired
  // while the job waited. Retrying cannot help: the caller resubmits with a
  // new URL and a new idempotency key.
  | "source_url_expired"
  | "source_changed"
  | "page_text_failed"
  | "attempts_exhausted"
  | "internal_error";

// A domain name only (no IP literal, no localhost), no credentials in the URL
// and the default HTTPS port. The runner still checks the host against its
// allowlist before downloading.
const sourceUrlSchema = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(4096)
  .refine((value) => {
    // Zod runs refinements even after the URL check failed.
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.username === "" && url.password === "" && url.port === "";
  }, "source.url must not carry credentials or a port");

export const extractionRequestSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  requestingModule: z.string().min(1),
  ingestItemId: z.string().optional(),
  idempotencyKey: z.uuid(),
  // The calling app passes a short-lived signed HTTPS URL to the PDF. The URL is
  // a bearer credential: it is used to download the file and is never copied
  // into results, artifacts or logs. documentId and version stay the stable
  // reference for idempotency and provenance.
  source: z.object({
    documentId: z.uuid(),
    version: z.number().int().positive(),
    url: sourceUrlSchema,
  }),
  requestedCategories: z.array(z.string().min(1)).min(1),
  documentType: z.string().optional(),
  scope: z.object({ mode: z.literal("full_document") }),
  // The adapter validates the context against its own schema.
  context: z.unknown(),
});
export type ExtractionRequest = z.infer<typeof extractionRequestSchema>;

// No lower bound on page: a bad page must not fail the whole run, verification
// flags it later.
export const candidateEvidenceSchema = z.strictObject({
  id: z.string().min(1),
  page: z.number().int(),
  printedPageLabel: z.string().nullish(),
  kind: z.enum(["text", "table"]),
  quote: z.string(),
  locator: z
    .strictObject({
      rowLabel: z.string().optional(),
      columnHeader: z.string().optional(),
    })
    .optional(),
});

export interface CandidateOutput {
  observations: Array<{
    fieldId: string;
    printed: { value: string } & Partial<
      Record<Exclude<ClaimField, "value">, string | null>
    >;
    claimEvidence: Partial<Record<ClaimField, string>>;
    componentOf: number | null;
  }>;
  evidence: Array<z.infer<typeof candidateEvidenceSchema>>;
  pagesReviewed: number[];
}

/**
 * The strict output schema of one adapter: only its field IDs and the claims it
 * declares. Strict objects give the JSON Schema `additionalProperties: false`,
 * and every declared claim is required (strict structured-output modes need
 * every property listed; a claim the page does not give is null).
 */
export function buildCandidateSchema(input: {
  fieldIds: [string, ...string[]];
  claims: readonly ClaimField[];
}): z.ZodType<CandidateOutput> {
  const printed: Record<string, z.ZodType> = {};
  for (const claim of input.claims) {
    printed[claim] = claim === "value" ? z.string() : z.string().nullable();
  }
  const observation = z.strictObject({
    fieldId: z.enum(input.fieldIds),
    printed: z.strictObject(printed),
    claimEvidence: z.partialRecord(
      z.enum(input.claims as [ClaimField, ...ClaimField[]]),
      z.string(),
    ),
    componentOf: z.number().int().nullable(),
  });
  return z.strictObject({
    observations: z.array(observation),
    evidence: z.array(candidateEvidenceSchema),
    pagesReviewed: z.array(z.number().int()),
  }) as unknown as z.ZodType<CandidateOutput>;
}

/**
 * Converts a printed amount of one field to the unit the adapter reports it in.
 * Declared here for the core to consume; fields without one are not converted.
 */
export interface UnitConversion {
  target: string;
  canonicalUnit(printed: string | null): string | null;
  rules: ReadonlyMap<string, { rule: string; places: number }>;
}

/** One value an adapter extracts. */
export interface AdapterField {
  id: string;
  valueKind: "number" | "text";
  conversion?: UnitConversion;
}

/**
 * The field an observation names. The strict output schema already rejects
 * other IDs, so a miss is a programming error, not bad model output.
 */
export function fieldById(
  fields: readonly AdapterField[],
  fieldId: string,
): AdapterField {
  const field = fields.find((f) => f.id === fieldId);
  if (!field) throw new Error(`Unknown adapter field: ${fieldId}`);
  return field;
}

export interface SourceRef {
  documentId: string;
  version: number;
}

/** Drops the signed URL, which must never leave the download step. */
export function toSourceRef(source: SourceRef): SourceRef {
  return { documentId: source.documentId, version: source.version };
}

export interface FieldOutcome {
  status: FieldStatus;
  method?:
    | "exact_text"
    | "normalized_text"
    | "exact_cell"
    | "column_header"
    | "row_label"
    | "in_quote";
  issue?: IssueCode;
}

export interface Issue {
  id: string;
  code: IssueCode;
  observationId?: string;
  field?: ClaimField;
  detail?: Record<string, string | number | null>;
}

export interface CheckedObservation {
  /** "obs_<n>", n from 1, by position in candidates. */
  observationId: string;
  fieldId: string;
  printed: CandidateOutput["observations"][number]["printed"];
  claimEvidence: Partial<Record<ClaimField, string>>;
  /** Position in candidates of the total this value is a component of. */
  componentOf: number | null;
  parsed: {
    value: string;
    /** The field's canonical unit, or the printed unit when it has no conversion. */
    unit: string | null;
    numberFormat: NumberFormat | "none";
  } | null;
  normalized: { value: string; unit: string; rule: string } | null;
  verification: {
    status: FieldStatus;
    fields: Partial<Record<ClaimField, FieldOutcome>>;
    ruleVersion: string;
  };
}

/**
 * `found`: at least one observation whose value is verified on the page.
 * `ambiguous`: observations, but no verified value. `not_found_in_scope`: the pages in `pagesSearched` were read and
 * gave no observation. `not_searched`: no page was read.
 */
export type FieldCoverageState =
  "found" | "ambiguous" | "not_found_in_scope" | "not_searched";

export interface FieldCoverage {
  fieldId: string;
  state: FieldCoverageState;
  /** Physical pages the method reports it read, sorted. */
  pagesSearched: number[];
}

export interface CheckedResult {
  contractVersion: "1";
  runId: string;
  source: SourceRef;
  adapter: { id: string; version: string };
  observations: CheckedObservation[];
  evidence: Array<
    CandidateOutput["evidence"][number] & {
      documentId: string;
      version: number;
    }
  >;
  coverage: {
    requestedScope: string;
    documentPages: number | null;
    modelReportedReviewed: number;
    pagesWithVerifiedEvidence: number;
    /** One entry per requested field: what was searched, separate from verification. */
    fields: FieldCoverage[];
  };
  issues: Issue[];
  qualityStatus: FieldStatus;
  lineage: {
    rawOutputRef: string;
    verificationRef: string;
    conversionRef: string;
  };
}

export interface UsageRecord {
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: string | null;
  priceTableVersion: string;
}

export interface AcceptedResponse {
  source: SourceRef;
  jobs: Array<{
    runId: string;
    categories: string[];
    adapter: { id: string; version: string };
    status: JobStatus;
  }>;
}

export interface RunStatus {
  runId: string;
  source: SourceRef;
  adapter: { id: string; version: string };
  status: JobStatus;
  resultRef: string | null;
  reviewRequired: boolean | null;
  counts: {
    candidates: number;
    verified: number;
    needsReview: number;
    failed: number;
  } | null;
  coverage: CheckedResult["coverage"] | null;
  failure: { code: FailureCode; message: string } | null;
  timings: {
    queuedAt: string;
    startedAt: string | null;
    completedAt: string | null;
    queueWaitMs: number | null;
    activeMs: number | null;
  };
  usage: UsageRecord | null;
}

export interface ExtractionAdapter<Ctx = unknown> {
  id: string;
  version: string;
  /** Absolute path of the adapter's folder; `prompt` and `additionalPrompts` resolve against it. */
  resourceDir: string;
  matches: Array<{ module: string; category: string }>;
  contextSchema: z.ZodType<Ctx>;
  outputSchema: z.ZodType<CandidateOutput>;
  /** Paths relative to `resourceDir`. */
  prompt: string;
  additionalPrompts: string[];
  /** The fields this adapter extracts; each observation names one. */
  fields: readonly AdapterField[];
  /** The claims each observation prints; always includes "value". */
  claims: readonly ClaimField[];
  checks: Array<(observations: CheckedObservation[]) => Issue[]>;
}

/** "<stage>:<jobId>:<attempt>" */
export type ArtifactRef = string;

export interface ExtractionMethodInput {
  source: SourceRef;
  contentHash: string;
  adapter: { id: string; version: string };
  scope: ExtractionRequest["scope"];
  context: unknown;
}

export type MethodCheckpoint = Record<string, unknown>;

export interface ExtractionIssue {
  code: FailureCode;
  message: string;
}

// rawOutput is the raw value; the runner stores it and turns it into an ArtifactRef.
export type ExtractionStep =
  | { state: "pending"; checkpoint: MethodCheckpoint }
  | {
      state: "complete";
      rawOutput: unknown;
      candidates: unknown;
      usage: {
        model: string | null;
        promptTokens: number;
        completionTokens: number;
      };
    }
  | { state: "failed"; issue: ExtractionIssue; rawOutput?: unknown };

export interface PdfDataExtractionMethod {
  id: string;
  version: string;
  start(
    input: ExtractionMethodInput,
    submissionKey: string,
  ): Promise<ExtractionStep>;
  resume(
    input: ExtractionMethodInput,
    checkpoint: MethodCheckpoint,
  ): Promise<ExtractionStep>;
}

export class ExtractionStageError extends Error {
  constructor(
    public code: FailureCode,
    message: string,
  ) {
    super(message);
    this.name = "ExtractionStageError";
  }
}
