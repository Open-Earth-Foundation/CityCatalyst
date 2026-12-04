/**
 * The fixed classification prompt and its strict output schema (CC-1378).
 * The prompt text lives in prompts/classify.md; its hash, with the schema,
 * identifies the prompt version in the audit.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LLMMessage } from "@/backend/llm/types";
import type { NullRefRow } from "./rows";

const PROMPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "prompts/classify.md",
);

export const CLASSIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ref", "level", "evidenceQuote", "evidencePage", "reason"],
  properties: {
    ref: { type: ["string", "null"] },
    level: { type: "string", enum: ["full", "partial", "none"] },
    evidenceQuote: { type: ["string", "null"] },
    evidencePage: { type: ["integer", "null"] },
    reason: { type: "string" },
  },
} as const;

const promptTemplate = () => fs.readFileSync(PROMPT_PATH, "utf8");

/** One line per pinned reference: ref | sector / subsector / subcategory | scope. */
export function taxonomyLines(taxonomyText: string): string {
  const entries = JSON.parse(taxonomyText) as {
    gpcRefNo: string;
    sector: string;
    subsector: string;
    subcategoryName: string;
    scope: number;
  }[];
  return entries
    .map(
      (e) =>
        `${e.gpcRefNo} | ${e.sector} / ${e.subsector} / ${e.subcategoryName} | scope ${e.scope}`,
    )
    .join("\n");
}

export function promptSha256(): string {
  return createHash("sha256")
    .update(promptTemplate())
    .update(JSON.stringify(CLASSIFY_SCHEMA))
    .digest("hex");
}

export function buildMessages(
  row: NullRefRow,
  ctx: { city: string; year: number | null },
  taxonomyText: string,
): LLMMessage[] {
  const system = promptTemplate().replace(
    "{{TAXONOMY}}",
    taxonomyLines(taxonomyText),
  );
  const quotes =
    row.evidence.length === 0
      ? "(no quotes saved)"
      : // Raw text, not JSON-escaped: the check compares the model's copy with it.
        row.evidence
          .map((e, i) => `Quote ${i + 1} (page ${e.pdfPage}):\n${e.quote}`)
          .join("\n\n");
  const user = [
    `City: ${ctx.city}`,
    `Inventory year: ${ctx.year ?? "not stated"}`,
    `Row label: ${JSON.stringify(row.sourceLabel)}`,
    `Scope stated by the extraction step: ${row.scope ?? "none"}`,
    "Saved quotes:",
    quotes,
  ].join("\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
