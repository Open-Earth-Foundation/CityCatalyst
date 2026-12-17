/**
 * Exercise the static viewer's editing links and suggested answers.
 * Reads ../viewer/app.js in a browser stub; no network, files written, or providers.
 * From repository root: node --test climate-advisor/benchmark/cnb/tests/viewer.test.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../viewer/app.js"), "utf8");
const context = vm.createContext({
  URLSearchParams,
  location: { search: "", hash: "" },
  window: { addEventListener() {} },
  document: {
    getElementById: () => ({ addEventListener() {} }),
    addEventListener() {},
    documentElement: { dataset: {} },
  },
  localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false }),
});
// Expose existing functions inside the test only, keeping browser assets standalone.
vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
  globalThis.viewer = { editingTab, verdictDiff,
    setRun: (run) => { D = run; } };
})();`), context);
const viewer = context.viewer;

function fixture() {
  return {
    golden: { fixture_id: "test-city", source: { language: "en", source_format: "markdown" } },
    stages: {},
  };
}

test("changed editing verdicts link to the corresponding saved case", () => {
  const before = fixture();
  const after = fixture();
  for (const f of [before, after]) {
    f.golden.editing = { cases: [{ id: "rename", instruction: "Rename the programme" }] };
    f.stages.editing = { report: { judgment: {}, details: { cases: [{ case_id: "rename", outcome_ok: true }] } } };
  }
  after.stages.editing.report.semantic_failures = ["rename: protected fact removed"];
  const html = viewer.verdictDiff({ run: { id: "baseline" }, fixtures: [before] },
    { run: { id: "candidate" }, fixtures: [after] });
  assert.match(html, /\?run=candidate#\/f\/test-city\/editing\/case-rename/);
});

test("editing renders escaped suggested answers with verdicts and linked quotes", () => {
  const f = fixture();
  const picked = "Use <quarters>.";
  const unitId = "answer/timeline/1/1";
  f.golden.editing = { cases: [{
    id: "timeline", instruction: "Quarters or months?", expected_outcome: "question_card",
    expected_changes: [{ id: "formats", statement: "Offer both formats." }],
    must_preserve: [],
  }] };
  f.stages.editing = {
    cases: [{
      case_id: "timeline", outcome: "question_card", picked_option: picked,
      chat_turns: [{ text: "Which format?", card: { options: [picked, "Use months."], on_answer: "reply" } }],
    }],
    report: {
      metrics: { unsupported_answers: 1 },
      details: { cases: [{ case_id: "timeline", outcome_ok: true, contract_failures: ["Missing follow-up"] }] },
      judgment: { cases: [{
        case_id: "timeline",
        expected_changes: [{ id: "formats", verdict: "applied", reason: "Both choices.", output_refs: [{ unit_id: unitId, quote: picked }] }],
        preserved: [],
        changes: [{ unit_id: unitId, verdict: "supported", reason: "Matches the pick.", evidence: [{ unit_id: "picked/timeline", quote: picked }] }],
      }] },
    },
  };
  viewer.setRun({ run: { id: "candidate" }, fixtures: [f] });
  const html = viewer.editingTab(f);
  assert.match(html, /Missing follow-up/);
  assert.match(html, /href="#\/f\/test-city\/editing\/case-timeline">Use &lt;quarters&gt;\./);
  assert.doesNotMatch(html, /not found verbatim|<quarters>/);
});
