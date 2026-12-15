#!/usr/bin/env node
// Mints a NextAuth session for the perf fixture user and prints the session cookie.
//
//   node scripts/perf/login.mjs http://localhost:3000              -> prints "name=value" (Cookie header)
//   node scripts/perf/login.mjs http://localhost:3000 state.json   -> also writes a Playwright storageState file
//
// Credentials login is gone (CC-1283) and Identity owns sign-in, so, like the E2E suite,
// this signs the JWT with the server's NEXTAUTH_SECRET instead of logging in. It reads
// NEXTAUTH_SECRET and NEXTAUTH_URL from the environment, or else from PERF_ENV_FILE
// (default: app/.env); use the values the measured server was started with. The user is
// the one created by seed-app-perf-fixture.ts; override with PERF_LOGIN_USER_ID and
// PERF_LOGIN_EMAIL. Only localhost is supported.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { parse } from "dotenv";
import { encode } from "next-auth/jwt";

const baseUrl = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const statePath = process.argv[3];

const { hostname } = new URL(baseUrl);
if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
  console.error("Benchmark sessions are only supported on localhost");
  process.exit(1);
}

const envFile =
  process.env.PERF_ENV_FILE ?? new URL("../../.env", import.meta.url);
const fileEnv = fs.existsSync(envFile)
  ? parse(fs.readFileSync(envFile, "utf8"))
  : {};
const secret = process.env.NEXTAUTH_SECRET ?? fileEnv.NEXTAUTH_SECRET;
const nextAuthUrl = process.env.NEXTAUTH_URL ?? fileEnv.NEXTAUTH_URL ?? "";
if (!secret) {
  console.error("NEXTAUTH_SECRET is required to mint the benchmark session");
  process.exit(1);
}

const token = await encode({
  secret,
  maxAge: 24 * 60 * 60,
  token: {
    sub:
      process.env.PERF_LOGIN_USER_ID ?? "5eed0000-0000-4000-8000-000000000001",
    name: "ZZ Perf User",
    email: process.env.PERF_LOGIN_EMAIL ?? "perf-user@citycatalyst.local",
    role: "user",
    csrfSecret: randomBytes(32).toString("hex"),
  },
});
// NextAuth prefixes the cookie with __Secure- when NEXTAUTH_URL is HTTPS.
const secure = nextAuthUrl.startsWith("https:");
const name = `${secure ? "__Secure-" : ""}next-auth.session-token`;

if (statePath) {
  fs.writeFileSync(
    statePath,
    JSON.stringify(
      {
        cookies: [
          {
            name,
            value: token,
            domain: hostname,
            path: "/",
            expires: -1,
            httpOnly: true,
            secure,
            sameSite: "Lax",
          },
        ],
        origins: [],
      },
      null,
      2,
    ),
  );
}
console.log(`${name}=${token}`);
