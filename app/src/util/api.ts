import createHttpError from "http-errors";
import jwt from "jsonwebtoken";
import { NextRequest, NextResponse } from "next/server";
import type { APIError as OpenAIAPIError } from "openai";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { ForeignKeyConstraintError, ValidationError } from "sequelize";
import { ZodError } from "zod";

import "@/util/big_int_json";
import { IngestItemError, ingestItemErrorStatus } from "@/backend/ingest/types";
import { isGrantActive } from "@/backend/oauth/grants";
import { isPATToken, validatePAT } from "@/lib/auth/access-token-validator";
import { getOAuthJwksUri } from "@/lib/auth/oauth-config";
import {
  OAUTH_SIGNING_ALGORITHM,
  getOAuthSigningKey,
} from "@/lib/auth/oauth-signing";
import { verifyAccessToken } from "@/lib/auth/oauth-verify";
import { AppSession, Auth } from "@/lib/auth";
import { CustomInviteError } from "@/lib/custom-errors/custom-invite-error";
import { ManualInputValidationError } from "@/lib/custom-errors/manual-input-error";
import { CustomOrganizationError } from "@/lib/custom-errors/organization-error";
import { H } from "@/lib/highlight";
import { db } from "@/models";
import { Organization } from "@/models/Organization";
import { logger } from "@/services/logger";
import {
  FeatureFlags,
  hasFeatureFlag,
  hasServerFeatureFlag,
} from "@/util/feature-flags";
import { RateLimiter } from "@/util/rate-limiter";
import { Roles } from "@/util/types";

interface BearerTokenPayload {
  sub: string;
  aud: string;
  iss?: string;
  issued_by?: string;
  iat: number;
  exp?: number;
  client_id?: string;
  scope?: string;
}

// Rate limiting configuration
// Skip during Playwright runs via feature flag to avoid hitting limits
// 200 requests per minute allows for ~28 page loads (each page makes ~7 API calls)
const isPlaywrightTest = process.env.PLAYWRIGHT_TEST === "1";
const apiLimiter = isPlaywrightTest ? null : new RateLimiter(60 * 1000, 200);

export type ApiResponse = NextResponse | Response;

export type NextHandler = (
  req: NextRequest,
  props: {
    params: Record<string, string>;
    session: AppSession | null;
    searchParams: Record<string, string>;
  },
) => Promise<ApiResponse>;

export type ApiRequestAuthenticator = (
  req: NextRequest,
) => AppSession | null | Promise<AppSession | null>;

export interface ApiHandlerOptions {
  /** Use for endpoints with dedicated authentication that still need the standard API lifecycle. */
  authenticateRequest?: ApiRequestAuthenticator;
  /**
   * The scope an OAuth access token must carry for this route. It replaces the
   * default, which is `read` for GET and HEAD and `write` for other methods.
   * For routes whose meaning does not follow the HTTP method, such as the OIDC
   * userinfo endpoint, which needs `openid` for both GET and POST.
   */
  oauthScope?: string;
}

// TODO extend this to other endpoints that need to skip the frozen check
const shouldSkipFrozenCheckForPublicInventory = async (
  req: NextRequest,
  urlPath: string,
): Promise<boolean> => {
  if (req.method !== "PATCH") return false;
  if (!urlPath.startsWith("/api/v1/inventory/")) return false;

  try {
    const clonedReq = req.clone();
    const body = await clonedReq.json();
    const allowedKeys = ["isPublic"];
    const keys = Object.keys(body);

    // Only allow if it's strictly a PATCH with { isPublic: true/false }
    return (
      keys.length === 1 &&
      allowedKeys.includes(keys[0]) &&
      typeof body[keys[0]] === "boolean"
    );
  } catch {
    return false;
  }
};

