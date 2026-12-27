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
/**
 * What code established about a claim or an observation. `inconclusive`: code
 * could not establish whether the page supports it; the `kind` of its issue
 * says who resolves it.
 */
export type FieldStatus = "verified" | "inconclusive" | "failed";
export type IssueCode =
  | "quote_not_on_page"
  | "number_not_in_quote"
  | "context_mismatch"
  | "ambiguous_number_format"
  | "unsupported_unit"
  | "scope_unresolved"
  | "visual_review_required"
  | "unknown_reference"
  | "total_mismatch"
  | "interpretation_flagged"
  | "interpretation_unsupported";
export type NumberFormat = "en-US" | "de-DE";
export type JobStatus = "queued" | "running" | "completed" | "failed";
export type FailureCode =
  | "no_saved_response"
  | "invalid_model_output"
  | "source_unavailable"
  | "source_changed"
  | "page_text_failed"
  | "attempts_exhausted"
  | "internal_error";

export const extractionRequestSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  requestingModule: z.string().min(1),
  ingestItemId: z.string().optional(),
  idempotencyKey: z.uuid(),
  // The caller names the document version. The extractor obtains download
  // access from CC Core when its worker runs, so a signed URL never appears in
  // stored requests, results, artifacts, logs or errors.
  source: z.strictObject({
    documentId: z.uuid(),
    version: z.number().int().positive(),
  }),
  requestedCategories: z.array(z.string().min(1)).min(1),
  documentType: z.string().optional(),
  scope: z.object({ mode: z.literal("full_document") }),
  // The adapter validates the context against its own schema.
  context: z.unknown(),
});
export type ExtractionRequest = z.infer<typeof extractionRequestSchema>;

// Strict structured-output modes (OpenAI's included) need every property
// listed as required and no others: a value that may be unknown is null, never
// omitted. No lower bound on page: a bad page must not fail the whole run,
// verification flags it later.
export const candidateEvidenceSchema = z.strictObject({
  id: z.string().min(1),
  page: z.number().int(),
  printedPageLabel: z.string().nullable(),
  kind: z.enum(["text", "table"]),
  quote: z.string(),
  locator: z
    .strictObject({
      rowLabel: z.string().nullable(),
      columnHeader: z.string().nullable(),
    })
    .nullable(),
});

/**
 * What `printed.value` holds: the field's own kind of value (a number or a
 * text), or a notation the document prints instead of it ("NE", "not
 * estimated"). Only fields that list `notations` accept a notation.
 */
export type ObservationValueKind = "value" | "notation";

export const INTERPRETATION_STATEMENTS = [
  "affirmed",
  "negated",
  "conditional",
  "unclear",
] as const;
export const INTERPRETATION_QUANTITIES = [
  "absolute",
  "per_unit",
  "share",
  "range",
  "approximate",
  "bound",
] as const;
export type InterpretationQuantity = (typeof INTERPRETATION_QUANTITIES)[number];
export const INTERPRETATION_SIGNS = [
  "positive",
  "negative",
  "unclear",
] as const;
export const INTERPRETATION_PERIODS = [
  "reporting",
  "other",
  "unclear",
] as const;

/**
 * How the model reads the sentence or cell around a value: whether the
 * document states it, denies it or makes it depend on something, what kinds
 * of amount a number is, whether the document prints it as negative, what its
 * printed year is to it, for an adapter with a scope claim, which scope its
 * printed scope names and, for a field with a conversion, which of its units
 * the printed unit is. Code cannot read natural language reliably, so it only
 * checks the words the model cites and leaves anything unusual inconclusive.
 */
export interface Interpretation {
  statement: (typeof INTERPRETATION_STATEMENTS)[number];
  /**
   * Number values only: every kind the amount is, each once ("about 10-15 t
   * per resident" is approximate, range and per_unit); empty when the model
   * cannot tell. Null for text values and notations.
   */
  quantity: readonly InterpretationQuantity[] | null;
  /**
   * Number values only: whether the document prints the amount as negative,
   * with a minus sign or, in accounting notation, in brackets; "unclear" when
   * the model cannot tell. Null for text values and notations.
   */
  sign: (typeof INTERPRETATION_SIGNS)[number] | null;
  /**
   * What the printed year is to the value: the period it covers, another date
   * (publication, baseline, target year) or unclear. Null when no year is
   * printed. The year claim verifies only as the reporting period.
   */
  period: (typeof INTERPRETATION_PERIODS)[number] | null;
  /**
   * Only for an adapter that declares the scope claim: which of its scope
   * readings (`buildCandidateSchema`'s `scopeReadings`) the printed scope
   * names, in whatever language it is printed. Null when no scope is printed.
   * The scope claim verifies only under a reading its field accepts
   * (`AdapterField.acceptedScopes`).
   */
  scope?: string | null;
  /**
   * Only for an adapter that declares the unit claim and has a field with a
   * conversion: which of the field's units (the keys of
   * `UnitConversion.rules`) the printed unit is, in whatever language or
   * abbreviation it is printed. `UNIT_READING_OTHER` is a unit the list does
   * not have, `UNIT_READING_UNCLEAR` one the model cannot tell. Null when no
   * unit is printed or the field has no conversion.
   */
  unit?: string | null;
  /**
   * What the scale printed with the value (`printed.scale`) multiplies it by,
   * in whatever language it is printed ("million", "millones", "milhões" are
   * all 1000000): a power of ten from 10 to 10^12. Null when no scale is
   * printed. Code checks the scale is printed with the value and multiplies.
   */
  multiplier: number | null;
  /** One short sentence. */
  reason: string;
  /** Words copied from the quote the value cites, or null. */
  reasonQuote: string | null;
}

