import { describe, it } from "@jest/globals";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";

import { APP_ROOT, expectConvention, violationMap } from "./helpers";

const TEST_FILE = "tests/conventions/api-routes.agent.ts";
const { findApiRoutes, getRuntimeRouteMethods } = createRequire(
  import.meta.url,
)("../../scripts/check-api-handlers.cjs") as {
  findApiRoutes: (apiDir: string) => string[];
  getRuntimeRouteMethods: (
    source: ts.SourceFile,
    checker: ts.TypeChecker,
  ) => string[];
};
const SCHEMA_METHODS = new Set([
  "parse",
  "safeParse",
  "parseAsync",
  "safeParseAsync",
]);

function collectCalls(node: ts.Node): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  function visit(child: ts.Node) {
    if (ts.isCallExpression(child)) calls.push(child);
    ts.forEachChild(child, visit);
  }
  visit(node);
  return calls;
}

function isRequestJson(call: ts.CallExpression, checker: ts.TypeChecker) {
  const member = call.expression;
  if (!ts.isPropertyAccessExpression(member) || member.name.text !== "json") {
    return false;
  }
  const declaration = checker.getResolvedSignature(call)?.getDeclaration();
  if (declaration) {
    const type = checker.getTypeAtLocation(member.expression);
    return (
      /(?:^|\/)lib\.dom\.d\.ts$/.test(declaration.getSourceFile().fileName) &&
      !!checker.getPropertyOfType(type, "method")
    );
  }
  // An untyped JS route may have no signature for its request parameter.
  return (
    ts.isIdentifier(member.expression) &&
    /^_?(req|request)$/.test(member.expression.text)
  );
}

function isSchemaParse(call: ts.CallExpression, checker: ts.TypeChecker) {
  const member = call.expression;
  if (
    !ts.isPropertyAccessExpression(member) ||
    !SCHEMA_METHODS.has(member.name.text)
  ) {
    return false;
  }
  const file = checker
    .getResolvedSignature(call)
    ?.getDeclaration()
    ?.getSourceFile().fileName;
  return !!file && /(?:^|\/)node_modules\/zod\//.test(file);
}

/** Trace inputs through immutable bindings and expressions that carry the body. */
function collectInputs(
  node: ts.Node,
  checker: ts.TypeChecker,
  inputs: Set<ts.Node>,
) {
  if (inputs.has(node)) return;
  inputs.add(node);
  if (ts.isIdentifier(node)) {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
    const declaration = symbol?.valueDeclaration;
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      declaration.parent.flags & ts.NodeFlags.Const &&
      declaration.initializer
    ) {
      collectInputs(declaration.initializer, checker, inputs);
    } else if (declaration && ts.isParameter(declaration)) {
      inputs.add(declaration);
    }
  } else if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    collectInputs(node.expression, checker, inputs);
  } else if (ts.isCallExpression(node)) {
    const member = node.expression;
    if (ts.isPropertyAccessExpression(member) && member.name.text === "catch") {
      collectInputs(member.expression, checker, inputs);
    }
  } else if (ts.isConditionalExpression(node)) {
    collectInputs(node.whenTrue, checker, inputs);
    collectInputs(node.whenFalse, checker, inputs);
  } else if (ts.isPropertyAssignment(node)) {
    collectInputs(node.initializer, checker, inputs);
  } else if (
    ts.isAwaitExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    ts.isSpreadAssignment(node) ||
    ts.isSpreadElement(node) ||
    ts.isShorthandPropertyAssignment(node)
  ) {
    ts.forEachChild(node, (child) => collectInputs(child, checker, inputs));
  }
}

/**
 * Every local request-body read must feed a Zod parser directly or through a
 * helper that passes its argument to Zod. This checks input provenance, not
 * execution order, conditional branches, schema strictness, or result use.
 */
