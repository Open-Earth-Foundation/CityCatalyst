/**
 * Auth.getServerSession memoises next-auth's session per cookie. The cached
 * session must be exactly what next-auth returns, and next-auth must still
 * decide whenever the cookie, the origin or the token's expiry changes.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { getServerSession } from "next-auth";
import { encode } from "next-auth/jwt";
import { AppSession, authOptions } from "@/lib/auth";
import {
  clearSessionCache,
  getCachedSession,
  SessionCookie,
} from "@/lib/auth/session-cache";

const SECRET = "session-cache-test-secret";
const COOKIE = "next-auth.session-token";

function headersOf(values: Record<string, string> = {}) {
  return new Headers({ host: "localhost:3000", ...values });
}

async function sessionToken(
  overrides: Record<string, unknown> = {},
  maxAge = 60 * 60,
): Promise<string> {
  return encode({
    secret: SECRET,
    maxAge,
    token: {
      sub: "11111111-1111-4111-8111-111111111111",
      name: "Cache Test",
      email: "cache@example.com",
      picture: null,
      role: "user",
      csrfSecret: "csrf",
      ...overrides,
    },
  });
}

/** next-auth's own answer, as Auth.getServerSession gets it in a route. */
async function nextAuthSession(
  cookies: SessionCookie[],
  headers: Headers,
): Promise<AppSession | null> {
  const session = (await getServerSession(
    {
      headers: Object.fromEntries(headers),
      cookies: Object.fromEntries(cookies.map((c) => [c.name, c.value])),
    } as never,
    { getHeader() {}, setCookie() {}, setHeader() {} } as never,
    authOptions,
  )) as AppSession | null;
  // The server-component form of getServerSession drops `expires`.
  if (session) delete (session as Partial<AppSession>).expires;
  return session;
}

function counted(resolve: () => Promise<AppSession | null>) {
  const fn = jest.fn(resolve);
  return fn;
}

describe("getCachedSession", () => {
  const savedSecret = process.env.NEXTAUTH_SECRET;

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = SECRET;
  });

  afterEach(() => {
    clearSessionCache();
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env.NEXTAUTH_SECRET = savedSecret;
  });

  it("returns next-auth's session and reuses it for the same cookie", async () => {
    const cookies = [{ name: COOKIE, value: await sessionToken() }];
    const headers = headersOf();
    const expected = await nextAuthSession(cookies, headers);
    expect(expected?.user.id).toBe("11111111-1111-4111-8111-111111111111");

    const resolve = counted(() => nextAuthSession(cookies, headers));
    const first = await getCachedSession({ cookies, headers }, resolve);
    const second = await getCachedSession({ cookies, headers }, resolve);

    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
    expect(second).not.toBe(first);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("gives each caller its own copy", async () => {
    const cookies = [{ name: COOKIE, value: await sessionToken() }];
    const headers = headersOf();
    const resolve = counted(() => nextAuthSession(cookies, headers));
    const first = await getCachedSession({ cookies, headers }, resolve);
    first!.user.role = "admin" as AppSession["user"]["role"];
    const second = await getCachedSession({ cookies, headers }, resolve);
    expect(second!.user.role).toBe("user");
  });

  it("asks next-auth again for a different cookie or origin", async () => {
    const headers = headersOf();
    const a = [{ name: COOKIE, value: await sessionToken() }];
    const b = [{ name: COOKIE, value: await sessionToken({ name: "Other" }) }];
    const resolve = counted(() => nextAuthSession(b, headers));

    await getCachedSession({ cookies: a, headers }, resolve);
    const other = await getCachedSession({ cookies: b, headers }, resolve);
    expect(other!.user.name).toBe("Other");
    await getCachedSession(
      { cookies: a, headers: headersOf({ "x-forwarded-proto": "https" }) },
      resolve,
    );
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it.each([false, true])(
    "expires at the earliest token boundary (both cookie names: %s)",
    async (both) => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      const clock = jest.spyOn(Date, "now").mockReturnValue(now);
      const cookies = [
        { name: COOKIE, value: await sessionToken({}, both ? 600 : 60) },
      ];
      if (both)
        cookies.push({
          name: `__Secure-${COOKIE}`,
          value: await sessionToken({}, 60),
        });
      const headers = headersOf();
      const resolve = counted(() => nextAuthSession(cookies, headers));

      await getCachedSession({ cookies, headers }, resolve);
      clock.mockReturnValue(now + 59_999);
      await getCachedSession({ cookies, headers }, resolve);
      expect(resolve).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(now + 60_000);
      await getCachedSession({ cookies, headers }, resolve);
      expect(resolve).toHaveBeenCalledTimes(2);
    },
  );

  it("never caches when the token cannot be decoded", async () => {
    const cookies = [{ name: COOKIE, value: "not-a-jwe" }];
    const headers = headersOf();
    const session = { user: { id: "x" } } as AppSession;
    const resolve = counted(async () => session);

    await getCachedSession({ cookies, headers }, resolve);
    await getCachedSession({ cookies, headers }, resolve);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(await nextAuthSession(cookies, headers)).toBeNull();
  });

  it("never caches a missing session", async () => {
    const cookies = [{ name: COOKIE, value: await sessionToken() }];
    const headers = headersOf();
    const resolve = counted(async () => null);

    expect(await getCachedSession({ cookies, headers }, resolve)).toBeNull();
    expect(await getCachedSession({ cookies, headers }, resolve)).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("calls next-auth directly when there is no session cookie", async () => {
    const cookies = [{ name: "i18next", value: "en" }];
    const headers = headersOf();
    const resolve = counted(() => nextAuthSession(cookies, headers));

    expect(await getCachedSession({ cookies, headers }, resolve)).toBeNull();
    expect(await getCachedSession({ cookies, headers }, resolve)).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("handles chunked session cookies like next-auth", async () => {
    const token = await sessionToken({ name: "Chunked" });
    const middle = Math.floor(token.length / 2);
    const cookies = [
      { name: `${COOKIE}.1`, value: token.slice(middle) },
      { name: `${COOKIE}.0`, value: token.slice(0, middle) },
    ];
    const headers = headersOf();
    const expected = await nextAuthSession(cookies, headers);
    expect(expected?.user.name).toBe("Chunked");

    const resolve = counted(() => nextAuthSession(cookies, headers));
    expect(await getCachedSession({ cookies, headers }, resolve)).toEqual(
      expected,
    );
    expect(await getCachedSession({ cookies, headers }, resolve)).toEqual(
      expected,
    );
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
