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
  type IssueCode,
  type IssueDraft,
  type IssueKind,
  type NumberFormat,
  type RunStatus,
  type SourceRef,
  toSourceRef,
} from "./contracts";
import {
  applyMultiplier,
  convert,
  inferNumberFormat,
  NORMALIZE_RULE_VERSION,
  parsePrintedNumber,
  plainUnit,
} from "./normalize";
import { INTERPRETATION_ISSUE_CODES, rejectsReading } from "./interpretation";
import { normalizeForQuoteMatch } from "./text-match";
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
  issues: IssueDraft[];
}

const SEVERITY: Record<FieldStatus, number> = {
  verified: 0,
  inconclusive: 1,
  failed: 2,
};

const INTERPRETATION_ISSUES: ReadonlySet<string | undefined> = new Set(
  INTERPRETATION_ISSUE_CODES,
);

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

  // Only printed amounts that were found on the page say which number format
  // the document uses. Section numbers and versions ("2.1", "v7.0") in the page
  // text are not quantities and must not decide it, nor are text and
  // notations. An amount the model's interpretation left inconclusive still shows
  // the format: the verifier gives a value an interpretation issue only in
  // place of a verified outcome.
  const foundValues = parsed.output.observations
    .filter((obs, i) => {
      const outcome = verification[i]?.fields.value;
      return (
        fields[i].valueKind === "number" &&
        obs.valueKind === "value" &&
        (outcome?.status === "verified" ||
          INTERPRETATION_ISSUES.has(outcome?.issue))
      );
    })
    .map((obs) => obs.printed.value);
  const { format } = inferNumberFormat(foundValues, numberFormatHint);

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
      // Without a conversion the unit is kept as printed, so only the value
      // has to be verified to parse it. The unit claim has its own outcome.
      return record;
    }

    // Which unit the printed one is, the model reads; a reading the field does
    // not list ("other", another field's unit) converts nothing.
    const unitReading = obs.interpretation.unit ?? null;
    let unit = plainUnit(printedUnit);
    if (conversion)
      unit =
        unitReading !== null && conversion.rules.has(unitReading)
          ? unitReading
          : null;
    if (conversion && unit === null) {
      issue("unsupported_unit", "unit");
      return record;
    }
    const number = parsePrintedNumber(obs.printed.value, format);
    if (!number.ok) {
      issue(number.issue, "value");
      return record;
    }
    // A verified value has a multiplier exactly when its scale is in the quote
    // (see `checkInterpretation`): "5 millones" is 5000000.
    const { multiplier, sign } = obs.interpretation;
    // An amount the model reads as negative is negative, printed with a minus
    // sign (already parsed) or without one, as in accounting brackets.
    const signed =
      sign === "negative" && !number.value.isNegative()
        ? number.value.neg()
        : number.value;
    const amount =
      multiplier === null ? signed : applyMultiplier(signed, multiplier);
    // `unit !== null` narrows the type; the check above already returned.
    if (conversion && unit !== null) {
      try {
        record.normalized = convert(amount, unit, conversion);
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
      value: amount.toFixed(),
      unit,
      numberFormat: number.numberFormat,
    };
    return record;
  });
}

/**
 * Checks that the adapter can rebuild each structured value from its parts
 * (see `AdapterField.group`). Each issue names one observation whose value
 * is inconclusive; `detail.check` says why:
 * - "group_index": a grouped field without a usable index, or a field outside
 *   a group with one (`fieldGroup`, `group`).
 * - "duplicate_part": several values of one field for the same item
 *   (`fieldId`, `group`).
 * - "unproven_pairing": the parts of one item do not all cite the same
 *   evidence item for their value, so nothing shows they describe the same
 *   thing (`fieldGroup`, `group`).
 * - "shared_evidence": parts of two or more items cite the same evidence item
 *   for their value, so it cannot show which part belongs to which item; every
 *   part citing it is inconclusive (`fieldGroup`, `evidenceId`).
 */
