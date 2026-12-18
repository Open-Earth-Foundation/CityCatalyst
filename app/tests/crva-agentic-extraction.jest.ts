import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CRVA_CAPACITY_CATEGORIES,
  CRVA_FIELD_IDS,
  CRVA_FIELD_LABELS,
  CrvaDraftBundleSchema,
  type CrvaFieldId,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import type { OcrCache } from "../scripts/crva-eval/ocr-cache";
import {
  assembleAgenticBundle,
  agenticItems,
  agenticRunStats,
  agenticUsage,
  toV0Value,
  type AgenticItem,
} from "../scripts/crva-agentic-extraction/convert";
import {
  clientArgs,
  convertEnvelope,
  failureNote,
  ocrMismatch,
  parseJobId,
} from "../scripts/crva-agentic-extraction/run-agentic";
import {
  CRVA_VALUE_RULES,
  CRVA_VALUE_SHAPES,
} from "@/backend/ingest/plugins/ccra/extract-crva-fields";
import {
  CRVA_DETAIL_RULES,
  CRVA_FIELD_GUIDE,
  CRVA_GRANULARITY_RULES,
  granularityRules,
  CRVA_ITEM_SCHEMAS,
  CRVA_AGENTIC_SHAPES,
  crvaJsonSchema,
  crvaUserPrompt,
  CRVA_V1_RULES,
  exampleGoldRows,
  v1RulesMarkdown,
  type CrvaPromptRule,
} from "../scripts/crva-agentic-extraction/inputs";

// Schema JSON is read by path in assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonObject = Record<string, any>;

describe("crvaJsonSchema", () => {
  const schema = crvaJsonSchema() as JsonObject;
  const ids = CRVA_FIELD_IDS as CrvaFieldId[];

  it("is a Draft 2020-12 root object with the 12 v0 fields required", () => {
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(CRVA_FIELD_IDS);
    expect(Object.keys(schema.properties)).toEqual(CRVA_FIELD_IDS);
  });

  it.each(ids)("%s is an array of its item schema, labelled", (id) => {
    const property = schema.properties[id];
    expect(property.type).toBe("array");
    expect(property.items).toEqual(CRVA_ITEM_SCHEMAS[id]);
    expect(property.description).toContain(CRVA_FIELD_LABELS[id]);
  });

  it("drops the A1.2a instruction to include the report itself", () => {
    expect(schema.properties["A1.2a"].description).not.toContain(
      "Include the report itself",
    );
  });

  it("A1.2a asks for author, title, year and an optional use", () => {
    const item = CRVA_ITEM_SCHEMAS["A1.2a"] as JsonObject;
    expect(Object.keys(item.properties)).toEqual([
      "author",
      "title",
      "year",
      "used_for",
    ]);
    expect(item.properties.used_for).toEqual({ type: ["string", "null"] });
    expect(schema.properties["A1.2a"].description).toContain('"title"');
    expect(CRVA_AGENTIC_SHAPES["A1.2a"]).not.toBe(CRVA_VALUE_SHAPES["A1.2a"]);
  });

  it("only A1.2a differs from the v0 shapes", () => {
    for (const id of ids.filter((x) => x !== "A1.2a")) {
      expect(CRVA_AGENTIC_SHAPES[id]).toBe(CRVA_VALUE_SHAPES[id]);
    }
  });

  it.each(ids)("%s item keys match CRVA_AGENTIC_SHAPES", (id) => {
    const shape = CRVA_AGENTIC_SHAPES[id];
    const item = CRVA_ITEM_SCHEMAS[id] as JsonObject;
    if (!shape.startsWith("{")) {
      expect(item).toEqual({ type: "string" });
      return;
    }
    const keys = [...shape.matchAll(/"(\w+)":/g)].map((m) => m[1]);
    expect(Object.keys(item.properties)).toEqual(keys);
    expect(item.required).toEqual(keys);
    expect(item.additionalProperties).toBe(false);
  });

  it("pins enums, nullable year and string lists", () => {
    const items = CRVA_ITEM_SCHEMAS as Record<string, JsonObject>;
    for (const id of ["D1.1a", "D1.2a"]) {
      expect(items[id].properties.category.enum).toEqual([
        ...CRVA_CAPACITY_CATEGORIES,
      ]);
    }
    expect(items["A1.2a"].properties.year).toEqual({
      type: ["integer", "null"],
    });
    for (const key of ["hazards", "affected"]) {
      expect(items["E1.1a"].properties[key]).toEqual({
        type: "array",
        items: { type: "string" },
      });
    }
  });
});

