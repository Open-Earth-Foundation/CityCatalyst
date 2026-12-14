// Composes the checked result from the candidates, their verification and the
// unit conversion. Pure functions: no I/O, and nothing here logs PDF content.
import {
  acceptsNotation,
  type AdapterField,
  ExtractionStageError,
  type CandidateOutput,
  type CheckedObservation,
  type CheckedResult,
  type ClaimField,
  type ExtractionAdapter,
  fieldById,
  type FieldCoverage,
  type FieldCoverageState,
  type FieldOutcome,
  type FieldStatus,
  type Issue,
  type IssueCode,
  type NumberFormat,
  type RunStatus,
  type SourceRef,
  toSourceRef,
} from "./contracts";
import {
  convert,
  inferNumberFormat,
  NORMALIZE_RULE_VERSION,
  parsePrintedNumber,
  plainUnit,
} from "./normalize";
import type { PageTextResult } from "./page-text";
import type { ObservationVerification } from "./verify-evidence";
import { VERIFY_RULE_VERSION } from "./verify-evidence";

export interface ParsedStage {
  output: CandidateOutput;
  /** "obs_1".."obs_n", by position in the candidates. */
  observationIds: string[];
}

export interface ConversionRecord {
  observationId: string;
  parsed: CheckedObservation["parsed"];
  normalized: CheckedObservation["normalized"];
  issues: Issue[];
}

const SEVERITY: Record<FieldStatus, number> = {
  verified: 0,
  needs_review: 1,
  failed: 2,
};

export function parseCandidates(
  adapter: ExtractionAdapter,
  candidates: unknown,
): ParsedStage {
  const result = adapter.outputSchema.safeParse(candidates);
  if (!result.success) {
    // Paths and codes only: the message must not carry model or PDF text.
    const detail = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
      .join("; ");
    throw new ExtractionStageError(
      "invalid_model_output",
      `Candidates do not match the ${adapter.id} output schema (${detail})`,
    );
  }
  // The schema offers "notation" when any field accepts one; the field named
  // must accept it too.
  const misplaced = result.data.observations.findIndex(
    (obs) =>
      obs.valueKind === "notation" &&
      !acceptsNotation(fieldById(adapter.fields, obs.fieldId)),
  );
  if (misplaced >= 0) {
    throw new ExtractionStageError(
      "invalid_model_output",
      `Candidates do not match the ${adapter.id} output schema (observations.${misplaced}.valueKind: notation not accepted by the field)`,
    );
  }
  return {
    output: result.data,
    observationIds: result.data.observations.map((_, i) => `obs_${i + 1}`),
  };
}

export function convertObservations(
  parsed: ParsedStage,
  verification: ObservationVerification[],
  adapter: ExtractionAdapter,
  numberFormatHint?: NumberFormat,
): ConversionRecord[] {
  const fields = parsed.output.observations.map((obs) =>
    fieldById(adapter.fields, obs.fieldId),
  );

  // Only printed amounts that were verified on the page say which number
  // format the document uses. Section numbers and versions ("2.1", "v7.0") in
  // the page text are not quantities and must not decide it, nor are text and
  // notations.
  const verifiedValues = parsed.output.observations
    .filter(
      (obs, i) =>
        fields[i].valueKind === "number" &&
        obs.valueKind === "value" &&
        verification[i]?.fields.value?.status === "verified",
    )
    .map((obs) => obs.printed.value);
  const { format } = inferNumberFormat(verifiedValues, numberFormatHint);

  return parsed.output.observations.map((obs, index) => {
    const observationId = parsed.observationIds[index];
    const record: ConversionRecord = {
      observationId,
      parsed: null,
      normalized: null,
      issues: [],
    };
    const issue = (code: IssueCode, field: "value" | "unit") =>
      record.issues.push({ id: "", code, observationId, field });

    const { valueKind, conversion } = fields[index];
    // Text and notations are no amounts: nothing to parse or convert.
    if (valueKind === "text" || obs.valueKind === "notation") return record;
    const printedUnit = obs.printed.unit ?? null;
    const outcomes = verification[index].fields;
    const valueVerified = outcomes.value?.status === "verified";

    if (conversion) {
      // Verification skips a null unit without an outcome; a converted amount
      // with no unit is not an amount anyone can use.
      if (printedUnit === null && valueVerified) {
        issue("unsupported_unit", "unit");
        return record;
      }
      if (!valueVerified || outcomes.unit?.status !== "verified") return record;
    } else if (!valueVerified) {
      // Without a conversion the unit is kept as printed; verification
      // already sends a printed unit to review.
      return record;
    }

    const unit = conversion
      ? conversion.canonicalUnit(printedUnit)
      : plainUnit(printedUnit);
    if (conversion && unit === null) {
      issue("unsupported_unit", "unit");
      return record;
    }
    const number = parsePrintedNumber(obs.printed.value, format);
    if (!number.ok) {
      issue(number.issue, "value");
      return record;
    }
    // `unit !== null` narrows the type; the check above already returned.
    if (conversion && unit !== null) {
      try {
        record.normalized = convert(number.value, unit, conversion);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith("Unsupported unit:")
        ) {
          issue("unsupported_unit", "unit");
          return record;
        }
        throw error;
      }
    }
    record.parsed = {
      value: number.value.toFixed(),
      unit,
      numberFormat: number.numberFormat,
    };
    return record;
  });
}

