const { execFileSync } = require("node:child_process");
const path = require("node:path");

function rollbackOrder(added, existing) {
  const lastExisting = [...existing].sort().at(-1);
  const interleaved = added.filter(
    (file) => lastExisting && file <= lastExisting,
  );
  if (interleaved.length) {
    throw new Error(
      `New migrations must sort after ${lastExisting}. Rename these migrations with a later timestamp: ${interleaved.join(", ")}`,
    );
  }
  return [...added].sort().reverse();
}

function checkMigrationRollbacks(baseRef, runMigration) {
  if (!baseRef)
    throw new Error("Pass the PR base commit to check migration rollbacks");
  const appRoot = path.resolve(__dirname, "..");
  const repoRoot = path.dirname(appRoot);
  function gitFiles(args) {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" })
      .split("\0")
      .filter((file) => /^app\/migrations\/[^/]+\.cjs$/.test(file))
      .map((file) => path.basename(file));
  }
  const added = gitFiles([
    "diff",
    "--name-only",
    "-z",
    "--diff-filter=A",
    baseRef,
    "HEAD",
    "--",
    "app/migrations",
  ]);
  const existing = gitFiles([
    "ls-tree",
    "-r",
    "--name-only",
    "-z",
    baseRef,
    "--",
    "app/migrations",
  ]);
  const ordered = rollbackOrder(added, existing);
  const migrate =
    runMigration ||
    ((args) =>
      execFileSync(
        process.execPath,
        [require.resolve("sequelize-cli/lib/sequelize"), ...args],
        { cwd: appRoot, stdio: "inherit" },
      ));
  for (const name of ordered) migrate(["db:migrate:undo", "--name", name]);
  if (ordered.length) migrate(["db:migrate"]);
  return ordered;
}

module.exports = { rollbackOrder, checkMigrationRollbacks };

if (require.main === module) {
  try {
    const checked = checkMigrationRollbacks(process.argv[2]);
    console.log(
      `Checked rollback and re-apply for ${checked.length} added migrations.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
