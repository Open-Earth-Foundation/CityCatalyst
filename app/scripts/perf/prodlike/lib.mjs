// Shared helpers for the prodlike benchmark scripts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PERF_HOME =
  process.env.PERF_HOME ?? path.join(os.homedir(), ".cache/citycatalyst-perf2");

// Ids and the fixture user's login, written next to the database dump (see README.md).
// Read on first use, so scripts that only print results do not need it.
let cached;
export function fixtures() {
  cached ??= JSON.parse(
    fs.readFileSync(
      process.env.PERF_FIXTURES ?? path.join(PERF_HOME, "fixtures.json"),
      "utf8",
    ),
  );
  return cached;
}

const ids = () => {
  const f = fixtures();
  return {
    city: f.populatedCity.cityId,
    emptyCity: f.emptyCity.cityId,
    inventory: f.populatedCity.latestInventoryId,
    mediumInventory: f.populatedCity.mediumInventoryId,
    organization: f.organizationId,
    project: f.projectId,
    user: f.userId,
  };
};

export const fill = (template) =>
  template.replace(/\{(\w+)\}/g, (_, key) => {
    const known = ids();
    if (!(key in known)) throw new Error(`Unknown placeholder {${key}}`);
    return known[key];
  });

/** Signs the fixture user in through NextAuth credentials. Returns the cookie jar. */
export async function login(baseUrl) {
  const jar = new Map();
  const absorb = (response) => {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const index = pair.indexOf("=");
      jar.set(pair.slice(0, index).trim(), pair.slice(index + 1));
    }
  };
  const header = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

  const csrfResponse = await fetch(`${baseUrl}/api/auth/csrf/`);
  absorb(csrfResponse);
  const { csrfToken } = await csrfResponse.json();
  const response = await fetch(`${baseUrl}/api/auth/callback/credentials/`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: header(),
    },
    body: new URLSearchParams({
      csrfToken,
      email: fixtures().login.email,
      password: fixtures().login.password,
      callbackUrl: `${baseUrl}/en/`,
      json: "true",
    }),
  });
  absorb(response);
  if (![...jar.keys()].some((name) => name.includes("session-token"))) {
    throw new Error(
      `Login failed: HTTP ${response.status} ${await response.text()}`,
    );
  }
  return { jar, header: header() };
}

export function storageState(baseUrl, jar) {
  const { hostname } = new URL(baseUrl);
  return {
    cookies: [...jar].map(([name, value]) => ({
      name,
      value,
      domain: hostname,
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: baseUrl.startsWith("https:"),
      sameSite: "Lax",
    })),
    origins: [],
  };
}

export function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const round = (n) => Math.round(n * 10) / 10;
  return {
    n: sorted.length,
    min: round(sorted[0]),
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted[sorted.length - 1]),
    mean: round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
  };
}

export function parseArgs(argv, defaults) {
  const options = { ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const match = /^--([\w-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!match) throw new Error(`Unexpected argument ${argv[i]}`);
    // A flag with no value (last argument, or followed by another flag) means true.
    const next = argv[i + 1];
    options[match[1]] =
      match[2] ??
      (next === undefined || next.startsWith("--") ? "true" : argv[++i]);
  }
  return options;
}
