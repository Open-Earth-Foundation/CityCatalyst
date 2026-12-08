import { NextResponse } from "next/server";

/** Sunset date for CC routes moved to core-identity-service (CC-1283). */
export const IDENTITY_ROUTE_SUNSET = "2027-05-23";

/**
 * 410 Gone for auth/AS routes that now live on core-identity-service.
 * Kept as real handlers (not OpenAPI-only ghosts) until the sunset date.
 */
export function goneMovedToIdentity(): NextResponse {
  return NextResponse.json(
    {
      error: {
        message:
          "This endpoint moved to core-identity-service (CC-1283). It will be removed after 2027-05-23.",
        code: "moved-to-identity",
      },
    },
    {
      status: 410,
      headers: {
        Deprecation: "true",
        Sunset: IDENTITY_ROUTE_SUNSET,
      },
    },
  );
}
