import { fallbackLng, languages } from "@/i18n/settings";
import { maybeRedirectLegacyInventoryUrl } from "@/util/legacy-inventory-middleware";
import acceptLanguage from "accept-language";
import { withAuth, type NextRequestWithAuth } from "next-auth/middleware";
import type { NextMiddlewareResult } from "next/dist/server/web/types";
import { NextResponse, after, userAgent } from "next/server";
import { trackServerPageView } from "@/lib/analytics-server";
import {
  CONSENT_COOKIE_NAME,
  CONSENT_SUBJECT_COOKIE,
} from "@/lib/analytics-constants";

acceptLanguage.languages(languages);

// CORS configuration
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(",") || [
  process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
];

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false;
  return allowedOrigins.some((allowed) => {
    if (allowed.includes("*")) {
      // Support wildcard subdomains like *.example.com
      // Escape regex metacharacters to prevent regex injection
      const escaped = allowed.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
      // Replace all occurrences of * with .*
      const pattern = escaped.replaceAll("*", ".*");
      return new RegExp(`^${pattern}$`).test(origin);
    }
    return origin === allowed;
  });
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!docs|_next/static|_next/image|assets|favicon.ico|sw.js).*)",
  ],
  pages: { signIn: "/auth/login" },
  session: { strategy: "jwt" },
};

const authMatcher = /^\/[a-z]{0,2}(?!\/public)[\/]?auth\//;
const inviteMatcher = /^\/[a-z]{2}\/(organization|user)\/invites\/?$/;
const publicMatcher = /^\/[a-z]{0,2}\/public\//;
const cookieName = "i18next";

const excludedApi = [
  /^\/api\/auth\//,
  /^\/api\/v1\/auth\//,
  /^\/api\/v1\/check\//,
  /^\/api\/v1\/mock\//,
  /^\/api\/v1\/chat\//,
];

export async function proxy(req: NextRequestWithAuth) {
  // Handle Content-Type for static files
  if (req.nextUrl.pathname === "/robots.txt") {
    const response = NextResponse.next();
    response.headers.set("Content-Type", "text/plain; charset=utf-8");
    return response;
  }
  if (req.nextUrl.pathname.includes("/sitemap")) {
    const response = NextResponse.next();
    response.headers.set("Content-Type", "application/xml; charset=utf-8");
    return response;
  }

  if (
    req.nextUrl.pathname.startsWith("/api") ||
    req.nextUrl.pathname.startsWith("/.well-known")
  ) {
    if (excludedApi.some((ptrn) => req.nextUrl.pathname.match(ptrn))) {
      return NextResponse.next();
    }

    const origin = req.headers.get("origin");
    const isAllowed = isOriginAllowed(origin);

    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 200,
        headers: {
          "Access-Control-Allow-Origin": isAllowed
            ? origin!
            : allowedOrigins[0],
          "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Max-Age": "86400", // 24 hours
          "Access-Control-Allow-Credentials": isAllowed ? "true" : "false",
          Vary: "Origin",
        },
      });
    }

    const response = NextResponse.next();
    if (isAllowed) {
      response.headers.set("Access-Control-Allow-Origin", origin!);
      response.headers.set("Access-Control-Allow-Credentials", "true");
    } else {
      response.headers.set("Access-Control-Allow-Origin", allowedOrigins[0]);
      response.headers.set("Access-Control-Allow-Credentials", "false");
    }
    response.headers.set(
      "Access-Control-Allow-Methods",
      "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    );
    response.headers.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );
    response.headers.set("Vary", "Origin");
    return response;
  }

  let lng;
  let response: NextResponse | NextMiddlewareResult | undefined;

  if (req.cookies.has(cookieName)) {
    lng = acceptLanguage.get(req.cookies.get(cookieName)?.value);
  }
  if (!lng) {
    lng = acceptLanguage.get(req.headers.get("Accept-Language"));
  }
  if (!lng) {
    lng = fallbackLng;
  }

  const legacyInventoryRedirect = await maybeRedirectLegacyInventoryUrl(req);
  if (legacyInventoryRedirect) {
    return legacyInventoryRedirect;
  }

  // redirect for paths that don't have lng at the start
  if (
    !languages.some((loc) => req.nextUrl.pathname.startsWith(`/${loc}`)) &&
    !req.nextUrl.pathname.startsWith("/_next")
  ) {
    response = NextResponse.redirect(
      new URL(
        `/${lng}${req.nextUrl.pathname}?${req.nextUrl.searchParams}`,
        req.url,
      ),
    );
  } else if (req.headers.has("referer")) {
    const refererUrl = new URL(req.headers.get("referer")!);
    const lngInReferer = languages.find((l) =>
      refererUrl.pathname.startsWith(`/${l}`),
    );
    response = await next(req);
    if (response instanceof NextResponse && lngInReferer) {
      response.cookies.set(cookieName, lngInReferer);
    }
  } else {
    response = await next(req);
  }

  if (!req.cookies.has(cookieName) && response instanceof NextResponse) {
    response.cookies.set(cookieName, lng, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
    });
  }

  // Add security headers to all responses
  if (response instanceof NextResponse) {
    // Remove X-Powered-By header if present (should be disabled in next.config.mjs, but ensure it's removed)
    response.headers.delete("X-Powered-By");
  }

  return response;
}

