import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import type { NextRequestWithAuth } from "next-auth/middleware";

// `after()` needs a real Next.js request-context store, which doesn't exist
// under Jest — run the callback immediately instead so trackServerPageView
// calls are observable synchronously. NextRequest/NextResponse are captured
// from the real module before mocking so the test's own request-building
// and assertions keep using the genuine classes.
const { NextRequest, NextResponse } = await import("next/server");

jest.unstable_mockModule("next/server", () => ({
  NextRequest,
  NextResponse,
  after: jest.fn((cb: () => void) => cb()),
}));
jest.mock("next/server", () => {
  const actual = jest.requireActual(
    "next/server",
  ) as typeof import("next/server");
  return {
    ...actual,
    after: jest.fn((cb: () => void) => cb()),
  };
});

jest.unstable_mockModule("next-auth/middleware", () => ({
  withAuth: jest.fn(),
}));
jest.mock("next-auth/middleware", () => ({
  withAuth: jest.fn(),
}));

jest.unstable_mockModule("@/util/legacy-inventory-middleware", () => ({
  maybeRedirectLegacyInventoryUrl: jest.fn(),
}));
jest.mock("@/util/legacy-inventory-middleware", () => ({
  maybeRedirectLegacyInventoryUrl: jest.fn(),
}));

jest.unstable_mockModule("@/lib/analytics-server", () => ({
  trackServerPageView: jest.fn(),
}));
jest.mock("@/lib/analytics-server", () => ({
  trackServerPageView: jest.fn(),
}));

const { withAuth } = await import("next-auth/middleware");
const { maybeRedirectLegacyInventoryUrl } =
  await import("@/util/legacy-inventory-middleware");
const { trackServerPageView } = await import("@/lib/analytics-server");
const { proxy } = await import("@/proxy");

// `withAuth` is overloaded in a way TS can't express via a single mocked
// signature, so cast to a plain async-function mock for setting its resolved value.
const mockedWithAuth = withAuth as unknown as jest.MockedFunction<
  (...args: unknown[]) => Promise<NextResponse>
>;
const mockedMaybeRedirect =
  maybeRedirectLegacyInventoryUrl as jest.MockedFunction<
    typeof maybeRedirectLegacyInventoryUrl
  >;
const mockedTrackServerPageView = trackServerPageView as jest.MockedFunction<
  typeof trackServerPageView
>;

function buildRequest({
  pathname,
  method = "GET",
  cookie,
  prefetch = false,
  referer,
  acceptLanguage,
}: {
  pathname: string;
  method?: string;
  cookie?: string;
  prefetch?: boolean;
  referer?: string;
  acceptLanguage?: string;
}): NextRequestWithAuth {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (prefetch) headers["next-router-prefetch"] = "1";
  if (referer) headers.referer = referer;
  if (acceptLanguage) headers["accept-language"] = acceptLanguage;

  return new NextRequest(new URL(`http://localhost:3000${pathname}`), {
    method,
    headers,
  }) as unknown as NextRequestWithAuth;
}

