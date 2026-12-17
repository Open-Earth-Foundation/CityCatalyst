import { expect, it } from "@jest/globals";
import { spawnSync } from "node:child_process";
import type { ESLint } from "eslint";

import { APP_ROOT } from "./helpers";

it("reports wrapped Chakra parts and hex colors only in applicable positions", () => {
  const source = [
    'import { RadioGroup, Select as ChakraSelect } from "@chakra-ui/react";',
    "export const probe = <>",
    '  <div id="#abc" style={{ name: "#abc" }} />',
    "  <ChakraSelect.HiddenSelect />",
    "  <RadioGroup.ItemIndicator />",
    '  <ChakraSelect.Root color="#abc" style={{ backgroundColor: "#abc" }} />',
    '  <div className="#abc" />',
    "</>;",
  ].join("\n");

  const lint = spawnSync(
    process.execPath,
    [
      "./node_modules/eslint/bin/eslint.js",
      "--stdin",
      "--stdin-filename",
      "src/components/ConventionFixture.tsx",
      "--format",
      "json",
    ],
    { cwd: APP_ROOT, encoding: "utf8", input: source },
  );
  expect(lint.error).toBeUndefined();
  expect(lint.stderr).toBe("");
  expect(lint.status).toBe(1);
  const [{ messages }] = JSON.parse(lint.stdout) as ESLint.LintResult[];
  expect(
    messages
      .filter(({ ruleId }) =>
        [
          "conventions/ui-wrapper-compound",
          "conventions/ui-wrapper-import",
          "conventions/no-raw-hex-color",
        ].includes(ruleId ?? ""),
      )
      .map(({ ruleId, line }) => [ruleId, line]),
  ).toEqual([
    ["conventions/ui-wrapper-compound", 6],
    ["conventions/no-raw-hex-color", 6],
    ["conventions/no-raw-hex-color", 6],
  ]);
});
