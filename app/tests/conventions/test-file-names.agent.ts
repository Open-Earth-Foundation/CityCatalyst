import { describe, it } from "@jest/globals";

import { expectConvention, listFiles, readFile, violationMap } from "./helpers";

const TEST_FILE = "tests/conventions/test-file-names.agent.ts";

describe("test file naming", () => {
  it("names ordinary Jest tests *.jest.ts(x); no *.test/*.spec files under tests/ or src/", () => {
    expectConvention({
      rule: "jest-file-suffix",
      fix: "Ordinary Jest runs files named *.jest.ts or *.jest.tsx (see testMatch in jest.config.ts); opt-in agent checks use *.agent.ts via test:conventions. Rename ordinary tests accordingly; Playwright specs belong in e2e/ as *.spec.ts.",
      violations: violationMap(
        [...listFiles("tests/**/*"), ...listFiles("src/**/*")].filter((f) =>
          /\.(test|spec)\.[cm]?[jt]sx?$/.test(f),
        ),
      ),
      testFile: TEST_FILE,
    });
  });

  it("names Playwright specs that drive Concept Note Builder routes e2e/concept-note-*.spec.ts", () => {
    const config = readFile("playwright.config.ts");
    if (!config.includes('"**/concept-note-*.spec.ts"')) {
      throw new Error(
        'playwright.config.ts no longer gates "**/concept-note-*.spec.ts" behind the Concept Note Builder flags; update this test together with that gate.',
      );
    }
    expectConvention({
      rule: "cnb-e2e-spec-name",
      fix: "Name the spec e2e/concept-note-<feature>.spec.ts; playwright.config.ts only runs concept-note-*.spec.ts when CONCEPT_NOTE_BUILDER and CA_SERVICE_INTEGRATION are enabled, so other names break runs without those services.",
      violations: violationMap(
        listFiles("e2e/**/*.spec.ts").filter(
          (f) =>
            !/(^|\/)concept-note-[^/]*\.spec\.ts$/.test(f) &&
            /\/concept-notes\b/.test(readFile(f)),
        ),
      ),
      testFile: TEST_FILE,
    });
  });
});
