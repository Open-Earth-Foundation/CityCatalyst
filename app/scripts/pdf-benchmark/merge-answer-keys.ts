/**
 * Merges a second exported answer-key JSON (for example a later workbook) into
 * the local key file.
 *
 *   npx tsx scripts/pdf-benchmark/merge-answer-keys.ts <base.json> <extra.json> <out.json>
 *
 * <out.json> may be <base.json> (in-place merge). An id present in both files
 * is an error and nothing is written. Prints only the ids added, never key
 * content: errors carry fixed texts, never text from the files.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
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

/** Reads an exported key file; errors name the path only, never file text. */
function readKeys(path: string): KeysJson {
  let data: Partial<KeysJson>;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    // A SyntaxError message quotes the input, which here is private key text.
    if (error instanceof SyntaxError)
      throw new Error(`${path} is not valid JSON`);
    throw error;
  }
  const isObject = (value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(data?.files) || !Array.isArray(data?.questions)) {
    throw new Error(`${path} is not an answer-keys file`);
  }
  return data as KeysJson;
}

/**
 * Merges <extraPath> into <basePath> and writes <outPath> (which may be the
 * base). Writes through a temp file so a failure cannot truncate the only
 * local copy of the keys.
 */
export function mergeFiles(
  basePath: string,
  extraPath: string,
  outPath: string,
): { added: string[]; questions: number } {
  if (resolve(outPath) === resolve(extraPath)) {
    throw new Error("<out.json> must not be <extra.json>");
  }
  const base = readKeys(basePath);
  const extra = readKeys(extraPath);
  const merged = mergeAnswerKeys(base, extra);
  const tmpPath = `${outPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(merged, null, 1));
  renameSync(tmpPath, outPath);
  return { added: Object.keys(extra.files), questions: extra.questions.length };
}

if (process.argv[1] && process.argv[1].includes("merge-answer-keys")) {
  const args = process.argv.slice(2);
  if (args.length !== 3) {
    console.error(
      "Usage: merge-answer-keys.ts <base.json> <extra.json> <out.json>",
    );
    process.exit(2);
  }
  try {
    const { added, questions } = mergeFiles(args[0], args[1], args[2]);
    console.log(added.join(", "));
    console.log(`${questions} questions appended`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
