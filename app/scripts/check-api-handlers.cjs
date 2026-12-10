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

function checkApiHandlers(
  root = path.resolve(__dirname, ".."),
  allowed = DEFAULT_EXCEPTIONS,
) {
  const apiDir = path.join(root, "src/app/api");
  const apiUtil = path.join(root, "src/util/api.ts");
  const routes = readdirSync(apiDir, { recursive: true })
    .filter((file) => /^route\.[jt]sx?$/.test(path.basename(file)))
    .map((file) => path.join(apiDir, file));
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
  const wrapperSignature = checker
    .getTypeOfSymbolAtLocation(wrapper, source)
    .getCallSignatures()[0];
  const origins = new Set(
    checker
      .getReturnTypeOfSignature(wrapperSignature)
      .getCallSignatures()
      .map((s) => s.declaration),
  );
  if (!routes.length || !origins.size)
    throw new Error("Cannot resolve the API handler contract");

  // These methods implement their own discovery, challenge, or service authentication protocol.
  const exceptions = new Set(allowed);
  const methods = new Set([
    "GET",
    "POST",
    "PUT",
    "DELETE",
    "PATCH",
    "HEAD",
    "OPTIONS",
  ]);
  const problems = [];
  for (const file of routes) {
    const route = program.getSourceFile(file);
    const moduleSymbol = checker.getSymbolAtLocation(route);
    if (!moduleSymbol) continue;
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      if (!methods.has(exported.name)) continue;
      const label =
        path.relative(apiDir, file).split(path.sep).join("/") +
        " " +
        exported.name;
      const signatures = checker
        .getTypeOfSymbolAtLocation(exported, route)
        .getCallSignatures();
      if (
        signatures.length &&
        signatures.every((s) => origins.has(s.declaration))
      )
        continue;
      if (!exceptions.delete(label))
        problems.push(label + " must export a handler returned by apiHandler");
    }
  }
  for (const label of exceptions)
    problems.push(label + " no longer needs its exception");
  return problems;
}

module.exports = { checkApiHandlers };

if (require.main === module) {
  const problems = checkApiHandlers();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
