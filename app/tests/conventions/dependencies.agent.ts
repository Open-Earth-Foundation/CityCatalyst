import { describe, it } from "@jest/globals";
import path from "node:path";

import { expectConvention, listFiles, readFile, violationMap } from "./helpers";

const TEST_FILE = "tests/conventions/dependencies.agent.ts";
const AGENTS_SDK = "@openai/agents";

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

function dependencyNames(packageJsonPath: string): string[] {
  const pkg = JSON.parse(readFile(packageJsonPath)) as Record<
    string,
    Record<string, string> | undefined
  >;
  return DEPENDENCY_FIELDS.flatMap((field) => Object.keys(pkg[field] ?? {}));
}

const prototypePackages = listFiles("scripts/*/package.json").filter((f) =>
  dependencyNames(f).some((name) => name.startsWith(AGENTS_SDK)),
);

describe("prototype-only dependencies", () => {
  it(`keeps ${AGENTS_SDK} out of app/package.json`, () => {
    expectConvention({
      rule: "no-agents-sdk-in-app",
      fix: `${AGENTS_SDK} is prototype-only: add it to the isolated package under scripts/<prototype>/package.json (as scripts/crva-agent does), never to app/package.json.`,
      violations: violationMap(
        dependencyNames("package.json").filter((n) => n.startsWith(AGENTS_SDK)),
      ),
      testFile: TEST_FILE,
    });
  });

  it(`does not import ${AGENTS_SDK} from app code`, () => {
    const prototypeDirs = prototypePackages.map(
      (f) => path.posix.dirname(f) + "/",
    );
    expectConvention({
      rule: "no-agents-sdk-import-in-app",
      fix: `Only the isolated prototype packages (${prototypeDirs.join(", ")}) may import ${AGENTS_SDK}; app code under src/, scripts/, tests/ and e2e/ must use the existing OpenAI client instead.`,
      violations: violationMap(
        ["src", "scripts", "tests", "e2e"]
          .flatMap((dir) => listFiles(`${dir}/**/*`))
          .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && f !== TEST_FILE)
          .filter((f) => !prototypeDirs.some((d) => f.startsWith(d)))
          .filter((f) => /["']@openai\/agents/.test(readFile(f))),
      ),
      testFile: TEST_FILE,
    });
  });

  it("excludes every prototype package from the app tsconfig", () => {
    if (prototypePackages.length === 0) {
      throw new Error(
        `No scripts/*/package.json depends on ${AGENTS_SDK} any more; drop this test or point it at the new prototype.`,
      );
    }
    const exclude =
      (JSON.parse(readFile("tsconfig.json")) as { exclude?: string[] })
        .exclude ?? [];
    expectConvention({
      rule: "prototype-excluded-from-tsconfig",
      fix: 'Add "scripts/<prototype>/**/*" to "exclude" in app/tsconfig.json so the app type-check and build never resolve the prototype-only packages.',
      violations: violationMap(
        prototypePackages
          .map((f) => `${path.posix.dirname(f)}/**/*`)
          .filter((glob) => !exclude.includes(glob)),
      ),
      testFile: TEST_FILE,
    });
  });
});
