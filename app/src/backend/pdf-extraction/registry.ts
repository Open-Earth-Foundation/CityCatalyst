import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import createHttpError from "http-errors";
import * as z from "zod/v4";
import {
  ExtractionStageError,
  READING_UNCLEAR,
  UNIT_READING_OTHER,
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

/** The keys of `printed` that the core reads itself. */
const CORE_NAMES: readonly string[] = ["value", "unit", "scale"];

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
  try {
    z.toJSONSchema(adapter.outputSchema);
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
  // Only amounts have a quantity, an empty list would accept nothing, and an
  // unclear statement is never accepted: the model says it cannot tell.
  for (const field of adapter.fields) {
    const { statements, quantities } = field.accepts ?? {};
    if (quantities !== undefined && field.valueKind !== "number") {
      problems.push(
        `${adapter.id}: ${field.id}: accepts.quantities applies only to a number field`,
      );
    }
    if (quantities?.length === 0) {
      problems.push(`${adapter.id}: ${field.id}: accepts.quantities is empty`);
    }
    if (statements?.length === 0) {
      problems.push(`${adapter.id}: ${field.id}: accepts.statements is empty`);
    }
    if (statements?.includes("unclear")) {
      problems.push(
        `${adapter.id}: ${field.id}: accepts.statements may not list "unclear"`,
      );
    }
  }
  const attributeIds = adapter.attributes.map((a) => a.id);
  if (new Set(attributeIds).size !== attributeIds.length) {
    problems.push(`${adapter.id}: duplicate attribute IDs`);
  }
  for (const { id, options, accepted } of adapter.attributes) {
    if (CORE_NAMES.includes(id)) {
      problems.push(`${adapter.id}: attribute "${id}" uses a name of the core`);
    }
    // Neither is given, or both list something.
    if ((options || accepted) && !(options?.length && accepted?.length)) {
      problems.push(`${adapter.id}: ${id}: options and accepted go together`);
    }
    // A reading the model is never offered can never be accepted.
    if (options && accepted?.some((reading) => !options.includes(reading))) {
      problems.push(
        `${adapter.id}: ${id}: accepted lists a reading that options does not`,
      );
    }
    if (options?.includes(READING_UNCLEAR)) {
      problems.push(
        `${adapter.id}: ${id}: options may not list "${READING_UNCLEAR}"`,
      );
    }
  }
  // The unit reading offers both names next to the units of the conversions.
  for (const field of adapter.fields) {
    if (field.conversion && field.valueKind !== "number") {
      problems.push(
        `${adapter.id}: ${field.id}: conversion applies only to a number field`,
      );
    }
    const rules = field.conversion?.rules;
    if (rules?.has(UNIT_READING_OTHER) || rules?.has(READING_UNCLEAR)) {
      problems.push(
        `${adapter.id}: ${field.id}: a conversion unit may not be named "${UNIT_READING_OTHER}" or "${READING_UNCLEAR}"`,
      );
    }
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
