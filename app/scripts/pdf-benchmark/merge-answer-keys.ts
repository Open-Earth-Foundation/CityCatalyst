/**
 * Merges a second exported answer-key JSON (for example a later workbook) into
 * the local key file.
 *
 *   npx tsx scripts/pdf-benchmark/merge-answer-keys.ts <base.json> <extra.json> <out.json>
 *
 * <out.json> may be <base.json> (in-place merge). An id present in both files
 * is an error and nothing is written. Prints only the ids added, never key
 * content.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";

/** The JSON written by export-answer-keys.ts. */
export type KeysJson = {
  files: Record<string, KeyFile>;
  questions: Record<string, string>[];
};

export function mergeAnswerKeys(base: KeysJson, extra: KeysJson): KeysJson {
  for (const id of Object.keys(extra.files)) {
    if (id in base.files) throw new Error(`${id} is already in the base file`);
  }
  return {
    files: { ...base.files, ...extra.files },
    questions: [...base.questions, ...extra.questions],
  };
}

const readKeys = (path: string) =>
  JSON.parse(readFileSync(path, "utf8")) as KeysJson;

if (process.argv[1] && process.argv[1].includes("merge-answer-keys")) {
  const args = process.argv.slice(2);
  if (args.length !== 3) {
    console.error(
      "Usage: merge-answer-keys.ts <base.json> <extra.json> <out.json>",
    );
    process.exit(2);
  }
  const [basePath, extraPath, outPath] = args;
  // The extra file is the only input that must survive: never overwrite it.
  if (resolve(outPath) === resolve(extraPath)) {
    console.error("<out.json> must not be <extra.json>");
    process.exit(1);
  }
  const extra = readKeys(extraPath);
  try {
    const merged = mergeAnswerKeys(readKeys(basePath), extra);
    writeFileSync(outPath, JSON.stringify(merged, null, 1));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  console.log(Object.keys(extra.files).join(", "));
  console.log(`${extra.questions.length} questions appended`);
}
