import { describe, expect, it } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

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

describe("the core knows no domain", () => {
  // The adapters and their binding to the app are the domain's own code.
  const coreFiles = sourceFiles(MODULE_DIR).filter(
    (file) => !path.relative(MODULE_DIR, file).startsWith("adapters"),
  );
  type FileNode = { file: string; node: ts.Node };
  /** Every node of a source text; comments are no nodes. */
  const nodesOf = (file: string, source: string): FileNode[] => {
    const found: FileNode[] = [];
    const visit = (node: ts.Node) => {
      found.push({ file, node });
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
    return found;
  };
  /** The identifiers and the string, template and regular expression texts. */
  const namesIn = (fileNodes: FileNode[]) =>
    fileNodes.flatMap(({ file, node }) =>
      ts.isIdentifier(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
        ? [{ file, name: node.text }]
        : [],
    );
  const nodes = coreFiles.flatMap((file) =>
    nodesOf(
      path.relative(MODULE_DIR, file).replace(/\\/g, "/"),
      readFileSync(file, "utf8"),
    ),
  );
  const DOMAIN_WORD =
    /^(scopes?|years?|periods?|references?|gpc|ghgi|.*co2.*)$/;
  // "requestedScope" is requested, scope; "GHGIYear" is ghgi, year. The name is
  // also read without its escapes: "\bscope" is scope, not bscope.
  const words = (name: string) =>
    `${name} ${name.replace(/\\./g, " ")}`
      .replace(/([a-z0-9])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$3 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/);
  const domainNames = (fileNodes: FileNode[]) =>
    [
      ...new Set(
        namesIn(fileNodes)
          .filter(({ name }) => words(name).some((w) => DOMAIN_WORD.test(w)))
          .map(({ file, name }) => `${file} ${name}`),
      ),
    ].sort();
  const countOf = (file: string, name: string) =>
    namesIn(nodes).filter((n) => n.file === file && n.name === name).length;
  /** Every name read from a property `x.printed`, as `.name` or `["name"]`. */
  const printedAccesses = () =>
    nodes.flatMap(({ node }) => {
      if (
        !ts.isPropertyAccessExpression(node) &&
        !ts.isElementAccessExpression(node)
      )
        return [];
      const object = node.expression;
      if (
        !ts.isPropertyAccessExpression(object) ||
        object.name.text !== "printed"
      )
        return [];
      if (ts.isPropertyAccessExpression(node)) return [node.name.text];
      return ts.isStringLiteralLike(node.argumentExpression)
        ? [node.argumentExpression.text]
        : [];
    });

  it("finds a GHGI name in an identifier, a string and a regular expression, not in a comment", () => {
    const source = String.raw`
      // The scope of a comment, its year and its tCO2e.
      const requestedYear = "unknown reference";
      const LABEL = /\bscope\s*[123]\b/i;
      const p = /(tCO2e|year)/;
      const built = new RegExp("\\bperiod\\b");
      const plain = /\d+/;
    `;
    expect(domainNames(nodesOf("a.ts", source))).toEqual(
      [
        "a.ts requestedYear",
        "a.ts unknown reference",
        String.raw`a.ts /\bscope\s*[123]\b/i`,
        "a.ts /(tCO2e|year)/",
        String.raw`a.ts \bperiod\b`,
      ].sort(),
    );
  });

  it("has no GHGI name in its code", () => {
    expect(domainNames(nodes)).toEqual([
      "contracts.ts not_found_in_scope", // extraction: nothing in the pages searched
      "contracts.ts requestedScope",
      "contracts.ts scope",
      "coverage.ts not_found_in_scope",
      "pipeline.ts requestedScope",
    ]);
  });

  it("uses the name scope only for the pages of a job", () => {
    // The key in extractionRequestSchema and, in ExtractionMethodInput,
    // `scope: ExtractionRequest["scope"]`.
    expect(countOf("contracts.ts", "scope")).toBe(3);
  });

  it("reads by name only the printed keys of the core", () => {
    const accesses = printedAccesses();
    expect(accesses).toContain("value");
    for (const name of accesses)
      expect(["value", "unit", "scale"]).toContain(name);
  });

  it("has no GHGI name in the shared prompt", () => {
    const provenancePrompt = readFileSync(
      path.join(MODULE_DIR, "prompts/provenance.md"),
      "utf8",
    );
    expect(provenancePrompt).not.toMatch(
      /\b(scope|year|period|reference|gpc|ghgi)\b|co2/i,
    );
  });
});