/** The unit reading of a printed unit the field's conversion does not list. */
export const UNIT_READING_OTHER = "other";
/** The unit reading of a printed unit the model cannot tell. */
export const UNIT_READING_UNCLEAR = "unclear";

/**
 * The units the model picks from in `interpretation.unit`: the keys of every
 * field's `conversion.rules`, in field order, each once.
 */
export function unitReadings(fields: readonly AdapterField[]): string[] {
  return [
    ...new Set(fields.flatMap((f) => [...(f.conversion?.rules.keys() ?? [])])),
  ];
}

/** The multipliers a printed scale may have: 10 to 10^12. */
export const SCALE_MULTIPLIERS = Array.from(
  { length: 12 },
  (_, i) => 10 ** (i + 1),
);

// The keys of the interpretation in the order the model writes them; a scope
// and a unit reading go between `period` and `multiplier`.
const interpretationHead = {
  statement: z.enum(INTERPRETATION_STATEMENTS),
  // A repeated kind is flagged by checkInterpretation: one slip in the
  // model's reading must not fail the whole run.
  quantity: z.array(z.enum(INTERPRETATION_QUANTITIES)).nullable(),
  sign: z.enum(INTERPRETATION_SIGNS).nullable(),
  period: z.enum(INTERPRETATION_PERIODS).nullable(),
};
const interpretationTail = {
  // An enum, so strict structured output cannot return any other number.
  multiplier: z.literal(SCALE_MULTIPLIERS as [number, ...number[]]).nullable(),
  reason: z.string(),
  reasonQuote: z.string().nullable(),
};

export interface CandidateOutput {
  observations: Array<{
    fieldId: string;
    valueKind: ObservationValueKind;
    /**
     * `scale` is not a claim: it is the scale word or symbol printed with the
     * value ("million", "millones"), exactly as printed, or null. It must be
     * in the value's quote; `interpretation.multiplier` says what it is worth.
     * Optional in this type like the claims; the output schema requires it.
     */
    printed: { value: string; scale?: string | null } & Partial<
      Record<Exclude<ClaimField, "value">, string | null>
    >;
    /** An evidence id per declared claim; null when the claim has none. */
    claimEvidence: Partial<Record<ClaimField, string | null>>;
    componentOf: number | null;
    /** Position, from 0, of the group item a grouped field's value belongs to; null otherwise. */
    group: number | null;
    interpretation: Interpretation;
  }>;
  evidence: Array<z.infer<typeof candidateEvidenceSchema>>;
  /** The physical pages the model searched for each field. A field without an entry was not searched. */
  pagesReviewed: Array<{ fieldId: string; pages: number[] }>;
}

/**
 * The strict output schema of one adapter: only its field IDs and the claims it
 * declares. Every object is strict and requires every property it declares, so
 * the JSON Schema has `additionalProperties: false` and a full `required` list
 * at every level, as strict structured-output modes need. A claim the page does
 * not give, and the evidence id of such a claim, are null. `valueKind` offers
 * "notation" only when a field accepts one; with several fields, parsing
 * rejects a notation on a field that does not. `interpretation.scope` exists
 * only with the scope claim, and offers the adapter's `scopeReadings`;
 * `interpretation.unit` exists only with the unit claim and a field with a
 * conversion, and offers the units of the conversions (`unitReadings`), "other"
 * and "unclear".
 */
