/** @jest-environment jsdom */
import { describe, expect, it, jest } from "@jest/globals";
import React, { act } from "react";
import ImportReviewRows from "@/components/steps/GHGI/import/import-review-rows";
import type { ImportRowReview } from "@/util/types";
import { setupDomShims, setupTestRoot } from "./helpers/concept-note-ui";

setupDomShims();
const view = setupTestRoot();

describe("scope review interaction", () => {
  const baseRow: ImportRowReview = {
    rowIndex: 0,
    issue: "reference-conflict",
    value: 6300,
    notationKey: null,
    suggestedRefNo: "III.4.3",
    chosenRefNo: "III.4.3",
    sector: null,
    decisionToken: "token-a",
    subsector: null,
    category: null,
    scope: "Scope 3",
    expectedScope: 1,
    quote: null,
    quoteFound: null,
    page: null,
    source: null,
    decision: null,
    referenceOptions: ["III.4.1", "III.4.2", "III.4.3"],
  };

  async function mountReview(
    row: ImportRowReview,
    fileId: string,
    decide: React.ComponentProps<typeof ImportReviewRows>["onDecide"],
  ) {
    await view.render(
      <ImportReviewRows
        t={((key: string) => key) as never}
        lng="en"
        fileId={fileId}
        rows={[row]}
        onDecide={decide}
      />,
    );
    return view.container;
  }

  it("submits the original row identity and the user's selected scope", async () => {
    const decide = jest.fn();
    const container = await mountReview(baseRow, "file-a", decide);
    const select = container.querySelector(
      '[aria-label="import-review-change-scope"]',
    ) as HTMLSelectElement;
    expect(select).not.toBeNull();
    await act(async () => {
      select.value = "1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(decide).toHaveBeenCalledWith(0, {
      decisionFileId: "file-a",
      decisionToken: "token-a",
      decisionRef: "III.4.3",
      decisionScope: "Scope 3",
      decisionValue: 6300,
      reviewDecision: "correct-scope",
      scope: "1",
    });
  });

  it("submits the original row identity and the user's selected reference", async () => {
    const decide = jest.fn();
    const container = await mountReview(
      { ...baseRow, rowIndex: 2, decisionToken: "token-b" },
      "file-b",
      decide,
    );
    const select = container.querySelector(
      '[aria-label="import-review-reclassify"]',
    ) as HTMLSelectElement;
    expect(select).not.toBeNull();
    await act(async () => {
      select.value = "III.4.1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(decide).toHaveBeenCalledWith(2, {
      decisionFileId: "file-b",
      decisionToken: "token-b",
      decisionRef: "III.4.3",
      decisionScope: "Scope 3",
      decisionValue: 6300,
      reviewDecision: "reclassify",
      gpcRefNo: "III.4.1",
    });
  });
});
