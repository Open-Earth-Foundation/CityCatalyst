/**
 * @swagger
 * /api/v1/client/{client}:
 *   get:
 *     tags:
 *       - oauth
 *       - clients
 *     operationId: getClient
 *     summary: Get a single OAuth client by ID with localized metadata.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Fetches a client and merges its i18n name/description entries by language. Requires a signed‑in session and OAUTH_ENABLED. Response is wrapped in '{' data '}'.
 *     parameters:
 *       - in: path
 *         name: client
 *         required: true
 *         schema:
 *           type: string
 *         description: OAuth client ID to retrieve
 *     responses:
 *       200:
 *         description: Client wrapped in data.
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
 *                       description: Unique identifier for the OAuth client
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
 *                     clientId: abc123
 *                     redirectUri: "https://app.example.com/callback"
 *                     name:
 *                       en: Example App
 *                     description:
 *                       en: Demo client
 *       401:
 *         description: Must be logged in.
 *       404:
 *         description: Client not found.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth not enabled or server error.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

/**
 * @swagger
 * /api/v1/client/{client}:
 *   delete:
 *     tags:
 *       - oauth
 *       - clients
 *     operationId: deleteClient
 *     summary: Delete an OAuth client by ID.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Permanently removes a client record. Requires a signed‑in session and OAUTH_ENABLED. Returns 204 with no body on success.
 *     parameters:
 *       - in: path
 *         name: client
 *         required: true
 *         schema:
 *           type: string
 *         description: OAuth client ID to delete
 *     responses:
 *       204:
 *         description: Client deleted.
 *       401:
 *         description: Must be logged in.
 *       404:
 *         description: Client not found.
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
export const DELETE = apiHandler(async () => goneMovedToIdentity());
