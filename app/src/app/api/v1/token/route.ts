/**
 * @swagger
 * /api/v1/token:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postToken
 *     summary: Exchange an authorization code for access and refresh tokens (OAuth 2.0 PKCE).
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *
 *       Accepts a short‑lived authorization code issued by the server and returns a bearer access token plus a refresh token. When the code was issued for the `openid` scope, the response also contains an `id_token` (OpenID Connect). Requires the OAUTH_ENABLED feature flag and the content type application/x-www-form-urlencoded; no user session is required for this exchange. Validates client_id/redirect_uri, that the code is unexpired and unused, and the PKCE S256 challenge. A code is spent by its first exchange attempt, even a failed one.
 *     requestBody:
 *       required: true
 *       content:
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             required:
 *               - grant_type
 *               - code
 *               - redirect_uri
 *               - client_id
 *               - code_verifier
 *             properties:
 *               grant_type:
 *                 type: string
 *                 enum:
 *                   - authorization_code
 *               code:
 *                 type: string
 *               redirect_uri:
 *                 type: string
 *                 format: uri
 *               client_id:
 *                 type: string
 *               code_verifier:
 *                 type: string
 *               refresh_token:
 *                 type: string
 *                 description: For grant_type refresh_token. The code, redirect_uri and code_verifier fields are then not sent.
 *     security:
 *       - {}
 *       - BasicAuth: []
 *     responses:
 *       200:
 *         description: Tokens issued successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 access_token:
 *                   type: string
 *                 token_type:
 *                   type: string
 *                 expires_in:
 *                   type: integer
 *                 refresh_token:
 *                   type: string
 *                 scope:
 *                   type: string
 *                 id_token:
 *                   type: string
 *                   description: "Signed JWT (RS256) that identifies the user. Present only when the scope includes `openid`. Valid for 15 minutes. Carries `nonce` when one was sent with the authorization request."
 *             examples:
 *               example:
 *                 value:
 *                   access_token: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...
 *                   token_type: Bearer
 *                   expires_in: 604800
 *                   refresh_token: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...
 *                   scope: openid read write
 *                   id_token: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...
 *       400:
 *         description: "Invalid request parameters or verification failed (e.g., client/redirect mismatch, expired/invalid code, PKCE failure, reused code)."
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       415:
 *         description: Unsupported content type.
 *       500:
 *         description: OAuth not enabled or configuration error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
