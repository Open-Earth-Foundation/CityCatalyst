/**
 * Builds the CRVA JSON Schema and user prompt for the pdf-extraction pipeline
 * from the adapter v0 constants (A1.2a also asks for the title), plus detail and
 * granularity rules and a field guide.
 *
 *   npx tsx scripts/crva-agentic-extraction/inputs.ts --pipeline-dir <path to pdf-extraction>
 *
 * Output: app/reports/crva-eval/agentic-extraction-inputs/crva-v0.schema.json and crva-user-prompt.md.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CRVA_CAPACITY_CATEGORIES,
  CRVA_FIELD_IDS,
  CRVA_FIELD_LABELS,
  type CrvaFieldId,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import {
  CRVA_VALUE_RULES,
  CRVA_VALUE_SHAPES,
} from "@/backend/ingest/plugins/ccra/extract-crva-fields";
import { APP_DIR } from "../crva-eval/run-adapter";

const STRING = { type: "string" };
const STRING_LIST = { type: "array", items: STRING };

function objectOf(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const NAMED_ITEM = objectOf({ name: STRING, description: STRING });
const CAPACITY_FACTOR = objectOf({
  category: { type: "string", enum: [...CRVA_CAPACITY_CATEGORIES] },
  factor: STRING,
  description: STRING,
});

/**
 * Value shapes this pipeline asks for: the v0 shapes, except A1.2a, which also asks
 * for the title (the gold keeps it; v0's `name` lost it). convert.ts maps A1.2a back.
 */
export const CRVA_AGENTIC_SHAPES: Record<CrvaFieldId, string> = {
  ...CRVA_VALUE_SHAPES,
  "A1.2a": `{"author": string, "title": string, "year": integer or null, "used_for": string or null}. One item per entry of the reference list or data sources.`,
};

/** JSON Schema of one value per field, mirroring CRVA_AGENTIC_SHAPES (pinned by test). */
export const CRVA_ITEM_SCHEMAS: Record<CrvaFieldId, object> = {
  "A1.1": STRING,
  "A1.2a": objectOf({
    author: STRING,
    title: STRING,
    year: { type: ["integer", "null"] },
    used_for: { type: ["string", "null"] },
  }),
  "A2.1a": STRING,
  "A2.1b": NAMED_ITEM,
  "A2.4a": NAMED_ITEM,
  "A2.5a": NAMED_ITEM,
  "B1.2a": NAMED_ITEM,
  "C1.1a": objectOf({ hazard: STRING, group: STRING, description: STRING }),
  "C1.2a": objectOf({ hazard: STRING, sector: STRING, description: STRING }),
  "D1.1a": CAPACITY_FACTOR,
  "D1.2a": CAPACITY_FACTOR,
  "E1.1a": objectOf({
    title: STRING,
    description: STRING,
    hazards: STRING_LIST,
    affected: STRING_LIST,
  }),
};

export function crvaJsonSchema(): Record<string, unknown> {
  const ids = CRVA_FIELD_IDS as CrvaFieldId[];
  const properties = Object.fromEntries(
    ids.map((id) => [
      id,
      {
        type: "array",
        description: `${CRVA_FIELD_LABELS[id]}. Each item: ${CRVA_AGENTIC_SHAPES[id]}`,
        items: CRVA_ITEM_SCHEMAS[id],
      },
    ]),
  );
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties,
    required: ids,
    additionalProperties: false,
  };
}

/** Round 2 lost most Partial rows to values cut down to a name. */
export const CRVA_DETAIL_RULES: string[] = [
  `- A value keeps every number, date, period, threshold, percentage, cause and figure or table reference that its quote supports.`,
  `- Never shorten a value to a name only. Write the name, then what the report says about it.`,
  `- Where the report points to a figure or table, cite its number and title. Describe its contents only when the quoted text supports the description.`,
  `- Copy risk levels, scores and categories the report assigns. Do not assign your own.`,
  `- Return every item of the report's real lists: references, receptors, vulnerable groups, hazards, capacity factors and limits. For long lists, such as the reference list, keep going until the last entry.`,
  // Wave 1: quotes that joined a table's name cell and description cell failed the quote check.
  `- In a table, the quote is the text of one cell. Put the row's name in the value, not in the quote.`,
];

/**
 * Round 2 merged items that the gold keeps apart; wave 1 then over-split them
 * (one item per scenario, caption-only rows, a system split into its units).
 */
export const CRVA_GRANULARITY_RULES: string[] = [
  `- An item is one hazard × group, hazard × sector or hazard × area combination. Do not merge different combinations into one item.`,
  `- Scenarios, time horizons and the levels per scenario go inside that item's text, never as separate items.`,
  `- Keep the grouping the report uses: hazards, groups or sectors the report treats as one (one heading, one section, one table row) are one item.`,
  `- An item is the unit the report presents. A system, plan or programme described through its components is one item, with the components listed in its text.`,
  `- A table row, caption or heading with no content of its own is not an item. A table summarised by the report is one fact, citing the table.`,
  `- One item per reference, receptor, capacity factor or limit. Do not merge list entries.`,
];

