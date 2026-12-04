import { describe, expect, it } from "@jest/globals";

import {
  conceptNoteResumeHref,
  formatRelativeTime,
  getConceptNoteBundleProgress,
  getConceptNoteReviewStatusPresentation,
  getConceptNoteStatusPresentation,
  getContextSourceStatusTranslationKey,
  getRunProgressPercent,
  getRunStatusPresentation,
  getWorkflowStepTranslationKey,
  hasPrioritizedHiapActions,
  shouldLoadConceptNoteReviewStatus,
} from "@/components/ConceptNoteDashboard/utils";
import type {
  ConceptNoteChapterValidation,
  ConceptNoteDraftState,
} from "@/util/types";
import { cases } from "./helpers/cases";

function reviewedDraft(
  validation: ConceptNoteChapterValidation | null,
  revisionNumber: number | null = 2,
): ConceptNoteDraftState {
  return {
    chapters: [
      {
        body_markdown: "Draft body",
        chapter_id: "chapter-1",
        gaps: [],
        open_gap_count: 0,
        caveat_count: 0,
        confirmed_body_markdown: null,
        confirmed_revision_number: null,
        position: 0,
        required: true,
        revision_number: revisionNumber,
        status: "ready",
        template_section_id: "summary",
        title: "Project summary",
        user_locked: false,
        validation,
      },
    ],
    completed_chapters: 1,
    current_chapter_id: null,
    error_code: null,
    run_id: "run-1",
    status: "complete",
    total_chapters: 1,
  };
}

function validation(
  overrides: Partial<ConceptNoteChapterValidation> = {},
): ConceptNoteChapterValidation {
  return {
    checks: [],
    findings: [],
    is_stale: false,
    status: "ready",
    validated_at: "2026-08-31T12:00:00Z",
    validated_revision_number: 2,
    ...overrides,
  };
}