const OCR: OcrCache = {
  file: "report.pdf",
  pageCount: 2,
  ocrModel: "mistral-ocr-test",
  partRanges: [{ startPage: 1, pageCount: 2, bytes: 10 }],
  pages: new Map([
    [1, "La ciudad limita con el Río de la Plata."],
    [2, "Las olas de calor afectan a las personas mayores del barrio."],
  ]),
  figures: [],
};

function field(pointer: string, quotes: [number, string][], status = "found") {
  return {
    field_id: pointer,
    status,
    observations:
      status === "found"
        ? [
            {
              value: "x",
              unit: null,
              year: null,
              geography: null,
              evidence: quotes.map(([pdf_page, quote]) => ({
                pdf_page,
                printed_page: null,
                quote,
              })),
              notes: [],
            },
          ]
        : [],
    searched_pages: [1, 2],
    explanation: "",
  };
}

const HEAT = {
  hazard: "Olas de calor",
  group: "Personas mayores",
  description: "Las olas de calor afectan a las personas mayores",
};

describe("agenticItems", () => {
  it("groups leaf outcomes into one item per array index", () => {
    const result = {
      data: { "C1.1a": [HEAT], "A1.1": ["Río de la Plata"] },
      fields: [
        field("/C1.1a/0/hazard", [[2, "Las olas de calor"]]),
        field("/C1.1a/0/description", [
          [2, "Las olas de calor"],
          [2, "personas mayores del barrio"],
        ]),
        field("/A1.1/0", [[1, "limita con el Río de la Plata"]]),
        field("/A2.1a/0", [], "not_found_after_search"),
      ],
    };
    const { items, badPointers } = agenticItems(result);
    expect(badPointers).toBe(0);
    expect(items).toEqual([
      {
        fieldId: "C1.1a",
        index: 0,
        value: HEAT,
        evidence: [
          { page: 2, quote: "Las olas de calor" },
          { page: 2, quote: "personas mayores del barrio" },
        ],
      },
      {
        fieldId: "A1.1",
        index: 0,
        value: "Río de la Plata",
        evidence: [{ page: 1, quote: "limita con el Río de la Plata" }],
      },
    ]);
  });

  it("counts unknown fields, bad indexes and missing values", () => {
    const result = {
      data: { "A1.1": ["a"] },
      fields: [
        field("/Z9.9/0", [[1, "q"]]),
        field("/A1.1/x", [[1, "q"]]),
        field("/A1.1/5", [[1, "q"]]),
      ],
    };
    expect(agenticItems(result)).toEqual({
      items: [],
      badPointers: 3,
      ambiguousItems: 0,
    });
  });

  it("returns nothing for a missing result", () => {
    expect(agenticItems(null)).toEqual({
      items: [],
      badPointers: 0,
      ambiguousItems: 0,
    });
    expect(agenticItems({})).toEqual({
      items: [],
      badPointers: 0,
      ambiguousItems: 0,
    });
  });
});

describe("assembleAgenticBundle", () => {
  const build = (items: AgenticItem[], badPointers = 0) =>
    assembleAgenticBundle({
      file: OCR.file,
      items,
      badPointers,
      ocr: OCR,
      extractionModel: "gpt-6.1-sol",
    });

  it("keeps the first evidence that passes the quote check", () => {
    const bundle = build([
      {
        fieldId: "C1.1a",
        index: 0,
        value: HEAT,
        evidence: [
          { page: 1, quote: "not on any page" },
          { page: 2, quote: "afectan a las personas mayores" },
        ],
      },
    ]);
    expect(bundle.values).toHaveLength(1);
    expect(bundle.values[0]).toMatchObject({
      fieldId: "C1.1a",
      source: { page: 2, quote: "afectan a las personas mayores" },
    });
    expect(bundle.dropped).toEqual([]);
    expect(() => CrvaDraftBundleSchema.parse(bundle)).not.toThrow();
  });

  it("counts one drop for an item with no passing quote", () => {
    const bundle = build([
      {
        fieldId: "A1.1",
        index: 0,
        value: "x",
        evidence: [
          { page: 1, quote: "nope one" },
          { page: 2, quote: "nope two" },
        ],
      },
    ]);
    expect(bundle.values).toEqual([]);
    expect(bundle.dropped).toHaveLength(1);
  });

  it("adds invalid_value drops for bad pointers and dedupes values", () => {
    const item: AgenticItem = {
      fieldId: "A1.1",
      index: 0,
      value: "Río de la Plata",
      evidence: [{ page: 1, quote: "Río de la Plata" }],
    };
    const bundle = build([item, { ...item, index: 1 }], 2);
    expect(bundle.values).toHaveLength(1);
    expect(bundle.dropped).toEqual([
      { fieldId: "unknown", page: null, quote: null, reason: "invalid_value" },
      { fieldId: "unknown", page: null, quote: null, reason: "invalid_value" },
    ]);
    expect(bundle.uncoveredFields).toEqual(
      CRVA_FIELD_IDS.filter((id) => id !== "A1.1"),
    );
  });
});