const organizationContextCheck = async ({
  req,
  session,
  props,
}: {
  req: NextRequest;
  props: { params: Promise<Record<string, string>> };
  session: AppSession | null;
}) => {
  const urlPath = new URL(req.url).pathname.toLowerCase();
  const skipFrozenCheck =
    urlPath.includes("invites") ||
    urlPath.includes("invitations") ||
    (await shouldSkipFrozenCheckForPublicInventory(req, urlPath));
  const userIsOEFAdmin = session?.user.role === Roles.Admin;
  const isEditMethod = ["PUT", "PATCH", "DELETE", "POST"].includes(req.method);

  let organizationData: Organization | null | undefined = null;

  if (!skipFrozenCheck && isEditMethod && !userIsOEFAdmin) {
    let organization: string | null = null;
    let project: string | null = null;
    let city: string | null = null;
    let inventory: string | null = null;

    const params = await props.params;

    if (params) {
      organization = params.organization || null;
      project = params.project || null;
      city = params.city || null;
      inventory = params.inventory || null;
    }

    if (organization) {
      organizationData = await Organization.findByPk(organization, {
        include: [{ model: db.models.Theme, as: "theme" }],
      });
      if (!organizationData) {
        throw new createHttpError.NotFound("organization-not-found");
      }
    } else if (project) {
      // If project is provided, we can still fetch the organization
      const projectData = await db.models.Project.findByPk(project, {
        include: [{ model: Organization, as: "organization" }],
      });
      if (!projectData || !projectData.organization) {
        throw new createHttpError.NotFound("project-or-organization-not-found");
      }
      organizationData = projectData?.organization;
    } else if (city) {
      // If city is provided, we can still fetch the organization
      const cityData = await db.models.City.findByPk(city, {
        include: [
          {
            model: db.models.Project,
            as: "project",
            include: [
              {
                model: db.models.Organization,
                as: "organization",
              },
            ],
          },
        ],
      });
      organizationData = cityData?.project?.organization;
    } else if (inventory) {
      const inventoryData = await db.models.Inventory.findByPk(inventory, {
        include: [
          {
            model: db.models.City,
            as: "city",
            include: [
              {
                model: db.models.Project,
                as: "project",
                include: [
                  {
                    model: db.models.Organization,
                    as: "organization",
                  },
                ],
              },
            ],
          },
        ],
      });
      organizationData = inventoryData?.city?.project?.organization;
    }
  }

  if (organizationData?.active === false && !userIsOEFAdmin && isEditMethod) {
    return NextResponse.json(
      { message: "Organization is frozen" },
      { status: 403 },
    );
  }
};

/**
 * Which key verified a bearer token.
 * - `oauth`: RS256, signed with OAUTH_SIGNING_KEY. Issued by /api/v1/token.
 * - `shared-secret`: HS256, signed with VERIFICATION_TOKEN_SECRET. Climate
 *   Advisor user tokens, and anything else that uses that secret.
 */
type BearerTokenKind = "oauth" | "shared-secret";

/**
 * Verifies a bearer JWT and says which key it was signed with.
 *
 * The `alg` in the token header only selects which key to check against. Each
 * branch then pins its own algorithm, so a token cannot be verified with the
 * other key, `alg: none` is refused, and an HMAC token made with the public
 * key as its secret is refused. Callers must check `kind` for the flow they
 * serve (see apiHandler).
 */
