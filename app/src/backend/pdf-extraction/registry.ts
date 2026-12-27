import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import createHttpError from "http-errors";
import * as z from "zod/v4";
import {
  ExtractionStageError,
  UNIT_READING_OTHER,
  UNIT_READING_UNCLEAR,
  type ExtractionAdapter,
} from "./contracts";

export interface AdapterRegistry {
  /** Throws a 400 with code "no_adapter_for_category" for zero or several matches. */
  resolveAdapter(module: string, category: string): ExtractionAdapter;
  /** Throws ExtractionStageError("internal_error") when not registered. */
  getAdapter(id: string, version: string): ExtractionAdapter;
}

export function createRegistry(adapters: ExtractionAdapter[]): AdapterRegistry {
  return {
    resolveAdapter(module, category) {
      const found = adapters.filter((a) =>
        a.matches.some((m) => m.module === module && m.category === category),
      );
      if (found.length !== 1) {
        throw Object.assign(
          createHttpError.BadRequest(
            found.length === 0
              ? `No adapter for ${module}/${category}`
              : `Several adapters match ${module}/${category}`,
          ),
          { code: "no_adapter_for_category" },
        );
      }
      return found[0];
    },
    getAdapter(id, version) {
      const adapter = adapters.find(
        (a) => a.id === id && a.version === version,
      );
      if (!adapter) {
        throw new ExtractionStageError(
          "internal_error",
          `Adapter ${id}@${version} is not registered`,
        );
      }
      return adapter;
    },
  };
}

/**
 * The citation rules every adapter shares. Resolved from the working directory
 * like the adapter folders; the Dockerfile copies this folder into the release image.
 */
const PROVENANCE_PROMPT = path.join(
  process.cwd(),
  "src/backend/pdf-extraction/prompts/provenance.md",
);
const PROVENANCE_HASH_KEY = "core:prompts/provenance.md";

function promptFiles(adapter: ExtractionAdapter): string[] {
  return [adapter.prompt, ...adapter.additionalPrompts];
}

// Just enough of a JSON Schema node to read the scope readings it offers.
interface JsonSchemaNode {
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  anyOf?: JsonSchemaNode[];
  enum?: unknown[];
}

/** The `interpretation.scope` readings the schema offers; empty without the scope claim. */
function offeredScopes(schema: JsonSchemaNode): unknown[] {
  const scope =
    schema.properties?.observations?.items?.properties?.interpretation
      ?.properties?.scope;
  return (scope?.anyOf ?? []).flatMap((branch) => branch.enum ?? []);
}

/** Problems that would make the adapter fail at run time; empty when sound. */
export function checkAdapterRegistration(adapter: ExtractionAdapter): string[] {
  const problems: string[] = [];
  if (!existsSync(PROVENANCE_PROMPT)) {
    problems.push(
      `${adapter.id}: provenance prompt ${PROVENANCE_PROMPT} not found`,
    );
  }
  for (const file of promptFiles(adapter)) {
    if (!existsSync(path.join(adapter.resourceDir, file))) {
      problems.push(`${adapter.id}: prompt file ${file} not found`);
    }
  }
  let scopes: unknown[] = [];
  try {
    scopes = offeredScopes(
      z.toJSONSchema(adapter.outputSchema) as JsonSchemaNode,
    );
  } catch (error) {
    problems.push(
      `${adapter.id}: output schema cannot be converted to JSON Schema (${(error as Error).message})`,
    );
  }
  if (adapter.matches.length === 0) {
    problems.push(`${adapter.id}: matches is empty`);
  }
  if (adapter.fields.length === 0) {
    problems.push(`${adapter.id}: fields is empty`);
  }
  const ids = adapter.fields.map((f) => f.id);
  if (new Set(ids).size !== ids.length) {
    problems.push(`${adapter.id}: duplicate field IDs`);
  }
  // A grouped field is one text part of a structured value; the display key
  // ("A2.1b[0].name") reads its part name after the group prefix.
  for (const field of adapter.fields) {
    if (field.group === undefined) continue;
    if (field.valueKind !== "text") {
      problems.push(
        `${adapter.id}: ${field.id}: a grouped field must be a text field`,
      );
    }
    if (!field.id.startsWith(`${field.group}.`)) {
      problems.push(
        `${adapter.id}: ${field.id}: a grouped field ID must start with "${field.group}."`,
      );
    }
  }
  // Only amounts have a quantity, and an empty list would accept none.
  for (const field of adapter.fields) {
    if (field.acceptedQuantities === undefined) continue;
    if (field.valueKind !== "number") {
      problems.push(
        `${adapter.id}: ${field.id}: acceptedQuantities applies only to a number field`,
      );
    }
    if (field.acceptedQuantities.length === 0) {
      problems.push(`${adapter.id}: ${field.id}: acceptedQuantities is empty`);
    }
  }
  // A scope reading the model is never offered can never be accepted.
  for (const field of adapter.fields) {
    if (field.acceptedScopes?.some((s) => !scopes.includes(s))) {
      problems.push(
        `${adapter.id}: ${field.id}: acceptedScopes lists a reading the schema does not offer`,
      );
    }
  }
  // The unit reading offers both names next to the units of the conversions.
  for (const field of adapter.fields) {
    const rules = field.conversion?.rules;
    if (rules?.has(UNIT_READING_OTHER) || rules?.has(UNIT_READING_UNCLEAR)) {
      problems.push(
        `${adapter.id}: ${field.id}: a conversion unit may not be named "${UNIT_READING_OTHER}" or "${UNIT_READING_UNCLEAR}"`,
      );
    }
  }
  if (!adapter.claims.includes("value")) {
    problems.push(`${adapter.id}: claims must include "value"`);
  }
  return problems;
}

/**
 * Prompt text (shared provenance prompt first, then the adapter files, joined by
 * a blank line) and the sha256 of each file, keyed by relative path.
 */
export function loadAdapterPrompt(adapter: ExtractionAdapter): {
  text: string;
  resourceHashes: Record<string, string>;
} {
  const resourceHashes: Record<string, string> = {};
  const provenance = readFileSync(PROVENANCE_PROMPT);
  resourceHashes[PROVENANCE_HASH_KEY] = createHash("sha256")
    .update(provenance)
    .digest("hex");
  const texts = promptFiles(adapter).map((file) => {
    const bytes = readFileSync(path.join(adapter.resourceDir, file));
    resourceHashes[file] = createHash("sha256").update(bytes).digest("hex");
    return bytes.toString("utf8");
  });
  return {
    text: [provenance.toString("utf8"), ...texts].join("\n\n"),
    resourceHashes,
  };
}
