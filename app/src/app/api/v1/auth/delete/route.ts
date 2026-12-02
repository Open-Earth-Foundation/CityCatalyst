/**
 * @swagger
 * /api/v1/auth/delete:
 *   post:
 *     tags:
 *       - auth
 *     operationId: postAuthDelete
 *     summary: Delete the authenticated user’s account.
 *     description: |
 *       Asks OpenEarth Identity to delete credentials for the session `sub`,
 *       then removes CityCatalyst memberships/tokens and the local User row
 *       (CC-1284). Durable inventory history keeps a null user (CC-1274).
 *       No self-service UI caller exists yet; API-only.
 *     responses:
 *       200:
 *         description: Account successfully deleted.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   description: Indicates whether the account deletion was successful
 *             examples:
 *               example:
 *                 value:
 *                   success: true
 *       401:
 *         description: User must be authenticated to delete account.
 *       502:
 *         description: Identity delete failed; local account left intact.
 *       500:
 *         description: Internal server error during account deletion.
 */
import AccountDeletionService from "@/backend/AccountDeletionService";
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";
import { NextResponse } from "next/server";

export const POST = apiHandler(async (_req, { session }) => {
  if (!session?.user?.id) {
    throw new createHttpError.Unauthorized("Must be logged in!");
  }

  await AccountDeletionService.deleteAccount(session.user.id);
  return NextResponse.json({ success: true });
});
