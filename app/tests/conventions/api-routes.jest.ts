import { describe, it } from "@jest/globals";

import {
  expectConvention,
  listFiles,
  readFile,
  stripComments,
  violationMap,
} from "./helpers";

const TEST_FILE = "tests/conventions/api-routes.jest.ts";
const HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];
const METHOD = HTTP_METHODS.join("|");

interface ExportedMethod {
  method: string;
  /** The exported expression, or null for `export function`. */
  initializer: string | null;
}

function exportedMethods(code: string): ExportedMethod[] {
  const found: ExportedMethod[] = [];
  const constRe = new RegExp(
    `export\\s+const\\s+(${METHOD})\\b[^=]*=\\s*([\\s\\S]{0,40})`,
    "g",
  );
  for (const m of code.matchAll(constRe)) {
    found.push({ method: m[1], initializer: m[2] });
  }
  const fnRe = new RegExp(
    `export\\s+(?:async\\s+)?function\\s*\\*?\\s*(${METHOD})\\b`,
    "g",
  );
  for (const m of code.matchAll(fnRe)) {
    found.push({ method: m[1], initializer: null });
  }
  for (const m of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const [local, exported = local] = part.trim().split(/\s+as\s+/);
      if (HTTP_METHODS.includes(exported?.trim())) {
        found.push({ method: exported.trim(), initializer: local.trim() });
      }
    }
  }
  return found;
}

