/** @jest-environment jsdom */

import { describe, expect, it, jest } from "@jest/globals";
import { appTheme } from "@/lib/theme/recipes/app-theme";
import { cases } from "./helpers/cases";
import { setupDomShims, setupTestRoot } from "./helpers/concept-note-ui";

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { prepareVisualDocument, ChatVisualFrame } =
  await import("@/components/ConceptNoteWorkspace/chat-visual-frame");
const hasVisualContent = (html: string) =>
  prepareVisualDocument(html).hasContent;

// Same cases as climate-advisor/service/tests/cnb/test_concept_note_visual_empty.py
// where the sanitizer, not only the backend, makes them blank.
const BLANK = [
  "<!doctype html><html><body><script>document.body.innerHTML='<h1>42</h1>'</script></body></html>",
  '<div id="chart" style="height:300px"></div><script src="https://cdn.test/chart.js"></script>',
  "<html><head><title>Emissions</title><style>body{color:red}</style></head><body>\n &nbsp; <!-- 42 --></body></html>",
  '<iframe srcdoc="<p>42</p>"></iframe>',
  "<template><p>42</p></template>",
  '<img src="https://cdn.test/chart.png" alt="">',
  "<svg></svg>",
  '<svg viewBox="0 0 10 10"><title>Chart</title><image href="https://cdn.test/a.png"/></svg>',
  "<svg><foreignObject><p>42 tCO2e</p></foreignObject></svg>",
];
const VISIBLE = [
  "<table><tr><td>1</td></tr></table>",
  '<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>',
  '<svg viewBox="0 0 10 10"><path d="M0 0L10 10"></path></svg>',
  "<svg><text>Label</text></svg>",
  '<img src="data:image/png;base64,iVBORw0KGgo=" alt="Chart">',
  '<a href="https://evil.test">Source: City inventory 2023</a>',
  "<details><summary>Design</summary>Phase 1</details>",
  "<label><input type=radio name=t checked></label>",
  "<p>42 tCO2e</p><script>alert(1)</script>",
  // CSS-only marks: values in ::after, a bar painted by its background.
  '<style>.b::after{content:"Jan 62 mm"}</style><div class="b" style="width:62%"></div>',
  '<div style="background:#2351DC;width:62%;height:20px"></div>',
  // A pictogram drawn only by local <use> references.
  '<svg viewBox="0 0 30 10"><defs><symbol id="h"><path d="M0 0H5"></path></symbol></defs><use href="#h"></use></svg>',
];

describe("sanitized visual content", () => {
  for (const [caseLabel, caseBody] of BLANK.map(
    (html) =>
      [
        `is blank after sanitizing: ${html}`,
        () => {
          expect(hasVisualContent(html)).toBe(false);
        },
      ] as const,
  ))
    it(caseLabel, caseBody);

  for (const [caseLabel, caseBody] of [
    '<style>.b::after{content:""}</style><div class="b" style="width:62%"></div>',
    '<div style="background:transparent;width:62%;height:20px"></div>',
    '<svg viewBox="0 0 30 10"><use href="https://evil.test/i.svg#h"></use></svg>',
    // One painted container a script was meant to fill draws no chart.
    '<style>#chart{background:#fff;height:200px}</style><div id="chart"></div><script>draw()</script>',
  ].map(
    (html) =>
      [
        `draws nothing with CSS or a removed reference alone: ${html}`,
        () => {
          expect(hasVisualContent(html)).toBe(false);
        },
      ] as const,
  ))
    it(caseLabel, caseBody);

  for (const [caseLabel, caseBody] of VISIBLE.map(
    (html) =>
      [
        `keeps legitimate content: ${html}`,
        () => {
          expect(hasVisualContent(html)).toBe(true);
        },
      ] as const,
  ))
    it(caseLabel, caseBody);
});

describe("ChatVisualFrame blank visuals", () => {
  setupDomShims();
  const view = setupTestRoot(appTheme);

  const render = (html: string) =>
    view.render(<ChatVisualFrame lng="en" title="Emissions" html={html} />);
  const expandButton = () =>
    view.container.querySelector<HTMLButtonElement>("button[aria-label]");

  it("shows a note only for a blank visual", () =>
    cases(
      {
        "shows a note and hides Expand for a script-only visual": async () => {
          await render(BLANK[0]);

          expect(view.container.querySelector("iframe")).toBeNull();
          const note = view.container.querySelector(
            '[data-testid="concept-note-chat-visual-empty"]',
          );
          expect(note?.textContent).toBe("chat-visual-empty");
          // The title stays so the reader knows which visual failed.
          expect(view.container.textContent).toContain("Emissions");
          expect(expandButton()?.hidden).toBe(true);
        },
        "keeps an SVG chart with no HTML text": async () => {
          await render(VISIBLE[1]);

          expect(view.container.querySelector("iframe")).not.toBeNull();
          expect(
            view.container.querySelector(
              '[data-testid="concept-note-chat-visual-empty"]',
            ),
          ).toBeNull();
          expect(expandButton()?.hidden).toBe(false);
        },
      },
      { reset: view.reset },
    ));
});
