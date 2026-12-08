/**
 * @swagger
 * /api/v1/auth/2fa/verify:
 *   post:
 *     tags:
 *       - auth
 *     operationId: verify2FA
 *     summary: Verify a second factor code from the authenticator app to enable 2FA auth and generate recovery codes
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Verifies the 2FA code in the request against the user's stored 2FA secret and enabled two factor authentication if it's valid. Also generates recovery codes, stores their hashes for the current user and returns the raw recovery codes (only once).
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - token
 *             properties:
 *               token:
 *                 type: string
 *                 description: "2FA code coming from authenticator app, to be verified to complete 2FA setup"
 *     responses:
 *       200:
 *         description: Successfully enabled two factor authentication for the user and generated recovery codes
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     success:
 *                       type: boolean
 *                     recoveryCodes:
 *                       type: array
 *                       items:
 *                         type: string
 *       400:
 *         description: "Invalid user data, 2FA setup hasn't been initialized or invalid token. Use route /v1/auth/2fa/setup first. If user already has 2FA fully configured, use route /v1/auth/2fa/disable first."
 *       401:
 *         description: User is not authenticated or lacks valid session
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: Internal server error
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
