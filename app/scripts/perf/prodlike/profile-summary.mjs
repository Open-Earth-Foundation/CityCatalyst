#!/usr/bin/env node
// Summarises a V8 .cpuprofile (node --cpu-prof): self time by package and by function,
// and inclusive time for frames whose name or URL matches --match.
//
//   node scripts/perf/prodlike/profile-summary.mjs file.cpuprofile [--top 40] [--match regex] [--from ms] [--to ms]
import fs from "node:fs";

const file = process.argv[2];
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const top = Number(arg("top", "40"));
const match = arg("match", "") ? new RegExp(arg("match", ""), "i") : null;
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes)
  for (const c of n.children ?? []) parent.set(c, n.id);

const fromUs = profile.startTime + Number(arg("from", "0")) * 1000;
const toUs = arg("to", "")
  ? profile.startTime + Number(arg("to", "")) * 1000
  : Infinity;
const self = new Map();
let t = profile.startTime;
let total = 0;
for (let i = 0; i < profile.samples.length; i++) {
  t += profile.timeDeltas[i];
  if (t < fromUs || t > toUs) continue;
  const dt = profile.timeDeltas[i + 1] ?? 0;
  self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + dt);
  total += dt;
}

const pkgOf = (url) => {
  if (!url) return "(native/vm)";
  const nm = url.lastIndexOf("node_modules/");
  if (nm >= 0) {
    const rest = url.slice(nm + 13).split("/");
    const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
    if (name === "next") return `next/${rest.slice(1, 4).join("/")}`;
    return name;
  }
  if (url.startsWith("node:")) return "node:" + url.slice(5).split("/")[0];
  const next = url.indexOf(".next/");
  if (next >= 0)
    return (
      ".next/" +
      url
        .slice(next + 6)
        .split("/")
        .slice(0, 2)
        .join("/")
    );
  return url.split("/").slice(-2).join("/");
};

const byPkg = new Map();
const byFn = new Map();
const inclusive = new Map();
let idle = 0;
for (const [id, us] of self) {
  const n = nodes.get(id);
  const f = n.callFrame;
  if (f.functionName === "(idle)") {
    idle += us;
    continue;
  }
  const pkg =
    f.functionName.startsWith("(") && !f.url ? f.functionName : pkgOf(f.url);
  byPkg.set(pkg, (byPkg.get(pkg) ?? 0) + us);
  const key = `${f.functionName || "(anonymous)"}  ${pkgOf(f.url)}:${f.lineNumber}`;
  byFn.set(key, (byFn.get(key) ?? 0) + us);
  if (match) {
    const seen = new Set();
    for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
      const cf = nodes.get(cur).callFrame;
      const label = `${cf.functionName || "(anonymous)"}  ${pkgOf(cf.url)}:${cf.lineNumber}`;
      if (match.test(label) && !seen.has(label)) {
        seen.add(label);
        inclusive.set(label, (inclusive.get(label) ?? 0) + us);
      }
    }
  }
}
const busy = total - idle;
const ms = (us) => (us / 1000).toFixed(0).padStart(8);
const pct = (us) => ((100 * us) / busy).toFixed(1).padStart(5) + "%";
console.log(`total ${ms(total)} ms, idle ${ms(idle)} ms, busy ${ms(busy)} ms`);
const print = (title, map, limit = top) => {
  console.log(`\n== ${title}`);
  for (const [k, us] of [...map].sort((a, b) => b[1] - a[1]).slice(0, limit))
    console.log(`${ms(us)} ms ${pct(us)}  ${k}`);
};
print("self time by package", byPkg);
print("self time by function", byFn);
if (match)
  print(
    `inclusive time, frames matching ${match}`,
    inclusive,
    Math.max(top, 60),
  );