async function getBearerToken(
  header: string,
  req: NextRequest,
): Promise<{
  token: BearerTokenPayload;
  kind: BearerTokenKind;
}> {
  const match = header.match(/^Bearer\s+(.*)$/);
  if (!match) {
    throw new createHttpError.BadRequest(`Malformed Authorization header`);
  }
  const rawToken = match[1];
  const alg = jwt.decode(rawToken, { complete: true })?.header.alg;

  if (alg === OAUTH_SIGNING_ALGORITHM) {
    // With no JWKS configured the token is verified with this app's own key.
    // Without that key, this server has never issued an OAuth token. A key that
    // is set but unusable is a 500, not a 401. With a JWKS configured the key
    // is fetched, and no local key is needed.
    if (!getOAuthJwksUri()) {
      if (!process.env.OAUTH_SIGNING_KEY) {
        throw new createHttpError.Unauthorized(
          "Invalid or expired access token",
        );
      }
      getOAuthSigningKey();
    }
    // Checks signature, algorithm, type, issuer, audience and expiry. Throws a
    // 401 for an invalid token and a 503 if the keys cannot be fetched.
    return {
      token: (await verifyAccessToken(
        rawToken,
        req,
      )) as unknown as BearerTokenPayload,
      kind: "oauth",
    };
  }

  if (alg === "HS256") {
    if (!process.env.VERIFICATION_TOKEN_SECRET) {
      logger.error("Need to assign VERIFICATION_TOKEN_SECRET in env!");
      throw createHttpError.InternalServerError("Configuration error");
    }
    try {
      return {
        token: jwt.verify(rawToken, process.env.VERIFICATION_TOKEN_SECRET, {
          algorithms: ["HS256"],
        }) as unknown as BearerTokenPayload,
        kind: "shared-secret",
      };
    } catch {
      throw new createHttpError.Unauthorized("Invalid or expired access token");
    }
  }

  // Malformed tokens, `alg: none` and any other algorithm.
  throw new createHttpError.Unauthorized("Invalid or expired access token");
}

async function makeOAuthUserSession(
  token: BearerTokenPayload,
): Promise<AppSession> {
  const userId = token.sub;
  // The token is already verified. The user row is read for the role and the
  // profile fields, which are not in the token. A token for a user that no
  // longer exists is not a valid credential.
  const user = await db.models.User.findOne({ where: { userId } });
  if (!user) {
    throw new createHttpError.Unauthorized("Invalid or expired access token");
  }
  // The session ends when the token does.
  const expiresAt = token.exp ?? Math.floor(Date.now() / 1000) + 3600;
  return {
    expires: new Date(expiresAt * 1000).toISOString(),
    user: {
      id: user.userId,
      name: user.name,
      email: user.email,
      image: user.pictureUrl,
      role: user.role || Roles.User,
    },
  };
}

async function makeServiceUserSession(
  token: BearerTokenPayload,
): Promise<AppSession> {
  const userId = token.sub;
  if (!userId) {
    throw new createHttpError.Unauthorized("Service token missing subject");
  }
  const user = await db.models.User.findOne({ where: { userId } });
  if (!user) {
    throw new createHttpError.Unauthorized(`User not found for service token`);
  }
  const expiresAt = token.exp ?? Math.floor(Date.now() / 1000) + 3600;
  return {
    expires: new Date(expiresAt * 1000).toISOString(),
    user: {
      id: user.userId,
      name: user.name,
      email: user.email,
      image: user.pictureUrl,
      role: user.role || Roles.User,
    },
  };
}

async function validateServiceCredentials(
  serviceName: string,
  serviceKey: string,
): Promise<boolean> {
  // Define valid service configurations
  const validServices: Record<string, string> = {
    "climate-advisor": process.env.CC_SERVICE_API_KEY || "",
    // Add more services here as needed
    // 'another-service': process.env.ANOTHER_SERVICE_API_KEY || '',
  };

  // Check if the service name is valid and key matches
  const expectedKey = validServices[serviceName];
  if (!expectedKey) {
    logger.warn({ service_name: serviceName }, "Unknown service name");
    return false;
  }

  if (serviceKey !== expectedKey) {
    logger.warn({ service_name: serviceName }, "Invalid service key");
    return false;
  }

  return true;
}

