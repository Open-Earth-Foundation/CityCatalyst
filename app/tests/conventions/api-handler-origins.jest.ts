import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const { checkApiHandlers } = createRequire(import.meta.url)(
  "../../scripts/check-api-handlers.cjs",
) as { checkApiHandlers: (root: string, allowed: string[]) => string[] };

const fixtures: string[] = [];

function check(source: string, modules: Record<string, string> = {}): string[] {
  const root = mkdtempSync(path.join(tmpdir(), "cc-handler-contract-"));
  fixtures.push(root);
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        noLib: true,
        baseUrl: ".",
        paths: { "@/*": ["src/*"] },
      },
    }),
    "src/util/api.ts":
      "export function apiHandler(fn: () => unknown) { return () => fn(); }",
    "src/app/api/v1/fixture/route.ts": source,
    ...modules,
  };
  for (const [file, text] of Object.entries(files)) {
    const destination = path.join(root, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, text);
  }
  return checkApiHandlers(root, []);
}

afterEach(() => {
  for (const root of fixtures.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("API handler origins", () => {
  it.each([
    'import { apiHandler } from "@/util/api"; export const GET = apiHandler(() => null);',
    'import { apiHandler as wrap } from "@/util/api"; const handler = wrap(() => null); export { handler as GET };',
    'export { handler as GET } from "@/wrapped";',
  ])("accepts real wrapped handlers, aliases and re-exports: %s", (source) => {
    expect(
      check(source, {
        "src/wrapped.ts":
          'import { apiHandler } from "@/util/api"; export const handler = apiHandler(() => null);',
      }),
    ).toEqual([]);
  });

  it.each([
    "export function GET() { return null; }",
    "const handler = () => null; export { handler as GET };",
    'export { handler as GET } from "@/raw";',
    "function apiHandler(fn: () => unknown) { return fn; } export const GET = apiHandler(() => null);",
    "export const GET = 42;",
  ])("rejects unwrapped exports even through aliases: %s", (source) => {
    expect(
      check(source, {
        "src/raw.ts": "export const handler = () => null;",
      }),
    ).toEqual([
      "v1/fixture/route.ts GET must export a handler returned by apiHandler",
    ]);
  });
});
