import { expect, it } from "@jest/globals";
import {
  buildInventorySaveReviewDecisionPayload,
  buildInitialDecisionState,
  canPersistDraftReview,
  canSaveDraft,
  canSaveToInventory,
  hasDraftReviewChanges,
  hasInventorySaveReviewChanges,
} from "@/components/StationaryEnergyDraft/flow";
import {
  draftFixture,
  leaveDraftDecision,
  reviewedDraftFixture,
} from "./fixtures/stationary-energy-draft";

const readyAndConflict = () => new Set(["proposal-ready", "proposal-conflict"]);

describe("stationary energy draft save", () => {
  it("allows partial inventory save before every source-backed row is resolved", async () => {
    const draft = draftFixture();
    const decisionState = buildInitialDecisionState(draft);

    expect(
      canSaveToInventory({
        draftState: draft,
        resolvedProposalIds: new Set(["proposal-ready"]),
        decisionState,
      }),
    ).toBe(true);

    expect(
      buildInventorySaveReviewDecisionPayload({
        draftState: draft,
        decisionState,
        resolvedProposalIds: new Set(["proposal-ready"]),
      }),
    ).toEqual([
      {
        proposal_id: "proposal-ready",
        action: "accept",
      },
      {
        proposal_id: "proposal-conflict",
        action: "leave_draft",
      },
      {
        proposal_id: "proposal-gap",
        action: "leave_draft",
      },
    ]);
  });

  it("allows inventory save when a staged notation key is the only committable decision", async () => {
    const draft = draftFixture();
    draft.staged_review_selections = [
      {
        selection_id: "selection-notation",
        draft_run_id: "draft-1",
        proposal_id: "proposal-gap",
        user_id: "user-1",
        action: "set_notation_key",
        notation_key: "NO",
        unavailable_reason: "no-occurrance",
        unavailable_explanation: "No activity occurs in scope.",
        status: "active",
      },
    ];
    const decisionState = buildInitialDecisionState(draft);

    expect(
      canSaveToInventory({
        draftState: draft,
        resolvedProposalIds: new Set(["proposal-gap"]),
        decisionState,
      }),
    ).toBe(true);

    expect(
      buildInventorySaveReviewDecisionPayload({
        draftState: draft,
        decisionState,
        resolvedProposalIds: new Set(["proposal-gap"]),
      }).find((decision) => decision.proposal_id === "proposal-gap"),
    ).toEqual({
      proposal_id: "proposal-gap",
      action: "set_notation_key",
      notation_key: "NO",
      unavailable_reason: "no-occurrance",
      unavailable_explanation: "No activity occurs in scope.",
    });
  });

  it("preserves persisted review decisions for unresolved rows during partial inventory save", async () => {
    const draft = reviewedDraftFixture();

    const decisionState = buildInitialDecisionState(draft);

    expect(
      hasInventorySaveReviewChanges({
        draftState: draft,
        decisionState,
        resolvedProposalIds: new Set(["proposal-ready"]),
      }),
    ).toBe(false);

    expect(
      buildInventorySaveReviewDecisionPayload({
        draftState: draft,
        decisionState,
        resolvedProposalIds: new Set(["proposal-ready"]),
      }).find((decision) => decision.proposal_id === "proposal-conflict"),
    ).toEqual({
      proposal_id: "proposal-conflict",
      action: "accept",
    });
  });

  it("uses the current staged decisions for inventory save even after a draft was reviewed", async () => {
    const draft = reviewedDraftFixture();

    const decisionState = buildInitialDecisionState(draft);
    decisionState["proposal-ready"] = leaveDraftDecision();
    decisionState["proposal-conflict"] = leaveDraftDecision();

    expect(
      canSaveDraft({
        draftState: draft,
        resolvedProposalIds: readyAndConflict(),
        decisionState,
      }),
    ).toBe(false);
  });

  it("allows save when a manual override is the only committable decision", async () => {
    const draft = draftFixture();
    const decisionState = buildInitialDecisionState(draft);
    decisionState["proposal-ready"] = leaveDraftDecision();
    decisionState["proposal-conflict"] = leaveDraftDecision();
    decisionState["proposal-gap"] = {
      action: "override_manual",
      selectedSourceId: "",
      manualValue: "12.5",
      manualUnit: "tCO2e",
      note: "Manual reviewer correction",
    };

    expect(
      canSaveDraft({
        draftState: draft,
        resolvedProposalIds: readyAndConflict(),
        decisionState,
      }),
    ).toBe(true);
  });

  it("allows saving a reviewed draft after the user changes a persisted choice", async () => {
    const draft = reviewedDraftFixture();

    const decisionState = buildInitialDecisionState(draft);
    decisionState["proposal-conflict"] = {
      action: "override_source",
      selectedSourceId: "candidate-2",
      manualValue: "",
      manualUnit: "",
      note: "Use the alternative dataset",
    };

    expect(
      hasDraftReviewChanges({
        draftState: draft,
        decisionState,
      }),
    ).toBe(true);
    expect(
      canPersistDraftReview({
        draftState: draft,
        resolvedProposalIds: readyAndConflict(),
        decisionState,
      }),
    ).toBe(true);
    expect(
      canSaveDraft({
        draftState: draft,
        resolvedProposalIds: readyAndConflict(),
        decisionState,
      }),
    ).toBe(true);
  });

  it("hides draft save when the persisted review already matches the staged choices", async () => {
    const draft = reviewedDraftFixture();

    const decisionState = buildInitialDecisionState(draft);

    expect(
      hasDraftReviewChanges({
        draftState: draft,
        decisionState,
      }),
    ).toBe(false);
    expect(
      canPersistDraftReview({
        draftState: draft,
        resolvedProposalIds: readyAndConflict(),
        decisionState,
      }),
    ).toBe(false);
  });
});
