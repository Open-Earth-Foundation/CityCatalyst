/**
 * Classifies the GPC reference of agent rows that came with none (CC-1378),
 * checks every answer in code, and writes a new rows-dir in which only
 * accepted references are filled in. The benchmark then scores that folder
 * with the existing approve and scorer (`--pipeline precomputed --rows-dir`).
 *
 * Run from app/:
 *   npx tsx scripts/gpc-classify/run.ts --rows-dir <in> --out <dir> --cases C-015,C-016
 *
 * Reads <in>/manifest.json and its result files (each checked against its
 * sha256). Writes <out>/results/*.json, <out>/manifest.json (same entries, new
 * sha256) and <out>/audit.json (model, effort, prompt and taxonomy hashes,
 * token usage, and per row the check code, the accepted reference and the raw
 * answer). Needs OPENAI_API_KEY (.env). Prints only case ids, counts and
 * codes: never labels, quotes, values or references.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import env from "@next/env";
import { createLLMClient } from "@/backend/llm/client";
import { loadLLMConfig } from "@/backend/llm/config";
import type { LLMMessage, LLMReasoningEffort } from "@/backend/llm/types";
import {
  checkClassification,
  type CheckCode,
  type Classification,
} from "./check";
import { CLASSIFY_SCHEMA, buildMessages, promptSha256 } from "./prompt";
import { nullRefRows } from "./rows";
import { envelopeRef, loadEnvelopeRefs, loadTaxonomy } from "./taxonomy";

export const MODEL = "gpt-6.1-sol";
export const EFFORT: LLMReasoningEffort = "medium";

export type AuditRow = {
  rowIndex: number;
  code: CheckCode | "call_failed";
  level: Classification["level"] | null;
  duplicateRef: boolean;
  acceptedRef: string | null;
  /** The form written to the envelope (I.1.x as I.1); null when it has none (II.x). */
  writtenRef: string | null;
  raw: unknown;
  /** The call's error message when the call threw. */
  error?: string;
};

type Envelope = {
  result: {
    city?: string;
    data: {
      reporting_year: number | null;
      rows: { gpc_ref: string | null }[];
    };
  };
};

const isClassification = (value: unknown): value is Classification => {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    (c.ref === null || typeof c.ref === "string") &&
    ["full", "partial", "none"].includes(c.level as string) &&
    (c.evidenceQuote === null || typeof c.evidenceQuote === "string") &&
    (c.evidencePage === null || Number.isInteger(c.evidencePage)) &&
    typeof c.reason === "string"
  );
};

/**
 * Classifies every row with `gpc_ref: null` and returns a copy of the envelope
 * in which only the accepted references are set, in the envelope's form. A failed call or an answer
 * that is not a Classification leaves its row unchanged (`call_failed`).
 */
export async function classifyCase(
  envelope: unknown,
  deps: {
    complete: (msgs: LLMMessage[]) => Promise<unknown>;
    refs: Set<string>;
    taxonomyText?: string;
    envelopeRefs?: Set<string>;
  },
): Promise<{ envelope: unknown; audit: AuditRow[] }> {
  const out = structuredClone(envelope) as Envelope;
  const { data, city } = out.result;
  const presentRefs = new Set(
    data.rows.map((r) => r.gpc_ref).filter((r): r is string => r !== null),
  );
  const taxonomyText = deps.taxonomyText ?? loadTaxonomy().text;
  const allowed = deps.envelopeRefs ?? loadEnvelopeRefs();
  const audit: AuditRow[] = [];
  for (const row of nullRefRows(envelope)) {
    const messages = buildMessages(
      row,
      { city: city ?? "not stated", year: data.reporting_year },
      taxonomyText,
    );
    let raw: unknown = null;
    let error: string | undefined;
    try {
      raw = await deps.complete(messages);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (!isClassification(raw)) {
      audit.push({
        rowIndex: row.rowIndex,
        code: "call_failed",
        level: null,
        duplicateRef: false,
        acceptedRef: null,
        writtenRef: null,
        raw,
        ...(error !== undefined ? { error } : {}),
      });
      continue;
    }
    const { acceptedRef, code } = checkClassification(row, raw, deps.refs);
    const writtenRef =
      acceptedRef === null ? null : envelopeRef(acceptedRef, allowed);
    if (writtenRef !== null) data.rows[row.rowIndex].gpc_ref = writtenRef;
    audit.push({
      rowIndex: row.rowIndex,
      code,
      level: raw.level,
      duplicateRef: writtenRef !== null && presentRefs.has(writtenRef),
      acceptedRef,
      writtenRef,
      raw,
    });
  }
  return { envelope: out, audit };
}

type ManifestEntry = {
  case_id: string;
  attempt: number;
  file: string;
  sha256: string;
  city?: string;
};

function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(name);
    if (i < 0 || !argv[i + 1]) throw new Error(`missing ${name}`);
    return argv[i + 1];
  };
  return {
    rowsDir: path.resolve(get("--rows-dir")),
    out: path.resolve(get("--out")),
    cases: get("--cases")
      .split(",")
      .map((c) => c.trim()),
  };
}