export function apiHandler(
  handler: NextHandler,
  options: ApiHandlerOptions = {},
) {
  return async (
    req: NextRequest,
    props: {
      params: Promise<Record<string, string>>;
      searchParams?: Record<string, string>;
    },
  ) => {
    const startTime = Date.now();
    let result: ApiResponse;
    let session: AppSession | null = null;
    let error: Error | null = null;

    const span =
      hasServerFeatureFlag(FeatureFlags.HIGHLIGHT_ENABLED) && H
        ? H.startWithHeaders(
            `${req.method} ${new URL(req.url).pathname}`,
            req.headers,
          ).span
        : null;

    // Apply rate limiting (disabled during tests)
    if (apiLimiter) {
      const clientIp =
        (req.headers.get("x-forwarded-for") as string)?.split(",")[0]?.trim() ||
        (req.headers.get("x-real-ip") as string) ||
        "unknown";

      const allowed = apiLimiter.checkLimit(clientIp);

      if (!allowed) {
        return NextResponse.json(
          { error: { message: "Too many requests, please try again later." } },
          { status: 429 },
        );
      }
    }

    try {
      if (!db.initialized) {
        await db.initialize();
      }

      if (options.authenticateRequest) {
        session = await options.authenticateRequest(req);
      } else {
        const authorization = req.headers.get("Authorization");
        const serviceName = req.headers.get("X-Service-Name");
        const serviceKey = req.headers.get("X-Service-Key");

        if (authorization) {
          const match = authorization.match(/^Bearer\s+(.*)$/);
          if (!match) {
            throw new createHttpError.BadRequest(
              "Malformed Authorization header",
            );
          }
          const bearerToken = match[1];

          // Check if it's a Personal Access Token
          if (isPATToken(bearerToken)) {
            const url = new URL(req.url);
            const { session: patSession } = await validatePAT(
              bearerToken,
              req.method,
              url.pathname,
            );
            session = patSession;
          } else {
            // Existing JWT/OAuth validation
            const { token, kind } = await getBearerToken(authorization, req);

            // OAuth tokens had their issuer and audience checked when they were
            // verified. Shared-secret tokens (Climate Advisor) are minted by this
            // server for this server, so they must carry its own origin.
            if (kind === "shared-secret") {
              const origin = process.env.HOST || new URL(req.url).origin;
              if (token.aud !== origin) {
                throw new createHttpError.Unauthorized(
                  "Wrong server for token",
                );
              }
            }

            // Check if this is service-to-service authentication
            if (serviceName && serviceKey) {
              // Validate service credentials
              const isValidService = await validateServiceCredentials(
                serviceName,
                serviceKey,
              );
              if (!isValidService) {
                throw new createHttpError.Unauthorized(
                  "Invalid service credentials",
                );
              }
              // Service tokens are signed with the shared secret. An OAuth
              // token is never a service token.
              if (kind !== "shared-secret") {
                throw new createHttpError.Unauthorized("Invalid service token");
              }
              if (
                token.iss !== "climate-advisor-service" ||
                token.issued_by !== "climate-advisor-service"
              ) {
                throw new createHttpError.Unauthorized(
                  "Invalid service token issuer",
                );
              }

              // For service tokens, we only need basic JWT validation (no OAuth checks)
              session = await makeServiceUserSession(token);
              logger.debug(
                {
                  user_id: token.sub,
                  service_name: serviceName,
                  endpoint: new URL(req.url).pathname,
                },
                "Service-to-service token validated",
              );
            } else if (hasFeatureFlag(FeatureFlags.OAUTH_ENABLED)) {
              // OAuth validation path for regular client tokens. Only a token
              // signed with the OAuth key counts. Invite, verification and
              // other shared-secret tokens never reach a session here.
              if (kind !== "oauth") {
                throw new createHttpError.Unauthorized(
                  "Invalid or expired access token",
                );
              }
              if (!token.client_id) {
                throw new createHttpError.Unauthorized("Invalid client");
              }
              if (!token.scope) {
                throw new createHttpError.Unauthorized("Token missing scope");
              }
              const scopes = token.scope.split(" ");
              if (options.oauthScope) {
                if (!scopes.includes(options.oauthScope)) {
                  throw new createHttpError.Unauthorized(
                    `No ${options.oauthScope} scope available`,
                  );
                }
              } else {
                if (
                  ["GET", "HEAD"].includes(req.method) &&
                  !scopes.includes("read")
                ) {
                  throw new createHttpError.Unauthorized(
                    "No read scope available",
                  );
                }
                if (
                  ["PUT", "PATCH", "POST", "DELETE"].includes(req.method) &&
                  !scopes.includes("write")
                ) {
                  throw new createHttpError.Unauthorized(
                    "No write scope available",
                  );
                }
              }
              // Revoking an app deletes the grant, which takes effect here on the
              // next request even though the token itself has not expired.
              if (!(await isGrantActive(token.client_id, token.sub))) {
                throw new createHttpError.Unauthorized("Authorization revoked");
              }
              session = await makeOAuthUserSession(token);
            } else {
              throw new createHttpError.Unauthorized(
                "OAuth not enabled and no service credentials provided",
              );
            }
          }
        } else {
          session = await Auth.getServerSession();
        }
      }

      const orgContextCheckResult = await organizationContextCheck({
        req,
        session,
        props,
      });

      if (orgContextCheckResult) {
        return orgContextCheckResult;
      }

      const { searchParams } = new URL(req.url);
      const context = {
        params: await props.params,
        searchParams:
          props.searchParams ?? Object.fromEntries(searchParams.entries()),
        session,
      };

      result = await compressJsonResponse(req, await handler(req, context));
    } catch (err) {
      error = err as Error;
      result = await errorHandler(err);
    }

    const record = {
      method: req.method,
      path: new URL(req.url).pathname,
      status: result.status,
      user: session?.user?.email,
      duration: Date.now() - startTime,
      error: error ? error.message : undefined,
    };

    if (result.status >= 500) {
      logger.error(record);
    } else if (result.status >= 400) {
      logger.warn(record);
    } else {
      logger.info(record);
    }

    span?.end();
    return result;
  };
}

