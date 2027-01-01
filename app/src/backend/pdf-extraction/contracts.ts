// Shared contracts for the PDF extraction service. Files in this folder import
// each other by relative path and nothing from the rest of the app.
import { createHash } from "node:crypto";
import * as z from "zod/v4";

export const CONTRACT_VERSION = "1";
/**
 * What code established about a claim or an observation. `inconclusive`: code
 * could not establish whether the page supports it; the `kind` of its issue
 * says who resolves it. `not_checked`: the check did not run (the check of a
 * claim against the original document when the model read OCR, until a second
 * reading exists). `not_applicable`: the check does not apply (the unit of a
 * notation or of a text value). An observation is neither: its status is
 * derived on read from its claims (`ObservationStatus`), and a
 * `sourceArtifact` outcome is never `not_checked`.
 */
export type FieldStatus =
  "verified" | "inconclusive" | "failed" | "not_checked" | "not_applicable";
type CoreIssueCode =
  | "quote_not_on_page"
  | "number_not_in_quote"
  | "unsupported_unit"
  | "visual_review_required"
  | "interpretation_flagged"
  | "interpretation_unsupported"
  | "invalid_component"
  | "source_artifact_unavailable";
/** A check of an adapter prefixes its codes: "ghgi.scope_unresolved". */
export type IssueCode = CoreIssueCode | `${string}.${string}`;
export type JobStatus = "queued" | "running" | "completed" | "failed";
export type FailureCode =
  | "no_saved_response"
  | "invalid_model_output"
  | "source_unavailable"
  | "source_changed"
  | "page_text_failed"
  | "attempts_exhausted"
  | "result_unavailable"
  | "internal_error";

export const extractionRequestSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  // The submission table keeps it in a VARCHAR(255).
  requestingModule: z.string().min(1).max(255),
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
export type InterpretationStatement =
  (typeof INTERPRETATION_STATEMENTS)[number];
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

/**
 * How the model reads the sentence or cell around a value: whether the
 * document states it, denies it or makes it depend on something, what kinds
 * of amount a number is, whether the document prints it as negative, which
 * number its digits stand for, which option each printed attribute is and, for a
 * field with a conversion, which of its units the printed unit is. Code cannot
 * read natural language reliably, so it only checks the words the model cites
 * and the digits it reads, and leaves anything unusual inconclusive. The schema
 * of an adapter without a number field has no `quantity`, `sign`, `number` or
 * `multiplier`.
 */
export interface Interpretation {
  statement: InterpretationStatement;
  /**
   * Number values only: every kind the amount is, each once ("about 10-15 t
   * per resident" is approximate, range and per_unit); empty when the model
   * cannot tell. Null for text values and notations.
   */
  quantity?: readonly InterpretationQuantity[] | null;
  /**
   * Number values only: whether the document prints the amount as negative,
   * with a minus sign or, in accounting notation, in brackets; "unclear" when
   * the model cannot tell. Null for text values and notations.
   */
  sign?: (typeof INTERPRETATION_SIGNS)[number] | null;
  /**
   * Number values only: the number `printed.value` stands for, with a point as
   * the decimal mark, every printed digit and nothing else ("1200.50" for
   * "1.200,50"): no sign, scale or unit. Code compares its digits with the
   * printed ones (`readNumber`). Null when the model cannot tell, and for text
   * values and notations.
   */
  number?: string | null;
  /**
   * Only for an adapter with an attribute that has `options`: for each such
   * attribute, which option the printed text is, in whatever language it is
   * printed, or `READING_UNCLEAR`. Null when the attribute is not printed. An
   * attribute with `options` verifies only under a reading it accepts
   * (`AdapterAttribute.accepted`).
   */
  readings?: Record<string, string | null>;
  /**
   * Only for an adapter that has a field with a conversion: which of the
   * field's units (the keys of `UnitConversion.rules`) the printed unit is, in
   * whatever language or abbreviation it is printed. `UNIT_READING_OTHER` is a
   * unit the list does not have, `READING_UNCLEAR` one the model cannot tell.
   * Null when no unit is printed or the field has no conversion.
   */
  unit?: string | null;
  /**
   * What the scale printed with the value (`printed.scale`) multiplies it by,
   * in whatever language it is printed ("million", "millones", "milhões" are
   * all 1000000): a power of ten from 10 to 10^12. Null when no scale is
   * printed. Code checks that the citation prints the scale and multiplies.
   */
  multiplier?: number | null;
  /** One short sentence. */
  reason: string;
  /** Words copied from the quote the value cites, or null. */
  reasonQuote: string | null;
}