function checkGroups(
  candidates: CandidateOutput["observations"],
  evidence: CandidateOutput["evidence"],
  fields: readonly AdapterField[],
  observationIds: string[],
): IssueDraft[] {
  const inconclusive = (
    index: number,
    detail: NonNullable<IssueDraft["detail"]>,
  ): IssueDraft => ({
    id: "",
    code: "visual_review_required",
    observationId: observationIds[index],
    field: "value",
    detail,
  });
  const indexIssues: IssueDraft[] = [];
  // Observation positions by field and index, by group and index, and by
  // group and the evidence item their value cites.
  const parts = new Map<string, number[]>();
  const items = new Map<string, number[]>();
  // Model-assigned IDs can alias the same passage or table cell.
  const locationById = new Map(
    evidence.map((e) => [
      e.id,
      [
        e.page,
        e.kind,
        normalizeForQuoteMatch(e.quote),
        ...(e.kind === "table"
          ? [
              normalizeForQuoteMatch(e.locator?.rowLabel ?? ""),
              normalizeForQuoteMatch(e.locator?.columnHeader ?? ""),
            ]
          : []),
      ],
    ]),
  );
  const citing = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, key: unknown[], index: number) => {
    const k = JSON.stringify(key);
    map.set(k, [...(map.get(k) ?? []), index]);
  };
  candidates.forEach((c, index) => {
    const fieldGroup = fieldById(fields, c.fieldId).group;
    const usable =
      fieldGroup === undefined
        ? c.group === null
        : c.group !== null && c.group >= 0;
    if (!usable) {
      indexIssues.push(
        inconclusive(index, {
          check: "group_index",
          fieldGroup: fieldGroup ?? null,
          group: c.group,
        }),
      );
      return;
    }
    if (fieldGroup === undefined) return;
    add(parts, [c.fieldId, c.group], index);
    add(items, [fieldGroup, c.group], index);
    const evidenceId = c.claimEvidence.value ?? null;
    if (evidenceId !== null)
      add(
        citing,
        [fieldGroup, locationById.get(evidenceId) ?? evidenceId],
        index,
      );
  });

  const duplicateIssues = [...parts.values()]
    .filter((indexes) => indexes.length > 1)
    .flatMap((indexes) =>
      indexes.map((index) =>
        inconclusive(index, {
          check: "duplicate_part",
          fieldId: candidates[index].fieldId,
          group: candidates[index].group,
        }),
      ),
    );
  const pairingIssues = [...items]
    .filter(([, indexes]) => {
      const cited = indexes.map(
        (i) => candidates[i].claimEvidence.value ?? null,
      );
      return cited[0] === null || cited.some((id) => id !== cited[0]);
    })
    .flatMap(([key, indexes]) => {
      const [fieldGroup, group] = JSON.parse(key) as [string, number];
      return indexes.map((index) =>
        inconclusive(index, { check: "unproven_pairing", fieldGroup, group }),
      );
    });
  const sharedIssues = [...citing]
    .filter(
      ([, indexes]) =>
        new Set(indexes.map((i) => candidates[i].group)).size > 1,
    )
    .flatMap(([key, indexes]) => {
      const [fieldGroup] = JSON.parse(key) as [string, unknown];
      return indexes.map((index) =>
        inconclusive(index, {
          check: "shared_evidence",
          fieldGroup,
          evidenceId: candidates[index].claimEvidence.value!,
        }),
      );
    });
  return [
    ...indexIssues,
    ...duplicateIssues,
    ...pairingIssues,
    ...sharedIssues,
  ];
}

/**
 * Who resolves an issue. `issues` are all the issues of the result.
 * 1. `excluded` for every issue of an observation whose reading the field
 *    does not accept (see `rejectsReading`), unless code found that reading
 *    unsupported (`interpretation_unsupported`, a misplaced scale aside) or
 *    the observation ended `failed`: the model read the value clearly, the
 *    field has no use for it, and code has no reason to doubt the reading.
 *    Nobody looks again, except at an issue under point 2.
 * 2. `human_judgment` for a printed unit that is none of the field's units
 *    (`unsupported_unit`): no reading can tell what the amount is worth.
 * 3. `processing` for everything else, including a missing unit and every
 *    issue of an observation that ended `failed`: the first reading may have
 *    been wrong about a value the document holds, so a second reading looks.
 *    A failed observation is never excluded: code could not show the page
 *    says what the model read, so a rejection of that reading (for example
 *    a per-resident amount read from words not on the page) proves nothing.
 */