describe("toV0Value", () => {
  it("joins A1.2a author and title into the v0 name and keeps the year", () => {
    expect(
      toV0Value("A1.2a", {
        author: "Balay, M.",
        title: "El Río de la Plata entre la atmósfera y el mar",
        year: 1961,
        used_for: "hidrografía",
      }),
    ).toEqual({
      name: "Balay, M. — El Río de la Plata entre la atmósfera y el mar",
      year: 1961,
    });
  });

  it("uses the title alone when the author is empty", () => {
    expect(
      toV0Value("A1.2a", { author: " ", title: "Censo 2010", year: null }),
    ).toEqual({ name: "Censo 2010", year: null });
  });

  it("passes the old A1.2a shape and other fields through", () => {
    const old = { name: "INDEC", year: 2010 };
    expect(toV0Value("A1.2a", old)).toBe(old);
    expect(toV0Value("C1.1a", HEAT)).toBe(HEAT);
  });

  it("lets an A1.2a item in the new shape pass the v0 checks", () => {
    const bundle = assembleAgenticBundle({
      file: OCR.file,
      items: [
        {
          fieldId: "A1.2a",
          index: 0,
          value: {
            author: "Ciudad",
            title: "Río de la Plata",
            year: 2020,
            used_for: null,
          },
          evidence: [{ page: 1, quote: "limita con el Río de la Plata" }],
        },
      ],
      badPointers: 0,
      ocr: OCR,
      extractionModel: "gpt-6.1-sol",
    });
    expect(bundle.dropped).toEqual([]);
    expect(bundle.values[0]).toMatchObject({
      fieldId: "A1.2a",
      value: { name: "Ciudad — Río de la Plata", year: 2020 },
    });
  });
});

describe("agenticUsage", () => {
  it("maps Agents API usage keys", () => {
    expect(
      agenticUsage({
        input_tokens: 100,
        output_tokens: 20,
        input_tokens_details: { cached_tokens: 40 },
        output_tokens_details: { reasoning_tokens: 5 },
      }),
    ).toEqual({
      promptTokens: 100,
      completionTokens: 20,
      cachedInputTokens: 40,
      reasoningTokens: 5,
    });
  });

  it("returns zeros for missing usage", () => {
    expect(agenticUsage(undefined)).toEqual({
      promptTokens: 0,
      completionTokens: 0,
      cachedInputTokens: 0,
      reasoningTokens: 0,
    });
  });
});

describe("agenticRunStats", () => {
  it("marks a null result as failed", () => {
    const stats = agenticRunStats({
      run: 1,
      envelope: { result: null, execution_status: "repair_error" },
      bundle: null,
      minutes: 3,
      ocr: OCR,
      ocrOn: false,
    });
    expect(stats.status).toBe("failed");
    expect(stats.error).toContain("repair_error");
  });

  it("counts turns, OCR pages and values for an ok run", () => {
    const bundle = assembleAgenticBundle({
      file: OCR.file,
      items: [
        {
          fieldId: "A1.1",
          index: 0,
          value: "Río de la Plata",
          evidence: [{ page: 1, quote: "Río de la Plata" }],
        },
      ],
      badPointers: 1,
      ocr: OCR,
      extractionModel: "gpt-6.1-sol",
    });
    const envelope = {
      result: { data: {}, fields: [] },
      execution_status: "completed",
      repair: { repairs: 2 },
      usage: { input_tokens: 10, output_tokens: 3 },
    };
    const on = agenticRunStats({
      run: 1,
      envelope,
      bundle,
      minutes: 12.5,
      ocr: OCR,
      ocrOn: true,
    });
    expect(on).toMatchObject({
      status: "ok",
      minutes: 12.5,
      parts: 1,
      retries: 0,
      ocrPages: 2,
      llmCalls: 3,
      modelTurns: 3,
      promptTokens: 10,
      completionTokens: 3,
      valuesKept: 1,
      valuesDropped: 1,
      droppedByReason: { invalid_value: 1 },
      fieldsWithValue: 1,
    });
    const off = agenticRunStats({
      run: 1,
      envelope,
      bundle,
      minutes: 12.5,
      ocr: OCR,
      ocrOn: false,
    });
    expect(off.ocrPages).toBe(0);
  });
});

