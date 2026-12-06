import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

it("keeps conventionally named unit tests discoverable by Jest", () => {
  const tests = path.resolve("tests");
  const missed = readdirSync(tests, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(test|spec)\.[jt]sx?$/.test(name))
    .filter((name) => {
      const source = readFileSync(path.join(tests, name), "utf8");
      const imports = ts.preProcessFile(source, true, true).importedFiles;
      return !imports.some((entry) => entry.fileName === "node:test");
    });
  expect(missed).toEqual([]);
});
