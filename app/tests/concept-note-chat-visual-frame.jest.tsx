/** @jest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ChakraProvider } from "@chakra-ui/react";
import i18next from "i18next";
import { appTheme } from "@/lib/theme/recipes/app-theme";
import { cases } from "./helpers/cases";

// Real i18next (default escapeValue: true) so label escaping is exercised.
const i18n = i18next.createInstance();
await i18n.init({
  lng: "en",
  resources: {
    en: {
      translation: { "chat-visual-expand-label": "Expand visual: {{title}}" },
    },
  },
});
const t = i18n.t.bind(i18n);
jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({ t }),
}));

const { buildSandboxedVisualDocument, ChatVisualFrame } =
  await import("@/components/ConceptNoteWorkspace/chat-visual-frame");

describe("buildSandboxedVisualDocument", () => {
  it("builds a sanitized full document", () =>
    cases({
      "puts the CSP first and strips anything that can run, load or navigate":
        () => {
          const doc = buildSandboxedVisualDocument(
            [
              '<!DOCTYPE html><html lang="en"><head>',
              '<meta http-equiv="refresh" content="0;url=https://evil.test/r">',
              '<link rel="dns-prefetch" href="//evil.test"><base href="https://evil.test/">',
              "<style>td{color:red}</style></head><body>",
              "<script>location.href='https://evil.test/s'</script>",
              '<a href="https://evil.test/a" ping="https://evil.test/p">Source</a>',
              '<svg viewBox="0 0 10 10"><defs><linearGradient id="g"></linearGradient></defs>',
              '<rect fill="url(#g)" width="5" height="5"></rect>',
              '<a href="https://evil.test/svg"><set attributeName="href" to="https://evil.test/set"></set>',
              '<text>Label</text></a><image href="https://evil.test/i.png"></image></svg>',
              '<form action="https://evil.test/f"><button>Send</button></form>',
              '<iframe src="https://evil.test/frame"></iframe>',
              '<table><tr><td onclick="steal()">1</td></tr></table></body></html>',
            ].join(""),
          );

          expect(doc).not.toContain("evil.test");
          expect(doc).not.toMatch(/<(script|a|form|iframe|link|base|set)\b/i);
          expect(doc).not.toContain("onclick");
          expect(doc.match(/<!doctype/gi)).toHaveLength(1);
          expect(
            doc.startsWith(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"',
            ),
          ).toBe(true);
          expect(doc).toContain("default-src 'none'");
          expect(doc).not.toContain("script-src");
          // A legitimate static chart survives.
          expect(doc).toContain("<style>td{color:red}</style>");
          expect(doc).toContain('fill="url(#g)"');
          expect(doc).toContain("<text>Label</text>");
          expect(doc).toContain("Source");
          expect(doc).toContain("<td>1</td>");
        },
      "wraps a fragment in a full document": () => {
        const doc = buildSandboxedVisualDocument("<svg></svg>");

        expect(doc).toMatch(
          /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"[^>]*><style data-cc-theme="">[^<]*<\/style><style data-cc-host="">[^<]*<\/style><\/head><body><svg><\/svg><\/body><\/html>$/,
        );
      },
    }));
});

describe("ChatVisualFrame", () => {
  let root: Root;
  let container: HTMLDivElement;

  function mount() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.structuredClone = (value) => JSON.parse(JSON.stringify(value));
    // jsdom has no layout; the frame re-measures on load in these tests.
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    container = document.createElement("div");
    root = createRoot(container);
  }

  async function unmount() {
    await act(async () => root.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  }

  /** Gives each case of a merged test the fresh root a separate test starts with. */
  async function remount() {
    await unmount();
    mount();
  }

  beforeEach(mount);

  afterEach(unmount);

  it(
    "renders and sizes the sandboxed visual",
    () =>
      cases(
        {
          "renders the sanitized visual in a script-free sandbox": async () => {
            const title = "Emissions (tCO2e/yr) & targets";
            await act(async () =>
              root.render(
                <ChakraProvider value={appTheme}>
                  <ChatVisualFrame
                    lng="en"
                    title={title}
                    html='<svg><rect width="5" height="5"></rect></svg><script>alert(1)</script>'
                  />
                </ChakraProvider>,
              ),
            );

            const frames = container.querySelectorAll("iframe");
            expect(frames).toHaveLength(1);
            const frame = frames[0];
            expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
            expect(frame.getAttribute("title")).toBe(title);
            expect(frame.getAttribute("srcdoc")).toContain(
              '<svg><rect width="5" height="5"></rect></svg>',
            );
            expect(frame.getAttribute("srcdoc")).not.toContain("script");
            expect(container.textContent).toContain("chat-visual-label");
            // The accessible name must carry the raw title, not HTML entities.
            const labels = Array.from(
              container.querySelectorAll("[aria-label]"),
            ).map((element) => element.getAttribute("aria-label"));
            expect(labels).toContain(`Expand visual: ${title}`);
          },
          "fits the inline frame to its loaded content": async () => {
            document.body.appendChild(container);
            const onHeightChange = jest.fn();
            await act(async () =>
              root.render(
                <ChakraProvider value={appTheme}>
                  <ChatVisualFrame
                    lng="en"
                    title="Chart"
                    html='<svg><rect width="5" height="5"></rect></svg>'
                    onHeightChange={onHeightChange}
                  />
                </ChakraProvider>,
              ),
            );
            const frame = container.querySelector("iframe")!;
            const load = (contentHeight: number) =>
              act(async () => {
                const doc = frame.contentDocument!;
                doc.documentElement.getBoundingClientRect = () =>
                  ({ height: contentHeight }) as DOMRect;
                Object.defineProperty(doc.body, "scrollHeight", {
                  configurable: true,
                  value: 0,
                });
                // No horizontal scrollbar.
                Object.defineProperty(doc.documentElement, "clientHeight", {
                  configurable: true,
                  value: frame.contentWindow!.innerHeight,
                });
                frame.dispatchEvent(new Event("load"));
              });

            onHeightChange.mockClear();
            await load(536.4);
            expect(frame.style.height).toBe("537px");
            expect(onHeightChange).toHaveBeenCalledTimes(1);
            // Throttled offscreen frames report 0; the card keeps its height.
            await load(0);
            expect(frame.style.height).toBe("537px");
            await load(2012);
            expect(frame.style.height).toBe("1200px");
            await load(10);
            expect(frame.style.height).toBe("120px");
            container.remove();
          },
        },
        { reset: remount },
      ),
    30_000,
  );
});

