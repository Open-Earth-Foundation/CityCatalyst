/**
 * @swagger
 * /api/v1/user/clients/{client}:
 *   get:
 *     tags:
 *       - user
 *       - clients
 *     operationId: getUserClientsClient
 *     summary: Get OAuth client authorization for current user
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Retrieves OAuth client authorization information for the current user and a specific client. Returns authorization details including client metadata, scopes, and internationalized client names and descriptions. Requires authentication and OAuth feature flag to be enabled.
 *     parameters:
 *       - in: path
 *         name: client
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Client authorization returned.
 *       401:
 *         description: Not signed in.
 *       404:
 *         description: Authorization not found.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth not enabled.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

/**
 * @swagger
 * /api/v1/user/clients/{client}:
 *   delete:
 *     tags:
 *       - user
 *       - clients
 *     operationId: deleteUserClientsClient
 *     summary: Revoke OAuth client authorization for current user
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Revokes OAuth client authorization for the current user and a specific client. Permanently removes the authorization, preventing the client from accessing the user's resources. Requires authentication and OAuth feature flag to be enabled.
 *     parameters:
 *       - in: path
 *         name: client
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       204:
 *         description: Authorization revoked.
 *       401:
 *         description: Not signed in.
 *       404:
 *         description: Authorization not found.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       500:
 *         description: OAuth not enabled.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const GET = apiHandler(async () => goneMovedToIdentity());
export const DELETE = apiHandler(async () => goneMovedToIdentity());
