/**
 * @swagger
 * /api/v1/oauth/introspect:
 *   post:
 *     tags:
 *       - oauth
 *     operationId: postOauthIntrospect
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 *     summary: Introspect an access or refresh token (OAuth 2.0 Token Introspection, RFC 7662).
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *     responses:
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
