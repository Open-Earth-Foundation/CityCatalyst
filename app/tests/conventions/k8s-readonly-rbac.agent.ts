import { describe, it } from "@jest/globals";
import { parseAllDocuments } from "yaml";

import {
  REPO_ROOT,
  expectConvention,
  listFiles,
  readFile,
  violationMap,
} from "./helpers";

const TEST_FILE = "tests/conventions/k8s-readonly-rbac.agent.ts";
const READ_VERBS = new Set(["get", "list", "watch"]);
const FORBIDDEN_RESOURCES = new Set([
  "secrets",
  "pods/exec",
  "pods/attach",
  "pods/portforward",
  "*",
]);

interface PolicyRule {
  verbs?: string[];
  resources?: string[];
  apiGroups?: string[];
}

const manifests = listFiles("k8s/access/*", REPO_ROOT).filter((f) =>
  /\.ya?ml$/.test(f),
);

const rules = manifests.flatMap((file) =>
  parseAllDocuments(readFile(file, REPO_ROOT)).flatMap((doc, docIndex) => {
    if (doc.errors.length > 0) {
      throw new Error(
        `${file} document ${docIndex} is not valid YAML: ${doc.errors[0].message}`,
      );
    }
    const resource = doc.toJS() as {
      kind?: string;
      rules?: PolicyRule[];
    } | null;
    if (!resource || !/^(Cluster)?Role$/.test(resource.kind ?? "")) return [];
    return (resource.rules ?? []).map((rule, i) => ({
      key: `${file} ${resource.kind} rule ${i}`,
      rule,
    }));
  }),
);

describe("read-only audit RBAC (k8s/access)", () => {
  it("finds the role rules", () => {
    if (rules.length === 0)
      throw new Error("No Role/ClusterRole rules found in k8s/access.");
  });

  it("grants only get/list/watch and never secrets, exec, attach or port-forward", () => {
    expectConvention({
      rule: "k8s-access-read-only",
      fix: "k8s/access roles are read-only audit access: use only the verbs get, list and watch, and never grant secrets, pods/exec, pods/attach, pods/portforward or '*'. Put write or Secret access in a separate, separately-reviewed role.",
      violations: violationMap(
        rules.flatMap(({ key, rule }): [string, string][] => {
          const badVerbs = (rule.verbs ?? []).filter((v) => !READ_VERBS.has(v));
          const badResources = (rule.resources ?? []).filter((r) =>
            FORBIDDEN_RESOURCES.has(r),
          );
          const issues = [
            ...badVerbs.map((v) => `verb ${v}`),
            ...badResources.map((r) => `resource ${r}`),
          ];
          return issues.length ? [[key, issues.join(", ")]] : [];
        }),
      ),
      testFile: TEST_FILE,
    });
  });
});
