/**
 * @swagger
 * /api/v1/user/clients:
 *   get:
 *     tags:
 *       - user
 *       - clients
 *     operationId: getUserClients
 *     summary: List OAuth client authorizations for current user
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Retrieves all OAuth client authorizations for the current user. Returns a list of authorized clients with their metadata, scopes, and internationalized names and descriptions. Requires authentication and OAuth feature flag to be enabled.
 *     responses:
 *       200:
 *         description: Client authorizations returned.
 *       401:
 *         description: Not signed in.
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
