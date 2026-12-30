// Composes the checked result from the candidates, their verification and the
// unit conversion. Pure functions: no I/O, and nothing here logs PDF content.
import { acceptanceOf } from "./acceptance";
import {
  acceptsNotation,
  type AdapterField,
  type ClaimOutcome,
  ExtractionStageError,
  type CandidateOutput,
  type CheckedObservation,
  type CheckedResult,
  type ExtractionAdapter,
  fieldById,
  type FieldOutcome,
  type FieldStatus,
  type IssueDraft,
  type IssueKind,
  type RunStatus,
  type SourceArtifact,
  type SourceRef,
  toSourceRef,
} from "./contracts";
import { fieldCoverage } from "./coverage";
import {
  applyMultiplier,
  convert,
  NORMALIZE_RULE_VERSION,
  plainUnit,
  readNumber,
} from "./normalize";
import type { PageTextResult } from "./page-text";
import { assignSourceArtifacts, originalDocumentOutcome } from "./provenance";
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

// Observation statuses are the worst of their claims' checks against the
// artifact, which are never `not_checked`; a claim whose check does not apply
// never makes one worse.
const SEVERITY: Record<FieldStatus, number> = {
  not_applicable: -1,
  verified: 0,
  not_checked: 1,
  inconclusive: 1,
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
): ConversionRecord[] {
  return parsed.output.observations.map((obs, index) => {
    const observationId = parsed.observationIds[index];
    const record: ConversionRecord = {
      observationId,
      parsed: null,
      normalized: null,
      issues: [],
    };
    const unsupportedUnit = () =>
      record.issues.push({
        id: "",
        code: "unsupported_unit",
        observationId,
        field: "unit",
      });

    const { valueKind, conversion } = fieldById(adapter.fields, obs.fieldId);
    // Text and notations are no amounts: nothing to parse or convert.
    if (valueKind === "text" || obs.valueKind === "notation") return record;
    const printedUnit = obs.printed.unit ?? null;
    const outcomes = verification[index].fields;
    const valueVerified = outcomes.value?.status === "verified";

    if (conversion) {
      // Verification skips a null unit without an outcome; a converted amount
      // with no unit is not an amount anyone can use.
      if (printedUnit === null && valueVerified) {
        unsupportedUnit();
        return record;
      }
      if (!valueVerified || outcomes.unit?.status !== "verified") return record;
    } else if (!valueVerified) {
      // Without a conversion the unit is kept as printed, so only the value
      // has to be verified to parse it. The unit claim has its own outcome.
      return record;
    }

    // Which unit the printed one is, the model reads; a reading the field does
    // not list ("other", another field's unit) converts nothing and asks a
    // person (see `issueKind`).
    const unitReading = obs.interpretation.unit ?? null;
    let unit = plainUnit(printedUnit);
    if (conversion)
      unit =
        unitReading !== null && conversion.rules.has(unitReading)
          ? unitReading
          : null;
    if (conversion && unit === null) {
      unsupportedUnit();
      return record;
    }
    const { multiplier, number, sign } = obs.interpretation;
    // A verified value has a reading with its digits, and a multiplier exactly
    // when its citation prints the scale (see `checkInterpretation`): "5
    // millones" is 5000000.
    const read = readNumber(number, obs.printed.value);
    if (read === null) return record;
    // The reading has no sign, printed with a minus sign or in brackets.
    const signed = sign === "negative" ? read.neg() : read;
    const amount =
      multiplier == null ? signed : applyMultiplier(signed, multiplier);
    // `unit !== null` narrows the type; the check above already returned.
    if (conversion && unit !== null)
      record.normalized = convert(amount, unit, conversion);
    record.parsed = { value: amount.toFixed(), unit };
    return record;
  });
}

/**
 * Checks that the adapter can rebuild each structured value from its parts
 * (see `AdapterField.group`). Which parts belong together is the model's
 * reading and is not checked. Each issue names one observation whose value
 * is inconclusive; `detail.check` says why:
 * - "group_index": a grouped field without a usable index, or a field outside
 *   a group with one (`fieldGroup`, `group`).
 * - "duplicate_part": several values of one field for the same item
 *   (`fieldId`, `group`).
 */
function checkGroups(
  candidates: CandidateOutput["observations"],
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
  // Observation positions by field and index.
  const parts = new Map<string, number[]>();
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
    const part = JSON.stringify([c.fieldId, c.group]);
    parts.set(part, [...(parts.get(part) ?? []), index]);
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
  return [...indexIssues, ...duplicateIssues];
}

