import "server-only";

import { cookies } from "next/headers";
import { getToken } from "next-auth/jwt";

type GetTokenRequest = Parameters<typeof getToken>[0]["req"];

/**
 * Role stored in the session JWT, read the same way the proxy's withAuth reads
 * it (cookie name, secret). Only decodes the cookie: no database access, so
 * the root layout stays as cheap as before.
 */
export async function getSessionRole(): Promise<string | undefined> {
  try {
    const token = await getToken({
      req: {
        cookies: await cookies(),
        headers: {},
      } as unknown as GetTokenRequest,
    });
    return typeof token?.role === "string" ? token.role : undefined;
  } catch {
    return undefined;
  }
}
