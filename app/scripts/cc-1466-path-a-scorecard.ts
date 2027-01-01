/**
 * CC-1466: one scorecard for both historical folders (C40 library and GCoM).
 *
 * Step 1 (--parse) reads the files through Path A, without writing to the
 * database or the Data Store, and saves what was imported next to what the
 * file's own results say. Step 2 (scoring) works from those saved results.
 *
 * Output stays in the shared folder (not git):
 *   %USERPROFILE%\\Downloads\\cc-1466-scorecard\\
 *
 *   npx tsx scripts/cc-1466-path-a-scorecard.ts --parse c40
 *   npx tsx scripts/cc-1466-path-a-scorecard.ts --parse gcom   (every spreadsheet)
 *   add --resume to keep finished files, --only "Toronto,Rome" to re-read some
 *   npx tsx scripts/cc-1466-path-a-scorecard.ts --score        (fills a copy of the sheet)
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import Excel from "exceljs";
import {
  parseAll,
  ROOT as GCOM_ROOT,
  runWorker,
  type FileResult,
  type RefCell,
} from "./cc-1456-gcom-backtest";
import {
  argValue,
  csvEscape,
  exportKey,
  hasFlag,
  loadExport,
  withinTol,
  yearFromLabel,
  type ExportYear,
} from "./cc-1456-c40-library-backtest";

const DOWNLOADS = path.join(
  process.env.USERPROFILE ?? process.env.HOME ?? "",
  "Downloads",
);
const OUT_DIR = path.join(DOWNLOADS, "cc-1466-scorecard");
const ROOTS = {
  c40: path.join(DOWNLOADS, "drive-download-20261217T100454Z-1-001"),
  gcom: GCOM_ROOT,
};
type Source = keyof typeof ROOTS;

const resultsPath = (source: Source) =>
  path.join(OUT_DIR, `${source}-files.json`);

async function loadResults(source: Source): Promise<FileResult[]> {
  return existsSync(resultsPath(source))
    ? JSON.parse(await readFile(resultsPath(source), "utf8"))
    : [];
}

async function parseSource(source: Source): Promise<void> {
  const root = ROOTS[source];
  const only = (argValue("--only") ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(
      (e) =>
        e.isFile() &&
        /\.(xlsx|xlsm|xlsb|xls|csv)$/i.test(e.name) &&
        !e.name.startsWith("~$") &&
        // The export and the library list sit next to the C40 folders.
        e.parentPath !== root,
    )
    .map((e) => path.join(e.parentPath, e.name))
    .filter(
      (f) => !only.length || only.some((p) => f.toLowerCase().includes(p)),
    );
  const saved =
    hasFlag("--resume") || only.length ? await loadResults(source) : [];
  const results = saved.filter(
    (r) => !only.length || !files.includes(path.join(root, r.file)),
  );
  const finished = new Set(results.map((r) => path.join(root, r.file)));
  const todo = files.filter((f) => !finished.has(f));
  await mkdir(OUT_DIR, { recursive: true });
  const save = () =>
    writeFile(resultsPath(source), JSON.stringify(results, null, 1), "utf8");
  console.log(`${source}: ${todo.length} files to parse, ${results.length} kept`);
  let count = 0;
  await parseAll(root, todo, async (r) => {
    results.push(r);
    count++;
    console.log(
      `[${count}/${todo.length}] ${r.result} ${r.cause} | ${r.layout} ${r.version} | rows=${r.rows} ${r.ms}ms | ${r.file}`,
    );
    if (count % 25 === 0) await save();
  });
  await save();
  console.log(`Finished ${source}: ${results.length} files`);
}

const SHEET = path.join(DOWNLOADS, "Historical_inventory_import_overview.xlsx");

/** Reference groups of the "Ref groups" tab. VI.1 and credits are not scored. */
const GROUPS = {
  basic: /^(I\.\d\.[12]|II\.\d\.[12]|III\.\d\.[12])$/,
  basicPlus: /^(I\.\d\.3|II\.\d\.3|IV\.[12]|V\.[123])$/,
  territorial: /^(I\.4\.4|III\.\d\.3)$/,
};
type Group = keyof typeof GROUPS;
const ALL_REFS = Object.values(GROUPS);