const sha256 = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");

async function main() {
  env.loadEnvConfig(process.cwd());
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(
    fs.readFileSync(path.join(args.rowsDir, "manifest.json"), "utf8"),
  ) as { entries: ManifestEntry[] } & Record<string, unknown>;
  const entries = manifest.entries.filter((e) =>
    args.cases.includes(e.case_id),
  );
  const missing = args.cases.filter(
    (c) => !entries.some((e) => e.case_id === c),
  );
  if (missing.length)
    throw new Error(`no manifest entry for ${missing.join(",")}`);

  const config = loadLLMConfig();
  config.models.pdf_extraction = { name: MODEL, reasoningEffort: EFFORT };
  // The OpenAI API itself: a local LLM_BASE_URL (for example a router) may
  // not accept the OpenAI key.
  config.baseURL = undefined;
  const client = createLLMClient(config);
  const usage = { promptTokens: 0, completionTokens: 0, reasoningTokens: 0 };
  const complete = async (messages: LLMMessage[]) => {
    const result = await client.complete({
      use: "pdf_extraction",
      messages,
      jsonSchema: { name: "gpc_classification", schema: CLASSIFY_SCHEMA },
    });
    usage.promptTokens += result.usage?.promptTokens ?? 0;
    usage.completionTokens += result.usage?.completionTokens ?? 0;
    usage.reasoningTokens += result.usage?.reasoningTokens ?? 0;
    return JSON.parse(result.content);
  };
  const { refs, sha256: taxonomySha256, text: taxonomyText } = loadTaxonomy();

  fs.mkdirSync(path.join(args.out, "results"), { recursive: true });
  const outEntries: ManifestEntry[] = [];
  const auditRows: ({ caseId: string; attempt: number } & AuditRow)[] = [];
  for (const entry of entries) {
    const bytes = fs.readFileSync(path.join(args.rowsDir, entry.file));
    if (sha256(bytes) !== entry.sha256)
      throw new Error(
        `hash mismatch: ${entry.case_id} attempt ${entry.attempt}`,
      );
    const { envelope, audit } = await classifyCase(
      JSON.parse(bytes.toString("utf8")),
      { complete, refs, taxonomyText },
    );
    const text = JSON.stringify(envelope, null, 2);
    fs.writeFileSync(path.join(args.out, entry.file), text);
    outEntries.push({ ...entry, sha256: sha256(text) });
    auditRows.push(
      ...audit.map((a) => ({
        caseId: entry.case_id,
        attempt: entry.attempt,
        ...a,
      })),
    );
    const codes: Record<string, number> = {};
    for (const a of audit) codes[a.code] = (codes[a.code] ?? 0) + 1;
    const accepted = audit.filter((a) => a.acceptedRef !== null).length;
    const written = audit.filter((a) => a.writtenRef !== null).length;
    const duplicates = audit.filter((a) => a.duplicateRef).length;
    console.log(
      `${entry.case_id} attempt ${entry.attempt}: ${audit.length} rows, ${accepted} accepted, ${written} written, ${duplicates} duplicate refs, codes ${JSON.stringify(codes)}`,
    );
  }

  fs.writeFileSync(
    path.join(args.out, "manifest.json"),
    JSON.stringify(
      { ...manifest, entries: outEntries, envelope_count: outEntries.length },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(args.out, "audit.json"),
    JSON.stringify(
      {
        model: MODEL,
        effort: EFFORT,
        promptSha256: promptSha256(),
        taxonomySha256,
        sourceRowsDir: args.rowsDir,
        cases: args.cases,
        usage,
        rows: auditRows,
      },
      null,
      2,
    ),
  );
  console.log(
    `usage: ${usage.promptTokens} prompt, ${usage.completionTokens} completion (${usage.reasoningTokens} reasoning) tokens`,
  );
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
