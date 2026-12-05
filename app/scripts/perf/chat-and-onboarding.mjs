// From app/, against a production server, with STATE written by scripts/perf/login.mjs:
// BASE_URL=http://localhost:3000 STATE=state.json SCREENSHOT_DIR=screens \
//   node scripts/perf/chat-and-onboarding.mjs
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const { BASE_URL, STATE, SCREENSHOT_DIR } = process.env;
assert(BASE_URL && STATE, "Set BASE_URL and STATE");
const city = "5eed0000-0000-4000-8000-000000000004";
const project = "5eed0000-0000-4000-8000-000000000003";
const paths = {
  eligible: process.env.CHAT_PATH ?? `/en/cities/${city}/`,
  excluded: `/en/cities/onboarding/done/?project=${project}&cityId=${city}`,
};
const chatTrigger = "[data-ai-button]";
const chatPanel = '[data-scope="popover"][data-part="content"]';
const artwork = "/assets/city_vector_onboarding.svg";
const runs = Number(process.env.RUNS ?? 5);
// Desktop only: milliseconds the pointer rests on the launcher before clicking (default 0).
const hoverDwellMs = Number(process.env.HOVER_DWELL_MS ?? 0);

const { cookies } = JSON.parse(await readFile(STATE, "utf8"));
const headers = {
  cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
};
for (const path of Object.values(paths)) {
  for (let index = 0; index < 3; index++) {
    const response = await fetch(new URL(path, BASE_URL), { headers });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
}

const browser = await chromium.launch();
const result = {
  mobile: { eligible: [], excluded: [] },
  desktop: { eligible: [], excluded: [] },
  behavior: {},
};

async function startTrace(cdp) {
  await cdp.send("Tracing.start", {
    categories:
      "devtools.timeline,disabled-by-default-devtools.timeline,v8,blink.user_timing",
    transferMode: "ReturnAsStream",
  });
}

async function endTrace(cdp) {
  const complete = new Promise((resolve) =>
    cdp.once("Tracing.tracingComplete", resolve),
  );
  await cdp.send("Tracing.end");
  const { stream } = await complete;
  let json = "";
  while (true) {
    const chunk = await cdp.send("IO.read", { handle: stream });
    json += chunk.base64Encoded
      ? Buffer.from(chunk.data, "base64").toString()
      : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send("IO.close", { handle: stream });
  const { traceEvents } = JSON.parse(json);
  const cutoff = traceEvents.find(
    (event) => event.name === "perf-closed-end",
  )?.ts;
  assert(cutoff, "Closed-state trace mark missing");
  const navigationStart = traceEvents.find(
    (event) => event.name === "navigationStart" && event.ts < cutoff,
  )?.ts;
  const mainThreads = new Set(
    traceEvents
      .filter(
        (event) =>
          event.name === "thread_name" && event.args?.name === "CrRendererMain",
      )
      .map((event) => event.tid),
  );
  return traceEvents
    .filter(
      (event) =>
        event.ph === "X" &&
        /compile|EvaluateScript|PaintImage/i.test(event.name),
    )
    .flatMap(({ name, ts, tid, dur, args }) => {
      const url =
        args?.data?.url ?? args?.data?.scriptName ?? args?.data?.fileName;
      return url
        ? [
            {
              name,
              url,
              ms: dur / 1000,
              startMs: navigationStart && (ts - navigationStart) / 1000,
              closed: ts < cutoff,
              main: mainThreads.has(tid),
            },
          ]
        : [];
    });
}

async function endProfile(cdp) {
  const { profile } = await cdp.send("Profiler.stop");
  const frames = new Map(
    profile.nodes.map(({ id, callFrame }) => [id, callFrame.url]),
  );
  const selfMsByUrl = {};
  for (const [index, nodeId] of profile.samples.entries()) {
    const url = frames.get(nodeId);
    if (url)
      selfMsByUrl[url] =
        (selfMsByUrl[url] ?? 0) + profile.timeDeltas[index] / 1000;
  }
  return selfMsByUrl;
}

async function scenario(route, index, { mobile = true, verify = false } = {}) {
  const context = await browser.newContext({
    storageState: STATE,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 3 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  try {
    if (mobile) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 150,
        downloadThroughput: 1_600_000 / 8,
        uploadThroughput: 750_000 / 8,
      });
    }
    const modelRequests = [];
    cdp.on("Fetch.requestPaused", ({ request, requestId }) => {
      modelRequests.push(request.url);
      void cdp.send("Fetch.failRequest", {
        requestId,
        errorReason: "BlockedByClient",
      });
    });
    await cdp.send("Fetch.enable", {
      patterns: [{ urlPattern: "*/api/v1/chat/*" }],
    });
    await page.addInitScript(
      ({ artwork, chatTrigger, verify }) => {
        document.cookie = "cc_analytics_consent=false; path=/";
        if (!verify)
          localStorage.setItem("clima-ai-disclaimer-accepted", "true");
        else localStorage.removeItem("clima-ai-disclaimer-accepted");
        window.perfVisibility = {};
        if (location.pathname.includes("/onboarding/done/")) {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (
                entry.identifier === "artwork" &&
                (!entry.url || new URL(entry.url).pathname !== artwork)
              )
                continue;
              window.perfVisibility[`${entry.identifier}Paint`] ??=
                entry.renderTime;
            }
          }).observe({ type: "element", buffered: true });
          const observer = new MutationObserver(() => {
            const heading = document.querySelector(
              "[data-testid=done-heading]",
            );
            if (!heading) return;
            heading.setAttribute("elementtiming", "heading");
            heading.parentElement.setAttribute("elementtiming", "artwork");
            observer.disconnect();
          });
          observer.observe(document, { childList: true, subtree: true });
        }
        let headingReady = false;
        let artworkReady = false;
        let inputReady = false;
        let launcherReady = false;
        const visible = (el) =>
          el?.checkVisibility({ visibilityProperty: true }) &&
          el.getBoundingClientRect().width > 0;
        const record = (key) =>
          requestAnimationFrame(() => {
            window.perfVisibility[key] = performance.now();
          });
        document.addEventListener(
          "click",
          (event) => {
            if (event.target.closest(chatTrigger))
              window.perfVisibility.click = performance.now();
          },
          true,
        );
        function observeFrame() {
          const heading = document.querySelector("[data-testid=done-heading]");
          if (!headingReady && visible(heading)) {
            headingReady = true;
            record("heading");
          }
          if (
            !artworkReady &&
            visible(heading?.parentElement) &&
            getComputedStyle(heading.parentElement).backgroundImage.includes(
              artwork,
            ) &&
            performance
              .getEntriesByName(location.origin + artwork)
              .some((entry) => entry.responseEnd > 0)
          ) {
            artworkReady = true;
            record("artwork");
          }
          if (!launcherReady && visible(document.querySelector(chatTrigger))) {
            launcherReady = true;
            record("launcher");
          }
          const panel = document.querySelector(
            '[data-scope="popover"][data-part="content"][data-state="open"]',
          );
          const input = panel?.querySelector("textarea");
          if (
            !inputReady &&
            window.perfVisibility.click &&
            visible(input) &&
            !input.disabled
          ) {
            inputReady = true;
            record("input");
          }
          if (
            ((!headingReady || !artworkReady) &&
              location.pathname.includes("/onboarding/done/")) ||
            ((!launcherReady || !inputReady) &&
              !location.pathname.includes("/onboarding/done/"))
          ) {
            requestAnimationFrame(observeFrame);
          }
        }
        requestAnimationFrame(observeFrame);
      },
      { artwork, chatTrigger, verify },
    );

    if (mobile && !verify) {
      await startTrace(cdp);
      if (route === "eligible") {
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.start");
      }
    }
    const response = await page.goto(new URL(paths[route], BASE_URL).href);
    assert.equal(response.status(), 200);
    assert.equal(
      new URL(page.url()).pathname,
      new URL(paths[route], BASE_URL).pathname,
    );
    if (route === "eligible") await page.locator(chatTrigger).waitFor();
    else {
      await page.waitForFunction(() => window.perfVisibility.artwork);
      assert.equal(await page.locator(chatTrigger).count(), 0);
    }
    // Allow delayed dynamic imports and link prefetches to settle in each profile.
    await page.waitForTimeout(1500);
    const initial = await page.evaluate(() => {
      performance.mark("perf-closed-end");
      const [navigation] = performance.getEntriesByType("navigation");
      return {
        load: navigation.loadEventEnd,
        visibility: { ...window.perfVisibility },
        resources: performance.getEntriesByType("resource").map((entry) => ({
          url: entry.name,
          type: entry.initiatorType,
          transfer: entry.transferSize,
          encoded: entry.encodedBodySize,
          end: entry.responseEnd,
        })),
      };
    });
    if (mobile && !verify && route === "eligible") {
      initial.closedProfile = await endProfile(cdp);
    }

    if (route === "eligible") {
      const trigger = page.locator(chatTrigger);
      if (mobile) await trigger.tap();
      else {
        // Synthetic pointer dwell before the click, to exercise intent preloading.
        if (hoverDwellMs > 0) {
          await trigger.hover();
          await page.waitForTimeout(hoverDwellMs);
        }
        await trigger.click();
      }
      if (verify) {
        const accept = page.getByRole("button", {
          name: "Start Using Clima AI",
        });
        await accept.waitFor();
        await accept.click();
        assert.equal(
          await page.evaluate(() =>
            localStorage.getItem("clima-ai-disclaimer-accepted"),
          ),
          "true",
        );
      }
      const panel = page.locator(chatPanel);
      const input = panel.locator("textarea");
      await input.waitFor();
      await page.getByRole("button", { name: "Send message" }).waitFor();
      await page.waitForFunction(() => window.perfVisibility.input);
      initial.clickToInput = await page.evaluate(
        () => window.perfVisibility.input - window.perfVisibility.click,
      );
      initial.panelWidth = await panel.evaluate(
        (element) => element.offsetWidth,
      );
      initial.openScripts = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
          .map(({ name, transferSize, startTime }) => ({
            url: name,
            transfer: transferSize,
            start: startTime,
          })),
      );
      if (verify) {
        initial.focusedAfterDisclaimer = await input.evaluate(
          (element) => document.activeElement === element,
        );
        await input.fill("Unsent draft");
        await panel.getByRole("button", { name: /close/i }).click();
        await panel.waitFor({ state: "hidden" });
        await trigger.focus();
        await trigger.press("Enter");
        await input.waitFor();
        initial.reopenedDraft = await input.inputValue();
        assert.equal(initial.reopenedDraft, "Unsent draft");
        assert.equal(
          await page
            .getByRole("button", { name: "Start Using Clima AI" })
            .count(),
          0,
        );
        await panel.getByRole("button", { name: /close/i }).click();
        await panel.waitFor({ state: "hidden" });
        await page.evaluate(() => {
          window.dispatchEvent(
            new CustomEvent("open-clima-ai", {
              detail: {
                suggestions: [
                  { preview: "Fixture suggestion", message: "Unused" },
                ],
              },
            }),
          );
        });
        await panel
          .getByRole("button", { name: "Fixture suggestion" })
          .waitFor();
        initial.contextSuggestion = true;
      }
    } else if (index === 0 && SCREENSHOT_DIR) {
      await mkdir(SCREENSHOT_DIR, { recursive: true });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: resolve(SCREENSHOT_DIR, mobile ? "mobile.png" : "desktop.png"),
      });
    }
    assert.deepEqual(modelRequests, []);
    if (mobile && !verify) initial.trace = await endTrace(cdp);
    return initial;
  } finally {
    await context.close();
  }
}

try {
  for (const [profile, mobile] of [
    ["mobile", true],
    ["desktop", false],
  ]) {
    for (let index = 0; index < runs; index++) {
      for (const route of Object.keys(paths)) {
        result[profile][route].push(await scenario(route, index, { mobile }));
      }
    }
  }
  result.behavior = await scenario("eligible", 0, {
    mobile: false,
    verify: true,
  });
} finally {
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
}
