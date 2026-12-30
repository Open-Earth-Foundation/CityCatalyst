import { readFileSync } from "node:fs";
import path from "node:path";
import {
  checkAdapterRegistration,
  createRegistry,
  loadAdapterPrompt,
} from "@/backend/pdf-extraction/registry";
import {
  type AdapterAttribute,
  type AdapterField,
  ExtractionStageError,
} from "@/backend/pdf-extraction/contracts";
import {
  ghgiAdapter,
  registry,
} from "@/backend/pdf-extraction/host/citycatalyst";
import { crvaLikeAdapter } from "./fixtures/crva-like-adapter";

describe("registry", () => {
  it("resolves the GHGI adapter", () => {
    expect(registry.resolveAdapter("ghgi", "inventory_emissions").id).toBe(
      "ghgi.report_rows",
    );
  });

  it("rejects an unknown category with no_adapter_for_category", () => {
    expect.assertions(2);
    try {
      registry.resolveAdapter("ghgi", "nope");
    } catch (error) {
      expect(error).toMatchObject({ status: 400 });
      expect(error).toMatchObject({ code: "no_adapter_for_category" });
    }
  });

  it("rejects a category matched by several adapters", () => {
    const twin = { ...ghgiAdapter, id: "ghgi.twin" };
    expect(() =>
      createRegistry([ghgiAdapter, twin]).resolveAdapter(
        "ghgi",
        "inventory_emissions",
      ),
    ).toThrow(expect.objectContaining({ code: "no_adapter_for_category" }));
  });

  it("gets an adapter by id and version", () => {
    expect(registry.getAdapter("ghgi.report_rows", "1.0.0")).toBe(ghgiAdapter);
  });

  it("throws an internal_error stage error for an unregistered adapter", () => {
    expect.assertions(2);
    try {
      registry.getAdapter("ghgi.report_rows", "9.9.9");
    } catch (error) {
      expect(error).toBeInstanceOf(ExtractionStageError);
      expect((error as ExtractionStageError).code).toBe("internal_error");
    }
  });
});

