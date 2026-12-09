#!/usr/bin/env node
// Screenshots and a text fingerprint of every page for one or more builds, to check that
// a faster build still shows the same content.
//
//   node scripts/perf/prodlike/page-shots.mjs --bases base=https://localhost:3300,new=https://localhost:3301 --out shots
//
// Waits for the network to go quiet, then --wait ms more (default 6000), then records the
// visible text length, table rows, loading indicators still on screen and a screenshot.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { fill, login, parseArgs, storageState } from "./lib.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const options = parseArgs(process.argv.slice(2), {
  bases: "base=https://localhost:3300",
  pages: path.join(dir, "pages.json"),
  out: "shots",
  wait: "6000",
  only: "",
});
const bases = options.bases.split(",").map((pair) => {
  const [name, url] = pair.split(/=(.*)/);
  return { name, url: url.replace(/\/$/, "") };
});
if (bases.some((b) => b.url.startsWith("https:")))
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const pages = JSON.parse(fs.readFileSync(options.pages, "utf8"))
  .map((p) => ({ auth: true, ...p, path: fill(p.path) }))
  .filter((p) => !options.only || options.only.split(",").includes(p.name));
fs.mkdirSync(options.out, { recursive: true });

const browser = await chromium.launch({ headless: true });
const rows = [];
for (const base of bases) {
  const state = storageState(base.url, (await login(base.url)).jar);
  for (const p of pages) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
      storageState: p.auth ? state : undefined,
    });
    const origin = new URL(base.url).origin;
    await context.route(
      (url) => url.origin !== origin,
      (route) => route.abort(),
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));
    await page.goto(base.url + p.path, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await page
      .waitForLoadState("networkidle", { timeout: 120_000 })
      .catch(() => {});
    await page.waitForTimeout(Number(options.wait));
    const info = await page.evaluate(() => ({
      url: location.pathname,
      textLength: document.body.innerText.length,
      text: document.body.innerText.replace(/\s+/g, " ").trim(),
      tableRows: document.querySelectorAll("tr").length,
      elements: document.getElementsByTagName("*").length,
      loaders: [
        ...document.querySelectorAll(
          '[data-scope="progress-circle"], [data-scope="progress"], .chakra-skeleton, .chakra-spinner, [role="progressbar"]',
        ),
      ]
        .filter((el) => el.getClientRects().length)
        .map((el) =>
          `${el.tagName}.${el.className}[${el.getAttribute("data-scope")}/${el.getAttribute("data-part")}]`.slice(
            0,
            120,
          ),
        ),
    }));
    await page.screenshot({
      path: path.join(options.out, `${p.name}-${base.name}.png`),
    });
    fs.writeFileSync(
      path.join(options.out, `${p.name}-${base.name}.txt`),
      info.text,
    );
    rows.push({
      page: p.name,
      build: base.name,
      url: info.url.slice(-40),
      text: info.textLength,
      rows: info.tableRows,
      elements: info.elements,
      loaders: info.loaders.length,
      errors: errors.length,
    });
    if (info.loaders.length)
      console.log(
        `${p.name} ${base.name} loaders still visible:`,
        [...new Set(info.loaders)].slice(0, 3),
      );
    if (errors.length)
      console.log(`${p.name} ${base.name} errors:`, errors.slice(0, 2));
    await context.close();
  }
}
await browser.close();
console.table(rows.sort((a, b) => a.page.localeCompare(b.page)));
