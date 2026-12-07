/**
 * @swagger
 * /api/v1/auth/2fa/disable:
 *   post:
 *     tags:
 *       - auth
 *     operationId: disable2FA
 *     summary: Disable the second factor authentication for the currently signed in user
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Removes the 2FA secret and disables it (can be used to reset the secret to use another app)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - password
 *             properties:
 *               password:
 *                 type: string
 *                 description: User password for verifying identity before disabling 2FA
 *     responses:
 *       200:
 *         description: Successfully disabled the second factor authentication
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
 *       400:
 *         description: "Invalid password, 2FA setup hasn't been set up or invalid token. Use route /v1/auth/2fa/setup first."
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
