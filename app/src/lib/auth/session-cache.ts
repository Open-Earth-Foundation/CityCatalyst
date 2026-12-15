import { createHash } from "node:crypto";
import { getToken } from "next-auth/jwt";

// Cache only while NextAuth's JWT and session callbacks are pure functions
// of the token. Remove this cache if either starts reading mutable state.
const SESSION_COOKIE_PREFIXES = [
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];
// AuthHandler picks the cookie name from the request origin.
const ORIGIN_HEADERS = ["host", "x-forwarded-host", "x-forwarded-proto"];
const MAX_ENTRIES = 500;

export type SessionCookie = { name: string; value: string };

export type SessionRequest = {
  cookies: SessionCookie[];
  headers: { get(name: string): string | null };
};

type CacheEntry<T> = { session: T; validUntilMs: number };

const cache = new Map<string, CacheEntry<unknown>>();

// Let NextAuth assemble chunks and verify the JWT. When both cookie names
// are present, never reuse the session past the first token's expiry.
async function earliestExpiryMs(cookies: SessionCookie[]): Promise<number> {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET;
  if (!secret) return 0;

  const req = {
    cookies: Object.fromEntries(
      cookies.map(({ name, value }) => [name, value]),
    ),
    headers: {},
  } as Parameters<typeof getToken>[0]["req"];
  let expiry = Infinity;
  for (const cookieName of SESSION_COOKIE_PREFIXES) {
    if (!cookies.some(({ name }) => name.startsWith(cookieName))) continue;
    const token = await getToken({ req, cookieName, secret });
    if (typeof token?.exp !== "number") return 0;
    expiry = Math.min(expiry, token.exp * 1000);
  }
  return Number.isFinite(expiry) ? expiry : 0;
}

export async function getCachedSession<T extends object>(
  request: SessionRequest,
  resolve: () => Promise<T | null>,
): Promise<T | null> {
  const sessionCookies = request.cookies.filter(({ name }) =>
    SESSION_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix)),
  );
  if (sessionCookies.length === 0) {
    return resolve();
  }

  const origin = ORIGIN_HEADERS.map((header) => request.headers.get(header));
  const key = createHash("sha256")
    .update(JSON.stringify([sessionCookies, origin]))
    .digest("hex");
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  if (hit) {
    cache.delete(key);
    if (Date.now() < hit.validUntilMs) {
      cache.set(key, hit);
      // Callers may change the session they get, so each gets its own copy.
      return structuredClone(hit.session);
    }
  }

  const session = await resolve();
  if (!session) {
    return session;
  }
  const validUntilMs = await earliestExpiryMs(sessionCookies);
  if (Date.now() < validUntilMs) {
    if (cache.size >= MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    cache.set(key, { session: structuredClone(session), validUntilMs });
  }
  return session;
}

export function clearSessionCache(): void {
  cache.clear();
}