interface Tally {
  hit: number;
  of: number;
}
const tally = (): Tally => ({ hit: 0, of: 0 });

/** One comparison of an import with a reference (block A or B). */
interface Block {
  refs: Record<Group, Tally>;
  notation: Tally;
  /** Null when the reference has no BASIC total to compare with. */
  basicWithin: boolean | null;
  basicImport: number;
  basicReference: number | null;
  misses: string[];
  /** Values we import that the reference does not have. */
  extra: Tally;
}

interface Scored {
  source: Source;
  result: FileResult;
  name: string;
  /** Rows of Stefania's sheet this file counts in. */
  rows: number[];
  city: string;
  year: string;
  copyOf: string | null;
  a: Block | null;
  b: Block | null;
  noExport: boolean;
}

function compare(
  imported: Record<string, RefCell>,
  reference: Record<string, RefCell>,
  statedBasic: number | null,
): Block {
  const block: Block = {
    refs: { basic: tally(), basicPlus: tally(), territorial: tally() },
    notation: tally(),
    basicWithin: null,
    basicImport: 0,
    basicReference: null,
    misses: [],
    extra: tally(),
  };
  let referenceSum = 0;
  for (const [ref, cell] of Object.entries(reference)) {
    const group = (Object.keys(GROUPS) as Group[]).find((g) =>
      GROUPS[g].test(ref),
    );
    if (!group) continue;
    const ours = imported[ref];
    if (group === "basic") referenceSum += cell.value;
    if (cell.value) {
      const ok = !!ours?.value && withinTol(ours.value, cell.value);
      block.refs[group].of++;
      if (ok) block.refs[group].hit++;
      else
        block.misses.push(
          `${ref} ${Math.round(ours?.value ?? 0)} vs ${Math.round(cell.value)}`,
        );
    }
    if (cell.notation && cell.notation !== "X") {
      block.notation.of++;
      if (ours?.notation === cell.notation) block.notation.hit++;
    }
  }
  for (const [ref, cell] of Object.entries(imported)) {
    if (!cell.value || !ALL_REFS.some((re) => re.test(ref))) continue;
    block.extra.of++;
    if (!reference[ref]?.value) block.extra.hit++;
    if (GROUPS.basic.test(ref)) block.basicImport += cell.value;
  }
  // Some references state 0 although their own refs have values.
  block.basicReference = statedBasic || referenceSum || null;
  if (block.basicReference) {
    block.basicWithin = withinTol(block.basicImport, block.basicReference);
  }
  return block;
}

/**
 * The import, with references added up the way eCRF_2 does: one line for
 * fugitive emissions (I.7.1 + I.8.1), and an industry line that holds I.3 plus
 * I.4 and/or I.6, depending on how the city filled in the template.
 */
function likeEcrf2(
  cells: Record<string, RefCell>,
  summary: Record<string, RefCell>,
): Record<string, RefCell> {
  const out = { ...cells };
  const value = (ref: string) => cells[ref]?.value ?? 0;
  const merge = (into: string, refs: string[]) => {
    for (const ref of refs) delete out[ref];
    out[into] = {
      value: [into, ...refs].reduce((sum, ref) => sum + value(ref), 0),
      notation: cells[into]?.notation ?? null,
    };
  };
  if (cells["I.8.1"]) merge("I.7.1", ["I.8.1"]);
  for (const scope of [1, 2, 3]) {
    const industry = `I.3.${scope}`;
    const target = summary[industry]?.value;
    if (!target) continue;
    const energy = `I.4.${scope}`;
    const other = `I.6.${scope}`;
    const parts = [[], [energy], [other], [energy, other]].find((refs) =>
      withinTol(
        [industry, ...refs].reduce((sum, ref) => sum + value(ref), 0),
        target,
      ),
    );
    if (parts?.length) merge(industry, parts);
  }
  return out;
}

function blockA(r: FileResult): Block | null {
  if (r.result !== "imported") return null;
  if (r.own) return compare(r.imported, r.own, r.ownBasic);
  // Some exports have an empty eCRF_2: nothing to compare with.
  if (r.ecrf2 && Object.values(r.ecrf2).some((cell) => cell.value)) {
    return compare(likeEcrf2(r.imported, r.ecrf2), r.ecrf2, null);
  }
  return null;
}

