import { createHash } from "node:crypto";
import { decode } from "next-auth/jwt";

/**
 * Memoises the session that next-auth's getServerSession builds from a session
 * cookie. In route handlers and server components getServerSession runs the
 * whole AuthHandler on every call (option setup, CSRF token, JWT decrypt, the
 * jwt and session callbacks, and a JWT encrypt whose cookie is then thrown
 * away), which costs about 2 ms of CPU per API request.
 *
 * The cached value is what getServerSession itself returned, so the shape is
 * the same. It is reused only while the inputs AuthHandler reads are the same
 * (the session cookies and the headers that pick the cookie name) and only
 * until the token's own `exp`, so an expired token still falls through to
 * next-auth. This relies on the jwt and session callbacks in lib/auth.ts
 * being pure functions of the token when no user is signing in; a callback
 * that reads the database or has side effects would need this cache removed.
 */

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

function getSecret(): string | undefined {
  // The fallback getServerSession uses when authOptions has no secret.
  return process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET;
}

function cacheKey(request: SessionRequest, cookies: SessionCookie[]): string {
  const hash = createHash("sha256");
  for (const { name, value } of cookies) {
    hash.update(`${name}=${value}\n`);
  }
  for (const header of ORIGIN_HEADERS) {
    hash.update(`${header}:${request.headers.get(header) ?? ""}\n`);
  }
  return hash.digest("hex");
}

/** Joins chunked cookies the way next-auth's SessionStore does. */
function assembleToken(cookies: SessionCookie[], prefix: string): string {
  const chunks: Record<string, string> = {};
  for (const { name, value } of cookies) {
    if (name.startsWith(prefix)) {
      chunks[name] = value;
    }
  }
  return Object.keys(chunks)
    .sort((a, b) => {
      const aSuffix = parseInt(a.split(".").pop() ?? "0");
      const bSuffix = parseInt(b.split(".").pop() ?? "0");
      return aSuffix - bSuffix;
    })
    .map((key) => chunks[key])
    .join("");
}

/**
 * The earliest `exp` of every session token in the cookies, in ms. Null when
 * any of them cannot be decoded or has no expiry, so nothing is cached.
 */
async function earliestExpiryMs(
  cookies: SessionCookie[],
): Promise<number | null> {
  const secret = getSecret();
  if (!secret) {
    return null;
  }
  let earliest = Infinity;
  for (const prefix of SESSION_COOKIE_PREFIXES) {
    const token = assembleToken(cookies, prefix);
    if (!token) {
      continue;
    }
    try {
      const payload = await decode({ token, secret });
      if (typeof payload?.exp !== "number") {
        return null;
      }
      earliest = Math.min(earliest, payload.exp * 1000);
    } catch {
      return null;
    }
  }
  return Number.isFinite(earliest) ? earliest : null;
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

  const key = cacheKey(request, sessionCookies);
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
  if (validUntilMs !== null && Date.now() < validUntilMs) {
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