describe("crvaUserPrompt", () => {
  it("keeps the default text and adds every v0 value rule", () => {
    const prompt = crvaUserPrompt("<role>Default</role>");
    expect(prompt.startsWith("<role>Default</role>")).toBe(true);
    for (const rule of CRVA_VALUE_RULES) expect(prompt).toContain(rule);
  });

  it("adds the detail and granularity rules", () => {
    const prompt = crvaUserPrompt("<role>Default</role>", { v1Rules: false });
    expect(CRVA_DETAIL_RULES.length).toBeGreaterThan(0);
    expect(granularityRules().length).toBeGreaterThan(0);
    for (const rule of [...CRVA_DETAIL_RULES, ...granularityRules()]) {
      expect(prompt).toContain(rule);
    }
    expect(prompt).toContain("<detail_rules>");
    expect(prompt).toContain("<granularity_rules>");
  });

  it("guides every field without including example answers", () => {
    const prompt = crvaUserPrompt("<role>Default</role>", { v1Rules: false });
    expect(prompt).toContain("<field_guide>");
    expect(prompt.includes("Example item (from another report)")).toBe(false);
    for (const id of CRVA_FIELD_IDS as CrvaFieldId[]) {
      const guide = CRVA_FIELD_GUIDE[id];
      expect(guide.definition.length).toBeGreaterThan(20);
      expect(guide.notThis.length).toBeGreaterThan(10);
      expect(prompt).toContain(`### ${id}`);
      expect(prompt).toContain(`Belongs: ${guide.definition}`);
      expect(prompt).toContain(`Does not belong: ${guide.notThis}`);
    }
  });

  // Wave 1.5: wave 1's granularity rule over-split items (E1.1a per scenario,
  // caption-only rows, one system split into its units, hazards the report groups).
  it("keeps scenarios and horizons inside one hazard × receptor item", () => {
    const rules = CRVA_GRANULARITY_RULES.join("\n");
    expect(rules).toMatch(/scenario/i);
    expect(rules).toMatch(/horizon/i);
    expect(rules).toMatch(/caption/i);
    expect(rules).toMatch(/grouping the report uses/i);
    expect(rules).toMatch(/components/i);
    expect(rules).not.toMatch(/Never merge two hazards/);
  });

  it("limits 'return every item' to real lists", () => {
    const rule = CRVA_DETAIL_RULES.find((r) => /every item/i.test(r));
    expect(rule).toMatch(/references/);
    expect(rule).toMatch(/hazards/);
  });

  it("asks for one table cell per quote", () => {
    const rules = CRVA_DETAIL_RULES.join("\n");
    expect(rules).toMatch(/one cell/i);
    expect(crvaUserPrompt("x")).toMatch(/one cell/i);
  });

  it("scopes capacity fields to the adaptive capacity findings and B1.2a to every hazard", () => {
    for (const id of ["D1.1a", "D1.2a"] as const) {
      expect(CRVA_FIELD_GUIDE[id].definition).toMatch(/adaptive capacity/i);
      expect(CRVA_FIELD_GUIDE[id].notThis).toMatch(/baseline/i);
    }
    expect(CRVA_FIELD_GUIDE["B1.2a"].definition).toMatch(/secondary/i);
  });

  // c1Split is the default after BA gold v2 (2026-11-20); c1Split: false is wave 2.6.
  it("keeps the wave 2.6 grouping rule with c1Split false", () => {
    const rules = CRVA_GRANULARITY_RULES.join(" ");
    expect(rules).toMatch(
      /hazards, groups or sectors the report treats as one/i,
    );
    expect(rules).not.toMatch(/several sectors or groups for the same impact/i);
    expect(granularityRules({ c1Split: false })).toEqual(
      CRVA_GRANULARITY_RULES,
    );
    const prompt = crvaUserPrompt("x", { c1Split: false });
    expect(prompt).toContain(rules.split(" - ")[0]);
    expect(prompt).not.toMatch(/never a list/i);
    expect(prompt).not.toMatch(
      /several sectors or groups for the same impact/i,
    );
  });

  it("splits sectors or groups named together by default", () => {
    const prompt = crvaUserPrompt("x");
    expect(prompt).toBe(crvaUserPrompt("x", { c1Split: true }));
    expect(prompt).toMatch(/hazards the report treats as one stay one item/i);
    expect(prompt).not.toMatch(
      /hazards, groups or sectors the report treats as one/i,
    );
    expect(prompt).toMatch(
      /several sectors or groups for the same impact, return one item per sector or group, each with the same quote/i,
    );
    expect(prompt).toMatch(/single group, never a list/i);
    expect(prompt).toMatch(/single sector, never a list/i);
  });

  it("says what does not belong in E1.1a and D1.2a", () => {
    expect(CRVA_FIELD_GUIDE["E1.1a"].definition).toMatch(/risk level/i);
    expect(CRVA_FIELD_GUIDE["E1.1a"].notThis).toMatch(/impact/i);
    expect(CRVA_FIELD_GUIDE["D1.2a"].notThis).toMatch(/cause/i);
    expect(CRVA_FIELD_GUIDE["A1.1"].definition).toMatch(/map/i);
    expect(CRVA_FIELD_GUIDE["A2.1a"].definition).toMatch(/map/i);
  });
});