export function issueKind(
  issue: IssueDraft,
  observation: CheckedObservation | undefined,
  field: AdapterField | undefined,
  issues: readonly IssueDraft[],
): IssueKind {
  if (issue.code === "unsupported_unit" && observation?.printed.unit != null)
    return "human_judgment";
  const rejected =
    observation !== undefined &&
    field !== undefined &&
    observation.verification.status !== "failed" &&
    rejectsReading(
      observation.interpretation,
      field,
      observation.notation === null ? "value" : "notation",
    ) &&
    // A scale missing where it scales the value casts no doubt on the
    // statement or kind of amount that the field rejects.
    !issues.some(
      (other) =>
        other.observationId === observation.observationId &&
        other.code === "interpretation_unsupported" &&
        other.detail?.check !== "scale_not_in_quote",
    );
  return rejected ? "excluded" : "processing";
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

  const groupIssues = checkGroups(
    candidates,
    evidence,
    input.adapter.fields,
    parsed.observationIds,
  );
  const observations: CheckedObservation[] = candidates.map((c, index) => {
    const v = verification[index];
    const conv = conversion[index];
    const observationId = parsed.observationIds[index];
    const fields: Partial<Record<ClaimField, FieldOutcome>> = { ...v.fields };
    let status = v.status;
    // A value the adapter cannot place or pair is inconclusive, like a claim
    // the page cannot prove; a value that already failed stays failed.
    if (groupIssues.some((issue) => issue.observationId === observationId)) {
      if (fields.value?.status === "verified")
        fields.value = {
          status: "inconclusive",
          issue: "visual_review_required",
        };
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
    }
    // A conversion issue never leaves the observation verified. A unit problem
    // also downgrades the unit field; an unreadable number format does not
    // touch the value field, which is still verified on the page.
    for (const issue of conv.issues) {
      if (issue.field === "unit") {
        fields.unit = { status: "inconclusive", issue: issue.code };
      }
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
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
  // that field is inconclusive unless the verifier already failed it: a check
  // never improves a status. A check issue without a field (a total mismatch)
  // leaves the fields, which are still on the page.
  for (const issue of checkIssues) {
    const o = observations.find((x) => x.observationId === issue.observationId);
    if (!o) continue;
    const { verification } = o;
    if (issue.field) {
      const current = verification.fields[issue.field];
      if (!current || SEVERITY[current.status] <= SEVERITY.inconclusive) {
        verification.fields[issue.field] = {
          status: "inconclusive",
          issue: issue.code,
        };
      }
    }
    if (SEVERITY[verification.status] < SEVERITY.inconclusive)
      verification.status = "inconclusive";
  }
  // The kind depends on all the issues of an observation, so it is decided
  // last.
  const byId = new Map(observations.map((o) => [o.observationId, o]));
  const drafts = [
    ...verification.flatMap((v) => v.issues),
    ...conversion.flatMap((c) => c.issues),
    ...groupIssues,
    ...checkIssues,
  ];
  const issues = drafts.map((issue, i) => {
    const observation = byId.get(issue.observationId ?? "");
    return {
      ...issue,
      id: `i${i + 1}`,
      kind: issueKind(
        issue,
        observation,
        observation && fieldById(input.adapter.fields, observation.fieldId),
        drafts,
      ),
    };
  });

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

  // An empty result checked nothing, so it is never "verified"; whether the
  // document really holds nothing for the adapter is for more processing to
  // settle (`processingRequired` in `summarize`).
  const qualityStatus = observations.reduce<FieldStatus>(
    (worst, o) =>
      SEVERITY[o.verification.status] > SEVERITY[worst]
        ? o.verification.status
        : worst,
    observations.length === 0 ? "inconclusive" : "verified",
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
  processingRequired: boolean;
} {
  const counts = {
    candidates: result.observations.length,
    verified: 0,
    inconclusive: 0,
    failed: 0,
  };
  for (const o of result.observations) {
    const s = o.verification.status;
    if (s === "verified") counts.verified += 1;
    else if (s === "inconclusive") counts.inconclusive += 1;
    else counts.failed += 1;
  }
  return {
    counts,
    // A person is asked only for what a person has to judge.
    reviewRequired: result.issues.some((i) => i.kind === "human_judgment"),
    // An empty result and a never-searched field raise no issue, but more
    // processing (another search, a second reading) is due for them too.
    processingRequired:
      result.issues.some((i) => i.kind === "processing") ||
      counts.candidates === 0 ||
      result.coverage.fields.some((f) => f.state === "not_searched"),
  };
}
