import createHttpError from "http-errors";
import { logger } from "@/services/logger";

/**
 * Calls core-identity-service internal APIs with the shared service credential.
 * Used for user deletion (CC-1284); membership snapshot may reuse this later.
 */
export function getIdentityInternalConfig(): {
  baseUrl: string;
  serviceName: string;
  serviceKey: string;
} | null {
  const baseUrl = (
    process.env.IDENTITY_INTERNAL_API_URL ||
    process.env.IDENTITY_ISSUER ||
    process.env.NEXT_PUBLIC_IDENTITY_ISSUER ||
    ""
  ).replace(/\/+$/, "");
  const serviceName =
    process.env.IDENTITY_SERVICE_NAME || "citycatalyst";
  const serviceKey = process.env.IDENTITY_SERVICE_API_KEY || "";

  if (!baseUrl || !serviceKey) {
    return null;
  }
  return { baseUrl, serviceName, serviceKey };
}

/**
 * Deletes the identity user by OpenID `sub`. Idempotent on the identity side
 * (204 whether or not the row existed). Throws if identity is configured but
 * the call fails — CityCatalyst must not wipe the local profile in that case.
 */
export async function deleteIdentityUser(sub: string): Promise<void> {
  const config = getIdentityInternalConfig();
  if (!config) {
    logger.warn(
      { sub },
      "IDENTITY_SERVICE_API_KEY / issuer unset; skipping identity delete",
    );
    return;
  }

  const url = `${config.baseUrl}/api/internal/users/${encodeURIComponent(sub)}/`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      "X-Service-Name": config.serviceName,
      "X-Service-Key": config.serviceKey,
    },
  });

  if (res.status === 204 || res.status === 404) {
    return;
  }

  const body = await res.text().catch(() => "");
  logger.error(
    { sub, status: res.status, body: body.slice(0, 200) },
    "Identity user delete failed",
  );
  throw new createHttpError.BadGateway(
    "Failed to delete identity record; account not removed locally. Retry later.",
  );
}