/**
 * Checks that each `componentOf` is the position of another observation. An
 * index that is negative, at or past the end, or the observation's own position
 * says nothing about which total the value belongs to, and an adapter check
 * that follows it skips its arithmetic without a word. Each issue names the
 * observation and no claim: its value and context are still on the page.
 * `detail.check` is "out_of_range" or "own_position". Two observations that
 * point at each other are not looked for.
 */
function checkComponents(
  candidates: CandidateOutput["observations"],
  observationIds: string[],
): IssueDraft[] {
  return candidates.flatMap(({ componentOf }, index) => {
    if (componentOf === null) return [];
    const inRange = componentOf >= 0 && componentOf < candidates.length;
    if (inRange && componentOf !== index) return [];
    return [
      {
        id: "",
        code: "invalid_component" as const,
        observationId: observationIds[index],
        detail: {
          check: inRange ? "own_position" : "out_of_range",
          componentOf,
        },
      },
    ];
  });
}

/**
 * Who resolves an issue, from the observation it names.
 * 1. `human_judgment` for a printed unit the model reads as one the field does
 *    not list (`unsupported_unit`), whatever the observation's acceptance: the
 *    amount and its unit are on the page, but the field has no rule that
 *    converts it, so a person decides what to do with the amount. The model
 *    may have misread a unit the field does list; a second reading does not
 *    check that yet.
 * 2. `excluded` for every other issue of an observation whose `acceptance` is
 *    `rejected`: the model read the value clearly, the field has no use for
 *    it, and code has no reason to doubt the reading. Nobody looks again.
 * 3. `processing` for everything else, including a missing unit, an uncertain
 *    reading and every issue of an observation that ended `failed` or cites
 *    evidence without its source artifact (`source_artifact_unavailable`):
 *    such an observation is never rejected (see `acceptanceOf`), since the
 *    first reading may have been wrong about a value the document holds, or
 *    loading the text again may settle it, so a second reading looks.
 */
export function issueKind(
  issue: IssueDraft,
  observation: CheckedObservation | undefined,
): IssueKind {
  if (issue.code === "unsupported_unit" && observation?.printed.unit != null)
    return "human_judgment";
  return observation?.acceptance === "rejected" ? "excluded" : "processing";
}

