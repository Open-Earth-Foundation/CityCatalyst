/**
 * @swagger
 * /api/v1/auth/2fa/check:
 *   get:
 *     tags:
 *       - auth
 *     operationId: check2FA
 *     summary: Check if second factor authentication is enabled for a given email address
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Queries the user record for a given email address and returns if second factor authentication is enabled for it. Does not need an active session so it can be used on the login screen.
 *     responses:
 *       200:
 *         description: Successfully queried user 2FA status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     enabled:
 *                       type: boolean
 *       400:
 *         description: Invalid request data
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: Internal server error
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async () => goneMovedToIdentity());
