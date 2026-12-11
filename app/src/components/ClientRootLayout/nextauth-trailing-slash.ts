// next-auth/react builds its endpoint URLs as `${basePath}/${action}`
// (client/_utils.js apiBaseUrl + fetchData, react/index.js signIn/signOut), so
// they never end in a slash. With trailingSlash: true, Next answers each of
// them with a 308 before the route runs: one extra round trip for every
// session fetch, and four in a row on login (providers, csrf, the credentials
// POST, which the browser then re-sends, and the session). Neither a
// SessionProvider basePath nor a rewrite can help: the slash redirect runs
// before rewrites and the proxy. So the client adds the slash itself.

// Same "not a file" rule as Next's internal slash redirect: only a last
// segment without a dot gets redirected.
const NEXTAUTH_SLASHLESS_PATH = /^\/api\/auth\/(?:[^/]+\/)*[^/.]+$/;

const INSTALLED = Symbol.for("citycatalyst.nextauthTrailingSlash");

/**
 * The slash-terminated form of a same-origin next-auth endpoint URL, or null
 * when the URL needs no change. Relative input stays relative.
 */
export function addNextAuthTrailingSlash(
  input: string | URL,
  origin: string,
): string | null {
  let url: URL;
  try {
    url = new URL(input, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || !NEXTAUTH_SLASHLESS_PATH.test(url.pathname)) {
    return null;
  }
  url.pathname = `${url.pathname}/`;
  const isRelative = typeof input === "string" && input.startsWith("/");
  return isRelative ? `${url.pathname}${url.search}${url.hash}` : url.href;
}

export function installNextAuthTrailingSlashFetch(target: Window): void {
  const flagged = target as Window & { [INSTALLED]?: boolean };
  if (flagged[INSTALLED] || typeof target.fetch !== "function") return;
  flagged[INSTALLED] = true;

  const originalFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string" || input instanceof URL) {
      const rewritten = addNextAuthTrailingSlash(input, target.location.origin);
      if (rewritten) return originalFetch(rewritten, init);
    }
    return originalFetch(input, init);
  };
}

// Runs when the root layout's client bundle loads, so before SessionProvider's
// first session fetch.
if (typeof window !== "undefined") {
  installNextAuthTrailingSlashFetch(window);
}
