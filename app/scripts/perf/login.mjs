#!/usr/bin/env node
// Signs the perf fixture user in through NextAuth credentials and prints the session cookie.
//
//   node scripts/perf/login.mjs http://localhost:3000              -> prints "name=value; name=value" (Cookie header)
//   node scripts/perf/login.mjs http://localhost:3000 state.json   -> also writes a Playwright storageState file
//
// Credentials default to the user created by seed-app-perf-fixture.ts; override with
// PERF_LOGIN_EMAIL and PERF_LOGIN_PASSWORD. Repeated logins hit the auth rate limit,
// so write the storageState once and reuse it.
import fs from "node:fs";

const fixtures = {
  login: {
    email: process.env.PERF_LOGIN_EMAIL ?? "perf-user@citycatalyst.local",
    password: process.env.PERF_LOGIN_PASSWORD ?? "PerfUser!2026",
  },
};
const baseUrl = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const statePath = process.argv[3];

const jar = new Map();
function absorb(response) {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const index = pair.indexOf("=");
    jar.set(pair.slice(0, index).trim(), pair.slice(index + 1));
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

const csrfResponse = await fetch(`${baseUrl}/api/auth/csrf/`);
absorb(csrfResponse);
const { csrfToken } = await csrfResponse.json();

const loginResponse = await fetch(`${baseUrl}/api/auth/callback/credentials/`, {
  method: "POST",
  redirect: "manual",
  headers: {
    "content-type": "application/x-www-form-urlencoded",
    cookie: cookieHeader(),
  },
  body: new URLSearchParams({
    csrfToken,
    email: fixtures.login.email,
    password: fixtures.login.password,
    callbackUrl: `${baseUrl}/en/`,
    json: "true",
  }),
});
absorb(loginResponse);

const sessionCookie = [...jar.keys()].find((name) =>
  name.includes("session-token"),
);
if (!sessionCookie) {
  console.error(
    `Login failed: HTTP ${loginResponse.status} ${await loginResponse.text()}`,
  );
  process.exit(1);
}

if (statePath) {
  const { hostname } = new URL(baseUrl);
  fs.writeFileSync(
    statePath,
    JSON.stringify(
      {
        cookies: [...jar].map(([name, value]) => ({
          name,
          value,
          domain: hostname,
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        })),
        origins: [],
      },
      null,
      2,
    ),
  );
}
console.log(cookieHeader());
