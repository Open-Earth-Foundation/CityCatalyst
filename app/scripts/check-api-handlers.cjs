// Check the origin of the callable Next actually exports, including local aliases and re-exports.
const path = require("node:path");
const { readdirSync } = require("node:fs");
const ts = require("typescript");

const DEFAULT_EXCEPTIONS = [
  "auth/[...nextauth]/route.ts GET",
  "auth/[...nextauth]/route.ts POST",
  "v1/.well-known/mcp-server/route.ts GET",
  "v1/cron/check-hiap-jobs/route.ts GET",
  "v1/internal/ca/user-token/route.ts POST",
  "v1/mcp/route.ts POST",
];

function findApiRoutes(apiDir) {
  return readdirSync(apiDir, { recursive: true })
    .filter((file) => /^route\.[jt]sx?$/.test(path.basename(file)))
    .map((file) => path.join(apiDir, file));
}

const HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
]);

function createExportResolver(checker) {
  function moduleExport(moduleSpecifier, name) {
    const symbol = checker.getSymbolAtLocation(moduleSpecifier);
    return (
      symbol && checker.getExportsOfModule(symbol).find((s) => s.name === name)
    );
  }

  // Follow each import/export hop so type-only re-exports stay erased. Calling
  // getAliasedSymbol directly would skip those intermediate declarations.
  function aliasTarget(declaration) {
    if (ts.isImportSpecifier(declaration)) {
      if (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly)
        return;
      return moduleExport(
        declaration.parent.parent.parent.moduleSpecifier,
        (declaration.propertyName || declaration.name).text,
      );
    }
    if (ts.isExportSpecifier(declaration)) {
      const statement = declaration.parent.parent;
      if (declaration.isTypeOnly || statement.isTypeOnly) return;
      return statement.moduleSpecifier
        ? moduleExport(
            statement.moduleSpecifier,
            (declaration.propertyName || declaration.name).text,
          )
        : checker.getExportSpecifierLocalTargetSymbol(declaration);
    }
    if (ts.isImportClause(declaration) && !declaration.isTypeOnly) {
      return moduleExport(declaration.parent.moduleSpecifier, "default");
    }
  }

  function isRuntimeSymbol(symbol, seen = new Set()) {
    if (!symbol || seen.has(symbol)) return false;
    seen.add(symbol);
    if (symbol.flags & ts.SymbolFlags.Alias) {
      return (symbol.declarations || []).some((d) =>
        isRuntimeSymbol(aliasTarget(d), new Set(seen)),
      );
    }
    return !!(symbol.flags & ts.SymbolFlags.Value);
  }

  return { aliasTarget, isRuntimeSymbol };
}

function getRuntimeRouteMethods(source, checker) {
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) return [];
  const { isRuntimeSymbol } = createExportResolver(checker);
  return checker
    .getExportsOfModule(moduleSymbol)
    .filter(
      (symbol) => HTTP_METHODS.has(symbol.name) && isRuntimeSymbol(symbol),
    )
    .map((symbol) => symbol.name);
}

function checkApiHandlers(
  root = path.resolve(__dirname, ".."),
  allowed = DEFAULT_EXCEPTIONS,
) {
  const apiDir = path.join(root, "src/app/api");
  const apiUtil = path.join(root, "src/util/api.ts");
  const routes = findApiRoutes(apiDir);
  const config = ts.readConfigFile(
    path.join(root, "tsconfig.json"),
    ts.sys.readFile,
  );
  if (config.error)
    throw new Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, "\n"),
    );
  const { options } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
  );
  const program = ts.createProgram([...routes, apiUtil], {
    ...options,
    allowJs: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(apiUtil);
  const wrapper = checker
    .getExportsOfModule(checker.getSymbolAtLocation(source))
    .find((s) => s.name === "apiHandler");
  if (!routes.length || !wrapper)
    throw new Error("Cannot resolve the API handler contract");

  const { aliasTarget } = createExportResolver(checker);

  function unwrap(expression) {
    while (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression) ||
      ts.isTypeAssertionExpression(expression) ||
      ts.isSatisfiesExpression(expression) ||
      ts.isNonNullExpression(expression)
    )
      expression = expression.expression;
    return expression;
  }

  function tracesExpression(expression, kind, seen) {
    expression = unwrap(expression);
    if (kind === "handler" && ts.isCallExpression(expression)) {
      return tracesExpression(expression.expression, "wrapper", seen);
    }
    if (ts.isIdentifier(expression)) {
      return tracesSymbol(checker.getSymbolAtLocation(expression), kind, seen);
    }
    // Namespace imports are immutable. Arbitrary object properties can be
    // reassigned after initialization, so they cannot prove a handler's origin.
    if (ts.isPropertyAccessExpression(expression)) {
      const receiver = checker.getSymbolAtLocation(expression.expression);
      if (
        receiver?.declarations?.some(
          (d) => ts.isNamespaceImport(d) && !d.parent.isTypeOnly,
        )
      ) {
        return tracesSymbol(
          checker.getSymbolAtLocation(expression.name),
          kind,
          seen,
        );
      }
    }
    return false;
  }

  function tracesSymbol(symbol, kind, seen = new Set()) {
    if (!symbol || seen.has(symbol)) return false;
    if (symbol === wrapper) return kind === "wrapper";
    seen = new Set(seen).add(symbol);
    return (symbol.declarations || []).some((declaration) => {
      if (symbol.flags & ts.SymbolFlags.Alias) {
        return tracesSymbol(aliasTarget(declaration), kind, seen);
      }
      return (
        ts.isVariableDeclaration(declaration) &&
        ts.isIdentifier(declaration.name) &&
        declaration.initializer &&
        ts.isVariableDeclarationList(declaration.parent) &&
        !!(declaration.parent.flags & ts.NodeFlags.Const) &&
        tracesExpression(declaration.initializer, kind, seen)
      );
    });
  }

  // These methods implement their own discovery, challenge, or service authentication protocol.
  const exceptions = new Set(allowed);
  const problems = [];
  for (const file of routes) {
    const route = program.getSourceFile(file);
    const moduleSymbol = checker.getSymbolAtLocation(route);
    if (!moduleSymbol) {
      problems.push(
        path.relative(apiDir, file).split(path.sep).join("/") +
          " must use ES module handler exports",
      );
      continue;
    }
    const methods = new Set(getRuntimeRouteMethods(route, checker));
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      if (!methods.has(exported.name)) continue;
      const label =
        path.relative(apiDir, file).split(path.sep).join("/") +
        " " +
        exported.name;
      if (tracesSymbol(exported, "handler")) continue;
      if (!exceptions.delete(label))
        problems.push(label + " must export a handler returned by apiHandler");
    }
  }
  for (const label of exceptions)
    problems.push(label + " no longer needs its exception");
  return problems;
}

module.exports = { checkApiHandlers, findApiRoutes, getRuntimeRouteMethods };

if (require.main === module) {
  const problems = checkApiHandlers();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
