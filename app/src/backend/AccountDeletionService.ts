import type { Transaction } from "sequelize";
import createHttpError from "http-errors";
import { db } from "@/models";
import { deleteIdentityUser } from "@/lib/identity-internal-client";
import { logger } from "@/services/logger";

/**
 * Deletes a CityCatalyst account after asking identity to remove credentials
 * (CC-1284). Identity is called first and is idempotent so a failed local step
 * can be retried safely.
 *
 * Owned rows (memberships, PATs) are deleted explicitly. Durable inventory /
 * file / invite history keeps a null user via CC-1274 SET NULL FKs.
 */
export default class AccountDeletionService {
  static async deleteAccount(userId: string): Promise<void> {
    if (!userId) {
      throw new createHttpError.BadRequest("userId is required");
    }

    // Identity first: user cannot sign in again even if the CC step fails.
    await deleteIdentityUser(userId);

    const sequelize = db.sequelize;
    if (!sequelize) {
      throw new createHttpError.InternalServerError("Database not initialized");
    }

    try {
      await sequelize.transaction(async (transaction) => {
        await this.deleteOwnedRows(userId, transaction);
        const destroyed = await db.models.User.destroy({
          where: { userId },
          transaction,
        });
        if (destroyed === 0) {
          // Identity may have succeeded on a prior attempt; treat missing CC
          // row as success so retries converge.
          logger.warn({ userId }, "CC user already gone during account delete");
        }
      });
    } catch (err) {
      logger.error(
        { err, userId },
        "CC account delete failed after identity delete; retry is safe",
      );
      throw err;
    }
  }

  private static async deleteOwnedRows(
    userId: string,
    transaction: Transaction,
  ): Promise<void> {
    await db.models.CityUser.destroy({ where: { userId }, transaction });
    await db.models.OrganizationAdmin.destroy({
      where: { userId },
      transaction,
    });
    await db.models.ProjectAdmin.destroy({ where: { userId }, transaction });
    await db.models.PersonalAccessToken.destroy({
      where: { userId },
      transaction,
    });
  }
}