describe("local SVG references", () => {
  it("keeps same-document hrefs on use, textPath and gradients, and drops every other href", () => {
    const doc = buildSandboxedVisualDocument(
      [
        '<svg viewBox="0 0 100 40"><defs><symbol id="h"><path d="M0 0H5"></path></symbol>',
        '<linearGradient id="base"></linearGradient><linearGradient id="g2" href="#base"></linearGradient>',
        '<path id="arc" d="M0 30A50 50 0 0 1 100 30"></path></defs>',
        '<use href="#h" x="0"></use><use xlink:href="#h" x="10"></use>',
        // A <use> with any other href refuses the whole visual
        // (concept-note-chat-visual-use.jest.tsx), so these go on other tags.
        '<linearGradient id="g3" href="https://evil.test/i.svg#h"></linearGradient>',
        '<pattern id="p" xlink:href="data:image/svg+xml,x#h"></pattern>',
        '<text><textPath href="javascript:alert(1)//#h">x</textPath></text>',
        '<text><textPath href="#arc">Recycling 47%</textPath></text>',
        '<image href="#h"></image><a href="#h"><text>Link</text></a>',
        '<rect width="5" height="5"><animateTransform attributeName="transform" type="scale" from="0" to="1"></animateTransform>',
        '<animateMotion dur="1s" path="M0 0H9"></animateMotion></rect></svg>',
        // Outside SVG the same tag name is plain HTML: no href is kept.
        '<textpath href="#arc">HTML</textpath>',
      ].join(""),
    );
    expect(doc).toContain('<use href="#h" x="0"></use>');
    expect(doc).toMatch(/<use xlink:href="#h" x="10"><\/use>/);
    expect(doc).toContain('<linearGradient id="g2" href="#base">');
    expect(doc).toContain('<textPath href="#arc">');
    expect(doc).not.toContain("evil.test");
    expect(doc).not.toContain("javascript:");
    expect(doc).not.toContain("data:image");
    expect(doc).not.toMatch(/<textpath href/);
    expect(doc).not.toMatch(/<image[^>]*href/);
    // SMIL animation would freeze a chart at its start state; it is removed.
    expect(doc).not.toMatch(/<(animate|animateMotion|animateTransform|set)\b/i);
    expect(doc).not.toMatch(/<a\b/);
  });
});