export type CrvaExampleCity = "buenos-aires" | "seattle";

/** A worked example of a v1 rule: a report passage and the items the model should return for it. */
export interface CrvaPromptExample {
  city: CrvaExampleCity;
  /** Adapter field id, such as "A2.4a". */
  fieldId: CrvaFieldId;
  /** Page of the passage in the original PDF. */
  page: number;
  /** Copied from the OCR text of that page. */
  passage: string;
  /** Items in the pipeline shape of `fieldId`; empty for a "do not return this" example. */
  expected: unknown[];
  /** Every gold row the passage supports, as "<gold field id>/<item key>" (`A2.4`, not `A2.4a`). */
  goldRows: string[];
}

export interface CrvaPromptRule {
  /** "R1", "R2", ... */
  id: string;
  kind: "do" | "dont";
  rule: string;
  /** The error pattern this rule fixes (id and name from the CC-1290 error list). Not shown to the model. */
  fixes: string;
  examples: CrvaPromptExample[];
}

/**
 * Do's and don'ts of prompt v1 (CC-1290), one per error pattern of the baseline runs, with
 * worked examples. Each example lists its gold rows, which `exclude-rows.ts` leaves out
 * when the run is scored, so the examples are never graded.
 */
export const CRVA_V1_RULES: CrvaPromptRule[] = [];

/** The gold rows used as examples in one city, sorted and without repeats. */
export function exampleGoldRows(
  city: CrvaExampleCity,
  rules: readonly CrvaPromptRule[] = CRVA_V1_RULES,
): string[] {
  const rows = rules.flatMap((rule) =>
    rule.examples.filter((e) => e.city === city).flatMap((e) => e.goldRows),
  );
  return [...new Set(rows)].sort();
}

/** The rules and their examples as the model sees them: no city, gold rows or error pattern. */
export function v1RulesMarkdown(
  rules: readonly CrvaPromptRule[] = CRVA_V1_RULES,
): string {
  return rules
    .map((rule) =>
      [
        `${rule.kind === "do" ? "Do" : "Don't"}: ${rule.rule}`,
        ...rule.examples.map((e) =>
          [
            `Page ${e.page}:`,
            `<passage>${e.passage}</passage>`,
            `Expected ${e.fieldId}: ${JSON.stringify(e.expected)}`,
          ].join("\n"),
        ),
      ].join("\n\n"),
    )
    .join("\n\n");
}

/** Prompt variants. */
export interface PromptOptions {
  /**
   * v1 do's, don'ts and examples (CC-1290), on unless false; false gives the prompt
   * without them, the baseline of the v1 comparison.
   */
  v1Rules?: boolean;
  /**
   * C1 split (wave 2.7), on unless false: the grouping rule keeps only hazards
   * together, and sectors or groups named together become one item each. Default
   * since BA gold v2 (2026-11-20), which keeps groups named together as separate
   * rows; false gives the wave 2.6 rules.
   */
  c1Split?: boolean;
}

const GROUPING_RULE = CRVA_GRANULARITY_RULES.findIndex((r) =>
  r.startsWith("- Keep the grouping the report uses:"),
);

/** The granularity rules for the given options. */
export function granularityRules(options: PromptOptions = {}): string[] {
  if (options.c1Split === false) return CRVA_GRANULARITY_RULES;
  return CRVA_GRANULARITY_RULES.flatMap((rule, i) =>
    i === GROUPING_RULE
      ? [
          `- Keep the grouping the report uses for hazards: hazards the report treats as one stay one item (one heading, one section).`,
          `- When one passage or table row names several sectors or groups for the same impact, return one item per sector or group, each with the same quote.`,
        ]
      : [rule],
  );
}

const C1_SINGLE: Partial<Record<CrvaFieldId, string>> = {
  "C1.1a": "The group is a single group, never a list.",
  "C1.2a": "The sector is a single sector, never a list.",
};

export interface CrvaFieldGuide {
  definition: string;
  notThis: string;
}

