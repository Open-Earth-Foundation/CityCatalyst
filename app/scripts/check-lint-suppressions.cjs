const { execFileSync } = require("node:child_process");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const baselinePath = "app/eslint-suppressions.json";
const conventionDir = "app/tests/conventions";

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function readInlineBaselines(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const baselines = new Map();
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text.endsWith("_BASELINE")
    ) {
      const name = node.name.text;
      let value = node.initializer;
      while (
        value &&
        (ts.isParenthesizedExpression(value) ||
          ts.isAsExpression(value) ||
          ts.isSatisfiesExpression(value))
      ) {
        value = value.expression;
      }
      if (
        !value ||
        !ts.isArrayLiteralExpression(value) ||
        !value.elements.every(ts.isStringLiteralLike)
      ) {
        throw new Error(`${file}: ${name} must be a literal array of strings.`);
      }
      const entries = new Set(value.elements.map((entry) => entry.text));
      if (baselines.has(name) || entries.size !== value.elements.length) {
        throw new Error(
          `${file}: ${name} has a duplicate declaration or entry.`,
        );
      }
      baselines.set(name, entries);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return baselines;
}

function checkInlineBaselines(
  file,
  previousSource,
  candidateSource,
  initialAdoption = false,
) {
  const candidate = readInlineBaselines(file, candidateSource);
  if (previousSource === null && initialAdoption) return [];
  const previous = readInlineBaselines(file, previousSource ?? "");
  const problems = [];
  for (const [name, entries] of candidate) {
    if (!previous.has(name)) {
      problems.push(
        `${file}: ${name} is a new baseline. Fix the new violations.`,
      );
      continue;
    }
    for (const entry of entries) {
      if (!previous.get(name).has(entry)) {
        problems.push(
          `${file}: ${name} added ${JSON.stringify(entry)}. Fix the new violation.`,
        );
      }
    }
  }
  return problems;
}

function checkBaselines(baseRevision) {
  const base = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${baseRevision}^{commit}`,
  );
  const problems = [];
  // The PR that introduces the baseline has no historical file to compare.
  const initialAdoption = !git(
    "ls-tree",
    "--name-only",
    base,
    "--",
    baselinePath,
  );
  if (!initialAdoption) {
    const previous = JSON.parse(git("show", `${base}:${baselinePath}`));
    const candidatePath = path.join(root, baselinePath);
    const candidate = existsSync(candidatePath)
      ? JSON.parse(readFileSync(candidatePath, "utf8"))
      : {};
    for (const [file, rules] of Object.entries(candidate)) {
      for (const [rule, { count }] of Object.entries(rules)) {
        const oldCount = previous[file]?.[rule]?.count ?? 0;
        if (count > oldCount) {
          problems.push(
            `${file}: ${rule} suppressions increased from ${oldCount} to ${count}. Fix the new lint violations.`,
          );
        }
      }
    }
  }
  const historicalFiles = new Set(
    git("ls-tree", "-r", "--name-only", "-z", base, "--", conventionDir).split(
      "\0",
    ),
  );
  for (const name of readdirSync(path.join(root, conventionDir)).sort()) {
    if (!name.endsWith(".agent.ts")) continue;
    const file = `${conventionDir}/${name}`;
    const previous = historicalFiles.has(file)
      ? git("show", `${base}:${file}`)
      : null;
    const candidate = readFileSync(path.join(root, file), "utf8");
    problems.push(
      ...checkInlineBaselines(file, previous, candidate, initialAdoption),
    );
  }
  return problems;
}

module.exports = { checkInlineBaselines };

if (require.main === module) {
  try {
    const baseRevision = process.argv[2];
    if (!baseRevision) {
      throw new Error(
        "Usage: node app/scripts/check-lint-suppressions.cjs <base-revision>",
      );
    }
    const problems = checkBaselines(baseRevision);
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