describe("clientArgs", () => {
  const base = {
    pipelineDir: "C:/m",
    city: "buenos-aires",
    pdf: "C:/r.pdf",
    schema: "C:/s.json",
    userPrompt: "C:/u.md",
    output: "C:/out/result.json",
    baseUrl: "http://127.0.0.1:8080",
  };

  it("runs the pdf-extraction client with repair, long timeout and our inputs", () => {
    const args = clientArgs({ ...base, ocrOn: false }).join(" ");
    expect(args).toContain("-m examples.extract");
    expect(args).toContain("--city-pdf C:/r.pdf");
    expect(args).toContain("--schema C:/s.json");
    expect(args).toContain("--user-prompt-file C:/u.md");
    expect(args).toContain("--auto-repair");
    expect(args).toContain("--max-repairs 3");
    expect(args).toContain("--timeout 7200");
    expect(args).toContain("--output C:/out/result.json");
    expect(args).toContain("--base-url http://127.0.0.1:8080");
    expect(args).not.toContain("--mistral-ocr");
  });

  it("adds --mistral-ocr only when OCR is on", () => {
    expect(clientArgs({ ...base, ocrOn: true })).toContain("--mistral-ocr");
  });
});

describe("parseJobId", () => {
  it("reads the job ID from the client log", () => {
    expect(
      parseJobId(
        "INFO Accepted job abc_123; save this ID to resume polling after a disconnect.",
      ),
    ).toBe("abc_123");
    expect(parseJobId("INFO nothing here")).toBeNull();
  });
});

describe("review fixes", () => {
  it("keeps the longest passing quote of an item", () => {
    const bundle = assembleAgenticBundle({
      file: OCR.file,
      items: [
        {
          fieldId: "C1.1a",
          index: 0,
          value: HEAT,
          evidence: [
            { page: 2, quote: "Las olas de calor" },
            {
              page: 2,
              quote: "Las olas de calor afectan a las personas mayores",
            },
          ],
        },
      ],
      badPointers: 0,
      ocr: OCR,
      extractionModel: "gpt-6.1-sol",
    });
    expect(bundle.values[0].source.quote).toBe(
      "Las olas de calor afectan a las personas mayores",
    );
  });

  it("skips a found outcome on an empty field array without a drop", () => {
    const result = {
      data: { "A2.1a": [] },
      fields: [field("/A2.1a", [[1, "La ciudad limita con el Río"]])],
    };
    expect(agenticItems(result)).toEqual({
      items: [],
      badPointers: 0,
      ambiguousItems: 0,
    });
  });

  it("counts populated items whose outcomes are all ambiguous", () => {
    const result = {
      data: { "A1.1": ["a", "b"] },
      fields: [
        { ...field("/A1.1/0", [[1, "q"]]), status: "ambiguous" },
        { ...field("/A1.1/1", [[1, "q"]]), status: "ambiguous" },
        field("/A1.1/1", [[1, "La ciudad limita con el Río"]]),
      ],
    };
    const { items, ambiguousItems } = agenticItems(result);
    expect(items.map((i) => i.index)).toEqual([1]);
    expect(ambiguousItems).toBe(1);
  });

  it("flags an OCR cache made from another PDF", () => {
    expect(ocrMismatch("C:/x/report.pdf", OCR)).toBeNull();
    expect(ocrMismatch("C:/x/other.pdf", OCR)).toContain("report.pdf");
  });

  it("converts a saved envelope the same way as a fresh run", () => {
    const failed = convertEnvelope({
      envelope: { result: null, execution_status: "failed" },
      ocr: OCR,
      ocrOn: false,
      minutes: 0,
    });
    expect(failed.bundle).toBeNull();
    expect(failed.stats.status).toBe("failed");
    const ok = convertEnvelope({
      envelope: {
        result: {
          data: { "A1.1": ["Río de la Plata"] },
          fields: [field("/A1.1/0", [[1, "limita con el Río de la Plata"]])],
        },
        execution_status: "completed",
      },
      ocr: OCR,
      ocrOn: true,
      minutes: 4,
    });
    expect(ok.stats.status).toBe("ok");
    expect(ok.bundle?.values).toHaveLength(1);
    expect(ok.ambiguousItems).toBe(0);
  });

  it.each([
    { execution_status: "repair_error", result: { data: {}, fields: [] } },
    { execution_status: "completed", result: { fields: [] } },
  ])("does not make an unusable saved envelope scoreable (%j)", (envelope) => {
    const converted = convertEnvelope({
      envelope,
      ocr: OCR,
      ocrOn: false,
      minutes: 0,
    });
    expect(converted.stats.status).toBe("failed");
    expect(converted.bundle).toBeNull();
  });

  it("never tells David a failed submission is safe to repeat", () => {
    expect(failureNote(null)).toContain("uncertain");
    expect(failureNote(null)).not.toContain("not submitted");
    expect(failureNote("job_1")).toContain("job_1");
  });
});

