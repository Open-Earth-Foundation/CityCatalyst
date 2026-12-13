/**
 * @swagger
 * /api/v1/auth/password:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthPassword
 *     summary: Set a new password using a valid reset token.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Verifies the provided reset token and updates the user’s password. No authentication is required for this flow, only a valid token. Returns 200 with an empty object on success.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - newPassword
 *               - resetToken
 *             properties:
 *               newPassword:
 *                 type: string
 *               resetToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Empty body on success.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *             examples:
 *               example:
 *                 value:
 *                   {}
 *       401:
 *         description: Invalid or expired token.
 *       404:
 *         description: User not found.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: Configuration error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
