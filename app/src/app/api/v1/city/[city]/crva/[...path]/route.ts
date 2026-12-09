/**
 * @swagger
 * /api/v1/city/{city}/crva/{path}:
 *   get:
 *     tags:
 *       - crva
 *     operationId: proxyCrvaGet
 *     summary: Proxy a CRVA request for a city.
 *     description: Forwards the request to the service that owns the path, using a user-scoped bearer token and the city in X-City-Id. Requires the CRVA_SERVICE feature flag and access to the city. Upstream statuses and bodies pass through; an unreachable upstream returns 502. The POST, PUT, PATCH and DELETE methods behave the same way. For POST on `crva`, cityId in the JSON body is replaced with the route city.
 *     parameters:
 *       - in: path
 *         name: city
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: path
 *         required: true
 *         description: CRVA path, for example `crva/taxonomy`.
 *         schema:
 *           type: string
 *       - in: header
 *         name: X-Mock-Scenario
 *         required: false
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Upstream response, passed through.
 *       400:
 *         description: Invalid path segment or JSON body.
 *       401:
 *         description: Not authenticated.
 *       403:
 *         description: No access to the city.
 *       404:
 *         description: Feature disabled or unknown CRVA path.
 *       502:
 *         description: CRVA upstream unreachable or timed out.
 */
import createHttpError from "http-errors";
import { NextRequest, NextResponse } from "next/server";

import { issueClimateAdvisorUserToken } from "@/backend/climate-advisor-token";
import { resolveCrvaUpstream } from "@/backend/crva/route-table";
import { PermissionService } from "@/backend/permissions/PermissionService";
import { FeatureFlags, hasServerFeatureFlag } from "@/modules/shared";
import { apiHandler } from "@/util/api";

const UPSTREAM_TIMEOUT_MS = 60_000;
const NO_BODY_METHODS = new Set(["GET", "HEAD"]);
const NULL_BODY_STATUSES = new Set([204, 304]);

/** Decode one segment and reject anything that could change the upstream path. */
function safeSegment(raw: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new createHttpError.BadRequest("Invalid path segment");
  }
  if (decoded === "." || decoded === ".." || /[/\\:]/.test(decoded)) {
    throw new createHttpError.BadRequest("Invalid path segment");
  }
  return decoded;
}

const handler = apiHandler(async (req: NextRequest, { params, session }) => {
  if (!hasServerFeatureFlag(FeatureFlags.CRVA_SERVICE)) {
    throw new createHttpError.NotFound("Not found");
  }
  if (!session?.user) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  // Catch-all params arrive as string[] although apiHandler types them as string.
  const { city, path } = params as unknown as { city: string; path: string[] };
  const segments = (path ?? []).map(safeSegment);

  await PermissionService.canAccessCity(session, city, {
    excludeResource: true,
  });

  const upstream = resolveCrvaUpstream(segments);
  if (!upstream) {
    throw new createHttpError.NotFound("Not found");
  }

  const { access_token: token } = await issueClimateAdvisorUserToken({
    userId: session.user.id,
  });

  const url = `${upstream.baseUrl}/${segments
    .map(encodeURIComponent)
    .join("/")}${new URL(req.url).search}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "X-City-Id": city,
  };
  const contentType = req.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  const scenario = req.headers.get("x-mock-scenario");
  if (scenario) headers["X-Mock-Scenario"] = scenario;

  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  };
  if (!NO_BODY_METHODS.has(req.method)) {
    if (
      req.method === "POST" &&
      segments.length === 1 &&
      segments[0] === "crva"
    ) {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        throw new createHttpError.BadRequest("Invalid JSON body");
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new createHttpError.BadRequest("Invalid JSON body");
      }
      init.body = JSON.stringify({ ...body, cityId: city });
      headers["content-type"] = "application/json";
    } else {
      init.body = req.body;
      init.duplex = "half";
    }
  }

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    // 5xx HttpErrors are hidden as 500 by apiHandler unless exposed.
    throw createHttpError(502, "CRVA service unavailable", { expose: true });
  }

  const responseHeaders = new Headers();
  const upstreamType = response.headers.get("content-type");
  if (upstreamType) responseHeaders.set("content-type", upstreamType);
  return new NextResponse(
    NULL_BODY_STATUSES.has(response.status) ? null : response.body,
    { status: response.status, headers: responseHeaders },
  );
});

/** The context Next.js passes a catch-all route: `path` is a list of segments. */
type CatchAllContext = { params: Promise<{ city: string; path: string[] }> };

// apiHandler types params as Record<string, string>; Next.js checks the exported
// handlers against the route's real params, so the cast lives here, once.
const route = (req: NextRequest, context: CatchAllContext) =>
  handler(
    req,
    context as unknown as { params: Promise<Record<string, string>> },
  );

export const GET = route;
export const POST = route;
export const PUT = route;
export const PATCH = route;
export const DELETE = route;
