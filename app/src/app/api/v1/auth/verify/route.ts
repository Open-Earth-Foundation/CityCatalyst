/**
 * @swagger
 * /api/v1/auth/verify:
 *   get:
 *     tags:
 *       - auth
 *     operationId: getAuthVerify
 *     summary: Create a verification token for the current user.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Issues a JWT verification token (valid for 1 hour) for the authenticated user. The token is used to verify the user's identity without exposing sensitive session data. Requires an authenticated session with a valid email. Use the returned token with the POST route to verify passwords without requiring re-authentication.
 *     responses:
 *       200:
 *         description: Token wrapped in a JSON object.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 verificationToken:
 *                   type: string
 *                   description: JWT verification token valid for 1 hour
 *             examples:
 *               example:
 *                 value:
 *                   verificationToken: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *       400:
 *         description: User email missing in session or invalid session state.
 *       401:
 *         description: User is not authenticated.
 *       404:
 *         description: User not found in database.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: Configuration error or missing VERIFICATION_TOKEN_SECRET environment variable.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

/**
 * @swagger
 * /api/v1/auth/verify:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthVerify
 *     summary: Check if a password matches the user referenced by a token.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Verifies the supplied password against the user identified by the JWT verification token. This endpoint doesn't require authentication - the token serves as proof of identity. Useful for password verification in scenarios where you want to avoid exposing session cookies or API keys. Returns true if the password matches the user's stored password hash.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - password
 *               - token
 *             properties:
 *               password:
 *                 type: string
 *                 description: Password to verify against the user identified by the token
 *                 minLength: 4
 *               token:
 *                 type: string
 *                 description: JWT verification token obtained from the GET endpoint
 *     responses:
 *       200:
 *         description: Password verification result.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 comparePassword:
 *                   type: boolean
 *                   description: True if the provided password matches the user's stored password
 *             examples:
 *               example:
 *                 value:
 *                   comparePassword: true
 *       401:
 *         description: Invalid or expired JWT verification token.
 *       404:
 *         description: User referenced by token not found in database.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       422:
 *         description: Validation error - invalid password format or missing required fields.
 *       500:
 *         description: Configuration error or missing VERIFICATION_TOKEN_SECRET environment variable.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async () => goneMovedToIdentity());
export const POST = apiHandler(async () => goneMovedToIdentity());