/** The unit reading of a printed unit the field's conversion does not list. */
export const UNIT_READING_OTHER = "other";
/** The reading of a printed unit or attribute the model cannot tell. */
export const READING_UNCLEAR = "unclear";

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

export interface CandidateOutput {
  observations: Array<{
    fieldId: string;
    valueKind: ObservationValueKind;
    /**
     * `scale` is not a claim: it is the scale word or symbol printed with the
     * value ("million", "millones"), exactly as printed, or null. It must be
     * in the value's quote or, for a table cell, in the header of its column;
     * `interpretation.multiplier` says what it is worth.
     * Every other key is an attribute the adapter declares. All are optional in
     * this type; the output schema requires those the adapter has.
     */
    printed: {
      value: string;
      unit?: string | null;
      scale?: string | null;
    } & Record<string, string | null | undefined>;
    /** An evidence id per claim; null when the claim has none. */
    claimEvidence: Partial<Record<string, string | null>>;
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
 * The strict output schema of one adapter: only its field IDs and the
 * attributes it declares. Every object is strict and requires every property it
 * declares, so the JSON Schema has `additionalProperties: false` and a full
 * `required` list at every level, as strict structured-output modes need. A
 * claim the page does not give, and the evidence id of such a claim, are null.
 * `valueKind` offers "notation" only when a field accepts one; with several
 * fields, parsing rejects a notation on a field that does not. The keys about
 * amounts (`unit` and `scale` in `printed`, `unit` in `claimEvidence`,
 * `quantity`, `sign`, `number` and `multiplier` in `interpretation`) exist only
 * with a number field; `interpretation.readings` only with an attribute that has
 * `options`; `interpretation.unit` only with a field that has a conversion, and
 * it offers the units of the conversions (`unitReadings`), "other" and "unclear".
 */
export function buildCandidateSchema(input: {
  fields: readonly AdapterField[];
  attributes: readonly AdapterAttribute[];
}): z.ZodType<CandidateOutput> {
  const amounts = input.fields.some((f) => f.valueKind === "number");
  const units = unitReadings(input.fields);
  const text = z.string().nullable();
  const attributes = Object.fromEntries(
    input.attributes.map(({ id }) => [id, text]),
  );
  const readings = Object.fromEntries(
    input.attributes.flatMap(({ id, options }) =>
      options ? [[id, z.enum([...options, READING_UNCLEAR]).nullable()]] : [],
    ),
  );
  const fieldId = z.enum(
    input.fields.map((f) => f.id) as [string, ...string[]],
  );
  const valueKinds: ObservationValueKind[] = input.fields.some(acceptsNotation)
    ? ["value", "notation"]
    : ["value"];
  const observation = z.strictObject({
    fieldId,
    valueKind: z.enum(valueKinds),
    printed: z.strictObject({
      value: z.string(),
      ...(amounts ? { unit: text, scale: text } : {}),
      ...attributes,
    }),
    claimEvidence: z.strictObject({
      value: text,
      ...(amounts ? { unit: text } : {}),
      ...attributes,
    }),
    componentOf: z.number().int().nullable(),
    group: z.number().int().nullable(),
    // The keys in the order the model writes them.
    interpretation: z.strictObject({
      statement: z.enum(INTERPRETATION_STATEMENTS),
      ...(amounts
        ? {
            // A repeated kind is flagged by checkInterpretation: one slip in
            // the model's reading must not fail the whole run.
            quantity: z.array(z.enum(INTERPRETATION_QUANTITIES)).nullable(),
            sign: z.enum(INTERPRETATION_SIGNS).nullable(),
            // A malformed number is flagged by checkInterpretation too.
            number: text,
          }
        : {}),
      ...(Object.keys(readings).length > 0
        ? { readings: z.strictObject(readings) }
        : {}),
      ...(units.length > 0
        ? {
            unit: z
              .enum([...units, UNIT_READING_OTHER, READING_UNCLEAR])
              .nullable(),
          }
        : {}),
      ...(amounts
        ? {
            // An enum, so strict structured output cannot return any other
            // number.
            multiplier: z
              .literal(SCALE_MULTIPLIERS as [number, ...number[]])
              .nullable(),
          }
        : {}),
      reason: z.string(),
      reasonQuote: text,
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
   * What the field accepts of the model's reading. A value stays verified only
   * under a statement and, for an amount, kinds of amount that are listed;
   * `acceptanceOf` in acceptance.ts decides from the same lists whether the
   * observation is accepted. `statements`: without a list, only "affirmed".
   * `quantities`: the kinds of amount a number field reports; the model must
   * read at least one kind, and every kind it reads must be listed. Without a
   * list, only "absolute". A text field has no quantity rule. Registration
   * reports `quantities` on a text field, an empty list and "unclear" among
   * the statements.
   */
  accepts?: {
    statements?: readonly InterpretationStatement[];
    quantities?: readonly InterpretationQuantity[];
  };
  /**
   * The structured value this text field is one part of, such as "A2.1b" for
   * the field "A2.1b.name"; the field ID starts with "<group>.". The core
   * keeps one string per value: each part has its own outcome, and the adapter
   * rebuilds the items from the observations' group index. Which parts belong
   * together is the model's reading: code checks only that each part has a
   * usable index and that no item has a part twice.
   */
  group?: string;
}

/** The context of a value, named by the adapter. */
export interface AdapterAttribute {
  id: string;
  /** What the printed text may be read as; the core adds READING_UNCLEAR. */
  options?: readonly string[];
  /**
   * The options under which the attribute verifies. Goes with `options`. A
   * printed attribute read as another option leaves the observation's
   * acceptance `undetermined`; only the field's `accepts` rejects.
   */
  accepted?: readonly string[];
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

/**
 * What a source artifact is: the PDF's own text, the text OCR read, an OCR
 * text a model corrected, or an image of the page.
 */
export type SourceArtifactType =
  "native_text" | "ocr" | "ocr_corrected" | "page_image";

/**
 * One text or image of one page that a run gave to a model. The method lists
 * them; the model never fills provenance, since it does not know which file a
 * text came from. Its `id` is unique in the run.
 */
export interface SourceArtifact {
  id: string;
  type: SourceArtifactType;
  /** 1-based physical page. */
  page: number;
  /** The tool and version that made it. */
  producer: string;
  /** SHA-256 of the content, in hex. */
  contentHash: string;
  /** The artifact a corrected text came from. */
  derivedFrom?: string;
  /** Where the stored content is, once it is stored. */
  storageRef?: string;
}

export interface FieldOutcome {
  status: FieldStatus;
  /**
   * `same_artifact`: the check against the document copies the check against
   * the artifact, which is the document's own text or an image of its page.
   */
  method?:
    | "exact_text"
    | "normalized_text"
    | "exact_cell"
    | "column_header"
    | "row_label"
    | "in_quote"
    | "same_artifact";
  issue?: IssueCode;
}

/**
 * The two checks of a claim. `sourceArtifact`: against the text the evidence
 * was read from, as `verifyObservations` and the checks after it leave it.
 * `originalDocument`: against the document itself (`originalDocumentOutcome`
 * in provenance.ts).
 */
export interface ClaimOutcome {
  sourceArtifact: FieldOutcome;
  originalDocument: FieldOutcome;
}

/**
 * Who resolves an issue. `human_judgment`: a person has to decide, because no
 * further reading can settle it, or, for now, because the model reads a printed
 * unit as one the field does not list (`unsupported_unit`; whether a second
 * reading looks first is decided in PR 3). `processing`: more processing can
 * resolve it (a second independent reading, a visual check of a table, another
 * search, the text of a source artifact loaded again).
 * `excluded`: nobody looks again; the model read the value clearly, the field
 * does not accept that reading and code has no reason to doubt it, so the
 * observation is left out (its `acceptance` is `rejected`). `issueKind` in
 * pipeline.ts decides it.
 */
export type IssueKind = "human_judgment" | "processing" | "excluded";

export interface Issue {
  id: string;
  code: IssueCode;
  kind: IssueKind;
  observationId?: string;
  /** The claim it is about: `value`, `unit` or an attribute. */
  field?: string;
  /**
   * Context for whoever resolves the issue: the second reading or, for
   * `human_judgment`, a person. Interpretation issues carry the model's
   * reading; group issues carry `check`, the index and the field or field group
   * it concerns (see `checkGroups` in pipeline.ts); `invalid_component` carries
   * `check` and the `componentOf` index (see `checkComponents`).
   */
  detail?: Record<
    string,
    string | number | readonly string[] | Record<string, string | null> | null
  >;
}

/**
 * An issue as a check raises it. `buildCheckedResult` gives it its final `id`
 * and its `kind`, once the observation's final status is known.
 */
export type IssueDraft = Omit<Issue, "kind">;

/**
 * Whether an observation meets what its field and the adapter's attributes
 * accept, decided by the core from the adapter's declaration (`acceptanceOf`
 * in acceptance.ts). `accepted`: it meets them. `rejected`: the model read
 * clearly a statement or kind of amount the field does not accept
 * (`AdapterField.accepts`) and code has no reason to doubt it; the observation
 * keeps its value, interpretation and evidence, is left out of the field's
 * values and needs nobody. `undetermined`: not enough to decide (the
 * observation failed, code found the reading unsupported or could not tell
 * which text the evidence was read from, a reading the rule needs is unclear
 * or missing, or a printed attribute is read as an option it does not accept).
 */
export type Acceptance = "accepted" | "rejected" | "undetermined";

/**
 * One observation as stored: what the run decided about it, fixed by the rule
 * versions. Its status is derived on read (`ObservationView`).
 */
export interface StoredObservation {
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
     * `interpretation.number`, negated when `interpretation.sign` is
     * `negative`, times `interpretation.multiplier` when one is read.
     */
    value: string;
    /** The model's unit reading, or the printed unit when the field has no conversion. */
    unit: string | null;
  } | null;
  normalized: { value: string; unit: string; rule: string } | null;
  /**
   * The model's reading of the value, copied as returned. It is model-sourced:
   * code only checks that it fits what is printed and leaves anything other
   * than a statement and kinds of amount the field accepts inconclusive (see
   * `checkInterpretation`).
   */
  interpretation: Interpretation;
  /** Whether the field accepts the reading (see `acceptanceOf`). */
  acceptance: Acceptance;
  verification: {
    /** By claim: `value`, `unit` and each attribute. */
    fields: Partial<Record<string, ClaimOutcome>>;
    ruleVersion: string;
  };
}

/**
 * The status of an observation, derived on read from what is stored and never
 * stored itself (`observationStatus` in result-view.ts). `failed`: a claim
 * failed. Else `inconclusive`: a claim is inconclusive or not checked, an
 * issue names the observation, or no claim's check applies. Else `verified`.
 * Each claim counts by its `sourceArtifact` outcome; one that is
 * `not_applicable` counts for nothing.
 */
export type ObservationStatus = Extract<
  FieldStatus,
  "verified" | "inconclusive" | "failed"
>;

/**
 * What the method reports it searched for a field, within the requested
 * scope. Stored. `not_searched`: no page. `partial`: some pages of the
 * document. `complete`: every page. `unknown`: code cannot establish what was
 * searched (no report for the field, only pages outside the document, or a
 * document whose page count is unknown with pages reported). Complete
 * coverage does not mean that every value was extracted. `fieldCoverage` in
 * coverage.ts decides it.
 */
export type CoverageState = "not_searched" | "partial" | "complete" | "unknown";

/**
 * Whether anything was found for a field, derived from its observations and
 * its coverage and never stored (`extractionState` in coverage.ts). `found`:
 * one or more observations, whatever their verification. `not_found_in_scope`:
 * none, and coverage `partial` or `complete`. `undetermined`: none, and
 * coverage `not_searched` or `unknown`.
 */
export type ExtractionState = "found" | "not_found_in_scope" | "undetermined";

export interface FieldCoverage {
  fieldId: string;
  coverage: CoverageState;
  /**
   * The pages of the document the method reports it searched for this field,
   * sorted, each once. Pages outside the document are left out.
   */
  pagesReported: number[];
}

/**
 * One evidence item as stored. `sourceArtifact`: the artifact it was read
 * from; null when its page has none or several (`assignSourceArtifacts` in
 * provenance.ts).
 */
export interface StoredEvidence extends z.infer<
  typeof candidateEvidenceSchema
> {
  documentId: string;
  version: number;
  sourceArtifact: string | null;
}

/**
 * A run's result as stored: the outcomes its rules decided when it ran, which
 * the rule versions fix, and what the model returned. It holds nothing that
 * can be derived from the rest: `toResultView` in result-view.ts derives that
 * on read, so no two fields can contradict each other.
 */
export interface StoredResult {
  contractVersion: "1";
  runId: string;
  source: SourceRef;
  adapter: { id: string; version: string };
  /** The artifacts the method gave the model, each once. */
  sourceArtifacts: SourceArtifact[];
  observations: StoredObservation[];
  evidence: StoredEvidence[];
  coverage: {
    requestedScope: string;
    documentPages: number | null;
    /**
     * One entry per adapter field: what was searched, apart from what was
     * found and from verification.
     */
    fields: FieldCoverage[];
  };
  issues: Issue[];
  lineage: {
    rawOutputRef: string;
    verificationRef: string;
    conversionRef: string;
  };
}

/**
 * The observations counted by status and by acceptance; derived on read. An
 * empty result is all zeros: its coverage and issues explain it.
 */
export interface Summary {
  observations: number;
  verified: number;
  inconclusive: number;
  failed: number;
  accepted: number;
  rejected: number;
  undetermined: number;
}

/** An observation as read: the stored one with its status. */
export interface ObservationView extends Omit<
  StoredObservation,
  "verification"
> {
  verification: StoredObservation["verification"] & {
    status: ObservationStatus;
  };
}

/** The coverage of a field as read: what was searched, and what was found. */
export interface FieldCoverageView extends FieldCoverage {
  extraction: ExtractionState;
}

/**
 * A result as the API returns it: the stored result and what `toResultView`
 * derives from it, never stored.
 */
export interface ResultView extends Omit<
  StoredResult,
  "observations" | "coverage"
> {
  observations: ObservationView[];
  coverage: Omit<StoredResult["coverage"], "fields"> & {
    /** The pages of the document that the method reports it searched for any field, each once. */
    modelReportedReviewed: number;
    /** The pages cited by a value whose check against its artifact verified, each once. */
    pagesWithVerifiedEvidence: number;
    fields: FieldCoverageView[];
  };
  summary: Summary;
  /** Whether an issue needs a person's judgment (`human_judgment`). */
  reviewRequired: boolean;
  /**
   * Whether more processing is due: a `processing` issue, or a field whose
   * coverage is not `complete`, since another search may find more. An empty
   * result whose fields were all searched in full needs none.
   */
  processingRequired: boolean;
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

/**
 * What `runStatusFrom` in result-view.ts needs of a run the host stores. The
 * host maps its job record to it.
 */
export interface RunRecord {
  runId: string;
  source: SourceRef;
  adapter: { id: string; version: string };
  status: JobStatus;
  queuedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  errorCode: FailureCode | null;
  errorMessage: string | null;
  usage: UsageRecord | null;
}

/**
 * A run as the API reports it. `reviewRequired`, `processingRequired`,
 * `summary` and `coverage` come from the view of its stored result, and are
 * null until it has one.
 */
export interface RunStatus {
  runId: string;
  source: SourceRef;
  adapter: { id: string; version: string };
  status: JobStatus;
  /** `extraction-result:<runId>` once the run completed. */
  resultRef: string | null;
  reviewRequired: boolean | null;
  processingRequired: boolean | null;
  summary: Summary | null;
  coverage: ResultView["coverage"] | null;
  /** Only for a failed run. */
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
  /** The context each observation prints next to its value and unit. */
  attributes: readonly AdapterAttribute[];
  /**
   * The adapter's domain checks, run on the observations once the core has
   * checked them. The `acceptance` a check sees comes from the verifier's, the
   * conversion's and the group check's issues only, not from the issues the
   * checks raise (theirs or `invalid_component`): the core decides each
   * observation's acceptance again once every check has run.
   */
  checks: Array<(observations: StoredObservation[]) => IssueDraft[]>;
}

/** The stages of a run, in the order it runs them. */
export const STAGES = [
  "request",
  "source",
  "extraction",
  "parsing",
  "verification",
  "conversion",
  "result",
] as const;
export type Stage = (typeof STAGES)[number];

export interface ExtractionMethodInput {
  source: SourceRef;
  contentHash: string;
  adapter: { id: string; version: string };
  scope: ExtractionRequest["scope"];
  context: unknown;
  /** The texts and images the run prepared: today the OCR text of each page. */
  sourceArtifacts: SourceArtifact[];
}

export type MethodCheckpoint = Record<string, unknown>;

export interface ExtractionIssue {
  code: FailureCode;
  message: string;
}

// rawOutput is the raw value; the runner stores it with the extraction stage's
// artifact, and the result's lineage names that artifact's row ID.
export type ExtractionStep =
  | { state: "pending"; checkpoint: MethodCheckpoint }
  | {
      state: "complete";
      rawOutput: unknown;
      candidates: unknown;
      /** The ones of `ExtractionMethodInput.sourceArtifacts` the method gave the model. */
      sourceArtifacts: SourceArtifact[];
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

/**
 * An object a store holds: its key, and the SHA-256 (hex) and size of exactly
 * the bytes it uploaded.
 */
export interface StoredObject {
  key: string;
  sha256: string;
  bytes: number;
}

/**
 * Where a run keeps its artifacts and its result, as JSON. The host implements
 * it on S3 (`host/s3-artifact-store.ts`); tests use an in-memory one. Keys come
 * from artifact-keys.ts and hold IDs only. The database records what `putJson`
 * returns and is the source of truth, so `getJson` reads an object only with
 * the SHA-256 recorded for it. A missing object, a failed download, another
 * SHA-256 or bytes that are not JSON are `result_unavailable`. Every store
 * encodes and checks with `encodeStoredJson` and `decodeStoredJson`, so all of
 * them hash the same bytes and fail the same way.
 */
export interface ArtifactStore {
  putJson(key: string, value: unknown): Promise<StoredObject>;
  getJson(key: string, expectedSha256: string): Promise<unknown>;
}

const sha256Hex = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/**
 * The bytes a store uploads for a value, its `JSON.stringify` text in UTF-8,
 * with their SHA-256 and size. A value with no JSON text (undefined, a
 * function) is a programming error.
 */
export function encodeStoredJson(
  key: string,
  value: unknown,
): { body: Buffer; stored: StoredObject } {
  const text = JSON.stringify(value) as string | undefined;
  if (text === undefined) {
    throw new Error(`The value for ${key} has no JSON text`);
  }
  const body = Buffer.from(text, "utf8");
  return { body, stored: { key, sha256: sha256Hex(body), bytes: body.length } };
}

/**
 * The value of the bytes a store read for `key`, once their SHA-256 is the
 * recorded one. Another SHA-256 or bytes that are not JSON are
 * `result_unavailable`.
 */
export function decodeStoredJson(
  key: string,
  body: Buffer,
  expectedSha256: string,
): unknown {
  if (sha256Hex(body) !== expectedSha256) throw storedObjectUnavailable(key);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw storedObjectUnavailable(key);
  }
}

/**
 * What a store throws when it cannot read an object as recorded. The message
 * names the key, which holds IDs only, and never the content or the cause.
 */
export function storedObjectUnavailable(key: string): ExtractionStageError {
  return new ExtractionStageError(
    "result_unavailable",
    `The stored object ${key} is unavailable`,
  );
}
