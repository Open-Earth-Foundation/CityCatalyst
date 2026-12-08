/**
 * @swagger
 * /api/v1/auth/register:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthRegister
 *     summary: Create a new user account and send a welcome email.
 *     description: |
 *       Moved to core-identity-service (CC-1283). Returns 410 until sunset 2027-05-23.
 *       
 *       Registers a user with name, email, password, and preferred language and optionally associates them to an inventory’s city. Public endpoint; no prior authentication required. Returns a minimal user object on success.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - email
 *               - password
 *               - confirmPassword
 *               - acceptTerms
 *               - preferredLanguage
 *             properties:
 *               name:
 *                 type: string
 *                 description: Full name of the user
 *                 minLength: 4
 *               email:
 *                 type: string
 *                 format: email
 *                 description: Valid email address for account creation and notifications
 *               password:
 *                 type: string
 *                 description: "Must be at least 4 characters with at least one lowercase letter, one uppercase letter, and one number"
 *                 minLength: 4
 *               confirmPassword:
 *                 type: string
 *                 description: Must match the password field exactly
 *               acceptTerms:
 *                 type: boolean
 *                 description: Must be true to accept the terms and conditions
 *               inventory:
 *                 type: string
 *                 format: uuid
 *                 description: Optional inventory ID to associate the user with a city's inventory
 *               preferredLanguage:
 *                 type: string
 *                 enum:
 *                   - en
 *                   - es
 *                   - pt
 *                   - de
 *                   - fr
 *                 description: User's preferred language for the application
 *     responses:
 *       200:
 *         description: Minimal user object wrapped in user.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   type: object
 *                   properties:
 *                     userId:
 *                       type: string
 *                       format: uuid
 *                       description: Unique identifier for the user
 *                     name:
 *                       type: string
 *                       description: Full name of the user
 *                     email:
 *                       type: string
 *                       format: email
 *                       description: User's email address
 *                     role:
 *                       type: string
 *                       description: User's role in the system
 *                     preferredLanguage:
 *                       type: string
 *                       description: User's preferred language setting
 *             examples:
 *               example:
 *                 value:
 *                   user:
 *                     userId: 7c0c4b9a-7b60-4f63-b4cc-7b4bcae6a111
 *                     name: Jane Doe
 *                     email: "jane@example.com"
 *                     role: user
 *                     preferredLanguage: en
 *       400:
 *         description: Email could not be sent or invalid input.
 *       410:
 *         description: Gone — moved to core-identity-service (CC-1283). Sunset 2027-05-23.
 *       422:
 *         description: Validation error - invalid or missing required fields.
 *       500:
 *         description: Internal server error during user creation or email processing.
 *     deprecated: true
 *     x-sunset: "2027-05-23"
 */

import { goneMovedToIdentity } from "@/util/identity-gone";
import { apiHandler } from "@/util/api";

export const POST = apiHandler(async () => goneMovedToIdentity());