export function buildCandidateSchema(input: {
  fields: readonly AdapterField[];
  claims: readonly ClaimField[];
  scopeReadings?: readonly string[];
}): z.ZodType<CandidateOutput> {
  const scopeReadings = input.scopeReadings ?? [];
  if (input.claims.includes("scope") !== scopeReadings.length > 0)
    throw new Error("scopeReadings go with the scope claim, and only with it");
  const units = input.claims.includes("unit") ? unitReadings(input.fields) : [];
  const printed: Record<string, z.ZodType> = { scale: z.string().nullable() };
  const claimEvidence: Record<string, z.ZodType> = {};
  for (const claim of input.claims) {
    printed[claim] = claim === "value" ? z.string() : z.string().nullable();
    claimEvidence[claim] = z.string().nullable();
  }
  const fieldId = z.enum(
    input.fields.map((f) => f.id) as [string, ...string[]],
  );
  const valueKinds: ObservationValueKind[] = input.fields.some(acceptsNotation)
    ? ["value", "notation"]
    : ["value"];
  const observation = z.strictObject({
    fieldId,
    valueKind: z.enum(valueKinds),
    printed: z.strictObject(printed),
    claimEvidence: z.strictObject(claimEvidence),
    componentOf: z.number().int().nullable(),
    group: z.number().int().nullable(),
    interpretation: z.strictObject({
      ...interpretationHead,
      ...(scopeReadings.length > 0
        ? { scope: z.enum(scopeReadings as [string, ...string[]]).nullable() }
        : {}),
      ...(units.length > 0
        ? {
            unit: z
              .enum([...units, UNIT_READING_OTHER, UNIT_READING_UNCLEAR])
              .nullable(),
          }
        : {}),
      ...interpretationTail,
    }),
  });
  return z.strictObject({
    observations: z.array(observation),
    evidence: z.array(candidateEvidenceSchema),
    pagesReviewed: z.array(
      z.strictObject({ fieldId, pages: z.array(z.number().int()) }),
    ),
  }) as unknown as z.ZodType<CandidateOutput>;
}

/**
 * Converts a printed amount of one field to the unit the adapter reports it in.
 * Declared here for the core to consume; fields without one are not converted.
 */
export interface UnitConversion {
  target: string;
  /**
   * How each unit the field accepts converts to the target. The keys are the
   * units the model picks from (`interpretation.unit`), so none may be named
   * "other" or "unclear"; the adapter's prompt says what each one is.
   */
  rules: ReadonlyMap<string, { rule: string; places: number }>;
  /**
   * The notation every printed unit of this conversion ends with, such as the
   * CO2e of "t CO2e". It assumes units printed as a prefix of one to three
   * letter words or symbols ("t", "metric tonnes") followed by the mark, with
   * no letter or digit right after it: that is how the verifier finds units in
   * column headers and after amounts, and digits followed by such a unit are
   * an amount, not a year. A marked unit in a header that is not the model's
   * printed unit leaves the unit claim inconclusive. Without the mark the
   * verifier finds no unit in a header, so it cannot tell another unit there.
   * Matched case-insensitively; the regex's own flags are ignored.
   */
  unitMark?: RegExp;
}

/**
 * How the documents of a field number their row labels, which only its adapter
 * knows, such as a standard's section numerals. The verifier matches row label
 * and reference claims with it, never the number of a value. Regex flags are
 * ignored: each is matched case-sensitively.
 */
export interface LabelNotation {
  /**
   * A reference numeral printed at the start of a row label ("I.1" of
   * "I.1 Residential"), which a row label claim may leave out. Plain list
   * numbers ("3.", "2)", "1.1.1") are the core's.
   */
  rowLabelNumber?: RegExp;
  /**
   * The shape of a reference wherever it is printed. A row label that prints
   * another one after the cited reference covers more than that reference.
   */
  reference?: RegExp;
}

/** One value an adapter extracts. */
export interface AdapterField {
  id: string;
  valueKind: "number" | "text";
  conversion?: UnitConversion;
  /**
   * The known notation keys the document may print instead of a value ("NE").
   * A non-empty list lets the field accept a notation, and any other printed
   * notation text is accepted too ("not estimated"). Nothing generates the
   * prompt from it: the adapter's prompt documents the same keys by hand.
   */
  notations?: readonly string[];
  /**
   * The kinds of amount a number field reports. An amount stays verified only
   * when the model reads at least one kind and every kind it reads is listed.
   * Without a list a number field accepts only "absolute". Registration
   * reports a list on a text field and an empty list.
   */
  acceptedQuantities?: readonly InterpretationQuantity[];
  /**
   * The scope readings (`interpretation.scope`) under which the scope claim
   * verifies; without a list no reading does. Which scope a printed scope
   * names is the model's reading, which readings name an accepted scope is
   * the adapter's.
   */
  acceptedScopes?: readonly string[];
  /** How the field's documents number their row labels; see `LabelNotation`. */
  labelNotation?: LabelNotation;
  /**
   * The structured value this text field is one part of, such as "A2.1b" for
   * the field "A2.1b.name"; the field ID starts with "<group>.". The core
   * keeps one string per value: each part has its own outcome, and the adapter
   * rebuilds the items from the observations' group index. The pairing of the
   * parts of one item is proven only when they all cite the same evidence
   * item for their value; otherwise, or when an item has a part twice, every
   * part of it is inconclusive. An evidence item cited by parts of several
   * items proves no pairing: every part citing it is inconclusive.
   */
  group?: string;
}

