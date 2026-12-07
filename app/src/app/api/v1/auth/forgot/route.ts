/**
 * @swagger
 * /api/v1/auth/forgot:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthForgot
 *     summary: Request a password reset email for a user account.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Generates a short‑lived JWT reset token (valid for 1 hour) and sends a password reset email if the user exists. For security, this endpoint always returns 200 regardless of whether the email exists to prevent account enumeration. Requires proper email configuration and RESET_TOKEN_SECRET environment variable.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 description: Email address of the account to reset password for
 *     responses:
 *       200:
 *         description: Password reset request acknowledged. Check email if account exists.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *             examples:
 *               example:
 *                 value:
 *                   {}
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       422:
 *         description: Invalid email format or validation error.
 *       500:
 *         description: "Configuration error, email service unavailable, or internal server error."
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