function isApiHandler(code: string, initializer: string | null): boolean {
  if (initializer === null) return false;
  if (/^apiHandler\s*[(<]/.test(initializer)) return true;
  const alias = initializer.match(/^([A-Za-z_$][\w$]*)\s*(?:;|$|\n)/);
  if (!alias) return false;
  return new RegExp(`const\\s+${alias[1]}\\b[^=]*=\\s*apiHandler\\s*[(<]`).test(
    code,
  );
}

function swaggerMethods(source: string): Set<string> {
  const methods = new Set<string>();
  for (const block of source.match(/\/\*\*[\s\S]*?\*\//g) ?? []) {
    if (!block.includes("@swagger")) continue;
    for (const m of block.matchAll(
      /^\s*\*\s+(get|post|put|patch|delete|head|options):\s*$/gm,
    )) {
      methods.add(m[1].toUpperCase());
    }
  }
  return methods;
}

const routes = listFiles("src/app/api/**/route.ts").map((file) => {
  const source = readFile(file);
  const code = stripComments(source);
  return { file, source, code, methods: exportedMethods(code) };
});

// Predate this check; must not grow.
const NOT_API_HANDLER_BASELINE = [
  "src/app/api/auth/[...nextauth]/route.ts GET",
  "src/app/api/auth/[...nextauth]/route.ts POST",
  "src/app/api/v1/.well-known/mcp-server/route.ts GET",
  "src/app/api/v1/cron/check-hiap-jobs/route.ts GET",
  "src/app/api/v1/internal/ca/user-token/route.ts POST",
  "src/app/api/v1/mcp/route.ts POST",
];

// NextAuth owns its own path, and the OpenAPI document sits outside the versioned API.
const NON_V1_ROUTE_ALLOWLIST = [
  "src/app/api/auth/[...nextauth]/route.ts",
  "src/app/api/openapi/json/route.ts",
];

// Predate this check; must not grow.
const UNDOCUMENTED_METHOD_BASELINE = [
  "src/app/api/v1/admin/modules/[module]/route.ts DELETE",
  "src/app/api/v1/admin/modules/[module]/route.ts PUT",
  "src/app/api/v1/admin/modules/route.ts GET",
  "src/app/api/v1/admin/modules/route.ts POST",
  "src/app/api/v1/chat/threads/[threadId]/messages/route.ts GET",
  "src/app/api/v1/internal/ca/capabilities/allowed-capabilities/route.ts POST",
  "src/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-accepted/route.ts POST",
  "src/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/commit-notation-keys/route.ts POST",
  "src/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/list-notation-keys/route.ts POST",
  "src/app/api/v1/internal/ca/capabilities/ghgi/stationary-energy/load-context/route.ts POST",
  "src/app/api/v1/mcp/route.ts GET",
  "src/app/api/v1/stationary-energy-drafts/[draftRunId]/review/route.ts POST",
  "src/app/api/v1/stationary-energy-drafts/[draftRunId]/route.ts GET",
  "src/app/api/v1/stationary-energy-drafts/[draftRunId]/save/route.ts POST",
  "src/app/api/v1/stationary-energy-drafts/start/route.ts POST",
];

// Predate this check; must not grow.
const UNVALIDATED_JSON_BODY_BASELINE = [
  "src/app/api/v1/admin/modules/[module]/route.ts",
  "src/app/api/v1/admin/modules/route.ts",
  "src/app/api/v1/chat/messages/route.ts",
  "src/app/api/v1/city/[city]/user/route.ts",
  "src/app/api/v1/internal/ca/user-token/route.ts",
  "src/app/api/v1/mcp/route.ts",
];

describe("API route conventions (src/app/api/**/route.ts)", () => {
  it("finds the route files", () => {
    if (routes.length < 100) {
      throw new Error(
        `Expected well over 100 route files, found ${routes.length}.`,
      );
    }
  });

  it("wraps every exported HTTP method in apiHandler", () => {
    expectConvention({
      rule: "api-route-uses-apiHandler",
      fix: 'Export each method as `export const GET = apiHandler(async (req, { session, params }) => { ... })` from "@/util/api"; it supplies auth, DB init, rate limiting, frozen-org checks and error handling. Do not export plain functions.',
      violations: violationMap(
        routes.flatMap(({ file, code, methods }) =>
          methods
            .filter(({ initializer }) => !isApiHandler(code, initializer))
            .map(({ method }) => `${file} ${method}`),
        ),
      ),
      baseline: NOT_API_HANDLER_BASELINE,
      baselineName: "NOT_API_HANDLER_BASELINE",
      testFile: TEST_FILE,
    });
  });

  it("puts every route under src/app/api/v1", () => {
    expectConvention({
      rule: "api-route-under-v1",
      fix: "Place new routes under src/app/api/v1/<resource>/route.ts so they are served at /api/v1/...; unversioned API paths are not allowed.",
      violations: violationMap(
        routes
          .map(({ file }) => file)
          .filter((file) => !file.startsWith("src/app/api/v1/")),
      ),
      baseline: NON_V1_ROUTE_ALLOWLIST,
      baselineName: "NON_V1_ROUTE_ALLOWLIST",
      testFile: TEST_FILE,
    });
  });

  it("documents every exported HTTP method in an @swagger JSDoc block", () => {
    expectConvention({
      rule: "api-route-swagger-doc",
      fix: "Add a `/** @swagger */` JSDoc block in the route file with an entry for the route path and each exported method (e.g. `get:` with operationId, tags, parameters, responses); npm run openapi:build reads these blocks.",
      violations: violationMap(
        routes.flatMap(({ file, source, methods }) => {
          const documented = swaggerMethods(source);
          return methods
            .filter(({ method }) => !documented.has(method))
            .map(({ method }) => `${file} ${method}`);
        }),
      ),
      baseline: UNDOCUMENTED_METHOD_BASELINE,
      baselineName: "UNDOCUMENTED_METHOD_BASELINE",
      testFile: TEST_FILE,
    });
  });

  it("validates JSON request bodies with a zod schema", () => {
    expectConvention({
      rule: "api-route-validates-json-body",
      fix: "Parse the body with a zod schema, e.g. `const body = MyRequestSchema.parse(await req.json())` (define the schema in @/util/validation or next to the route); apiHandler turns a ZodError into a 400.",
      violations: violationMap(
        routes
          .filter(
            ({ code }) =>
              /\b_?(req|request)\.json\(\)/.test(code) &&
              !/(?<!JSON)\.(parse|safeParse|parseAsync|safeParseAsync)\(/.test(
                code,
              ),
          )
          .map(({ file }) => file),
      ),
      baseline: UNVALIDATED_JSON_BODY_BASELINE,
      baselineName: "UNVALIDATED_JSON_BODY_BASELINE",
      testFile: TEST_FILE,
    });
  });
});