/**
 * A grouped field's value needs the index of its group item, and a field
 * outside a group has none: otherwise the adapter cannot place the value.
 */
function groupIndexMismatch(field: AdapterField, group: number | null) {
  return field.group === undefined
    ? group !== null
    : group === null || group < 0;
}

export function buildCheckedResult(input: {
  runId: string;
  source: SourceRef;
  adapter: ExtractionAdapter;
  parsed: ParsedStage;
  verification: ObservationVerification[];
  conversion: ConversionRecord[];
  pageText: PageTextResult;
  lineage: CheckedResult["lineage"];
}): CheckedResult {
  const { parsed, verification, conversion } = input;
  const { observations: candidates, evidence } = parsed.output;

  const groupIssues: Issue[] = [];
  const observations: CheckedObservation[] = candidates.map((c, index) => {
    const v = verification[index];
    const conv = conversion[index];
    const observationId = parsed.observationIds[index];
    const fields: Partial<Record<ClaimField, FieldOutcome>> = { ...v.fields };
    let status = v.status;
    // A value the adapter cannot place goes to review, like a claim the page
    // cannot prove; a value that already failed stays failed.
    const field = fieldById(input.adapter.fields, c.fieldId);
    if (groupIndexMismatch(field, c.group)) {
      if (fields.value?.status === "verified")
        fields.value = {
          status: "needs_review",
          issue: "visual_review_required",
        };
      groupIssues.push({
        id: "",
        code: "visual_review_required",
        observationId,
        field: "value",
        detail: { fieldGroup: field.group ?? null, group: c.group },
      });
      if (SEVERITY[status] < SEVERITY.needs_review) status = "needs_review";
    }
    // A conversion issue never leaves the observation verified. A unit problem
    // also downgrades the unit field; an unreadable number format does not
    // touch the value field, which is still verified on the page.
    for (const issue of conv.issues) {
      if (issue.field === "unit") {
        fields.unit = { status: "needs_review", issue: issue.code };
      }
      if (SEVERITY[status] < SEVERITY.needs_review) status = "needs_review";
    }
    return {
      observationId,
      fieldId: c.fieldId,
      printed: c.printed,
      claimEvidence: c.claimEvidence,
      componentOf: c.componentOf,
      group: c.group,
      notation: c.valueKind === "notation" ? c.printed.value : null,
      parsed: conv.parsed,
      normalized: conv.normalized,
      interpretation: c.interpretation,
      verification: {
        status,
        fields,
        ruleVersion: `${VERIFY_RULE_VERSION}+${NORMALIZE_RULE_VERSION}`,
      },
    };
  });

  const checkIssues = input.adapter.checks.flatMap((check) =>
    check(observations),
  );
  // A check issue never leaves its observation verified. When it names a field,
  // that field goes to review unless the verifier already failed it: a check
  // never improves a status. A check issue without a field (a total mismatch)
  // leaves the fields, which are still on the page.
  for (const issue of checkIssues) {
    const o = observations.find((x) => x.observationId === issue.observationId);
    if (!o) continue;
    const { verification } = o;
    if (issue.field) {
      const current = verification.fields[issue.field];
      if (!current || SEVERITY[current.status] <= SEVERITY.needs_review) {
        verification.fields[issue.field] = {
          status: "needs_review",
          issue: issue.code,
        };
      }
    }
    if (SEVERITY[verification.status] < SEVERITY.needs_review)
      verification.status = "needs_review";
  }
  const issues = [
    ...verification.flatMap((v) => v.issues),
    ...conversion.flatMap((c) => c.issues),
    ...groupIssues,
    ...checkIssues,
  ].map((issue, i) => ({ ...issue, id: `i${i + 1}` }));

  const verifiedPages = new Set<number>();
  const evidenceById = new Map(evidence.map((e) => [e.id, e]));
  for (const o of observations) {
    const evidenceId = o.claimEvidence.value;
    if (o.verification.fields.value?.status === "verified" && evidenceId) {
      const e = evidenceById.get(evidenceId);
      if (e) verifiedPages.add(e.page);
    }
  }

  const documentPages = input.pageText.documentPages;
  const reviewed = parsed.output.pagesReviewed;
  const fieldCoverage = (fieldId: string): FieldCoverage => {
    // Several entries for one field add up.
    const pagesSearched = [
      ...new Set(
        reviewed.filter((r) => r.fieldId === fieldId).flatMap((r) => r.pages),
      ),
    ]
      .filter((p) => p >= 1 && (documentPages === null || p <= documentPages))
      .sort((a, b) => a - b);
    // Coverage says whether the extractor returned something for the field;
    // whether it holds on the page is the verification's job.
    const state: FieldCoverageState = observations.some(
      (o) => o.fieldId === fieldId,
    )
      ? "found"
      : pagesSearched.length > 0
        ? "not_found_in_scope"
        : "not_searched";
    return { fieldId, state, pagesSearched };
  };

  // An empty result checked nothing, so it is never "verified"; a person
  // confirms that the document really holds nothing for the adapter.
  const qualityStatus = observations.reduce<FieldStatus>(
    (worst, o) =>
      SEVERITY[o.verification.status] > SEVERITY[worst]
        ? o.verification.status
        : worst,
    observations.length === 0 ? "needs_review" : "verified",
  );

  return {
    contractVersion: "1",
    runId: input.runId,
    source: toSourceRef(input.source),
    adapter: { id: input.adapter.id, version: input.adapter.version },
    observations,
    evidence: evidence.map((e) => ({
      ...e,
      documentId: input.source.documentId,
      version: input.source.version,
    })),
    coverage: {
      requestedScope: "full_document",
      documentPages: input.pageText.documentPages,
      modelReportedReviewed: new Set(reviewed.flatMap((r) => r.pages)).size,
      pagesWithVerifiedEvidence: verifiedPages.size,
      fields: input.adapter.fields.map((f) => fieldCoverage(f.id)),
    },
    issues,
    qualityStatus,
    lineage: input.lineage,
  };
}

export function summarize(result: CheckedResult): {
  counts: NonNullable<RunStatus["counts"]>;
  reviewRequired: boolean;
} {
  const counts = {
    candidates: result.observations.length,
    verified: 0,
    needsReview: 0,
    failed: 0,
  };
  for (const o of result.observations) {
    const s = o.verification.status;
    if (s === "verified") counts.verified += 1;
    else if (s === "needs_review") counts.needsReview += 1;
    else counts.failed += 1;
  }
  return {
    counts,
    // An empty result and a never-searched field need a person even with no
    // observation to review.
    reviewRequired:
      counts.candidates === 0 ||
      counts.needsReview + counts.failed > 0 ||
      result.coverage.fields.some((f) => f.state === "not_searched"),
  };
}