async function next(req: NextRequestWithAuth): Promise<NextMiddlewareResult> {
  const basePath = new URL(req.url).pathname;
  const searchParams = new URL(req.url).searchParams;

  let response: NextMiddlewareResult;

  // Allow public routes to pass through without authentication
  if (publicMatcher.test(basePath)) {
    response = NextResponse.next();
  } else if (authMatcher.test(basePath)) {
    // Handle auth routes
    response = NextResponse.next();
  } else if (
    // handle invite routes (org invite via onboarding page uses token + organizationId params)
    (inviteMatcher.test(basePath) ||
      (/^\/[a-z]{2}\/cities\/onboarding\/?$/.test(basePath) &&
        searchParams.has("token") &&
        searchParams.has("organizationId"))) &&
    !searchParams.has("from")
  ) {
    response = await withAuth(req, {
      ...config,
      pages: { signIn: "/auth/signup" },
    });
  } else {
    // Apply authentication to all other routes
    response = await withAuth(req, config);
  }

  // Real navigations only: skip prefetches (Link hover/viewport warms the RSC
  // cache without the user actually viewing the page), non-GET hits, and
  // redirects (e.g. withAuth sending an unauthenticated request to the login
  // page) — otherwise this would record the page the user never saw.
  const isPrefetch = req.headers.get("next-router-prefetch") === "1";
  const isRedirect =
    response instanceof NextResponse &&
    response.status >= 300 &&
    response.status < 400;
  if (req.method === "GET" && !isPrefetch && !isRedirect) {
    // Start the authorized dashboard request while a fresh document loads its JS.
    const dashboard = basePath.match(
      /^\/([a-z]{2})\/cities\/([\da-f-]+)\/dashboard\/?$/i,
    );
    // WebKit fetches credentialed Link preloads again when RTK Query subscribes.
    if (
      dashboard &&
      req.headers.get("sec-fetch-dest") === "document" &&
      userAgent(req).engine.name !== "WebKit"
    ) {
      const [, locale, cityId] = dashboard;
      response ??= NextResponse.next();
      if (response instanceof Response) {
        response.headers.append(
          "Link",
          [
            `</api/v1/city/${cityId}/dashboard/?lng=${locale}&deferCcra=true>; rel=preload; as=fetch; crossorigin=use-credentials`,
            `</api/v1/city/${cityId}/modules/ccra/dashboard/?inventoryId=latest>; rel=preload; as=fetch; crossorigin=use-credentials`,
          ].join(", "),
        );
      }
    }
    const consentCookie = req.cookies.get(CONSENT_COOKIE_NAME)?.value;
    const subjectKey = req.cookies.get(CONSENT_SUBJECT_COOKIE)?.value;
    after(() => {
      trackServerPageView({ pathname: basePath, consentCookie, subjectKey });
    });
  }

  return response;
}
