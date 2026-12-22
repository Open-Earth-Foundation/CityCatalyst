import { always } from "@antithesishq/bombadil";
export { noUncaughtExceptions } from "@antithesishq/bombadil/browser/defaults/properties";
import {
  actions,
  extract,
  getFingerprint,
} from "@antithesishq/bombadil/browser";

const state = extract(({ document, window }) => {
  const { prompt, approved = false } = window.bombadilScenario;
  const input = document.querySelector(
    '[data-testid="concept-note-chat-input"]',
  );
  const transcript =
    document.querySelector('[data-testid="concept-note-chat-scroll"]')
      ?.textContent ?? "";
  const dialog = document.querySelector('[data-testid="structure-proposal"]');
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const previewOpen = visible(dialog);
  const sent = transcript.includes(prompt);
  const button = (label) =>
    [...document.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === label && !el.disabled,
    );
  let target;
  if (previewOpen) {
    if (approved) target = button("Confirm structure changes");
  } else if (sent) {
    if (!approved) target = button("Review chapter changes");
  } else if (input?.value === prompt) {
    target = document.querySelector(
      '[data-testid="concept-note-chat-send"]:not(:disabled)',
    );
  } else if (input && !input.disabled && input !== document.activeElement) {
    target = input;
  }
  const r = visible(target) ? target.getBoundingClientRect() : null;
  const point = r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  const hit = point && document.elementFromPoint(point.x, point.y);
  return {
    prompt,
    previewOpen,
    comparesVersions:
      previewOpen &&
      dialog.textContent.includes("Before") &&
      dialog.textContent.includes("After"),
    canType:
      input === document.activeElement && !input?.value && !sent && !approved,
    click:
      hit && target?.contains(hit)
        ? { Click: { fingerprint: getFingerprint(target), point } }
        : null,
    error: visible(
      document.querySelector('[data-testid="concept-note-chat-error"]'),
    ),
  };
});

export const noClimaError = always(() => !state.current.error);
export const proposalShowsBeforeAndAfter = always(
  () => !state.current.previewOpen || state.current.comparesVersions,
);
export const interactWithClima = actions(() => {
  const { canType, click, prompt } = state.current;
  if (canType) {
    return [
      {
        TypeText: {
          text: { Regexp: prompt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") },
        },
      },
    ];
  }
  return click ? [click] : ["Wait"];
});