const cellText = (cell: Excel.Cell): string => {
  const value = cell.value as unknown;
  if (value == null) return "";
  if (typeof value === "object") {
    const v = value as {
      result?: unknown;
      text?: unknown;
      richText?: Array<{ text: string }>;
    };
    return String(
      v.richText?.map((t) => t.text).join("") ?? v.result ?? v.text ?? "",
    );
  }
  return String(value);
};

/** Files tab rows by source, folder and file name. */
interface ListedFile {
  city: string;
  year: string;
  adapter: string;
  path: string;
  libraryRow: number | null;
}

function readFilesTab(wb: Excel.Workbook): Map<string, ListedFile> {
  const ws = wb.getWorksheet("Files")!;
  const map = new Map<string, ListedFile>();
  for (let r = 2; r <= ws.rowCount; r++) {
    const cell = (c: number) => cellText(ws.getRow(r).getCell(c)).trim();
    if (!cell(4)) continue;
    map.set(`${cell(2).toLowerCase()}|${cell(3)}|${cell(4)}`, {
      city: cell(5),
      year: cell(6),
      path: cell(12),
      adapter: cell(13),
      libraryRow: Number(cell(15)) || null,
    });
  }
  return map;
}

/** Rows of the C40 tab by library format label; 22 = not stated, 24 = "unknown". */
const C40_ROWS: Record<string, number> = {
  "CIRIS-0.9": 13,
  "CIRIS-1.9": 14,
  "CIRIS-2.0": 15,
  "CIRIS-2.1": 16,
  "CIRIS-2.2": 17,
  "CIRIS-2.3": 18,
  "CIRIS-2.4": 19,
  "CIRIS-2.5": 20,
  "CIRIS-2.6": 21,
  "CIRIS-unknown": 22,
  "CIRIS-version-unknown": 22,
  CIRIS: 22,
  "C40-reporting-tool": 23,
  unknown: 24,
};
const GCOM_VERSION_ROWS: Record<string, number> = {
  "0.9": 12,
  "1.9": 13,
  "2.0": 14,
  "2.1": 15,
  "2.2": 16,
  "2.3": 17,
  "2.4": 18,
  "2.5": 19,
  "2.6": 20,
};
const GCOM_FOLDER_ROWS: Record<string, number> = {
  CIRIS: 11,
  "CRF-eCRF": 22,
  GPC: 23,
};

/** Library files that hold another city or year, listed in the README tab. */
const WRONG_INVENTORY = [
  "Phoenix_2024_inventory_CIRIS-2.6.xlsx",
  "Curitiba_2021_inventory_CIRIS-2.6.xlsm",
];

/** Export year of a file. A label with a range follows the file's own year. */
function exportOf(
  exports: Map<string, ExportYear>,
  city: string,
  label: string,
  ownYear: number | null,
): ExportYear | undefined {
  const years = [...label.matchAll(/(?:19|20)\d{2}/g)].map((m) => Number(m[0]));
  const own =
    years.length > 1 && ownYear && ownYear > years[0]!
      ? exports.get(exportKey(city, ownYear))
      : undefined;
  const year = yearFromLabel(label);
  return own ?? (year ? exports.get(exportKey(city, year)) : undefined);
}

async function readLibrary(): Promise<
  Map<number, { format: string; city: string; year: string }>
> {
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(path.join(ROOTS.c40, "Export_File library.xlsx"));
  const ws = wb.getWorksheet("manifest")!;
  const map = new Map<number, { format: string; city: string; year: string }>();
  for (let r = 2; r <= ws.rowCount; r++) {
    const cell = (c: number) => cellText(ws.getRow(r).getCell(c)).trim();
    map.set(r, { city: cell(2), year: cell(4), format: cell(5) });
  }
  return map;
}

