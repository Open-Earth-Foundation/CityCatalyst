import { describe, expect, it } from "@jest/globals";
import {
  CLASSIFY_SCHEMA,
  buildMessages,
  promptSha256,
} from "../../scripts/gpc-classify/prompt";
import type { NullRefRow } from "../../scripts/gpc-classify/rows";
import { loadTaxonomy } from "../../scripts/gpc-classify/taxonomy";

const row: NullRefRow = {
  rowIndex: 3,
  sourceLabel: "Commercial electricity",
  valueT: 500,
  scope: 2,
  notationKey: null,
  evidence: [
    { pdfPage: 12, quote: "Commercial electricity 500" },
    { pdfPage: 14, quote: "Grid electricity used by businesses" },
  ],
};

describe("buildMessages", () => {
  const { text } = loadTaxonomy();
  const messages = buildMessages(row, { city: "Testville", year: 2021 }, text);
  const all = messages.map((m) => m.content).join("\n");

  it("gives the model every saved quote with its page, the label, city and year", () => {
    expect(all).toContain("Commercial electricity 500");
    expect(all).toContain("Grid electricity used by businesses");
    expect(all).toMatch(/page 12/);
    expect(all).toMatch(/page 14/);
    expect(all).toContain("Commercial electricity");
    expect(all).toContain("Testville");
    expect(all).toContain("2021");
  });

  it("shows a quote as raw text, not JSON-escaped", () => {
    const multi = buildMessages(
      {
        ...row,
        evidence: [{ pdfPage: 2, quote: 'Línea "uno"\nsegunda' }],
      },
      { city: "Testville", year: 2021 },
      text,
    );
    const content = multi.map((m) => m.content).join("\n");
    expect(content).toContain('Línea "uno"\nsegunda');
    expect(content).not.toContain("\\n");
  });

  it("includes the pinned references", () => {
    expect(all).toContain("I.1.1");
    expect(all).toContain("II.1.1");
  });

  it("carries no answer-key material", () => {
    expect(all).not.toMatch(/benchmark|answer key/i);
  });
});

describe("promptSha256", () => {
  it("is a stable hex hash", () => {
    expect(promptSha256()).toMatch(/^[0-9a-f]{64}$/);
    expect(promptSha256()).toBe(promptSha256());
  });
});

describe("CLASSIFY_SCHEMA", () => {
  it("is a strict schema with every Classification field required", () => {
    expect(CLASSIFY_SCHEMA.additionalProperties).toBe(false);
    expect([...CLASSIFY_SCHEMA.required].sort()).toEqual(
      ["evidencePage", "evidenceQuote", "level", "reason", "ref"].sort(),
    );
  });
});
