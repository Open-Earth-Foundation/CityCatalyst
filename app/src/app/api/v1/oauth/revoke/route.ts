/**
 * @swagger
 * /api/v1/oauth/revoke:
 *   post:
 *     tags:
 *       - oauth
 *     operationId: postOauthRevoke
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 *     summary: Revoke a refresh token (OAuth 2.0 Token Revocation, RFC 7009).
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *     responses:
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