function scoreAll(
  results: Record<Source, FileResult[]>,
  listed: Map<string, ListedFile>,
  library: Map<number, { format: string; city: string; year: string }>,
  exports: Map<string, ExportYear>,
): Scored[] {
  const scored: Scored[] = [];
  for (const source of ["c40", "gcom"] as const) {
    const seen = new Map<string, string>();
    for (const result of [...results[source]].sort((x, y) =>
      x.file.localeCompare(y.file),
    )) {
      const name = path.basename(result.file);
      const entry = listed.get(`${source}|${result.folder}|${name}`);
      const row = entry?.libraryRow ? library.get(entry.libraryRow) : undefined;
      const rows: number[] = [];
      if (source === "c40") {
        const target = C40_ROWS[row?.format ?? ""];
        if (target && (target !== 24 || /ciris/i.test(name))) rows.push(target);
      } else {
        const folder = GCOM_FOLDER_ROWS[result.folder];
        if (folder) rows.push(folder);
        if (entry?.adapter === "CIRIS") {
          rows.push(GCOM_VERSION_ROWS[result.version] ?? 21);
        }
        if (
          entry?.adapter === "C40/GPC reporting tool" &&
          result.folder === "GPC"
        ) {
          rows.push(24);
        }
        if (entry?.adapter === "NICCDIES" && result.folder === "Country-specific") {
          rows.push(28);
        }
      }
      const copyOf = seen.get(result.sha) ?? null;
      if (result.sha && !copyOf) seen.set(result.sha, name);
      const city = row?.city || entry?.city || "";
      const year = row?.year || entry?.year || "";
      const exported =
        source === "c40" && !WRONG_INVENTORY.includes(name)
          ? exportOf(exports, city, year, result.year)
          : undefined;
      const cells: Record<string, RefCell> = {};
      for (const [ref, cell] of exported?.cells ?? []) {
        cells[ref] = { value: cell.value ?? 0, notation: cell.notation };
      }
      scored.push({
        source,
        result,
        name,
        rows,
        city,
        year,
        copyOf,
        a: blockA(result),
        b:
          exported && result.result === "imported"
            ? compare(result.imported, cells, exported.basic)
            : null,
        noExport: source === "c40" && !exported,
      });
    }
  }
  return scored;
}

interface RowSummary {
  files: number;
  read: number;
  copies: number;
  a: Summary;
  b: Summary;
  kept: Record<"activity" | "gas" | "factor" | "source", Tally | null>;
  /** Activity amounts among the rows that were imported. */
  activityImported: Tally;
}
interface Summary {
  files: number;
  basic: Tally;
  basicPlus: Tally;
  territorial: Tally;
  notation: Tally;
  basicTotal: Tally;
  extra: Tally;
}

const add = (to: Tally, from: Tally) => {
  to.hit += from.hit;
  to.of += from.of;
};
const rate = (t: Tally): number | null => (t.of ? t.hit / t.of : null);

function sumBlocks(blocks: Array<Block | null>): Summary {
  const out: Summary = {
    files: 0,
    basic: tally(),
    basicPlus: tally(),
    territorial: tally(),
    notation: tally(),
    basicTotal: tally(),
    extra: tally(),
  };
  for (const block of blocks) {
    if (!block) continue;
    out.files++;
    for (const g of Object.keys(GROUPS) as Group[]) add(out[g], block.refs[g]);
    add(out.notation, block.notation);
    add(out.extra, block.extra);
    if (block.basicWithin != null) {
      add(out.basicTotal, { hit: block.basicWithin ? 1 : 0, of: 1 });
    }
  }
  return out;
}

/** Copies count as read, but only once for accuracy. */
function summarise(files: Scored[]): RowSummary {
  const read = files.filter((f) => f.result.result === "imported");
  const unique = read.filter((f) => !f.copyOf);
  type Field = keyof NonNullable<FileResult["fieldCounts"]>;
  const field = (key: Field, of: "had" | "hadImported" = "had"): Tally => {
    const t = tally();
    for (const f of unique) {
      const c = f.result.fieldCounts?.[key];
      if (c) add(t, { hit: c.kept, of: c[of] });
    }
    return t;
  };
  const lower = (x: Tally, y: Tally): Tally | null => {
    const options = [x, y].filter((t) => t.of);
    return options.sort((p, q) => rate(p)! - rate(q)!)[0] ?? null;
  };
  return {
    files: files.length,
    read: read.length,
    copies: read.length - unique.length,
    a: sumBlocks(unique.map((f) => f.a)),
    b: sumBlocks(unique.map((f) => f.b)),
    kept: {
      activity: lower(field("activityPct"), field("unitPct")),
      gas: lower(field("gasPct"), tally()),
      factor: lower(field("factorPct"), tally()),
      source: lower(field("sourcePct"), field("qualityPct")),
    },
    activityImported: field("activityPct", "hadImported"),
  };
}