describe("adapter registration", () => {
  it("passes for the shipped adapter", () => {
    expect(checkAdapterRegistration(ghgiAdapter)).toEqual([]);
  });

  it("reports a missing prompt file", () => {
    expect(
      checkAdapterRegistration({ ...ghgiAdapter, prompt: "missing.md" }),
    ).toEqual([expect.stringContaining("missing.md")]);
  });

  it("reports an adapter that matches nothing", () => {
    expect(checkAdapterRegistration({ ...ghgiAdapter, matches: [] })).toEqual([
      expect.stringContaining("matches"),
    ]);
  });

  it("reports an adapter with no fields", () => {
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields: [] })).toEqual([
      expect.stringContaining("fields"),
    ]);
  });

  it("reports duplicate field IDs", () => {
    const [field] = ghgiAdapter.fields;
    expect(
      checkAdapterRegistration({ ...ghgiAdapter, fields: [field, field] }),
    ).toEqual([expect.stringContaining("duplicate")]);
  });

  it("reports a grouped field that is not a text field", () => {
    const fields = [
      { id: "A2.1b.count", valueKind: "number" as const, group: "A2.1b" },
    ];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      expect.stringContaining("A2.1b.count: a grouped field must be a text"),
    ]);
  });

  it("reports a grouped field whose ID does not start with its group", () => {
    const fields = [{ id: "name", valueKind: "text" as const, group: "A2.1b" }];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      expect.stringContaining(
        'name: a grouped field ID must start with "A2.1b."',
      ),
    ]);
  });

  it("reports accepted quantities on a text field", () => {
    const fields = [
      {
        id: "hazard",
        valueKind: "text" as const,
        accepts: { quantities: ["absolute"] as const },
      },
    ];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      `${ghgiAdapter.id}: hazard: accepts.quantities applies only to a number field`,
    ]);
  });

  it("reports a conversion on a text field", () => {
    const { conversion } = ghgiAdapter.fields[0];
    const fields = [{ id: "hazard", valueKind: "text" as const, conversion }];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      `${ghgiAdapter.id}: hazard: conversion applies only to a number field`,
    ]);
  });

  it.each<[string, AdapterField["accepts"], string]>([
    ["quantities", { quantities: [] }, "accepts.quantities is empty"],
    ["statements", { statements: [] }, "accepts.statements is empty"],
  ])("reports an empty list of accepted %s", (_case, accepts, problem) => {
    const fields = [
      { id: "population", valueKind: "number" as const, accepts },
    ];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      `${ghgiAdapter.id}: population: ${problem}`,
    ]);
  });

  // "unclear" says the model cannot tell; accepting it would verify a guess.
  it("reports an unclear statement among the accepted ones", () => {
    const fields = [
      {
        id: "population",
        valueKind: "number" as const,
        accepts: { statements: ["affirmed", "unclear"] as const },
      },
    ];
    expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
      `${ghgiAdapter.id}: population: accepts.statements may not list "unclear"`,
    ]);
  });

  it.each<[AdapterAttribute[], string]>([
    [[{ id: "unit" }], 'attribute "unit" uses a name of the core'],
    [[{ id: "a" }, { id: "a" }], "duplicate attribute IDs"],
    [[{ id: "a", options: ["x"] }], "a: options and accepted go together"],
    [[{ id: "a", accepted: ["x"] }], "a: options and accepted go together"],
    [
      [{ id: "a", options: ["x"], accepted: [] }],
      "a: options and accepted go together",
    ],
    [
      [{ id: "a", options: ["x"], accepted: ["y"] }],
      "a: accepted lists a reading that options does not",
    ],
    [
      [{ id: "a", options: ["unclear"], accepted: ["unclear"] }],
      'a: options may not list "unclear"',
    ],
  ])("reports the attributes %j", (attributes, problem) => {
    expect(
      checkAdapterRegistration({ ...crvaLikeAdapter, attributes }),
    ).toEqual([`test.crva_like: ${problem}`]);
  });

  it.each(["other", "unclear"])(
    "reports a conversion unit named %s, which the unit reading reserves",
    (name: string) => {
      const [field] = ghgiAdapter.fields;
      const rules = new Map([[name, { rule: "identity@1", places: 0 }]]);
      const fields = [
        { ...field, conversion: { ...field.conversion!, rules } },
      ];
      expect(checkAdapterRegistration({ ...ghgiAdapter, fields })).toEqual([
        `${ghgiAdapter.id}: ${field.id}: a conversion unit may not be named "other" or "unclear"`,
      ]);
    },
  );

  it("puts the shared citation prompt before the adapter prompt", () => {
    const provenance = readFileSync(
      path.join(
        process.cwd(),
        "src/backend/pdf-extraction/prompts/provenance.md",
      ),
      "utf8",
    );
    const { text, resourceHashes } = loadAdapterPrompt(ghgiAdapter);
    expect(text.startsWith(provenance.split("\n")[0])).toBe(true);
    expect(text).toContain("You extract reported greenhouse gas emissions");
    expect(resourceHashes["core:prompts/provenance.md"]).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("tells the model which locator the item of a header or of a row label takes", () => {
    const provenance = readFileSync(
      path.join(
        process.cwd(),
        "src/backend/pdf-extraction/prompts/provenance.md",
      ),
      "utf8",
    );
    // With the locator of the value, such an item is not found: the header is
    // not in the value's row, and the claim it carries stays inconclusive.
    expect(provenance).toContain(
      "An item that quotes a header cell or a row label itself has a `null` locator",
    );
  });

  it("hashes the prompt resources", () => {
    expect(loadAdapterPrompt(ghgiAdapter).resourceHashes["prompt.md"]).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });
});