export function acceptsNotation(field: AdapterField): boolean {
  return (field.notations?.length ?? 0) > 0;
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

/** Copies only the reference fields, so nothing else on a source object reaches a result. */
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

/**
 * Who resolves an issue. `human_judgment`: a person has to decide, because no
 * further reading can settle it, or, for now, because the model reads a printed
 * unit as one the field does not list (`unsupported_unit`; whether a second
 * reading looks first is decided in PR 3). `processing`: more processing can
 * resolve it (a second independent reading, a visual check of a table, another
 * search).
 * `excluded`: nobody looks again; the model read the value clearly, the field
 * does not accept that reading and code has no reason to doubt it, so the
 * observation is left out. `issueKind` in pipeline.ts decides it.
 */
export type IssueKind = "human_judgment" | "processing" | "excluded";

export interface Issue {
  id: string;
  code: IssueCode;
  kind: IssueKind;
  observationId?: string;
  field?: ClaimField;
  /**
   * Context for whoever resolves the issue: the second reading or, for
   * `human_judgment`, a person. Interpretation issues carry the model's
   * reading; group issues carry `check` and the field or group they concern
   * (see `checkGroups` in pipeline.ts).
   */
  detail?: Record<string, string | number | readonly string[] | null>;
}

/**
 * An issue as a check raises it. `buildCheckedResult` gives it its final `id`
 * and its `kind`, once the observation's final status is known.
 */
export type IssueDraft = Omit<Issue, "kind">;

export interface CheckedObservation {
  /** "obs_<n>", n from 1, by position in candidates. */
  observationId: string;
  fieldId: string;
  printed: CandidateOutput["observations"][number]["printed"];
  claimEvidence: CandidateOutput["observations"][number]["claimEvidence"];
  /** Position in candidates of the total this value is a component of. */
  componentOf: number | null;
  /** Group item index of a grouped field's value; null for other fields. */
  group: number | null;
  /** The printed notation when the document gives one instead of a value; it is never parsed or converted. */
  notation: string | null;
  parsed: {
    /**
     * The printed number, negated when `interpretation.sign` reads a number
     * printed without a minus sign as negative, times
     * `interpretation.multiplier` when one is read.
     */
    value: string;
    /** The model's unit reading, or the printed unit when the field has no conversion. */
    unit: string | null;
    numberFormat: NumberFormat | "none";
  } | null;
  normalized: { value: string; unit: string; rule: string } | null;
  /**
   * The model's reading of the value, copied as returned. It is model-sourced:
   * code only checks that it fits what is printed and leaves anything other
   * than an affirmed amount of accepted kinds inconclusive (see
   * `checkInterpretation`). The number itself is code-verified on the page.
   */
  interpretation: Interpretation;
  verification: {
    status: FieldStatus;
    fields: Partial<Record<ClaimField, FieldOutcome>>;
    ruleVersion: string;
  };
}

/**
 * Whether the extractor returned something for a field, apart from whether it
 * verified. `found`: at least one observation, whatever its verification
 * status. `not_found_in_scope`: no observation, and the pages in
 * `pagesSearched` were searched for the field. `not_searched`: no observation
 * and no page searched for the field.
 */
export type FieldCoverageState =
  "found" | "not_found_in_scope" | "not_searched";

export interface FieldCoverage {
  fieldId: string;
  state: FieldCoverageState;
  /** Physical pages the method reports it searched for this field, sorted. */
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
    /** One entry per adapter field: what was searched, separate from verification. */
    fields: FieldCoverage[];
  };
  issues: Issue[];
  /** The worst observation status; `inconclusive` when there is no observation, never `verified`. */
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
  /** Whether an issue needs a person's judgment (`human_judgment`). */
  reviewRequired: boolean | null;
  /**
   * Whether more processing is due: a `processing` issue, a result with no
   * observation, or a field that was never searched.
   */
  processingRequired: boolean | null;
  counts: {
    candidates: number;
    verified: number;
    inconclusive: number;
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
  checks: Array<(observations: CheckedObservation[]) => IssueDraft[]>;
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