function uncheckedJsonReads(source: ts.SourceFile, checker: ts.TypeChecker) {
  const delegateInputs = new Map<ts.SignatureDeclaration, number[]>();
  function parserInputs(
    calls: ts.CallExpression[],
    tracked: readonly ts.Node[],
  ): Set<ts.Node> {
    const inputs = new Set<ts.Node>();
    for (const call of calls) {
      if (!call.arguments.length) continue;
      if (isSchemaParse(call, checker)) {
        collectInputs(call.arguments[0], checker, inputs);
        continue;
      }
      const candidates = call.arguments.map((argument) => {
        const nodes = new Set<ts.Node>();
        collectInputs(argument, checker, nodes);
        return nodes;
      });
      if (
        !candidates.some((nodes) => tracked.some((node) => nodes.has(node)))
      ) {
        continue;
      }
      const signature = checker.getResolvedSignature(call)?.getDeclaration();
      if (!signature || !("body" in signature) || !signature.body) continue;
      if (!delegateInputs.has(signature)) {
        delegateInputs.set(signature, []);
        const nestedInputs = parserInputs(
          collectCalls(signature.body),
          signature.parameters,
        );
        delegateInputs.set(
          signature,
          signature.parameters.flatMap((parameter, index) =>
            nestedInputs.has(parameter) ? [index] : [],
          ),
        );
      }
      for (const index of delegateInputs.get(signature) ?? []) {
        for (const node of candidates[index] ?? []) inputs.add(node);
      }
    }
    return inputs;
  }

  const calls = collectCalls(source);
  const reads = calls.filter((call) => isRequestJson(call, checker));
  if (!reads.length) return [];
  const checked = parserInputs(calls, reads);
  return reads.flatMap((read, index) =>
    checked.has(read)
      ? []
      : [
          {
            index: index + 1,
            line:
              source.getLineAndCharacterOfPosition(read.getStart()).line + 1,
          },
        ],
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

const routeFiles = findApiRoutes(path.join(APP_ROOT, "src/app/api")).sort();
const project = ts.readConfigFile(`${APP_ROOT}/tsconfig.json`, ts.sys.readFile);
if (project.error)
  throw new Error(
    ts.flattenDiagnosticMessageText(project.error.messageText, "\n"),
  );
const { options } = ts.parseJsonConfigFileContent(
  project.config,
  ts.sys,
  APP_ROOT,
);
const program = ts.createProgram(routeFiles, {
  ...options,
  allowJs: true,
  noEmit: true,
});
const checker = program.getTypeChecker();
const routes = routeFiles.map((absoluteFile) => {
  const source = program.getSourceFile(absoluteFile);
  if (!source)
    throw new Error(
      `Could not load ${absoluteFile} for the route convention checks.`,
    );
  return {
    file: path.relative(APP_ROOT, absoluteFile).split(path.sep).join("/"),
    source,
  };
});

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
  "src/app/api/v1/admin/modules/[module]/route.ts JSON read 1",
  "src/app/api/v1/admin/modules/route.ts JSON read 1",
  "src/app/api/v1/chat/messages/route.ts JSON read 1",
  "src/app/api/v1/city/[city]/user/route.ts JSON read 1",
  "src/app/api/v1/internal/ca/user-token/route.ts JSON read 1",
  "src/app/api/v1/mcp/route.ts JSON read 1",
];

describe("API route conventions (src/app/api)", () => {
  it("finds the route files", () => {
    if (routes.length < 100) {
      throw new Error(
        `Expected well over 100 route files, found ${routes.length}.`,
      );
    }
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
        routes.flatMap(({ file, source }) => {
          const documented = swaggerMethods(source.text);
          return getRuntimeRouteMethods(source, checker)
            .filter((method) => !documented.has(method))
            .map((method) => `${file} ${method}`);
        }),
      ),
      baseline: UNDOCUMENTED_METHOD_BASELINE,
      baselineName: "UNDOCUMENTED_METHOD_BASELINE",
      testFile: TEST_FILE,
    });
  });

  it("passes each local request JSON read to a Zod parser", () => {
    expectConvention({
      rule: "api-route-validates-json-body",
      fix: "Parse the body with a zod schema, e.g. `const body = MyRequestSchema.parse(await req.json())` (define the schema in @/util/validation or next to the route); apiHandler turns a ZodError into a 400.",
      violations: violationMap(
        routes.flatMap(({ file, source }) =>
          uncheckedJsonReads(source, checker).map(
            ({ index, line }): [string, string] => [
              `${file} JSON read ${index}`,
              `line ${line}`,
            ],
          ),
        ),
      ),
      baseline: UNVALIDATED_JSON_BODY_BASELINE,
      baselineName: "UNVALIDATED_JSON_BODY_BASELINE",
      testFile: TEST_FILE,
    });
  });
});

it("tracks each request JSON read to the Zod parser that consumes it", () => {
  const file = path
    .join(APP_ROOT, "src/app/api/v1/convention-fixture/route.ts")
    .split(path.sep)
    .join("/");
  const fixture = `
import { z } from "zod";
const schema = z.object({ name: z.string() });
const validate = (input: unknown) => schema.parse(input);
export { rawGet as GET };
export type OPTIONS = () => Response;
async function rawGet(req: Request) {
  const raw = await req.json();
  schema.parse({ name: "unrelated" });
  return Response.json(raw);
}
export async function POST(req: Request) {
  const raw = await req.json();
  return Response.json(validate(raw));
}
export async function PUT(req: Request) {
  return Response.json(schema.parse(await req.json().catch(() => ({}))));
}
export async function PATCH(req: Request) {
  return Response.json(JSON.parse(await req.json()));
}
export async function DELETE(response: Response) {
  return Response.json(await response.json());
}
`;
  const fixtureOptions = { ...options, types: [] };
  const host = ts.createCompilerHost(fixtureOptions);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, ...args) =>
    name === file
      ? ts.createSourceFile(file, fixture, args[0], true)
      : getSourceFile(name, ...args);
  const fixtureProgram = ts.createProgram([file], fixtureOptions, host);
  const source = fixtureProgram.getSourceFile(file)!;
  const fixtureChecker = fixtureProgram.getTypeChecker();
  expect(
    uncheckedJsonReads(source, fixtureChecker).map(({ index }) => index),
  ).toEqual([1, 4]);
  expect(getRuntimeRouteMethods(source, fixtureChecker).sort()).toEqual([
    "DELETE",
    "GET",
    "PATCH",
    "POST",
    "PUT",
  ]);
});
