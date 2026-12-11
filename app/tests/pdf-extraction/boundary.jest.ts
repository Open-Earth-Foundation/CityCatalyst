import { describe, expect, it } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const MODULE_DIR = path.join(process.cwd(), "src/backend/pdf-extraction");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return full === path.join(MODULE_DIR, "host") ? [] : sourceFiles(full);
    }
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers;
}

describe("pdf-extraction module boundary", () => {
  const files = sourceFiles(MODULE_DIR);

  it("finds the module files", () => expect(files.length).toBeGreaterThan(5));

  it.each(files.map((f) => [path.relative(MODULE_DIR, f), f]))(
    "%s imports nothing from the app",
    (_name, file) => {
      for (const specifier of importSpecifiers(readFileSync(file, "utf8"))) {
        expect(specifier.startsWith("@/")).toBe(false);
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          expect(path.relative(MODULE_DIR, resolved).startsWith("..")).toBe(
            false,
          );
        }
      }
    },
  );
});
