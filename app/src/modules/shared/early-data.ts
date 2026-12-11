/**
 * Early data: API requests a page is certain to make are started by a small
 * inline script in <head>, while the browser is still downloading and running
 * the page's JavaScript. When RTK Query asks for the same URL after hydration,
 * it gets the response that is already on its way (or already there) instead
 * of starting the request only then.
 *
 * Nothing else changes: same URLs, same credentials, same responses. A response
 * is handed out once, only shortly after the page started, and never after the
 * page has sent a write, so a refetch always goes to the network.
 */

export const EARLY_DATA_GLOBAL = "__EARLY_DATA";

/** An early response is ignored when the page asks for it later than this. */
export const EARLY_DATA_MAX_AGE_MS = 15_000;

export type EarlyDataStore = {
  startedAt: number;
  responses: Record<string, Promise<Response> | undefined>;
};

/**
 * The API paths a cold load of `pathname` requests whatever the data says.
 *
 * Runs inside the inline script as well (see earlyDataScript), so it must stay
 * self-contained: no imports, no references to anything outside its body.
 * Paths end with a slash, the form the API serves without a redirect.
 */
export function earlyDataPaths(pathname: string): string[] {
  const segments = pathname.split("/").filter(Boolean);
  // segments[0] is the language. Signed-out and public pages ask for nothing early.
  const section = segments[1];
  if (
    segments.length === 0 ||
    section === "auth" ||
    section === "public" ||
    section === "authorize" ||
    segments[0] === "docs"
  ) {
    return [];
  }
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Same ids as Modules in util/constants.ts.
  const GHGI_MODULE = "077690c6-6fa3-44e1-84b7-6d758a6a4d88";
  const HIAP_MODULE = "9ee0e1ea-94ea-4329-b156-28d10ecd0ff8";
  const paths = [
    "/api/v1/user/",
    "/api/v1/user/access-status/",
    "/api/v1/modules/",
    "/api/v1/user/organizations/",
  ];
  if (section === "settings" && segments.length === 2) {
    paths.push("/api/v1/user/permissions/");
  }
  if (section === "cities" && uuid.test(segments[2] || "")) {
    const cityId = segments[2];
    const city = "/api/v1/city/" + cityId + "/";
    const module_ = segments[3];
    const inventory = uuid.test(segments[4] || "") ? segments[4] : null;
    if (!module_) {
      paths.push(
        city,
        city + "population/",
        city + "organization/",
        city + "ghgi/",
      );
    } else if (module_ === "GHGI" && inventory) {
      const inventoryPath = "/api/v1/inventory/" + inventory + "/";
      // .../data/<step>/ and .../data/<step>/<subsector>/
      const dataStep =
        segments[5] === "data" && /^\d+$/.test(segments[6] || "");
      const subSector =
        dataStep && segments.length === 8 && uuid.test(segments[7]);
      paths.push(city + "modules/" + GHGI_MODULE + "/access/");
      if (
        segments.length === 5 ||
        (dataStep && segments.length === 7) ||
        subSector
      ) {
        paths.push(inventoryPath + "progress/");
      }
      if (segments.length === 5) {
        paths.push(
          inventoryPath,
          city,
          city + "years/",
          inventoryPath + "organization/",
          "/api/v1/user/permissions/?cityId=" + cityId,
        );
      }
      if (subSector) {
        paths.push(
          inventoryPath,
          inventoryPath + "value/subsector/" + segments[7] + "/",
          inventoryPath + "activity-value/?subSectorId=" + segments[7],
        );
      }
    } else if (module_ === "HIAP" && inventory && segments.length === 5) {
      paths.push(
        city,
        "/api/v1/inventory/" + inventory + "/",
        city + "inventory/",
        city + "modules/" + HIAP_MODULE + "/access/",
        "/api/v1/inventory/" +
          inventory +
          "/hiap/status/?actionType=mitigation&lng=" +
          segments[0],
      );
    }
  }
  return paths;
}

/** Source of the inline script. It starts the requests and keeps their promises. */
export function earlyDataScript(): string {
  return (
    `(function(){try{var paths=(${earlyDataPaths.toString()})(location.pathname);` +
    `var store=window.${EARLY_DATA_GLOBAL}={startedAt:Date.now(),responses:{}};` +
    `paths.forEach(function(path){store.responses[path]=fetch(path,{credentials:"include"});` +
    // An unread rejection must not show up as an unhandled rejection.
    `store.responses[path].catch(function(){});});}catch(e){}})();`
  );
}

/**
 * `/api/v1/user` and `/api/v1/user/` are the same request once the API has
 * redirected. A query string has to match exactly as the script wrote it.
 */
function storeKey(url: string): string | null {
  try {
    const { pathname, search } = new URL(url, "http://localhost");
    return (pathname.endsWith("/") ? pathname : `${pathname}/`) + search;
  } catch {
    return null;
  }
}

/**
 * Hands out the early response for `url` once, or undefined when there is none
 * (not requested early, already handed out, or too old).
 */
export function takeEarlyResponse(
  url: string,
  now: number = Date.now(),
): Promise<Response> | undefined {
  if (typeof window === "undefined") return undefined;
  const store = (
    window as unknown as Record<string, EarlyDataStore | undefined>
  )[EARLY_DATA_GLOBAL];
  if (!store) return undefined;
  const key = storeKey(url);
  if (!key) return undefined;
  const response = store.responses[key];
  if (!response) return undefined;
  delete store.responses[key];
  if (now - store.startedAt > EARLY_DATA_MAX_AGE_MS) return undefined;
  return response;
}

function discardEarlyResponses(): void {
  if (typeof window === "undefined") return;
  const store = (
    window as unknown as Record<string, EarlyDataStore | undefined>
  )[EARLY_DATA_GLOBAL];
  if (store) store.responses = {};
}

/**
 * fetch for RTK Query's base query: answers a GET from the early response when
 * there is one and it arrived, and from the network otherwise.
 */
export async function fetchWithEarlyData(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  // RTK Query passes a Request; plain callers pass a string or URL.
  const request = typeof input === "object" && "url" in input ? input : null;
  const method = init?.method ?? request?.method ?? "GET";
  if (method.toUpperCase() !== "GET") {
    // A write can change what the early responses describe, so none of them
    // may be used after it.
    discardEarlyResponses();
  } else {
    const url = request
      ? request.url
      : typeof input === "string"
        ? input
        : (input as URL).href;
    const early = takeEarlyResponse(url);
    if (early) {
      try {
        return await early;
      } catch {
        // The early request failed on the network: ask again as usual.
      }
    }
  }
  return fetch(input, init);
}
