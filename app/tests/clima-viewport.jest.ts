/** @jest-environment jsdom */
import { expect, it } from "@jest/globals";
import { captureVisibleScreen } from "@/components/ChatBot/screen-context";

it("reports exposed headings separately from covered and offscreen headings", () => {
  document.body.innerHTML =
    "<h2>Above</h2><h2>Footer</h2><h2>Behind chat</h2><aside data-clima-chat></aside>";
  const headings = [...document.querySelectorAll("h2")];
  const overlay = document.querySelector("aside");
  const rects = Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getClientRects",
  );
  const hit = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  try {
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        const index = headings.indexOf(
          this.startContainer.parentElement as HTMLHeadingElement,
        );
        const top = index === 0 ? -100 : 50;
        const left = index === 2 ? 750 : 30;
        return [{ left, right: left + 100, top, bottom: top + 20 }];
      },
    });
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (x: number) => (x > 700 ? overlay : headings[1]),
    });
    const captured = captureVisibleScreen();
    expect(captured.headings).toEqual(["Above", "Footer", "Behind chat"]);
    expect(captured.viewport?.headings).toEqual(["Footer"]);
    expect(captured.viewport?.text.trim()).toBe("Footer");
  } finally {
    if (rects) Object.defineProperty(Range.prototype, "getClientRects", rects);
    else Reflect.deleteProperty(Range.prototype, "getClientRects");
    if (hit) Object.defineProperty(document, "elementFromPoint", hit);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});

it("shares only opted-in visible search controls and reads their latest values", () => {
  document.body.innerHTML = `
    <input type="search" data-clima-filter="Project search" value="Lakefront">
    <input type="search" value="unshared">
    <input type="password" data-clima-filter="legacy marker" value="private">
    <section hidden><input type="search" data-clima-filter="hidden" value="hidden"></section>`;
  const field = document.querySelector("input")!;
  expect(captureVisibleScreen().activeFilters).toEqual([
    { label: "Project search", value: "Lakefront" },
  ]);
  field.value = "Transit";
  expect(captureVisibleScreen().activeFilters).toEqual([
    { label: "Project search", value: "Transit" },
  ]);
});