const GREEN = "FFE2F0D9"; // was empty
const ORANGE = "FFFCE4D6"; // had another number

/** Why the remaining references miss, by row (full run of 31 Dec 2026). */
const EXPORT_GAP = (same: number, of: number, cities: string) =>
  `Block B: in ${same} of the ${of} missed refs our value equals the file's own results table, so the export differs from the file. Most: ${cities}.`;
const SKIPPED =
  "Data kept below 100%: rows with an activity amount but no emissions and no notation key are not imported.";
const NOTES: Record<Source, Record<number, string>> = {
  c40: {
    13: `Block A and B match in full. ${SKIPPED} The export has no Barcelona 2013 and 2014.`,
    14: EXPORT_GAP(73, 73, "Los Angeles 2015, 2016 and 2017"),
    15: `${EXPORT_GAP(39, 39, "Heidelberg 2015, Boston 2013 and 2014")} The one BASIC+ miss is San Francisco 2016 I.8.3, which is not a GPC reference.`,
    16: `Block A: one miss, Toronto 2017 II.4.1, where the city edited the formula in its results table. ${EXPORT_GAP(99, 99, "Santiago 2016, Toronto 2014-2017")}`,
    17: `Portland 2016 has no emissions in the file, so it is not counted as read. ${EXPORT_GAP(80, 83, "Buenos Aires 2015-2017, Quezon City 2016")} Tshwane 2014 leaves 16 refs with values out of its own table.`,
    18: `Block A: one miss, Salvador 2018 II.4.3 (we import two rows the city did not tick for its table). ${EXPORT_GAP(46, 46, "Salvador 2014, Los Angeles 2018")}`,
    19: EXPORT_GAP(170, 170, "Auckland 2018, Lisbon 2018, Toronto 2018, Oslo 2019"),
    20: `Now read from the sector tabs, not from eCRF_3 (CC-1466). Block A: all misses are Boston 2023, where the city deleted the Stationary tab. ${EXPORT_GAP(104, 110, "Rio de Janeiro 2015, Barcelona 2022")}`,
    21: `BASIC total: Salvador 2024 and 2025 match on every ref, but the total in the file is lower than the sum of its refs. ${EXPORT_GAP(4, 4, "Athens 2023")} The export has only 2 of the 6 inventories.`,
    22: `4 of the 14 state a version on their CIRIS tab: Athens 2017 (2.0), Barcelona 2015 and 2016 (0.9), Kolkata 2017 (2.4). The other 10 (Milan, Los Angeles, Mexico City) state none. ${EXPORT_GAP(62, 62, "Los Angeles 2013 and 2014")}`,
    23: `${EXPORT_GAP(147, 157, "Toronto 2013 and 2014, Chicago 2010 and 2015, Buenos Aires 2013 and 2014")} The other 10 are Vancouver, whose file has no results table to check.`,
    24: "Two files hold another inventory (Phoenix 2024 = Mexico City 2020, Curitiba 2021 = Curitiba 2020), so they are left out of block B.",
  },
  gcom: {
    11: "14 files not read: 5 Indonesian sector exports, 3 CSV, 1 data-only file, and 5 CIRIS 2.5 files in the old .xls format (27 MB, the reader hangs; save as .xlsx). 46 files are identical copies, counted once for accuracy. BASIC totals outside 1%: the total in the file is not the sum of its own refs.",
    12: "Version rows count CIRIS files in all folders.",
    15: "BASIC total: Rome 2003 matches on every ref, but its stated total leaves out one ref.",
    18: "BASIC total: Petaling Jaya and Mumbai state totals that leave out refs with values.",
    19: "Now read from the sector tabs, not from eCRF_3 (CC-1466). Misses: Boston 2023 (the city deleted the Stationary tab) and Kirklees 2019 I.2.3 (a value its own table does not count).",
    20: "No CIRIS 2.6 files in the GCoM folder.",
    21: "15 read files state no version. 5 files not read: CIRIS 2.5 in the old .xls format (27 MB, the reader hangs). Save as .xlsx: Curitiba 2020, Medford 2022, Quito 2021, Üsküdar 2024 (2 copies).",
    22: "52 of the 134 files are eCRF; all are read. Block A compares with the eCRF_2 summary tab. Its I.3 line can include I.4 and I.6, so we add them up the same way. The 4 value misses are not in the file's data tab, or the two tabs differ. Notation keys: the summary tab has keys on lines that the data tab does not have (mostly NE).",
    23: "Read = 171 C40 / GPC reporting tool files plus GPC tables and ClearPath overviews. Block A covers the reporting tool files.",
    24: "Reporting tool files in the GPC folder; 9 more are in City-specific. Of the 37 BASIC misses, 22 are two versions of one Córdoba file with Spanish tab names, not supported yet. In most others the BASIC total formula is missing on some rows of the file, and our value follows the gas columns.",
    28: "NICCDIES files have no results table, so block A stays empty. Data kept was not measured. 3 more files are in City-specific.",
    29: "Counted in all folders: they are in CRF-eCRF (42) and City-specific (1).",
    30: "Counted in all folders: they are in CRF-eCRF (7) and City-specific (1).",
  },
};

