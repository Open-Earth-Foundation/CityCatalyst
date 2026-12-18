/**
 * Leaves named gold rows (and the model values tied to them) out of a scored run, so a
 * prompt that uses those rows as examples is compared with its baseline on the other rows.
 * The scored file is not judged again.
 *
 *   npx tsx scripts/crva-eval/exclude-rows.ts --scored <scored.json> --out <dir> \
 *     (--city <buenos-aires|seattle> | --keys <keys.json>)
 *
 * `--city` leaves out the example rows of the v1 prompt (exampleGoldRows). `keys.json` is an
 * array of "<goldFieldId>/<itemKey>" strings that replaces them. Output: `scored.json`,
 * `excluded.json` and `report.md` (a per-field summary) in `--out`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CRVA_FIELD_IDS } from "@/backend/ingest/plugins/ccra/draft-schema";
import {
  exampleGoldRows,
  type CrvaExampleCity,
} from "../crva-agentic-extraction/inputs";
import { coverage, precision, summarize } from "./report";
import { goldFieldId, type ScoredRow } from "./types";

const rowKey = (r: ScoredRow) => `${goldFieldId(r.fieldId)}/${r.itemKey}`;

/** An extra value's note says "belongs in <key>", optionally followed by the adapter field. */
function pointsAt(row: ScoredRow, key: string): boolean {
  return (
    row.notes === `belongs in ${key}` ||
    row.notes.startsWith(`belongs in ${key}; adapter field `)
  );
}

/**
 * Gold rows named in `keys`, their duplicate rows, and extra values that belong in them
 * move to `excluded`. A key that matches no gold row throws, so a typo cannot drop nothing.
 */
export function excludeRows(
  rows: ScoredRow[],
  keys: readonly string[],
): { kept: ScoredRow[]; excluded: ScoredRow[] } {
  const goldKeys = new Set(
    rows.filter((r) => r.kind === "gold").map((r) => rowKey(r)),
  );
  for (const key of keys) {
    if (!goldKeys.has(key)) throw new Error(`Unknown gold row: ${key}`);
  }
  const named = new Set(keys);
  const isExcluded = (r: ScoredRow) =>
    r.kind === "extra"
      ? keys.some((key) => pointsAt(r, key))
      : named.has(rowKey(r));
  return {
    kept: rows.filter((r) => !isExcluded(r)),
    excluded: rows.filter(isExcluded),
  };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const rate = (r: { hits: number; total: number }) =>
  r.total === 0 ? "n/a" : `${pct(r.hits / r.total)} (${r.hits}/${r.total})`;

function summaryMarkdown(
  city: string,
  rows: ScoredRow[],
  excluded: ScoredRow[],
  keys: readonly string[],
): string {
  const v0 = rows.filter((r) => r.isV0Field);
  const all = summarize(rows, (r) => r.isV0Field);
  const cov = coverage(v0);
  const prec = precision(v0);
  const perField = CRVA_FIELD_IDS.map((id) => {
    const gid = goldFieldId(id);
    const s = summarize(rows, (r) => r.fieldId === id || r.fieldId === gid);
    return `| ${id === gid ? id : `${id} (gold ${gid})`} | ${s.scored} | ${pct(s.shareCorrectAccepted)} | ${pct(s.shareCorrect)} |`;
  });
  return [
    `# Scored run without example rows: ${city}`,
    "",
    `Left out: ${keys.length} gold rows, ${excluded.length} scored rows in total (see excluded.json).`,
    "",
    `v0 fields: ${all.scored} scored rows. Share correct, accepted rule: ${pct(all.shareCorrectAccepted)}. Share correct, full detail: ${pct(all.shareCorrect)}.`,
    `Coverage, accepted rule: ${rate(cov.accepted)}. Coverage, full detail: ${rate(cov.fullDetail)}.`,
    `Precision, accepted rule: ${rate(prec.accepted)}. Precision, full detail: ${rate(prec.fullDetail)}.`,
    "",
    "| Field | Scored rows | Share correct, accepted rule | Share correct, full detail |",
    "| --- | --- | --- | --- |",
    ...perField,
    "",
  ].join("\n");
}

function optionalArg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function argValue(flag: string): string {
  const value = optionalArg(flag);
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}

async function main() {
  const rows = JSON.parse(
    await readFile(argValue("--scored"), "utf8"),
  ) as ScoredRow[];
  const keysFile = optionalArg("--keys");
  const keys = keysFile
    ? (JSON.parse(await readFile(keysFile, "utf8")) as string[])
    : exampleGoldRows(argValue("--city") as CrvaExampleCity);
  const out = argValue("--out");
  const { kept, excluded } = excludeRows(rows, keys);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "scored.json"), JSON.stringify(kept, null, 2));
  await writeFile(
    path.join(out, "excluded.json"),
    JSON.stringify(excluded, null, 2),
  );
  await writeFile(
    path.join(out, "report.md"),
    summaryMarkdown(path.basename(out), kept, excluded, keys),
  );
  console.log(
    `Wrote ${out}: ${kept.length} rows kept, ${excluded.length} left out`,
  );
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
