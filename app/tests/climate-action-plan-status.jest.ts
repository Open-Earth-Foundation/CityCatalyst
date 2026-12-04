import { describe, expect, it } from "@jest/globals";
import { getClimateActionPlanState } from "@/components/ConceptNoteDashboard/climate-action-plan-status";
import { getConceptNoteBundleProgress } from "@/components/ConceptNoteDashboard/utils";
import type { ConceptNoteUploadResponse } from "@/util/types";
import { cases } from "./helpers/cases";

const plan: ConceptNoteUploadResponse = {
  uploadId: "plan-1",
  sourceRole: "climate_action_plan",
  status: "ready",
};

function bundle(status: string, included: string[] = []) {
  return getConceptNoteBundleProgress({
    context_bundle: {
      status,
      document_grounding: "uploaded_evidence",
      source_counts: { ready: 1 },
      included_upload_ids: included,
    },
  });
}

describe("Climate Action Plan document state", () => {
  it("derives the plan state from the upload status and bundle membership", () =>
    cases([
      [
        "keeps ordinary new-note reference uploads distinct from a plan",
        () => {
          expect(
            getClimateActionPlanState(
              [{ ...plan, sourceRole: "reference" }],
              bundle("ready", [plan.uploadId]),
            ),
          ).toBeNull();
        },
      ],
      [
        "does not confuse another included PDF or a ready OCR count with this plan",
        () => {
          expect(
            getClimateActionPlanState([plan], bundle("ready", ["other-pdf"])),
          ).toBe("processing");
          expect(getClimateActionPlanState([plan], bundle("ready"))).toBe(
            "processing",
          );
        },
      ],
      [
        "reports inclusion only when the completed bundle holds the plan identity",
        () => {
          expect(
            getClimateActionPlanState(
              [plan],
              bundle("building", ["other-pdf"]),
            ),
          ).toBe("processing");
          expect(
            getClimateActionPlanState([plan], bundle("ready", [plan.uploadId])),
          ).toBe("included");
        },
      ],
      ...["building", "failed", "stale"].map(
        (status) =>
          [
            `keeps an included plan included while the bundle is ${status} for another source`,
            () => {
              expect(
                getClimateActionPlanState(
                  [plan],
                  bundle(status, [plan.uploadId]),
                ),
              ).toBe("included");
            },
          ] as const,
      ),
      ...(["queued", "processing"] as const).map(
        (status) =>
          [
            `reports ${status} uploads as processing`,
            () => {
              expect(
                getClimateActionPlanState(
                  [{ ...plan, status }],
                  bundle("ready", [plan.uploadId]),
                ),
              ).toBe("processing");
            },
          ] as const,
      ),
      [
        "reports processing failures and supports the retry transition",
        () => {
          expect(
            getClimateActionPlanState(
              [{ ...plan, status: "failed" }],
              bundle("ready"),
            ),
          ).toBe("failed");
          expect(getClimateActionPlanState([plan], bundle("failed"))).toBe(
            "failed",
          );
          expect(
            getClimateActionPlanState(
              [{ ...plan, status: "queued" }],
              bundle("failed"),
            ),
          ).toBe("processing");
        },
      ],
    ]));
});

describe("plan replacement recovery", () => {
  const failed: ConceptNoteUploadResponse = {
    ...plan,
    uploadId: "bad-plan",
    status: "failed",
    canRetry: false,
  };
  it("derives the state of a replaced plan from the replacement's membership", () =>
    cases({
      "keeps a successful replacement included while exposing the failed attachment":
        () => {
          expect(
            getClimateActionPlanState(
              [failed, plan],
              bundle("ready", [plan.uploadId]),
            ),
          ).toBe("included-with-failures");
        },
      "waits for the replacement's actual membership, including during retry":
        () => {
          expect(
            getClimateActionPlanState(
              [failed, plan],
              bundle("ready", ["other-plan"]),
            ),
          ).toBe("processing");
          expect(
            getClimateActionPlanState(
              [failed, { ...plan, status: "queued" }],
              bundle("failed"),
            ),
          ).toBe("processing");
          expect(
            getClimateActionPlanState([failed, plan], bundle("failed")),
          ).toBe("failed");
        },
    }));
});