/** "Files shared" of the GCoM rows that split a folder by layout. */
function gcomSharedCounts(listed: Map<string, ListedFile>): Record<number, number> {
  const inFolder = (folder: string | null, adapter?: string) =>
    [...listed].filter(
      ([key, entry]) =>
        key.startsWith(folder ? `gcom|${folder}|` : "gcom|") &&
        /\.(xlsx|xlsm|xls|xlsb|csv)$/i.test(key) &&
        (!adapter || entry.adapter === adapter),
    ).length;
  const tool = inFolder("GPC", "C40/GPC reporting tool");
  const clearPath = inFolder("GPC", "ClearPath GPC overview");
  const country = "Country-specific";
  const niccdies = inFolder(country, "NICCDIES");
  return {
    24: tool,
    25: clearPath,
    26: inFolder("GPC") - tool - clearPath,
    // Country templates, but the files sit in the CRF-eCRF folder.
    29: inFolder(null, "SCATTER Full Table"),
    30: inFolder(null, "Snapshot / Ironbark"),
    31: inFolder(country) - niccdies,
  };
}

/** Writes the results into a copy of the sheet; the original stays as it is. */
async function fillSheet(
  wb: Excel.Workbook,
  summaries: Record<Source, Record<number, RowSummary>>,
  shared: Record<number, number>,
): Promise<void> {
  const changes: string[] = [];
  const put = (cell: Excel.Cell, value: Tally | number | null) => {
    if (value == null || (typeof value === "object" && !value.of)) return;
    const before = cellText(cell);
    const after = typeof value === "number" ? value : value.hit / value.of;
    const had = before !== "";
    if (had && Math.abs(Number(before) - after) < 0.0005) return;
    if (had) {
      changes.push(`${cell.worksheet.name}!${cell.address}: ${before} -> ${after}`);
    }
    // Counts stay visible in the formula, like the cells already filled in.
    cell.value =
      typeof value === "number"
        ? value
        : { formula: `${value.hit}/${value.of}`, result: after };
    cell.style = {
      ...cell.style,
      fill: {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: had ? ORANGE : GREEN },
      },
    };
  };
  for (const [source, tab] of [
    ["c40", "C40"],
    ["gcom", "GCoM"],
  ] as const) {
    const ws = wb.getWorksheet(tab)!;
    for (const [key, s] of Object.entries(summaries[source])) {
      const row = ws.getRow(Number(key));
      const write = (columns: string, values: Array<Tally | number | null>) =>
        values.forEach((value, i) => put(row.getCell(columns[i]!), value));
      const block = (b: Summary) => [
        b.basic,
        b.basicPlus,
        b.territorial,
        b.notation,
        b.basicTotal,
      ];
      write("G", [s.read]);
      write("IJKLM", block(s.a));
      write("NOPQ", [
        s.kept.activity,
        s.kept.gas,
        s.kept.factor,
        s.kept.source,
      ]);
      if (source === "c40") write("RSTUV", block(s.b));
      // Version rows count files by content, whatever folder they are in.
      else if (Number(key) >= 12 && Number(key) <= 21) write("E", [s.files]);
    }
  }
  const gcom = wb.getWorksheet("GCoM")!;
  // No CIRIS 2.6 file in the folder, so no result row for it.
  if (!summaries.gcom[20]) {
    put(gcom.getCell("E20"), 0);
    put(gcom.getCell("G20"), 0);
  }
  for (const [row, count] of Object.entries(shared)) {
    put(gcom.getRow(Number(row)).getCell("E"), count);
  }
  for (const [source, tab, column] of [
    ["c40", "C40", "W"],
    ["gcom", "GCoM", "R"],
  ] as const) {
    for (const [row, note] of Object.entries(NOTES[source])) {
      wb.getWorksheet(tab)!.getRow(Number(row)).getCell(column).value = note;
    }
  }
  wb.calcProperties.fullCalcOnLoad = true;
  await wb.xlsx.writeFile(
    path.join(OUT_DIR, "Historical_inventory_import_overview_filled.xlsx"),
  );
  await writeFile(path.join(OUT_DIR, "changed-cells.txt"), changes.join("\n"));
  console.log(`Sheet filled; ${changes.length} existing numbers changed`);
}

