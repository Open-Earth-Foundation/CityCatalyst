import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const scenarios = [
  "cnb-template",
  "cnb-review",
  "cnb-clima",
  "stationary-energy",
];
const [scenario, target, storageState] = process.argv.slice(2);
if (!scenarios.includes(scenario) || !target || !storageState) {
  console.error(
    `Usage: node run.mjs <${scenarios.join("|")}> <QA URL> <Playwright storage state>`,
  );
  process.exit(1);
}

const url = new URL(target);
const isCnb = scenario.startsWith("cnb-");
const pathPattern = isCnb
  ? /\/concept-notes\/([0-9a-f-]+)\/$/i
  : /\/GHGI\/([0-9a-f-]+)\/draft\/stationary-energy\/$/i;
url.pathname = `${url.pathname.replace(/\/$/, "")}/`;
const match = url.pathname.match(pathPattern);
if (!match)
  throw new Error(
    "Provide the URL of the test note or inventory's Stationary Energy screen.",
  );

const here = fileURLToPath(new URL(".", import.meta.url));
const binary =
  process.env.BOMBADIL_BIN ??
  join(
    here,
    "node_modules",
    "@antithesishq",
    "bombadil",
    "binaries",
    `bombadil-${process.platform}-${process.arch}`,
  );
const output = resolve(
  process.env.BOMBADIL_OUTPUT_DIR ??
    `test-results/bombadil/${scenario}-${Date.now()}`,
);
const port = process.env.BOMBADIL_CDP_PORT ?? "9474";
const structureUrl = `${url.origin}/api/v1/concept-notes/${match[1]}/structure/`;
const title = "Live QA Project Overview";
const structurePrompt = `Rename the first chapter to ${title} and move the second chapter before it. Keep all other chapter content and descriptions unchanged. Show me a structure proposal for approval.`;
const sourcesPrompt = "Which connected sources will you use?";
// Launch a browser with a test sign-in state and attach Bombadil to it over CDP.
const browser = await chromium.launch({
  channel: "chromium",
  args: [`--remote-debugging-port=${port}`],
});
let page;
let engine;
let engineExit;
try {
  await mkdir(output, { recursive: true });
  const context = await browser.newContext({
    storageState,
    viewport: { width: 1440, height: 1000 },
    recordVideo: { dir: output },
  });
  await context.addInitScript(
    (prompt) => {
      window.bombadilScenario = { prompt, approved: false, sent: false };
    },
    isCnb ? structurePrompt : sourcesPrompt,
  );
  page = await context.newPage();

  async function getJson(endpoint) {
    const response = await context.request.get(new URL(endpoint, url).href);
    if (!response.ok())
      throw new Error(`${endpoint}: HTTP ${response.status()}`);
    return response.json();
  }

  function runBombadil() {
    engine = spawn(
      binary,
      [
        "browser",
        "test-external",
        "--remote-debugger",
        `http://127.0.0.1:${port}`,
        "--width",
        "1440",
        "--height",
        "1000",
        "--time-limit",
        "2m",
        "--exit-on-violation",
        "--allow-url",
        `${url.href}*`,
        "--output-path",
        join(output, "trace.bin"),
        url.href,
        join(here, `${scenario}.mjs`),
      ],
      { stdio: "inherit" },
    );
    engineExit = once(engine, "exit");
  }

  async function stopBombadil() {
    if (!engine) return;
    if (engine.exitCode === null && engine.signalCode === null)
      engine.kill("SIGINT");
    const [exitCode, signal] = await engineExit;
    if (exitCode && exitCode !== 130)
      throw new Error(`Bombadil exited with code ${exitCode}`);
    if (signal && signal !== "SIGINT")
      throw new Error(`Bombadil exited with signal ${signal}`);
    engine = undefined;
  }

  function waitDuringTest(check) {
    return Promise.race([
      check,
      engineExit.then(([exitCode]) => {
        throw new Error(
          `Bombadil exited before the expected UI state (code ${exitCode})`,
        );
      }),
    ]);
  }

  async function checkChatResponse(response) {
    const raw = await response.text();
    const events = raw.split(/\r?\n\r?\n/).flatMap((frame) => {
      const match = frame.match(/^event:\s*([^\r\n]+)\r?\ndata:\s*([^\r\n]+)/);
      return match ? [{ type: match[1], data: JSON.parse(match[2]) }] : [];
    });
    const error = events.find((event) => event.type === "error")?.data;
    const complete = events.findLast((event) => event.type === "done")?.data;
    console.log("Clima", {
      status: response.status(),
      events: events.map((event) => event.type),
      error: error?.message,
      done: complete?.ok,
    });
    expect(response.status(), "Chat response HTTP status").toBe(200);
    expect(error, "Chat stream error").toBeUndefined();
    expect(complete?.ok, "Chat completed the response").toBe(true);
    expect(
      events.some((event) => event.type === "message"),
      "Clima sent a message",
    ).toBe(true);
  }

  const chatResponse = () =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).origin === url.origin &&
        /\/api\/v1\/chat\/messages\/?$/.test(
          new URL(response.url()).pathname,
        ) &&
        response.request().method() === "POST" &&
        response.status() !== 308,
      { timeout: 100_000 },
    );

  const failedChapters = new Set();
  if (scenario === "cnb-review") {
    await page.route(/\/chapters\/[^/]+\/validation\/?$/, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (route.request().method() !== "POST" || failedChapters.has(pathname)) {
        await route.fallback();
        return;
      }
      failedChapters.add(pathname);
      await route.fulfill({
        status: 409,
        json: { code: "bombadil_test_conflict" },
      });
    });
  }
  await page.goto(url.href, { waitUntil: "domcontentloaded" });
  if (isCnb) {
    await expect(page.getByTestId("concept-note-workspace")).toBeVisible();
  }

  if (scenario === "cnb-template") {
    runBombadil();
    await waitDuringTest(
      expect(
        page
          .getByRole("dialog")
          .getByText("Application template", { exact: true }),
      ).toBeVisible({ timeout: 60_000 }),
    );
  }

  if (scenario === "cnb-review") {
    runBombadil();
    // The generator reaches the export step before pressing Retry. A
    // successful real retry then makes the test document exportable again.
    await waitDuringTest(
      expect(
        page.getByRole("button", { name: "Export PDF", exact: true }),
      ).toBeEnabled({ timeout: 110_000 }),
    );
    expect(
      failedChapters.size,
      "At least one injected validation failure",
    ).toBeGreaterThan(0);
  }

  if (scenario === "cnb-clima") {
    await expect(page.getByTestId("concept-note-chat-input")).toBeEnabled();
    await page.getByRole("tab", { name: "Structure", exact: true }).click();
    const before = await getJson(structureUrl);
    expect(before.chapters.length).toBeGreaterThanOrEqual(2);
    expect(before.chapters.some((chapter) => chapter.title === title)).toBe(
      false,
    );
    const [first, second, ...rest] = before.chapters;
    const expected = [second, { ...first, title }, ...rest];
    const turn = chatResponse().then(checkChatResponse);
    runBombadil();
    await waitDuringTest(turn);
    await waitDuringTest(
      expect(page.getByTestId("structure-proposal")).toBeVisible({
        timeout: 50_000,
      }),
    );
    const proposals = await getJson(
      structureUrl.replace(/structure\/$/, "edit-proposals/"),
    );
    const pending = proposals.filter(
      (proposal) => proposal.status === "proposed" && proposal.structure,
    );
    expect(pending).toHaveLength(1);
    expect(pending[0].structure.after).toEqual(expected);
    expect(
      await getJson(structureUrl),
      "The proposal cannot change saved structure before approval",
    ).toEqual(before);
    await page.evaluate(() => {
      window.bombadilScenario.approved = true;
    });
    const firstChapter = page.getByRole("textbox", {
      name: "Title for chapter 1",
      exact: true,
    });
    const secondChapter = page.getByRole("textbox", {
      name: "Title for chapter 2",
      exact: true,
    });
    await waitDuringTest(expect(secondChapter).toHaveValue(title));
    await expect(firstChapter).toHaveValue(second.title);
    expect((await getJson(structureUrl)).chapters).toEqual(expected);
    await stopBombadil();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "Structure", exact: true }).click();
    await expect(firstChapter).toHaveValue(second.title);
    await expect(secondChapter).toHaveValue(title);
  }

  if (scenario === "stationary-energy") {
    await expect(
      page.getByRole("button", { name: sourcesPrompt, exact: true }),
    ).toBeEnabled();
    const turn = chatResponse();
    runBombadil();
    const response = await waitDuringTest(turn);
    await page.evaluate(() => {
      window.bombadilScenario.sent = true;
    });
    // Draft creation is independent of chat. Exercise it even if the LLM fails.
    const chatError = await checkChatResponse(response).then(
      () => null,
      (error) => error,
    );
    await stopBombadil();
    await page.reload({ waitUntil: "domcontentloaded" });
    const start = page.waitForResponse(
      (result) =>
        new URL(result.url()).origin === url.origin &&
        /\/stationary-energy-drafts\/start\/?$/.test(
          new URL(result.url()).pathname,
        ) &&
        result.request().method() === "POST" &&
        result.status() !== 308,
    );
    await page
      .getByRole("button", { name: "Yes, draft them", exact: true })
      .click();
    const draft = await start;
    expect(draft.status(), "Working draft created").toBe(201);
    await expect(
      page.getByText("Draft snapshot", { exact: true }),
    ).toBeVisible();
    const noCandidates = await page
      .getByText(/No source-backed proposals are available/)
      .isVisible();
    console.log("Stationary Energy draft", {
      status: draft.status(),
      noCandidates,
    });
    if (chatError) throw chatError;
    expect(
      noCandidates,
      "Test inventory must have a usable connected dataset",
    ).toBe(false);
  }

  await stopBombadil();
  console.log(`Verified ${scenario}. Evidence: ${output}`);
} catch (error) {
  await page
    ?.screenshot({ path: join(output, "failure.png"), timeout: 5_000 })
    .catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  if (engine?.exitCode === null && engine.signalCode === null)
    engine.kill("SIGINT");
  if (engineExit) await engineExit.catch(() => {});
  await page?.context().close();
  await browser.close();
}
