// Start predictable requests in <head> while the app downloads. RTK Query
// can consume each response once, before the first write or expiry.
export const EARLY_DATA_GLOBAL = "__EARLY_DATA";

export const EARLY_DATA_MAX_AGE_MS = 15_000;

export type EarlyDataStore = {
  startedAt: number;
  responses: Record<string, Promise<Response> | undefined>;
};

// Serialized into HTML by earlyDataScript. Keep this function self-contained.
export function earlyDataPaths(pathname: string): string[] {
  const [
    lng,
    section,
    cityId,
    moduleName,
    inventoryId,
    tab,
    step,
    subSector,
    extra,
  ] = pathname.split("/").filter(Boolean);
  if (
    !lng ||
    lng === "docs" ||
    ["auth", "public", "authorize"].includes(section)
  ) {
    return [];
  }
  const paths = [
    "/api/v1/user/",
    "/api/v1/user/access-status/",
    "/api/v1/modules/",
    "/api/v1/user/organizations/",
  ];
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (section !== "cities" || !uuid.test(cityId)) return paths;

  const city = `/api/v1/city/${cityId}/`;
  if (!moduleName) {
    return [
      ...paths,
      city,
      city + "population/",
      city + "organization/",
      city + "ghgi/",
    ];
  }
  if (!uuid.test(inventoryId)) return paths;
  const inventory = `/api/v1/inventory/${inventoryId}/`;
  // Same IDs as Modules in util/constants.ts.
  if (moduleName === "HIAP" && !tab) {
    return [
      ...paths,
      city,
      inventory,
      city + "inventory/",
      city + "modules/9ee0e1ea-94ea-4329-b156-28d10ecd0ff8/access/",
      inventory + "hiap/status/?actionType=mitigation&lng=" + lng,
    ];
  }
  if (moduleName !== "GHGI") return paths;

  paths.push(city + "modules/077690c6-6fa3-44e1-84b7-6d758a6a4d88/access/");
  if (!tab) {
    return [
      ...paths,
      inventory + "progress/",
      inventory,
      city,
      city + "years/",
      inventory + "organization/",
      "/api/v1/user/permissions/?cityId=" + cityId,
    ];
  }
  if (
    tab !== "data" ||
    !/^\d+$/.test(step) ||
    extra ||
    (subSector && !uuid.test(subSector))
  ) {
    return paths;
  }
  paths.push(inventory + "progress/");
  if (subSector) {
    paths.push(
      inventory,
      inventory + "value/subsector/" + subSector + "/",
      inventory + "activity-value/?subSectorId=" + subSector,
    );
  }
  return paths;
}

/** Source of the inline script. It starts the requests and keeps their promises. */
export function earlyDataScript(): string {
  return (
    `(function(){try{var paths=(${earlyDataPaths.toString()})(location.pathname);` +
    `if(!paths.length)return;` +
    `var store=window.${EARLY_DATA_GLOBAL}={startedAt:Date.now(),responses:{}};` +
    `setTimeout(function(){store.responses={}},${EARLY_DATA_MAX_AGE_MS});` +
    `paths.forEach(function(path){store.responses[path]=fetch(path,{credentials:"include"});` +
    // An unread rejection must not show up as an unhandled rejection.
    `store.responses[path].catch(function(){});});}catch(e){}})();`
  );
}

function earlyStore(): EarlyDataStore | undefined {
  if (typeof window === "undefined") return;
  return (window as Window & { [EARLY_DATA_GLOBAL]?: EarlyDataStore })[
    EARLY_DATA_GLOBAL
  ];
}

export function takeEarlyResponse(
  url: string,
  now = Date.now(),
): Promise<Response> | undefined {
  const store = earlyStore();
  if (!store) return;
  if (now - store.startedAt > EARLY_DATA_MAX_AGE_MS) {
    store.responses = {};
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(url, window.location.origin);
  } catch {
    return;
  }
  if (parsed.origin !== window.location.origin) return;
  const key = parsed.pathname.replace(/\/?$/, "/") + parsed.search;
  const response = store.responses[key];
  delete store.responses[key];
  return response;
}

export function fetchWithEarlyData(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const request =
    typeof input === "object" && "url" in input ? input : undefined;
  const method = init?.method ?? request?.method ?? "GET";
  if (method.toUpperCase() !== "GET") {
    const store = earlyStore();
    if (store) store.responses = {};
  } else {
    const early = takeEarlyResponse(request?.url ?? String(input));
    if (early) return early.catch(() => fetch(input, init));
  }
  return fetch(input, init);
}