describe("v1 rules block", () => {
  const baseline = readFileSync(
    path.join(
      process.cwd(),
      "tests",
      "fixtures",
      "crva-agentic-baseline-prompt.md",
    ),
    "utf8",
  );
  const FAKE: CrvaPromptRule[] = [
    {
      id: "R1",
      kind: "do",
      rule: "Return one item per named drought.",
      fixes: "P3 short items omitted",
      examples: [
        {
          city: "seattle",
          fieldId: "B1.2a",
          page: 12,
          passage: "Droughts reduce the water supply.",
          expected: [
            { name: "Drought", description: "Droughts reduce supply." },
          ],
          goldRows: ["B1.2a/Drought", "B1.2a/Aaa"],
        },
        {
          city: "buenos-aires",
          fieldId: "A2.4a",
          page: 3,
          passage: "El puerto es clave.",
          expected: [{ name: "Puerto", description: "Clave." }],
          goldRows: ["A2.4/Zed"],
        },
      ],
    },
    {
      id: "R2",
      kind: "dont",
      rule: "Do not return a heading as a value.",
      fixes: "P7 heading as a value",
      examples: [
        {
          city: "seattle",
          fieldId: "A2.4a",
          page: 5,
          passage: "Public Health focus area.",
          expected: [],
          goldRows: ["B1.2a/Drought", "A2.4/Public Health"],
        },
      ],
    },
  ];

  function withRules(rules: CrvaPromptRule[], fn: () => void) {
    const saved = CRVA_V1_RULES.splice(0, CRVA_V1_RULES.length, ...rules);
    try {
      fn();
    } finally {
      CRVA_V1_RULES.splice(0, CRVA_V1_RULES.length, ...saved);
    }
  }

  it("v1Rules false gives the baseline prompt byte for byte", () => {
    withRules(FAKE, () => {
      expect(crvaUserPrompt("<role>Default</role>", { v1Rules: false })).toBe(
        baseline,
      );
    });
  });

  it("omits the block when there are no rules", () => {
    withRules([], () => {
      expect(crvaUserPrompt("<role>Default</role>")).not.toContain(
        "<dos_and_donts",
      );
    });
  });

  it("renders the block between granularity_rules and field_guide", () => {
    withRules(FAKE, () => {
      const prompt = crvaUserPrompt("<role>Default</role>");
      const granularity = prompt.indexOf("</granularity_rules>");
      const block = prompt.indexOf('<dos_and_donts version="v1">');
      const guide = prompt.indexOf("<field_guide>");
      expect(granularity).toBeGreaterThan(-1);
      expect(block).toBeGreaterThan(granularity);
      expect(guide).toBeGreaterThan(block);
      expect(prompt).toContain("</dos_and_donts>");
    });
  });

  it("renders passage and expected items, and never the city, gold rows or fixes", () => {
    withRules(FAKE, () => {
      const text = v1RulesMarkdown();
      expect(text).toContain("Return one item per named drought.");
      expect(text).toContain("Droughts reduce the water supply.");
      expect(text).toContain("Page 12");
      expect(text).toContain(
        'Expected B1.2a: [{"name":"Drought","description":"Droughts reduce supply."}]',
      );
      expect(text).toContain("Expected A2.4a: []");
      for (const hidden of [
        "seattle",
        "buenos-aires",
        "B1.2a/Aaa",
        "A2.4/Zed",
        "P3 short items omitted",
      ]) {
        expect(text).not.toContain(hidden);
      }
    });
  });

  it("exampleGoldRows returns the sorted unique rows of one city", () => {
    expect(exampleGoldRows("seattle", FAKE)).toEqual([
      "A2.4/Public Health",
      "B1.2a/Aaa",
      "B1.2a/Drought",
    ]);
    expect(exampleGoldRows("buenos-aires", FAKE)).toEqual(["A2.4/Zed"]);
  });
});

