/** @jest-environment jsdom */
import { expect, it } from "@jest/globals";
import {
  readConceptNoteToolVisual,
  readConceptNoteThreadMessages,
} from "@/components/ConceptNoteWorkspace/chat-utils";

it.each([
  [-3, 0, 4],
  [-7, -2],
  [4, 9],
  [0, 0],
  [-Number.MAX_VALUE, Number.MAX_VALUE],
])(
  "uses the identical scale for the zero tick and signed bars (%s)",
  (...values: number[]) => {
    const data = {
      title: "Net emissions",
      chart: {
        unit: "tCO2e",
        source: "Sample",
        values: values.map((value, i) => ({ label: "<row " + i + ">", value })),
      },
    };
    const visual = readConceptNoteToolVisual({
      action: "concept_note.visual.render",
      success: true,
      data,
    });
    const history = readConceptNoteThreadMessages({
      messages: [
        { message_id: "1", role: "assistant", text: "", visuals: [data] },
      ],
    });
    expect(history[0].visuals?.[0]).toEqual(visual);
    const doc = new DOMParser().parseFromString(visual!.html, "text/html");
    const zero = doc
      .querySelector<HTMLElement>(".plot")!
      .style.getPropertyValue("--zero");
    expect(
      doc.querySelector<HTMLElement>('.axis [data-value="0"]')!.style.left,
    ).toBe(zero);
    const origin = parseFloat(zero);
    const bars = Array.from(doc.querySelectorAll<HTMLElement>(".bar"));
    values.forEach((value, i) => {
      const left = parseFloat(bars[i].style.left);
      const width = parseFloat(bars[i].style.width);
      expect(value < 0 ? left + width : left).toBeCloseTo(origin);
      if (value === 0) expect(width).toBe(0);
    });
    expect(doc.querySelector(".caption span")?.textContent).toBe("<row 0>");
    if (values[0] === -3) expect(origin).toBeCloseTo((100 * 3) / 7);
  },
);
