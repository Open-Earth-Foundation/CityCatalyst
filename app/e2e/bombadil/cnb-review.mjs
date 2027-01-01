import { always } from "@antithesishq/bombadil";
export { noUncaughtExceptions } from "@antithesishq/bombadil/browser/defaults/properties";
import {
  actions,
  extract,
  getFingerprint,
} from "@antithesishq/bombadil/browser";

const state = extract(({ document, window }) => {
  const dialog = document.querySelector('[role="dialog"]');
  const text = dialog?.textContent ?? "";
  const buttons = [...(dialog?.querySelectorAll("button") ?? [])];
  const pdf = buttons.find(
    (button) => button.textContent?.trim() === "Export PDF",
  );
  const acknowledgement = [
    ...(dialog?.querySelectorAll('input[type="checkbox"]') ?? []),
  ].find((input) =>
    input.closest("label")?.textContent?.includes("incomplete chapter reviews"),
  );
  const incomplete = text.includes("could not be checked");
  const allowed =
    /^(Review & export|Review document|Continue to conflicts & logic|Continue to decision|Export anyway|Continue to export|Retry (?:\d+ failed chapters|failed chapter))$/;
  const candidates = dialog
    ? buttons
    : [...document.querySelectorAll("button")];
  const targets = candidates.flatMap((button) => {
    const label = button.textContent?.trim() ?? "";
    if (!allowed.test(label) || button.disabled) return [];
    // Inspect the incomplete review and its export controls before retrying.
    if (
      label.startsWith("Retry") &&
      (!pdf || !window.bombadilScenario.allowRetry)
    )
      return [];
    const r = button.getBoundingClientRect();
    const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const hit = document.elementFromPoint(point.x, point.y);
    return hit && button.contains(hit)
      ? [{ Click: { fingerprint: getFingerprint(button), point } }]
      : [];
  });
  return {
    targets,
    incomplete,
    claimsCleanReview:
      text.includes("No missing required information was found.") ||
      text.includes("No internal or cross-chapter conflicts were found."),
    pdfPresent: Boolean(pdf),
    pdfEnabled: Boolean(pdf && !pdf.disabled),
    needsAcknowledgement: Boolean(acknowledgement),
    acknowledged: acknowledgement?.checked === true,
  };
});

export const incompleteReviewDoesNotClaimCleanResults = always(
  () => !state.current.incomplete || !state.current.claimsCleanReview,
);
export const incompleteReviewRequiresAcknowledgementForPdf = always(() => {
  const current = state.current;
  return (
    !current.incomplete ||
    !current.pdfPresent ||
    (current.needsAcknowledgement &&
      (current.acknowledged || !current.pdfEnabled))
  );
});

export const exploreReview = actions(() =>
  state.current.targets.length ? state.current.targets : ["Wait"],
);