describe("CRVA_V1_RULES (CC-1290)", () => {
  // Gold rows per v0 field in each city, counted once from the baseline scored runs.
  const GOLD_ROWS_PER_FIELD: Record<string, Record<string, number>> = {
    "buenos-aires": {
      "A1.1": 1,
      "A1.2a": 53,
      "A2.1a": 1,
      "A2.4": 13,
      "A2.1b": 6,
      "A2.5a": 7,
      "B1.2a": 6,
      "C1.1a": 2,
      "C1.2a": 11,
      "D1.1a": 6,
      "D1.2a": 4,
      "E1.1a": 11,
    },
    seattle: {
      "A1.1": 1,
      "A1.2a": 216,
      "A2.1a": 1,
      "A2.1b": 7,
      "A2.4": 12,
      "A2.5a": 15,
      "B1.2a": 10,
      "C1.1a": 7,
      "C1.2a": 13,
      "D1.1a": 17,
      "D1.2a": 17,
      "E1.1a": 6,
    },
  };
  const examples = CRVA_V1_RULES.flatMap((r) => r.examples);

  it("has at least one rule and unique ids", () => {
    expect(CRVA_V1_RULES.length).toBeGreaterThan(0);
    const ids = CRVA_V1_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every rule at least one and at most 2 examples", () => {
    for (const rule of CRVA_V1_RULES) {
      expect(rule.examples.length).toBeGreaterThanOrEqual(1);
      expect(rule.examples.length).toBeLessThanOrEqual(2);
    }
  });

  it("names no city or place in a rule", () => {
    const place =
      /buenos aires|caba\b|seattle|puget|river plate|río de la plata|king county|belgrano|duwamish/i;
    for (const rule of CRVA_V1_RULES) expect(rule.rule).not.toMatch(place);
  });

  it("gives each expected item exactly the keys of its field's schema", () => {
    for (const e of examples) {
      const schema = CRVA_ITEM_SCHEMAS[e.fieldId] as JsonObject;
      for (const item of e.expected) {
        if (schema.type === "string") {
          expect(typeof item).toBe("string");
        } else {
          expect(Object.keys(item as object).sort()).toEqual(
            [...schema.required].sort(),
          );
        }
        const category = (item as JsonObject).category;
        if (category !== undefined) {
          expect(CRVA_CAPACITY_CATEGORIES as readonly string[]).toContain(
            category,
          );
        }
      }
    }
  });

  it("takes every number of an expected item from its passage", () => {
    for (const e of examples) {
      const numbers = JSON.stringify(e.expected).match(/\d[\d.,]*\d|\d/g) ?? [];
      for (const n of numbers) {
        expect({ n, found: e.passage.includes(n) }).toEqual({
          n,
          found: true,
        });
      }
    }
  });

  it("writes gold row keys with gold field ids", () => {
    for (const e of examples) {
      for (const key of e.goldRows) {
        expect({ key, adapterId: key.startsWith("A2.4a/") }).toEqual({
          key,
          adapterId: false,
        });
        expect(key).toMatch(/^[A-E]\d\.\d[ab]?\/.+/);
      }
    }
  });

  it("keeps example rows within the limits per field and city", () => {
    for (const city of ["buenos-aires", "seattle"] as const) {
      const perField: Record<string, number> = {};
      for (const key of exampleGoldRows(city)) {
        const field = key.slice(0, key.indexOf("/"));
        perField[field] = (perField[field] ?? 0) + 1;
      }
      for (const [field, used] of Object.entries(perField)) {
        const total = GOLD_ROWS_PER_FIELD[city][field];
        expect({ city, field, known: total !== undefined }).toEqual({
          city,
          field,
          known: true,
        });
        // Under 10 rows: one. Otherwise 10% rounded up. Never the field's only row.
        const cap = total < 10 ? 1 : Math.ceil(total / 10);
        expect({ city, field, ok: used <= cap && used < total }).toEqual({
          city,
          field,
          ok: true,
        });
      }
    }
  });

  it("pins the example gold rows", () => {
    expect(exampleGoldRows("buenos-aires")).toEqual([
      "A1.2a/Ecosistema de Gobierno Abierto BA Data",
      "A1.2a/Información geoespacial del IGN",
      "A1.2a/Infraestructura de Datos Espaciales CABA",
      "A2.5a/Población con IVSD alto y muy alto",
      "B1.2a/Sequías",
      "C1.2a/Inundaciones fluviales y pluviales × Hábitat urbano",
      "C1.2a/Inundaciones fluviales y pluviales × Industria y comercio",
      "E1.1a/Inundaciones costeras (sudestadas) × Educación",
    ]);
    expect(exampleGoldRows("seattle")).toEqual([
      "A1.2a/Appendix A: Extreme precipitation, 2040-2069 and 2070-2099",
      "A1.2a/Appendix A: Sea level rise",
      "A2.1b/Steep slopes (Delridge, Interbay)",
      "A2.5a/Older adults",
      "C1.2a/Wastewater × Coastal flooding and heavy rain (2017 West Point)",
      "D1.1a/Air conditioning and cooling capacity",
      "D1.1a/Transmission system redundancy and design",
      "D1.2a/Lack of air conditioning",
    ]);
  });

  it("numbers each rule after the pattern of the CC-1290 error doc it fixes", () => {
    // P9 (reference step code) is not a prompt problem and has no rule.
    expect(CRVA_V1_RULES.map((r) => r.id)).toEqual([
      "R1",
      "R2",
      "R3",
      "R4",
      "R5",
      "R6",
      "R7",
      "R8",
    ]);
    for (const rule of CRVA_V1_RULES) {
      expect(rule.fixes.startsWith(`P${rule.id.slice(1)} `)).toBe(true);
    }
  });
});

