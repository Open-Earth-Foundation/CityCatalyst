import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { handled, parseChatEvents, withTimeout } from "./runner-utils.mjs";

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
  process.env.BOMBADIL_BIN ||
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
let stopEngine;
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
  // Chromium can launch even when another browser already owns this port.
  // Match the exact target before giving Bombadil control of that endpoint.
  const cdp = await context.newCDPSession(page);
  const { targetInfo } = await cdp.send("Target.getTargetInfo");
  await cdp.detach();
  const targetsResponse = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!targetsResponse.ok) throw new Error("Cannot read the CDP target list");
  const targets = await targetsResponse.json();
  if (!targets.some((target) => target.id === targetInfo.targetId)) {
    throw new Error(
      `CDP port ${port} belongs to another browser. Choose a different BOMBADIL_CDP_PORT.`,
    );
  }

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
        "4m",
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
    engineExit = handled(once(engine, "exit"));
  }

  async function stopBombadil() {
    if (!engine) return;
    const requestedStop =
      engine.exitCode === null && engine.signalCode === null;
    if (requestedStop) engine.kill("SIGINT");
    try {
      let result;
      try {
        result = await withTimeout(
          engineExit,
          5_000,
          "Bombadil did not stop after SIGINT",
        );
      } catch (error) {
        if (engine.exitCode === null && engine.signalCode === null) {
          engine.kill("SIGKILL");
          await withTimeout(
            engineExit,
            5_000,
            "Bombadil did not exit after SIGKILL",
          );
        }
        throw error;
      }
      const [exitCode, signal] = result;
      if (exitCode && !(requestedStop && exitCode === 130))
        throw new Error(`Bombadil exited with code ${exitCode}`);
      if (signal && !(requestedStop && signal === "SIGINT"))
        throw new Error(`Bombadil exited with signal ${signal}`);
    } finally {
      engine = undefined;
    }
  }
  // The same bounded shutdown runs on success and failure.
  stopEngine = stopBombadil;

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
    const events = parseChatEvents(raw);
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

  const chatTurn = () =>
    handled(
      withTimeout(
        page
          .waitForResponse(
            (response) =>
              new URL(response.url()).origin === url.origin &&
              /\/api\/v1\/chat\/messages\/?$/.test(
                new URL(response.url()).pathname,
              ) &&
              response.request().method() === "POST" &&
              response.status() !== 308,
            { timeout: 100_000 },
          )
          .then(checkChatResponse),
        100_000,
        "Chat stream did not finish",
      ),
    );

  const failedChapters = new Set();
  const retriedChapters = new Set();
  if (scenario === "cnb-review") {
    page.on("response", (response) => {
      const pathname = new URL(response.url()).pathname;
      if (
        response.request().method() === "POST" &&
        response.ok() &&
        failedChapters.has(pathname)
      )
        retriedChapters.add(pathname);
    });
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
    const dialog = page.getByRole("dialog");
    const pdf = dialog.getByRole("button", { name: "Export PDF", exact: true });
    // Retry stays gated until the injected failure has visibly blocked export.
    await waitDuringTest(expect(pdf).toBeVisible({ timeout: 110_000 }));
    await expect(dialog).toContainText("could not be checked");
    const acknowledgement = dialog.getByRole("checkbox", {
      name: /incomplete chapter reviews/,
    });
    await expect(acknowledgement).toBeAttached();
    await expect(acknowledgement).not.toBeChecked();
    await expect(pdf).toBeDisabled();
    expect(
      failedChapters.size,
      "At least one injected validation failure",
    ).toBeGreaterThan(0);
    await page.evaluate(() => {
      window.bombadilScenario.allowRetry = true;
    });
    await waitDuringTest(expect(pdf).toBeEnabled({ timeout: 110_000 }));
    await expect(dialog).not.toContainText("could not be checked");
    expect(
      [...retriedChapters].sort(),
      "Every failed chapter retried successfully",
    ).toEqual([...failedChapters].sort());
  }

  if (scenario === "cnb-clima") {
    await expect(page.getByTestId("concept-note-chat-input")).toBeEnabled();
    await page.getByRole("tab", { name: "Structure", exact: true }).click();
    const before = await getJson(structureUrl);
    const proposalsUrl = structureUrl.replace(
      /structure\/$/,
      "edit-proposals/",
    );
    expect(
      (await getJson(proposalsUrl)).filter(
        (proposal) => proposal.status === "proposed" && proposal.structure,
      ),
      "Use a fresh note without pending structure proposals",
    ).toHaveLength(0);
    await expect(
      page.getByTestId("concept-note-chat-scroll"),
      "Use a fresh note without this scenario's previous chat turn",
    ).not.toContainText(structurePrompt);
    expect(before.chapters.length).toBeGreaterThanOrEqual(2);
    expect(before.chapters.some((chapter) => chapter.title === title)).toBe(
      false,
    );
    const [first, second, ...rest] = before.chapters;
    const expected = [second, { ...first, title }, ...rest];
    const turn = chatTurn();
    runBombadil();
    await waitDuringTest(turn);
    await waitDuringTest(
      expect(page.getByTestId("structure-proposal")).toBeVisible({
        timeout: 50_000,
      }),
    );
    const proposals = await getJson(proposalsUrl);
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
    await waitDuringTest(
      expect(secondChapter).toHaveValue(title, { timeout: 30_000 }),
    );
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
    const turn = chatTurn();
    runBombadil();
    // Race the complete stream, not just its headers, against the engine exit.
    const chatError = await waitDuringTest(turn).then(
      () => null,
      (error) => error,
    );
    await page.evaluate(() => {
      window.bombadilScenario.sent = true;
    });
    // Draft creation is independent of chat. Exercise it even if the LLM fails.
    await stopBombadil();
    await page.reload({ waitUntil: "domcontentloaded" });
    const start = handled(
      page.waitForResponse(
        (result) =>
          new URL(result.url()).origin === url.origin &&
          /\/stationary-energy-drafts\/start\/?$/.test(
            new URL(result.url()).pathname,
          ) &&
          result.request().method() === "POST" &&
          result.status() !== 308,
        { timeout: 60_000 },
      ),
    );
    await page
      .getByRole("button", { name: "Yes, draft them", exact: true })
      .click();
    const draft = await start;
    expect(draft.status(), "Working draft created").toBe(201);
    // Fresh source-backed drafts can require a decision before showing a
    // snapshot. Wait for either completed stage, including slower generation.
    const chat = page.getByTestId("clima-chat-scroll-region");
    await expect(
      chat
        .getByText(/^Most rows are drafted\./)
        .or(chat.getByText("Draft snapshot", { exact: true }))
        .first(),
    ).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("artifact-rows-scroll-region")).toBeVisible();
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
  await stopEngine?.().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
  await page?.context().close();
  await browser.close();
}