describe("proxy middleware server-side page-view tracking", () => {
  beforeEach(() => {
    mockedWithAuth.mockResolvedValue(NextResponse.next());
    mockedMaybeRedirect.mockResolvedValue(null);
  });

  it("tracks a real navigation to a locale-prefixed page", async () => {
    const req = buildRequest({
      pathname: "/en/cities/city-1",
      cookie: "cc_analytics_consent=true; cc_consent_subject=subject-123",
    });

    await proxy(req);

    expect(mockedTrackServerPageView).toHaveBeenCalledWith({
      pathname: "/en/cities/city-1",
      consentCookie: "true",
      subjectKey: "subject-123",
    });
  });

  it("does not track a router prefetch request", async () => {
    const req = buildRequest({
      pathname: "/en/cities/city-1",
      cookie: "cc_analytics_consent=true; cc_consent_subject=subject-123",
      prefetch: true,
    });

    await proxy(req);

    expect(mockedTrackServerPageView).not.toHaveBeenCalled();
  });

  it("does not track non-GET requests", async () => {
    const req = buildRequest({
      pathname: "/en/cities/city-1",
      method: "POST",
      cookie: "cc_analytics_consent=true; cc_consent_subject=subject-123",
    });

    await proxy(req);

    expect(mockedTrackServerPageView).not.toHaveBeenCalled();
  });

  it("passes through missing consent cookies as undefined", async () => {
    const req = buildRequest({ pathname: "/en/cities/city-1" });

    await proxy(req);

    expect(mockedTrackServerPageView).toHaveBeenCalledWith({
      pathname: "/en/cities/city-1",
      consentCookie: undefined,
      subjectKey: undefined,
    });
  });

  it("does not track a request withAuth redirects (e.g. to login)", async () => {
    mockedWithAuth.mockResolvedValue(
      NextResponse.redirect(new URL("http://localhost:3000/en/auth/login")),
    );

    const req = buildRequest({
      pathname: "/en/cities/city-1",
      cookie: "cc_analytics_consent=true; cc_consent_subject=subject-123",
    });

    await proxy(req);

    expect(mockedTrackServerPageView).not.toHaveBeenCalled();
  });
});

describe("proxy middleware redirects for signed-out and un-prefixed requests", () => {
  beforeEach(() => {
    mockedWithAuth.mockResolvedValue(NextResponse.next());
    mockedMaybeRedirect.mockResolvedValue(null);
  });

  // The login page withAuth would redirect a signed-out request to. It used to
  // be the un-prefixed /auth/login, which then cost a 308 (slash) and a 307
  // (language): the expected values are where that chain ended.
  function signInPageOfLastWithAuthCall(): string | undefined {
    const options = mockedWithAuth.mock.calls.at(-1)?.[1] as
      | { pages?: { signIn?: string } }
      | undefined;
    return options?.pages?.signIn;
  }

  it("sends signed-out users straight to the localized login page", async () => {
    await proxy(
      buildRequest({ pathname: "/en/cities/city-1/", cookie: "i18next=en" }),
    );
    expect(signInPageOfLastWithAuthCall()).toBe("/en/auth/login/");
  });

  it("uses the Accept-Language choice when there is no language cookie", async () => {
    await proxy(
      buildRequest({ pathname: "/en/cities/city-1/", acceptLanguage: "de" }),
    );
    expect(signInPageOfLastWithAuthCall()).toBe("/de/auth/login/");
  });

  it("follows the referer's language when it rewrites an existing cookie", async () => {
    await proxy(
      buildRequest({
        pathname: "/en/cities/city-1/",
        cookie: "i18next=en",
        referer: "http://localhost:3000/es/public/",
      }),
    );
    expect(signInPageOfLastWithAuthCall()).toBe("/es/auth/login/");
  });

  it("ignores the referer when this response creates the cookie", async () => {
    await proxy(
      buildRequest({
        pathname: "/en/cities/city-1/",
        referer: "http://localhost:3000/es/public/",
        acceptLanguage: "pt",
      }),
    );
    expect(signInPageOfLastWithAuthCall()).toBe("/pt/auth/login/");
  });

  it("sends invitees to the localized signup page", async () => {
    await proxy(
      buildRequest({ pathname: "/fr/user/invites/", cookie: "i18next=fr" }),
    );
    expect(signInPageOfLastWithAuthCall()).toBe("/fr/auth/signup/");
  });

  it("adds the language without an empty query string", async () => {
    const response = (await proxy(
      buildRequest({ pathname: "/", cookie: "i18next=de" }),
    )) as NextResponse;
    expect(response.headers.get("location")).toBe("http://localhost:3000/de/");
  });

  it("keeps the query string when adding the language", async () => {
    const response = (await proxy(
      buildRequest({
        pathname: "/auth/login/?callbackUrl=%2Fen%2Fcities%2F",
        cookie: "i18next=en",
      }),
    )) as NextResponse;
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/en/auth/login/?callbackUrl=%2Fen%2Fcities%2F",
    );
  });
});
