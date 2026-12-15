import { always } from "@antithesishq/bombadil";
export { noUncaughtExceptions } from "@antithesishq/bombadil/browser/defaults/properties";
import {
  actions,
  extract,
  getFingerprint,
} from "@antithesishq/bombadil/browser";

const state = extract(({ document, window }) => {
  const { prompt, sent } = window.bombadilScenario;
  const button = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === prompt && !element.disabled,
  );
  const rect = button?.getBoundingClientRect();
  const point = rect
    ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    : null;
  const hit = point && document.elementFromPoint(point.x, point.y);
  return {
    open: document.body?.textContent?.includes("Stationary Energy") ?? false,
    click:
      !sent && hit && button?.contains(hit)
        ? { Click: { fingerprint: getFingerprint(button), point } }
        : null,
  };
});

export const keepsStationaryEnergyOpen = always(() => state.current.open);
export const askAboutSources = actions(() =>
  state.current.click ? [state.current.click] : ["Wait"],
);