/** What belongs in each field and what does not; round 2 confused C1/D1/E1. */
export const CRVA_FIELD_GUIDE: Record<CrvaFieldId, CrvaFieldGuide> = {
  "A1.1": {
    definition:
      "The area the assessment covers, as the report defines it, with the section that defines it and the number and title of the boundary or location map.",
    notThis:
      "A general description of the city's neighbours or geography (that is A2.1a or A2.1b).",
  },
  "A1.2a": {
    definition:
      "Each entry of the report's reference list, bibliography or data sources: author or institution, full title and year (null when the entry has no date).",
    notThis:
      "The report itself, or a source named only in passing without a reference entry.",
  },
  "A2.1a": {
    definition:
      "The city's location and context: status (capital), region, boundaries, administrative divisions, and the number and title of the location map.",
    notThis:
      "Physical features such as rivers or relief (A2.1b), or the assessment boundary (A1.1).",
  },
  "A2.1b": {
    definition:
      "Physical geography features (rivers, coast, relief, soils) with the figures the report gives and their effect on risk.",
    notThis: "Administrative location (A2.1a) or the hazard itself (B1.2a).",
  },
  "A2.4a": {
    definition:
      "Each sensitive receptor or sector the assessment analyses, with how the report describes or measures it.",
    notThis:
      "Vulnerable population groups (A2.5a) or impacts on the sector (C1.2a).",
  },
  "A2.5a": {
    definition:
      "Each vulnerable group of people, with why the report says it is vulnerable and the numbers it gives (share, people, rate).",
    notThis:
      "A sector or receptor (A2.4a), or an observed impact on the group (C1.1a).",
  },
  "B1.2a": {
    definition:
      "Each hazard the report describes, including secondary hazards it mentions but does not assess in depth, with its definition, thresholds, season or period, and causes as the report states them.",
    notThis: "Impacts of the hazard (C1) or its assessed risk level (E1.1a).",
  },
  "C1.1a": {
    definition:
      "An observed (past) impact of a hazard on a vulnerable group of people (age, gender, income, health), with the event, date and figures.",
    notThis:
      "An impact on a sector, service or the population as a whole (C1.2a), or a projected risk (E1.1a).",
  },
  "C1.2a": {
    definition:
      "An observed (past) impact of a hazard on a sector or receptor (population as a whole, energy, transport, housing, economy), with the event, date and figures.",
    notThis:
      "An impact on a specific vulnerable group (C1.1a), or a projected risk level (E1.1a).",
  },
  "D1.1a": {
    definition:
      "Existing adaptive capacity, as the report's adaptive capacity analysis presents it: institutions, plans, systems, works or resources that help the city respond to hazards.",
    notThis:
      "A weakness or gap (D1.2a), a future measure the report only recommends, or a baseline description of services or infrastructure that the report does not present as adaptive capacity.",
  },
  "D1.2a": {
    definition:
      "Limits to adaptive capacity, as the report's adaptive capacity analysis presents them: what reduces the city's or a group's ability to cope or adapt (social gaps, strained infrastructure, missing data or resources).",
    notThis:
      "Causes of the hazard (rain, wind, sea level, temperature), the hazard's impacts, or a baseline description of the city that the report does not present as a limit to adaptive capacity.",
  },
  "E1.1a": {
    definition:
      "The assessed risk level per hazard × receptor, group or area, from the risk results (tables, maps, text): the level, scenario, time horizon and share of area or elements as the report gives them.",
    notThis:
      "Impact sentences, past events or vulnerability descriptions without an assessed risk level.",
  },
};

/** The field guide for the given fields (all 12 by default). */
export function fieldGuideMarkdown(
  ids: readonly CrvaFieldId[] = CRVA_FIELD_IDS as CrvaFieldId[],
  options: PromptOptions = {},
): string {
  return ids
    .map((id) => {
      const guide = CRVA_FIELD_GUIDE[id];
      return [
        `### ${id} (${CRVA_FIELD_LABELS[id]})`,
        `Belongs: ${guide.definition}${options.c1Split !== false && C1_SINGLE[id] ? ` ${C1_SINGLE[id]}` : ""}`,
        `Does not belong: ${guide.notThis}`,
      ].join("\n");
    })
    .join("\n\n");
}

/**
 * The pipeline's default user prompt plus the v0 value rules (so the v0 quote check is
 * fair), the detail and granularity rules, and the field guide.
 */
export function crvaUserPrompt(
  defaultUserPrompt: string,
  options: PromptOptions = {},
): string {
  const v1 =
    options.v1Rules !== false && CRVA_V1_RULES.length > 0
      ? [`<dos_and_donts version="v1">\n${v1RulesMarkdown()}\n</dos_and_donts>`]
      : [];
  return (
    [
      defaultUserPrompt.trimEnd(),
      `<value_rules>\n${CRVA_VALUE_RULES.join("\n")}\n</value_rules>`,
      `<detail_rules>\n${CRVA_DETAIL_RULES.join("\n")}\n</detail_rules>`,
      `<granularity_rules>\n${granularityRules(options).join("\n")}\n</granularity_rules>`,
      ...v1,
      `<field_guide>\n${fieldGuideMarkdown(undefined, options)}\n</field_guide>`,
    ].join("\n\n") + "\n"
  );
}

async function main() {
  const i = process.argv.indexOf("--pipeline-dir");
  const pipelineDir = i >= 0 ? process.argv[i + 1] : undefined;
  if (!pipelineDir) throw new Error("Missing --pipeline-dir");
  const defaultUserPrompt = await readFile(
    path.join(pipelineDir, "extractor", "prompts", "user.md"),
    "utf8",
  );
  const outDir = path.join(
    APP_DIR,
    "reports",
    "crva-eval",
    "agentic-extraction-inputs",
  );
  await mkdir(outDir, { recursive: true });
  await writeFile(
    path.join(outDir, "crva-v0.schema.json"),
    JSON.stringify(crvaJsonSchema(), null, 2),
  );
  await writeFile(
    path.join(outDir, "crva-user-prompt.md"),
    crvaUserPrompt(defaultUserPrompt),
  );
  console.log(`Wrote ${outDir}`);
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exitCode = 1;
  });
}