export function buildCheckedResult(input: {
  runId: string;
  source: SourceRef;
  adapter: ExtractionAdapter;
  parsed: ParsedStage;
  verification: ObservationVerification[];
  conversion: ConversionRecord[];
  pageText: PageTextResult;
  /** The artifacts the method gave the model, as `verifyObservations` had them. */
  sourceArtifacts: SourceArtifact[];
  lineage: CheckedResult["lineage"];
}): CheckedResult {
  const { parsed, verification, conversion } = input;
  const { observations: candidates, evidence } = parsed.output;

  // Each artifact once, the first of an ID kept.
  const sourceArtifacts = input.sourceArtifacts.filter(
    (a, index, all) => all.findIndex((other) => other.id === a.id) === index,
  );
  const located = assignSourceArtifacts(evidence, sourceArtifacts);
  // The artifact a claim's citation was read from. A duplicated evidence ID
  // cites no single record (see `verifyObservations`), so it has none.
  const artifactOf = new Map<string, SourceArtifact | null>();
  for (const e of located) {
    const artifact = sourceArtifacts.find((a) => a.id === e.sourceArtifact);
    artifactOf.set(e.id, artifactOf.has(e.id) ? null : (artifact ?? null));
  }
  /** A claim's check against its artifact, and so against the document. */
  const claimOutcome = (
    claimEvidence: CheckedObservation["claimEvidence"],
    claim: string,
    check: FieldOutcome,
  ): ClaimOutcome => ({
    sourceArtifact: check,
    originalDocument: originalDocumentOutcome(
      check,
      artifactOf.get(claimEvidence[claim] ?? "") ?? null,
    ),
  });

  const groupIssues = checkGroups(
    candidates,
    input.adapter.fields,
    parsed.observationIds,
  );
  /** Whether the field accepts the observation, given `issues` of the result. */
  const acceptanceFor = (
    o: Omit<CheckedObservation, "acceptance">,
    issues: readonly IssueDraft[],
  ) =>
    acceptanceOf({
      status: o.verification.status,
      interpretation: o.interpretation,
      field: fieldById(input.adapter.fields, o.fieldId),
      valueKind: o.notation === null ? "value" : "notation",
      attributes: input.adapter.attributes,
      printed: o.printed,
      issues: issues.filter((i) => i.observationId === o.observationId),
    });
  const observations: CheckedObservation[] = candidates.map((c, index) => {
    const v = verification[index];
    const conv = conversion[index];
    const observationId = parsed.observationIds[index];
    const fields = { ...v.fields };
    let status = v.status;
    // A value the adapter cannot place is inconclusive, like a claim
    // the page cannot prove; a value that already failed stays failed.
    if (groupIssues.some((issue) => issue.observationId === observationId)) {
      if (fields.value?.status === "verified")
        fields.value = {
          status: "inconclusive",
          issue: "visual_review_required",
        };
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
    }
    // A conversion issue is about the unit, and never leaves the observation
    // verified.
    for (const issue of conv.issues) {
      fields.unit = { status: "inconclusive", issue: issue.code };
      if (SEVERITY[status] < SEVERITY.inconclusive) status = "inconclusive";
    }
    const observation: Omit<CheckedObservation, "acceptance"> = {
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
        fields: Object.fromEntries(
          Object.entries(fields).flatMap(([claim, check]) =>
            check ? [[claim, claimOutcome(c.claimEvidence, claim, check)]] : [],
          ),
        ),
        ruleVersion: `${VERIFY_RULE_VERSION}+${NORMALIZE_RULE_VERSION}`,
      },
    };
    // The adapter's checks see the acceptance the verifier's issues give;
    // it is decided again below, with their issues.
    return {
      ...observation,
      acceptance: acceptanceFor(observation, [
        ...v.issues,
        ...conv.issues,
        ...groupIssues,
      ]),
    };
  });

  const checkIssues = [
    ...checkComponents(candidates, parsed.observationIds),
    ...input.adapter.checks.flatMap((check) => check(observations)),
  ];
  // A check issue never leaves its observation verified. When it names a field,
  // that field is inconclusive unless the verifier already failed it: a check
  // never improves a status. A check issue without a field (a total mismatch, a
  // broken `componentOf`) leaves the fields, which are still on the page.
  for (const issue of checkIssues) {
    const o = observations.find((x) => x.observationId === issue.observationId);
    if (!o) continue;
    const { verification } = o;
    if (issue.field) {
      const current = verification.fields[issue.field]?.sourceArtifact;
      if (!current || SEVERITY[current.status] <= SEVERITY.inconclusive) {
        verification.fields[issue.field] = claimOutcome(
          o.claimEvidence,
          issue.field,
          { status: "inconclusive", issue: issue.code },
        );
      }
    }
    if (SEVERITY[verification.status] < SEVERITY.inconclusive)
      verification.status = "inconclusive";
  }
  // Acceptance and the kind depend on all the issues of an observation and its
  // final status, so they are decided last.
  const byId = new Map(observations.map((o) => [o.observationId, o]));
  const drafts = [
    ...verification.flatMap((v) => v.issues),
    ...conversion.flatMap((c) => c.issues),
    ...groupIssues,
    ...checkIssues,
  ];
  for (const o of observations) o.acceptance = acceptanceFor(o, drafts);
  const issues = drafts.map((issue, i) => ({
    ...issue,
    id: `i${i + 1}`,
    kind: issueKind(issue, byId.get(issue.observationId ?? "")),
  }));

  const verifiedPages = new Set<number>();
  const evidenceById = new Map(evidence.map((e) => [e.id, e]));
  for (const o of observations) {
    const evidenceId = o.claimEvidence.value;
    if (
      o.verification.fields.value?.sourceArtifact.status === "verified" &&
      evidenceId
    ) {
      const e = evidenceById.get(evidenceId);
      if (e) verifiedPages.add(e.page);
    }
  }

  const documentPages = input.pageText.documentPages;
  const reviewed = parsed.output.pagesReviewed;

  // An empty result checked nothing, so it is never "verified"; the coverage
  // of its fields says whether anything is left to search.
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
    sourceArtifacts,
    evidence: located.map((e) => ({
      ...e,
      documentId: input.source.documentId,
      version: input.source.version,
    })),
    coverage: {
      requestedScope: "full_document",
      documentPages,
      modelReportedReviewed: new Set(reviewed.flatMap((r) => r.pages)).size,
      pagesWithVerifiedEvidence: verifiedPages.size,
      // What the model reports it searched, whatever it found there.
      fields: input.adapter.fields.map((f) => {
        const entries = reviewed.filter((r) => r.fieldId === f.id);
        return fieldCoverage({
          fieldId: f.id,
          // Several entries for one field add up; no entry is no report.
          report: entries.length > 0 ? entries.flatMap((r) => r.pages) : null,
          documentPages,
        });
      }),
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
    // More processing (another search, a second reading) is due for a
    // `processing` issue and for a field not searched in full, which raises
    // no issue. An empty result needs none when every field was searched in
    // full: its coverage explains it.
    processingRequired:
      result.issues.some((i) => i.kind === "processing") ||
      result.coverage.fields.some((f) => f.coverage !== "complete"),
  };
}