async function score(): Promise<void> {
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(SHEET);
  const listed = readFilesTab(wb);
  const results = {
    c40: await loadResults("c40"),
    gcom: await loadResults("gcom"),
  };
  const scored = scoreAll(
    results,
    listed,
    await readLibrary(),
    await loadExport(),
  );
  const summaries: Record<Source, Record<number, RowSummary>> = {
    c40: {},
    gcom: {},
  };
  for (const source of ["c40", "gcom"] as const) {
    const rows = scored
      .filter((f) => f.source === source)
      .flatMap((f) => f.rows);
    for (const row of [...new Set(rows)].sort((x, y) => x - y)) {
      summaries[source][row] = summarise(
        scored.filter((f) => f.source === source && f.rows.includes(row)),
      );
    }
  }
  const show = (t: Tally | null) =>
    t?.of ? `${((100 * t.hit) / t.of).toFixed(1)}% (${t.hit}/${t.of})` : "-";
  for (const [source, rows] of Object.entries(summaries)) {
    for (const [row, s] of Object.entries(rows)) {
      console.log(
        `${source} ${row}: read ${s.read}/${s.files}, copies ${s.copies}`,
      );
      for (const [label, b] of [
        ["A", s.a],
        ["B", s.b],
      ] as const) {
        if (!b.files) continue;
        console.log(
          `   ${label} BASIC ${show(b.basic)} | BASIC+ ${show(b.basicPlus)} | terr ${show(b.territorial)} | keys ${show(b.notation)} | total ${show(b.basicTotal)} | extra ${show(b.extra)}`,
        );
      }
      console.log(
        `   kept: activity ${show(s.kept.activity)} | gas ${show(s.kept.gas)} | EF ${show(s.kept.factor)} | source ${show(s.kept.source)} | amounts of imported rows ${show(s.activityImported)}`,
      );
    }
  }
  const csv = [
    "source,sheet_rows,folder,file,city,year,version,result,cause,copy_of,a_misses,a_basic_import,a_basic_file,b_misses,b_basic_export,file_year",
    ...scored.map((f) =>
      [
        f.source,
        f.rows.join(" "),
        f.result.folder,
        f.name,
        f.city,
        f.year,
        f.result.version,
        f.result.result,
        f.result.cause,
        f.copyOf,
        f.a?.misses.join("; "),
        f.a?.basicImport,
        f.a?.basicReference,
        f.b?.misses.join("; "),
        f.b?.basicReference,
        f.result.year,
      ]
        .map(csvEscape)
        .join(","),
    ),
  ].join("\n");
  // The BOM lets Excel read the accents.
  await writeFile(path.join(OUT_DIR, "scores.csv"), "\uFEFF" + csv, "utf8");
  await writeFile(
    path.join(OUT_DIR, "scores.json"),
    JSON.stringify(summaries, null, 1),
    "utf8",
  );
  await fillSheet(wb, summaries, gcomSharedCounts(listed));
}

async function main(): Promise<void> {
  if (hasFlag("--score")) return score();
  const source = argValue("--parse");
  if (source === "c40" || source === "gcom") return parseSource(source);
  throw new Error("Use --parse c40, --parse gcom or --score");
}

(hasFlag("--worker") ? runWorker() : main()).catch((error) => {
  console.error(error);
  process.exit(1);
});
