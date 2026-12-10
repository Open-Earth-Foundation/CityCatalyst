import { describe, it } from "@jest/globals";

import {
  expectConvention,
  listFiles,
  readFile,
  stripComments,
  violationMap,
} from "./helpers";

const TEST_FILE = "tests/conventions/migrations.agent.ts";

const migrationFiles = listFiles("migrations/*").filter(
  (f) => !f.endsWith("/.gitkeep"),
);
const migrations = migrationFiles.map((file) => ({
  file,
  name: file.slice("migrations/".length),
  code: stripComments(readFile(file)),
}));

/** Text between the braces of the block opening at `openIndex`, or null. */
function blockBody(code: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0)
      return code.slice(openIndex + 1, i);
  }
  return code.slice(openIndex + 1);
}

function migrationMember(code: string, name: "up" | "down"): string | null {
  const re = new RegExp(
    `\\b${name}\\s*(?::\\s*(?:async\\s+)?(?:function\\s*)?)?\\(([^)]*)\\)\\s*(?:=>\\s*)?([{]?)`,
  );
  const m = re.exec(code);
  if (!m) return null;
  if (m[2] !== "{")
    return code.slice(m.index + m[0].length, m.index + m[0].length + 80);
  return blockBody(code, m.index + m[0].length - 1);
}

// Legacy names (wrong timestamp width); migrations are immutable history.
const MIGRATION_NAME_BASELINE = ["20260303-add-status-to-module.cjs"];

// Mixed-case and snake_case names were common up to this migration; everything
// after it is lowercase kebab-case, which is what this check holds new files to.
const LAST_LEGACY_STYLE_MIGRATION = "20251028142337";

// Predate this check; must not grow.
const EMPTY_DOWN_BASELINE = [
  "20230915104337-constraint-cascade.cjs",
  "20250403142438-clear-old-emissions-factors.cjs",
  "20250721192636-Module_backfill.cjs",
  "20250908132647-create-ccra-module.cjs",
  "20250908134655-add-ccra-to-project-modules.cjs",
  "20250912131228-Module_insert-enhanced-boundary-picker.cjs",
  "20260206120000-add-pdf-and-pending-ai-extraction-to-import.cjs",
  "20260206130000-add-pending-ai-interpretation-import-status.cjs",
  "20260306120000-add-extracting-and-pending-ai-interpretation-import-status.cjs",
  "20260831120000-remove-duplicate-seeded-modules.cjs",
  "20261030120000-inventory-value-omit-gpc-excluded-refs.cjs",
];

describe("migration conventions (app/migrations)", () => {
  it("finds the migrations", () => {
    if (migrations.length < 100) {
      throw new Error(
        `Expected well over 100 migrations, found ${migrations.length}.`,
      );
    }
  });

  it("names every migration <14-digit timestamp>-<name>.cjs", () => {
    expectConvention({
      rule: "migration-file-name",
      fix: "Generate with `npm run db:gen-migration -- <lowercase-kebab-name>`, then rename the generated .js file to .cjs so it is migrations/YYYYMMDDHHMMSS-<lowercase-kebab-name>.cjs (14-digit UTC timestamp).",
      violations: violationMap(
        migrations
          .filter(({ name }) => {
            if (!/^\d{14}-[A-Za-z0-9_.-]+\.cjs$/.test(name)) return true;
            return (
              name.slice(0, 14) > LAST_LEGACY_STYLE_MIGRATION &&
              !/^\d{14}-[a-z0-9]+(-[a-z0-9]+)*\.cjs$/.test(name)
            );
          })
          .map(({ name }) => name),
      ),
      baseline: MIGRATION_NAME_BASELINE,
      baselineName: "MIGRATION_NAME_BASELINE",
      testFile: TEST_FILE,
    });
  });

  it("exports up and a non-empty down from every migration", () => {
    expectConvention({
      rule: "migration-up-down",
      fix: "Export `async up(queryInterface, Sequelize)` and an `async down(queryInterface, Sequelize)` that reverts it. New migrations must be reversible: After committing new migrations, agents must run `node scripts/check-migration-rollbacks.cjs <base>` against an isolated test database to verify down() and up(). Preserve data needed for rollback instead of using an empty or throwing down().",
      violations: violationMap(
        migrations.flatMap(({ name, code }): [string, string][] => {
          const up = migrationMember(code, "up");
          const down = migrationMember(code, "down");
          if (up === null || !/\w/.test(up))
            return [[name, "missing or empty up"]];
          if (down === null) return [[name, "missing down"]];
          if (!/\w/.test(down)) return [[name, "empty down"]];
          return [];
        }),
      ),
      baseline: EMPTY_DOWN_BASELINE,
      baselineName: "EMPTY_DOWN_BASELINE",
      testFile: TEST_FILE,
    });
  });
});