// `next start` compresses pages but never route-handler responses: Next copies
// their headers with appendHeader, which stores Content-Type as an array, and
// the compression middleware only accepts a string. Nothing in front of the
// pods compresses either, so JSON is gzipped here.
const COMPRESSION_MIN_BYTES = 1024;
// Measured in a 1-CPU container on real responses. Up to about 100 KB every
// level takes 1-3 ms, so level 4 is used for its smaller output. A 5 MB
// activity list takes 75 ms at level 4 and 23 ms at level 1, and the 17 MB
// sector results 330 ms and 120 ms, for output 2-7% larger: large bodies use
// level 1.
const GZIP_LEVEL = 4;
const GZIP_LEVEL_LARGE = 1;
const LARGE_BODY_BYTES = 1024 * 1024;
const gzipAsync = promisify(gzip);

function acceptsGzip(acceptEncoding: string | null): boolean {
  if (!acceptEncoding) {
    return false;
  }
  let gzipQuality: number | undefined;
  let wildcardQuality: number | undefined;
  for (const entry of acceptEncoding.split(",")) {
    const [rawName, ...params] = entry.split(";");
    const name = rawName.trim().toLowerCase();
    let quality = 1;
    for (const param of params) {
      const [key, value] = param.split("=");
      if (key.trim().toLowerCase() === "q") {
        const parsed = Number(value);
        quality = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (name === "gzip" || name === "x-gzip") {
      gzipQuality = Math.max(gzipQuality ?? 0, quality);
    } else if (name === "*") {
      wildcardQuality = quality;
    }
  }
  return (gzipQuality ?? wildcardQuality ?? 0) > 0;
}

function isJsonContentType(contentType: string | null): boolean {
  return contentType?.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Gzips a successful JSON response when the client accepts gzip. Anything
 * else, including event streams, files, errors, HEAD and bodies that are
 * already encoded, is returned unchanged. JSON bodies are already fully in
 * memory, so buffering them costs nothing extra, and zlib runs on the thread
 * pool so a large body does not block the event loop while it compresses.
 */
export async function compressJsonResponse(
  req: Request,
  response: ApiResponse,
): Promise<ApiResponse> {
  if (
    req.method === "HEAD" ||
    response.status < 200 ||
    response.status >= 300 ||
    response.status === 204 ||
    response.status === 206 ||
    !response.body ||
    response.bodyUsed ||
    response.headers.has("Content-Encoding") ||
    !isJsonContentType(response.headers.get("Content-Type")) ||
    !acceptsGzip(req.headers.get("Accept-Encoding"))
  ) {
    return response;
  }

  const body = new Uint8Array(await response.arrayBuffer());
  const headers = new Headers(response.headers);
  const init = {
    status: response.status,
    statusText: response.statusText,
    headers,
  };
  if (body.byteLength < COMPRESSION_MIN_BYTES) {
    return new Response(body, init);
  }

  const compressed = await gzipAsync(body, {
    level: body.byteLength >= LARGE_BODY_BYTES ? GZIP_LEVEL_LARGE : GZIP_LEVEL,
  });
  headers.set("Content-Encoding", "gzip");
  headers.set("Content-Length", String(compressed.byteLength));
  headers.append("Vary", "Accept-Encoding");
  return new Response(new Uint8Array(compressed), init);
}

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) {
    return false;
  }
  const opaque = etag.replace(/^W\//, "");
  return ifNoneMatch
    .split(",")
    .map((candidate) => candidate.trim())
    .some(
      (candidate) =>
        candidate === "*" || candidate.replace(/^W\//, "") === opaque,
    );
}

/**
 * A JSON response with a weak ETag, answered with 304 when the browser
 * already has the same body. `no-cache` keeps the browser asking every time,
 * so the data is never older than with no caching headers. Only the body
 * transfer is saved.
 */
export function jsonWithEtag(req: Request, data: unknown): NextResponse {
  const body = JSON.stringify(data);
  const etag = `W/"${createHash("sha1").update(body).digest("base64url")}"`;
  const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
  if (etagMatches(req.headers.get("If-None-Match"), etag)) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(body, {
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

// openai is loaded only to recognise its errors. Such an error can only exist
// once a route has loaded the package itself, so the check imports it lazily
// and only for errors shaped like one, keeping it out of every other route.
async function asOpenAIApiError(err: unknown): Promise<OpenAIAPIError | null> {
  if (!(err instanceof Error) || !("status" in err) || !("headers" in err)) {
    return null;
  }
  const { APIError } = await import("openai");
  return err instanceof APIError ? err : null;
}

async function errorHandler(err: unknown): Promise<NextResponse> {
  logger.error(err);
  if (err instanceof ManualInputValidationError) {
    return NextResponse.json(
      {
        error: {
          type: "ManualInputValidationError",
          message: "Manual Input Validation Error",
          issues: err.details,
        },
      },
      { status: 400 },
    );
  } else if (
    err instanceof CustomOrganizationError ||
    err instanceof CustomInviteError
  ) {
    return NextResponse.json(err.data, { status: 409 });
  } else if (err instanceof IngestItemError) {
    return NextResponse.json(
      { error: { message: err.message, code: err.code } },
      { status: ingestItemErrorStatus(err) },
    );
  } else if (createHttpError.isHttpError(err) && err.expose) {
    const details = err as typeof err & {
      code?: unknown;
      data?: unknown;
      retryAfter?: unknown;
    };
    return NextResponse.json(
      {
        error: {
          message: err.message,
          code: details.code || undefined,
          data: details.data || undefined,
        },
      },
      {
        status: err.statusCode,
        headers:
          err.statusCode === 429 && typeof details.retryAfter === "string"
            ? { "Retry-After": details.retryAfter }
            : undefined,
      },
    );
  } else if (err instanceof ZodError) {
    return NextResponse.json(
      { error: { message: "Invalid request", issues: err.issues } },
      { status: 400 },
    );
  } else if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: { message: "Invalid request - " + err.message } },
      { status: 400 },
    );
  } else if (
    err instanceof ValidationError &&
    err.name === "SequelizeUniqueConstraintError"
  ) {
    return NextResponse.json(
      { error: { message: "Entity exists already.", issues: err.errors } },
      { status: 400 },
    );
  } else if (err instanceof ForeignKeyConstraintError) {
    return NextResponse.json(
      {
        error: {
          message:
            "This entity is still referenced by other records and cannot be deleted or modified.",
        },
      },
      { status: 409 },
    );
  } else {
    const openAIError = await asOpenAIApiError(err);
    if (openAIError) {
      const { name, status, headers, message } = openAIError;
      return NextResponse.json({ name, status, headers, message }, { status });
    }
    const errorMessage = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: { message: "Internal server error", error: errorMessage } },
      { status: 500 },
    );
  }
}
