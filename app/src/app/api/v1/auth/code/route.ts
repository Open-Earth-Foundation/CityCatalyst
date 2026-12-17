/**
 * @swagger
 * /api/v1/auth/code:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthCode
 *     summary: Issue a short‑lived OAuth authorization code for the current user.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Validates the OAuth client and CSRF token, then issues an opaque authorization code bound to the client, redirect URI, PKCE challenge, scope and user. The code is valid for 60 seconds, can be used once, and must be exchanged for tokens at `/api/v1/token`. Only its hash is stored. Requires an authenticated user session and the OAUTH_ENABLED feature flag. Use this endpoint as part of the OAuth 2.0 Authorization Code flow, or the OpenID Connect flow when the scope includes `openid`.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - clientId
 *               - redirectUri
 *               - codeChallenge
 *               - scope
 *               - csrfToken
 *             properties:
 *               clientId:
 *                 type: string
 *                 description: OAuth client identifier registered in the system
 *               redirectUri:
 *                 type: string
 *                 format: uri
 *                 description: The callback URL where the authorization code will be sent
 *               codeChallenge:
 *                 type: string
 *                 description: "PKCE code challenge for enhanced security (base64url encoded SHA256 hash, 43 characters)"
 *               scope:
 *                 type: string
 *                 description: "Space-separated list of OAuth scopes requested by the client. Allowed values are `openid`, `read` and `write`."
 *               nonce:
 *                 type: string
 *                 maxLength: 255
 *                 description: Value from the OpenID Connect authentication request. It is returned unchanged in the id_token.
 *               csrfToken:
 *                 type: string
 *                 description: CSRF protection token obtained from the session
 *     responses:
 *       200:
 *         description: Code wrapped in a data object.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     code:
 *                       type: string
 *                       description: "Opaque authorization code, valid for 60 seconds and single use"
 *             examples:
 *               example:
 *                 value:
 *                   data:
 *                     code: Qm9ndXNDb2RlRXhhbXBsZUZvckRvY3NPbmx5MDEyMzQ1Njc
 *       400:
 *         description: "Invalid request body, unknown scope, invalid client ID, redirect URI mismatch, or CSRF token validation failure."
 *       401:
 *         description: User is not authenticated or lacks valid session.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth feature not enabled or internal server error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