// Magdalena's answer keys of 2026-12-03 read without the PDF open, and she accepted a more
// general capacity rule (2026-12-04).
describe("v1 answer style and capacity scope (CC-1290)", () => {
  const v1 = crvaUserPrompt("x");
  const base = crvaUserPrompt("x", { v1Rules: false });

  it("asks for values readable without the PDF, with no table, figure or page numbers", () => {
    expect(v1).toMatch(/without the PDF open/);
    expect(v1).toMatch(/Do not cite table, figure or page numbers/);
    for (const old of [
      "cite its number and title",
      "figure or table reference",
      "number and title of the boundary or location map",
      "number and title of the location map",
    ]) {
      expect(base).toContain(old);
      expect(v1).not.toContain(old);
    }
    expect(v1).toMatch(/one cell/);
  });

  it("takes capacity statements the report does not call capacity", () => {
    const rule = CRVA_V1_RULES.find((r) => r.id === "R2");
    expect(rule?.rule).toMatch(/does not call it/);
    for (const old of [
      "as the report's adaptive capacity analysis presents it",
      "as the report's adaptive capacity analysis presents them",
      "does not present as adaptive capacity",
      "does not present as a limit to adaptive capacity",
    ]) {
      expect(base).toContain(old);
      expect(v1).not.toContain(old);
    }
    expect(v1).toMatch(/whether or not the report calls/);
  });

  // Gold owner, 2026-12-04: a source reads as author, name and year, one line per source.
  it("asks for one data source per item, not one item per table row", () => {
    const rule = CRVA_V1_RULES.find((r) => r.id === "R3");
    expect(rule?.rule).toMatch(/one item per source/);
    expect(rule?.rule).not.toMatch(/one item per row/);
  });

  // R3 asks for sources outside the reference list, so the A1.2a guide must not exclude them.
  it("lets A1.2a take the sources named outside the reference list", () => {
    const excluded = "without a reference entry";
    expect(base).toContain(excluded);
    expect(v1).not.toContain(excluded);
    expect(v1).toMatch(/appendix table, a source line .* or the methods/);
  });

  it("has no expected example value that cites a table, figure or page", () => {
    for (const rule of CRVA_V1_RULES) {
      for (const e of rule.examples) {
        expect(JSON.stringify(e.expected)).not.toMatch(
          /\b(tabla|figura|table|figure|fig\.|page|página)\s*\d/i,
        );
      }
    }
  });
});
