/**
 * @swagger
 * /api/v1/client:
 *   get:
 *     tags:
 *       - oauth
 *       - clients
 *     operationId: getClients
 *     summary: List registered OAuth clients with localized names.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Returns all OAuth clients configured on the server, merging i18n name/description records per language. Requires a signed‑in session and OAUTH_ENABLED. Response is wrapped in '{' data: Client[] '}'.
 *     responses:
 *       200:
 *         description: Clients array wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       clientId:
 *                         type: string
 *                         description: Unique identifier for the OAuth client
 *                       redirectUri:
 *                         type: string
 *                         format: uri
 *                         description: Registered redirect URI for the OAuth flow
 *                       name:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                         description: Localized client names by language code
 *                       description:
 *                         type: object
 *                         additionalProperties:
 *                           type: string
 *                         description: Localized client descriptions by language code
 *             examples:
 *               example:
 *                 value:
 *                   data:
 *                     - clientId: abc123
 *                       redirectUri: "https://app.example.com/callback"
 *                       name:
 *                         en: Example App
 *                       description:
 *                         en: Demo client
 *       401:
 *         description: Must be logged in.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth not enabled or server error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

/**
 * @swagger
 * /api/v1/client:
 *   post:
 *     tags:
 *       - oauth
 *       - clients
 *     operationId: postClient
 *     summary: Create a new OAuth client with localized metadata.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Creates a client id with redirect URI and localized name/description entries. Requires a signed‑in session and OAUTH_ENABLED. Returns the created client in { data } and sets a Location header to the new resource.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - redirectUri
 *               - name
 *               - description
 *             properties:
 *               redirectUri:
 *                 type: string
 *                 format: uri
 *                 description: Valid URL to redirect back to after OAuth flow
 *                 maxLength: 256
 *               name:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                 description: "Localized names by language code (e.g., {\"en\": \"My App\"})"
 *               description:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                 description: Localized descriptions by language code
 *     responses:
 *       201:
 *         description: Created client wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     clientId:
 *                       type: string
 *                       description: Generated unique identifier for the OAuth client
 *                     redirectUri:
 *                       type: string
 *                       format: uri
 *                       description: Registered redirect URI for the OAuth flow
 *                     name:
 *                       type: object
 *                       additionalProperties:
 *                         type: string
 *                       description: Localized client names by language code
 *                     description:
 *                       type: object
 *                       additionalProperties:
 *                         type: string
 *                       description: Localized client descriptions by language code
 *             examples:
 *               example:
 *                 value:
 *                   data:
 *                     clientId: def456
 *                     redirectUri: "https://app.example.com/callback"
 *                     name:
 *                       en: New App
 *                     description:
 *                       en: Client description
 *       401:
 *         description: Must be logged in.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth not enabled or server error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async () => goneMovedToIdentity());
export const POST = apiHandler(async () => goneMovedToIdentity());
