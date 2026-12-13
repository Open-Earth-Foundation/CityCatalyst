import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const { checkApiHandlers } = createRequire(import.meta.url)(
  "../../scripts/check-api-handlers.cjs",
) as { checkApiHandlers: (root: string, allowed: string[]) => string[] };

const fixtures: string[] = [];

function check(
  source: string,
  modules: Record<string, string> = {},
  extension = "ts",
): string[] {
  const root = mkdtempSync(path.join(tmpdir(), "cc-handler-contract-"));
  fixtures.push(root);
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        noLib: true,
        module: "esnext",
        moduleResolution: "bundler",
        baseUrl: ".",
        paths: { "@/*": ["src/*"] },
      },
    }),
    "src/util/api.ts":
      "export function apiHandler(fn: () => unknown) { return () => fn(); }",
    [`src/app/api/v1/fixture/route.${extension}`]: source,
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
    'import * as api from "@/util/api"; export const GET = api.apiHandler(() => null);',
    'import { apiHandler } from "@/util/api"; const wrap = apiHandler; export const GET: () => unknown = wrap(() => null);',
    'import { apiHandler } from "@/util/api"; export const GET = (apiHandler(() => null) as () => unknown);',
    'export * from "@/route-barrel";',
  ])("accepts real wrapped handlers, aliases and re-exports: %s", (source) => {
    expect(
      check(source, {
        "src/wrapped.ts":
          'import { apiHandler } from "@/util/api"; export const handler = apiHandler(() => null);',
        "src/route-barrel.ts": 'export { handler as GET } from "@/wrapped";',
      }),
    ).toEqual([]);
  });

  it.each([
    "export function GET() { return null; }",
    "const handler = () => null; export { handler as GET };",
    'export { handler as GET } from "@/raw";',
    "function apiHandler(fn: () => unknown) { return fn; } export const GET = apiHandler(() => null);",
    "export const GET = 42;",
    'import { apiHandler } from "@/util/api"; type ReturnType<T> = T extends (...args: any[]) => infer R ? R : never; export const GET = (() => null) as ReturnType<typeof apiHandler>;',
    'import { apiHandler } from "@/util/api"; export let GET = apiHandler(() => null); GET = () => null;',
    'import { apiHandler } from "@/util/api"; const handlers = { GET: apiHandler(() => null) }; handlers.GET = () => null; export const GET = handlers.GET;',
  ])("rejects unwrapped exports even through aliases: %s", (source) => {
    expect(
      check(source, {
        "src/raw.ts": "export const handler = () => null;",
      }),
    ).toEqual([
      "v1/fixture/route.ts GET must export a handler returned by apiHandler",
    ]);
  });

  it.each(["js", "jsx", "tsx"])("checks route.%s exports", (extension) => {
    expect(
      check("export function GET() { return null; }", {}, extension),
    ).toEqual([
      `v1/fixture/route.${extension} GET must export a handler returned by apiHandler`,
    ]);
  });

  it("rejects CommonJS rather than silently skipping the route", () => {
    expect(check("exports.GET = () => null;", {}, "js")).toEqual([
      "v1/fixture/route.js must use ES module handler exports",
    ]);
  });

  it.each([
    "export type GET = () => unknown;",
    'export type { GET } from "@/types";',
    'export { type GET } from "@/types";',
    'export { GET } from "@/type-barrel";',
  ])("ignores erased HTTP-method types: %s", (source) => {
    expect(
      check(source, {
        "src/types.ts": "export type GET = () => unknown;",
        "src/type-barrel.ts": 'export type { GET } from "@/types";',
      }),
    ).toEqual([]);
  });
});
