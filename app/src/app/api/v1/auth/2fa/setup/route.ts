/**
 * @swagger
 * /api/v1/auth/2fa/setup:
 *   post:
 *     tags:
 *       - auth
 *     operationId: setup2FA
 *     summary: Create a second factor authentication secret
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Creates a 2FA secret for the currently signed in user, stores it to the user record and returns a data URL for displaying a QR code to the user.
 *     responses:
 *       200:
 *         description: Successfully created 2FA secret and QR code data URL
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
 *                     qrCodeDataUrl:
 *                       type: string
 *                       description: Data URL that can be used as the src for an image to display the QR code for adding the two factor key to an authenticator app
 *       400:
 *         description: "Invalid user data, e.g. missing email address"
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
