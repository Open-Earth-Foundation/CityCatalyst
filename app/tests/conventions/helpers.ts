import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const APP_ROOT = process.cwd();
export const REPO_ROOT = path.resolve(APP_ROOT, "..");

if (!existsSync(path.join(APP_ROOT, "jest.config.ts"))) {
  throw new Error(
    `Convention tests must run from the app/ directory (cwd is ${APP_ROOT}).`,
  );
}

const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "coverage"]);

function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      // "**/" matches zero or more directories.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

function walk(absDir: string, relDir: string, out: string[]): void {
  if (!existsSync(absDir)) return;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name))
        walk(path.join(absDir, entry.name), rel, out);
    } else {
      out.push(rel);
    }
  }
}

/**
 * Lists files matching a glob (supports `**`, `*`, `?`), as sorted POSIX paths
 * relative to `root` (the app directory by default).
 */
export function listFiles(glob: string, root: string = APP_ROOT): string[] {
  const firstWildcard = glob.search(/[*?]/);
  const base =
    firstWildcard === -1
      ? path.posix.dirname(glob)
      : glob.slice(0, firstWildcard).replace(/\/[^/]*$/, "");
  const files: string[] = [];
  walk(path.join(root, base), base === "." ? "" : base, files);
  const matcher = globToRegExp(glob);
  return files.filter((f) => matcher.test(f)).sort();
}

export function readFile(relPath: string, root: string = APP_ROOT): string {
  return readFileSync(path.join(root, relPath), "utf8");
}

/** Blanks out comments while keeping offsets, so scans ignore commented-out code. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(
      /(^|[^:"'`\\])\/\/[^\n]*/g,
      (m, lead: string) => lead + " ".repeat(m.length - lead.length),
    );
}

export interface ConventionCheck {
  /** Short rule name shown in every failure. */
  rule: string;
  /** What to do instead; this is the rule's documentation. */
  fix: string;
  /** key -> optional detail. Keys are compared against the baseline. */
  violations: Map<string, string>;
  /** Sorted list of keys that predate the check; omit when there are none. */
  baseline?: readonly string[];
  /** Constant name of the baseline, for the failure messages. */
  baselineName?: string;
  testFile: string;
}

export function violationMap(
  entries: Iterable<[string, string] | string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entries) {
    if (typeof e === "string") map.set(e, "");
    else map.set(e[0], e[1]);
  }
  return map;
}

/**
 * Fails on violations missing from the baseline and on baseline entries that no
 * longer violate, so a baseline can only shrink.
 */
export function expectConvention(check: ConventionCheck): void {
  const { rule, fix, violations, testFile } = check;
  const baseline = check.baseline ?? [];
  const baselineName = check.baselineName ?? "the baseline";
  const problems: string[] = [];

  const sorted = [...new Set(baseline)].sort();
  if (
    sorted.length !== baseline.length ||
    sorted.some((v, i) => v !== baseline[i])
  ) {
    problems.push(
      `${baselineName} in ${testFile} must be sorted and free of duplicates.`,
    );
  }

  const baselineSet = new Set(baseline);
  const fresh = [...violations.keys()]
    .filter((k) => !baselineSet.has(k))
    .sort();
  if (fresh.length > 0) {
    problems.push(
      [
        `${fresh.length} violation(s):`,
        ...fresh.map((k) => {
          const detail = violations.get(k);
          return `  - ${k}${detail ? ` (${detail})` : ""}`;
        }),
        `Fix: ${fix}`,
        ...(check.baselineName
          ? [
              `Do not add these to ${baselineName} in ${testFile}; it only lists sites that predate this check.`,
            ]
          : []),
      ].join("\n"),
    );
  }

  const stale = baseline.filter((k) => !violations.has(k));
  if (stale.length > 0) {
    problems.push(
      [
        `${stale.length} baseline entr${stale.length === 1 ? "y no longer violates" : "ies no longer violate"} the rule; remove ${stale.length === 1 ? "it" : "them"} from ${baselineName} in ${testFile}:`,
        ...stale.map((k) => `  - ${k}`),
      ].join("\n"),
    );
  }

  if (problems.length > 0) {
    throw new Error(`Convention "${rule}" failed.\n${problems.join("\n\n")}`);
  }
}
