import { always } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  getFingerprint,
} from "@antithesishq/bombadil/browser";
export {
  noConsoleErrors,
  noUncaughtExceptions,
} from "@antithesishq/bombadil/browser/defaults/properties";

const controls = extract(({ document }) => {
  const tabs = '[data-testid="concept-note-workspace"] [role="tab"]';
  const review = [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "View template",
  );
  return [
    ...document.querySelectorAll(tabs),
    ...(review ? [review] : []),
  ].flatMap((button) => {
    if (button.matches(':disabled,[aria-selected="true"]')) return [];
    const r = button.getBoundingClientRect();
    const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const hit = document.elementFromPoint(point.x, point.y);
    return hit && button.contains(hit)
      ? [{ Click: { fingerprint: getFingerprint(button), point } }]
      : [];
  });
});

const workspace = extract(({ document }) =>
  Boolean(document.querySelector('[data-testid="concept-note-workspace"]')),
);

export const workspaceStaysOpen = always(() => workspace.current);
export const exploreTemplate = actions(() => [...controls.current, "Wait"]);
