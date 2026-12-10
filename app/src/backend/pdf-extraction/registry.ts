import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import createHttpError from "http-errors";
import * as z from "zod/v4";
import { ExtractionStageError, type ExtractionAdapter } from "./contracts";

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

function promptFiles(adapter: ExtractionAdapter): string[] {
  return [adapter.prompt, ...adapter.additionalPrompts];
}

/** Problems that would make the adapter fail at run time; empty when sound. */
export function checkAdapterRegistration(adapter: ExtractionAdapter): string[] {
  const problems: string[] = [];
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
  if (!adapter.fieldId) {
    problems.push(`${adapter.id}: fieldId is empty`);
  }
  return problems;
}

/** Prompt text (files joined by a blank line) and the sha256 of each file, keyed by relative path. */
export function loadAdapterPrompt(adapter: ExtractionAdapter): {
  text: string;
  resourceHashes: Record<string, string>;
} {
  const resourceHashes: Record<string, string> = {};
  const texts = promptFiles(adapter).map((file) => {
    const bytes = readFileSync(path.join(adapter.resourceDir, file));
    resourceHashes[file] = createHash("sha256").update(bytes).digest("hex");
    return bytes.toString("utf8");
  });
  return { text: texts.join("\n\n"), resourceHashes };
}
