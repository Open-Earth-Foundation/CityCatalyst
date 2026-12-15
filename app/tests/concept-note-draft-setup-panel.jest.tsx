/** @jest-environment jsdom */

import { expect, it, jest } from "@jest/globals";
import { appTheme } from "@/lib/theme/recipes/app-theme";
import type { ConceptNoteContextPresentation } from "@/components/ConceptNoteWorkspace/context-status";
import { LuDatabase } from "react-icons/lu";
import { cases } from "./helpers/cases";
import {
  bundleProgress,
  setupDomShims,
  setupTestRoot,
} from "./helpers/concept-note-ui";

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { DraftSetupPanel } =
  await import("@/components/ConceptNoteWorkspace/draft-setup-panel");

const bundle = bundleProgress({ status: "building", processingSources: 1 });

function status(
  state: ConceptNoteContextPresentation["state"],
  busy: boolean,
): ConceptNoteContextPresentation {
  return {
    state,
    busy,
    blocked: busy,
    actionIcon: LuDatabase,
    actionLabel: "review-context",
    color: "content.link",
    description: "description",
    icon: LuDatabase,
    surface: "base.light",
    title: "title",
  } as ConceptNoteContextPresentation;
}

setupDomShims();
const view = setupTestRoot(appTheme);

async function render(
  contextStatus: ConceptNoteContextPresentation,
  canStartDrafting: boolean,
) {
  await view.render(
    <DraftSetupPanel
      applicationContext={null}
      applicationContextFailed={false}
      applicationContextLoading={false}
      bundle={bundle}
      contextStatus={contextStatus}
      canStartDrafting={canStartDrafting}
      draft={null}
      draftError={null}
      isDraftRunning={false}
      isRetrying={false}
      isStartingDraft={false}
      lng="en"
      onOpenContext={() => {}}
      onOpenFundingSetup={() => {}}
      onRetry={() => {}}
      onStartDrafting={() => {}}
    />,
  );
}

it(
  "explains why Start drafting is disabled",
  () =>
    cases(
      {
        "keeps Start drafting visible but disabled with a reason while sources process":
          async () => {
            await render(status("processing", true), true);
            const button = view.container.querySelector<HTMLButtonElement>(
              '[data-testid="concept-note-start-drafting"]',
            );
            expect(button).not.toBeNull();
            expect(button?.disabled).toBe(true);
            expect(button?.getAttribute("aria-describedby")).toBe(
              "drafting-blocked-reason",
            );
            expect(
              view.container.querySelector(
                '[data-testid="concept-note-start-drafting-reason"]',
              )?.textContent,
            ).toBe("drafting-blocked-context");
          },
        "points at the funding setup reason when context is ready but funding is missing":
          async () => {
            await render(status("none", false), false);
            const button = view.container.querySelector<HTMLButtonElement>(
              '[data-testid="concept-note-start-drafting"]',
            );
            expect(button?.disabled).toBe(true);
            expect(button?.getAttribute("aria-describedby")).toBe(
              "drafting-setup-reason",
            );
            expect(
              view.container.querySelector("#drafting-setup-reason"),
            ).not.toBeNull();
            expect(
              view.container.querySelector(
                '[data-testid="concept-note-start-drafting-reason"]',
              ),
            ).toBeNull();
          },
      },
      { reset: view.reset },
    ),
  30_000,
);