describe("Concept Note dashboard presentation helpers", () => {
  it("maps lifecycle and review states to presentation", () =>
    cases([
      [
        "maps known and unknown lifecycle values",
        () => {
          expect(getRunStatusPresentation("active")).toEqual({
            tone: "warning",
            translationKey: "status-in-progress",
          });
          expect(getRunStatusPresentation("future-state")).toEqual({
            tone: "neutral",
            translationKey: "status-unknown",
          });
          expect(getWorkflowStepTranslationKey("interviewing")).toBe(
            "workflow-interviewing",
          );
          expect(getWorkflowStepTranslationKey("future-step")).toBe(
            "workflow-unknown",
          );
          expect(getContextSourceStatusTranslationKey("included")).toBe(
            "bundle-source-included",
          );
          expect(getContextSourceStatusTranslationKey("future-status")).toBe(
            "bundle-source-status-unknown",
          );
        },
      ],
      ...(
        [
          [null, 2, null],
          [validation({ is_stale: true }), 2, "status-review-stale"],
          [validation(), 3, "status-review-stale"],
          [validation({ status: "incomplete" }), 2, "status-needs-fixes"],
          [validation(), 2, "status-ready"],
        ] as const
      ).map(
        ([result, revision, translationKey], index) =>
          [
            `maps review state to ${JSON.stringify(result)} (row ${index})`,
            () => {
              const presentation = getConceptNoteReviewStatusPresentation(
                reviewedDraft(result, revision),
              );
              expect(presentation?.translationKey ?? null).toBe(translationKey);
            },
          ] as const,
      ),
      [
        "preserves terminal lifecycle states after a review",
        () => {
          expect(
            getConceptNoteStatusPresentation(
              "exported",
              reviewedDraft(validation()),
            ),
          ).toEqual({
            tone: "positive",
            translationKey: "status-exported",
          });
        },
      ],
    ]));

  it("formats run activity time and resume links", () =>
    cases({
      "formats run activity relative to a stable clock": () => {
        const now = Date.parse("2026-08-07T12:00:00Z");

        expect(formatRelativeTime("2026-08-07T10:00:00Z", "en", now)).toBe(
          "2 hours ago",
        );
        expect(formatRelativeTime("not-a-date", "en", now)).toBe("");
      },
      "uses the durable run ID in resume navigation": () => {
        expect(conceptNoteResumeHref("en", "city-1", "run-1")).toBe(
          "/en/cities/city-1/concept-notes/run-1",
        );
        expect(
          conceptNoteResumeHref("en", "city-1", "run-1", {
            chapterId: "chapter/1",
            findingKey: "missing information:budget",
          }),
        ).toBe(
          "/en/cities/city-1/concept-notes/run-1?chapterId=chapter%2F1&findingKey=missing+information%3Abudget",
        );
        expect(
          conceptNoteResumeHref("en", "city-1", "run-1", {
            chapterId: null,
            findingKey: "ignored-without-chapter",
          }),
        ).toBe("/en/cities/city-1/concept-notes/run-1");
      },
    }));

  it("decides which context and review data to load", () =>
    cases({
      "loads full drafts only for review-eligible run cards": () => {
        expect(
          shouldLoadConceptNoteReviewStatus("active", {
            draft_document: { status: "complete" },
          }),
        ).toBe(true);
        expect(
          shouldLoadConceptNoteReviewStatus("active", {
            draft_document: { status: "running" },
          }),
        ).toBe(false);
        expect(
          shouldLoadConceptNoteReviewStatus("exported", {
            draft_document: { status: "complete" },
          }),
        ).toBe(false);
        expect(shouldLoadConceptNoteReviewStatus("active", {})).toBe(false);
      },
      "normalizes persisted context-bundle progress defensively": () => {
        expect(
          getConceptNoteBundleProgress({
            unrelated: "preserved",
            context_bundle: {
              status: "ready",
              document_grounding: "uploaded_evidence",
              available_context: {
                city: true,
                project: false,
                ghgi: true,
                ccra: false,
                hiap: false,
                uploaded_documents: true,
              },
              missing_context: [12],
              included_upload_ids: ["upload-1", 42],
              source_counts: { ready: 2, queued: 1, failed: -1 },
              optional_sources: { ghgi: "included", hiap: "unavailable" },
              city_population: { population: "1000000", year: 2025 },
              source_provenance: {
                ghgi: {
                  inventory_id: "00000000-0000-4000-8000-000000000024",
                  inventory_year: 2024,
                },
                hiap: { inventory_id: "00000000-0000-4000-8000-000000000024" },
              },
              build_id: "build-2",
              context_changes: [
                { source: "ghgi", change: "added", inventory_year: 2024 },
                { source: "hiap", change: "removed" },
                { source: "unknown", change: "added" },
              ],
              retryable: false,
              warnings: ["One optional source was unavailable", 12],
            },
            selected_inventory_id: "00000000-0000-4000-8000-000000000024",
          }),
        ).toEqual({
          status: "ready",
          buildId: "build-2",
          documentGrounding: "uploaded_evidence",
          availableContext: {
            city: true,
            project: false,
            ghgi: true,
            ccra: false,
            hiap: false,
            uploadedDocuments: true,
          },
          missingContext: [],
          readySources: 2,
          includedUploadIds: ["upload-1"],
          queuedSources: 1,
          processingSources: 0,
          failedSources: 0,
          cityPopulation: { population: 1_000_000, year: 2025 },
          ghgiStatus: "included",
          hiapStatus: "unavailable",
          sourceProvenance: {
            ghgi: {
              inventoryId: "00000000-0000-4000-8000-000000000024",
              inventoryYear: 2024,
            },
          },
          contextChanges: [
            { source: "ghgi", change: "added", inventoryYear: 2024 },
            { source: "hiap", change: "removed", inventoryYear: null },
          ],
          selectedInventoryId: "00000000-0000-4000-8000-000000000024",
          retryable: false,
        });
        expect(
          getConceptNoteBundleProgress({
            context_bundle: {
              document_grounding: "future-mode",
              missing_context: "source_documents",
            },
          }),
        ).toMatchObject({
          status: null,
          documentGrounding: null,
          availableContext: {
            city: false,
            project: false,
            ghgi: false,
            ccra: false,
            hiap: false,
            uploadedDocuments: false,
          },
          missingContext: [],
          readySources: 0,
          cityPopulation: null,
        });

        expect(
          getConceptNoteBundleProgress({
            context_bundle: {
              context_mode: "grounded",
            },
          }),
        ).toMatchObject({
          documentGrounding: "uploaded_evidence",
          availableContext: {
            uploadedDocuments: true,
          },
        });
      },
      "reports HIAP context only when prioritized actions exist": () => {
        expect(hasPrioritizedHiapActions(null)).toBe(false);
        expect(
          hasPrioritizedHiapActions({ error: "module-access-denied-hiap" }),
        ).toBe(false);
        expect(
          hasPrioritizedHiapActions({
            mitigation: { rankedActions: [] },
            adaptation: { rankedActions: [] },
          }),
        ).toBe(false);
        expect(
          hasPrioritizedHiapActions({
            mitigation: { rankedActions: [{ id: "action-1" }] },
            adaptation: { rankedActions: [] },
          }),
        ).toBe(true);
      },
    }));

  it("derives run progress from the workflow step, then the sources", () => {
    const ready = { context_bundle: { status: "ready" } };
    expect(
      getRunProgressPercent("active", "assembling_context", {}, false),
    ).toBe(4);
    expect(
      getRunProgressPercent(
        "active",
        "assembling_context",
        { context_bundle: { status: "building" } },
        false,
      ),
    ).toBe(28);
    expect(getRunProgressPercent("active", "interviewing", ready, false)).toBe(
      30,
    );
    expect(getRunProgressPercent("active", "interviewing", ready, true)).toBe(
      45,
    );
    expect(
      getRunProgressPercent("active", "drafting_document", ready, true),
    ).toBe(60);
    expect(
      getRunProgressPercent("active", "editing_document", ready, true),
    ).toBe(80);
    expect(getRunProgressPercent("exported", "exported", {}, true)).toBe(100);
  });
});
