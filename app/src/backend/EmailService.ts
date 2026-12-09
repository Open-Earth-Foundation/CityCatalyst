import createHttpError from "http-errors";
import type { User, UserAttributes } from "@/models/User";
import { Organization } from "@/models/Organization";
import jwt from "jsonwebtoken";
import { logger } from "@/services/logger";
import { Project } from "@/models/Project";
import { City, CityAttributes } from "@/models/City";
import { ACTION_TYPES, LANGUAGES, OrganizationRole } from "@/util/types";
import { UserFileResponse } from "@/util/types";
import { buildHiapInventoryUrl } from "@/util/hiap-routes";
import { lazyImport } from "@/util/lazy-import";

// UserService, HiapService and many routes import this service, but few
// requests send an email, so the renderer, templates, SMTP client and email
// locale bundles load on the first email.
const loadEmailRuntime = lazyImport(() => import("@/backend/email-runtime"));

interface EmailTranslation {
  subject: string;
  [key: string]: string | undefined;
}

export default class EmailService {
  static async getTranslation(
    user: { preferredLanguage?: LANGUAGES } | null,
    key: string,
  ): Promise<EmailTranslation> {
    const language = user?.preferredLanguage || LANGUAGES.en;
    const { i18next } = await loadEmailRuntime();

    // Split the key to handle nested translations like "invite-organization.subject"
    const keyParts = key.split(".");
    const baseKey = keyParts[0];
    const subKey = keyParts[1];

    const t = i18next.getFixedT(language, "emails");
    const translation = t(baseKey, { returnObjects: true });

    // If we have a subKey (like "subject"), return the specific property
    if (
      subKey &&
      translation &&
      typeof translation === "object" &&
      subKey in translation
    ) {
      return {
        [subKey]: (translation as Record<string, unknown>)[subKey],
      } as EmailTranslation;
    }

    // Otherwise return the full translation object
    return translation as EmailTranslation;
  }

  public static async sendOrganizationInvitationEmail(
    request: {
      email: string;
      organizationId: string;
      role: OrganizationRole;
    },
    organization: Organization,
    user: User | null,
  ): Promise<{ success: boolean; inviteUrl: string }> {
    const { email, organizationId, role } = request;

    if (!process.env.VERIFICATION_TOKEN_SECRET) {
      logger.error("Need to assign VERIFICATION_TOKEN_SECRET in env!");
      throw createHttpError.InternalServerError("configuration-error");
    }
    const expiresIn = "30d";
    const secret = process.env.VERIFICATION_TOKEN_SECRET as string;
    const invitationCode = jwt.sign(
      {
        reason: "organization-invite",
        email,
        role,
        organizationId,
      },
      secret,
      { expiresIn },
    );

    const host = process.env.HOST ?? "http://localhost:3000";
    const params = new URLSearchParams();

    // Add query parameters
    params.set("organizationId", organizationId);
    params.set("token", invitationCode);
    params.set("email", email);
    params.set("role", role);

    const url = `${host}/cities/onboarding?${params.toString()}`;

    try {
      const { render, sendEmail, InviteToOrganizationTemplate } =
        await loadEmailRuntime();
      const html = await render(
        InviteToOrganizationTemplate({
          url,
          user,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "invite-organization.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { err, email, organizationId },
        "Failed to send organization invitation email",
      );
      return { success: false, inviteUrl: url };
    }

    return { success: true, inviteUrl: url };
  }

  public static async sendProjectCreationNotificationEmail({
    project,
    users,
    organizationName,
  }: {
    project: Project;
    users: User[];
    organizationName: string;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";

    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const { render, sendEmail, ProjectCreatedNotificationTemplate } =
            await loadEmailRuntime();
          const html = await render(
            ProjectCreatedNotificationTemplate({
              url,
              organizationName,
              project,
              user, // pass the individual user to the template if needed
              language: user?.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "project-created.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendProjectDeletionNotificationEmail({
    project,
    users,
    organizationName,
  }: {
    project: Project;
    users: User[];
    organizationName: string;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";

    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const { render, sendEmail, ProjectDeletedNotificationTemplate } =
            await loadEmailRuntime();
          const html = await render(
            ProjectDeletedNotificationTemplate({
              url,
              organizationName,
              project,
              user,
              language: user?.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "project-deleted.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendCitySlotUpdateNotificationEmail({
    project,
    users,
    organizationName,
  }: {
    project: Project;
    users: User[];
    organizationName: string;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";

    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const { render, sendEmail, CitySlotChangedNotificationTemplate } =
            await loadEmailRuntime();
          const html = await render(
            CitySlotChangedNotificationTemplate({
              url,
              organizationName,
              project,
              user, // pass the individual user to the template if needed
              language: user?.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "city-slot-changed.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendAccountFrozenNotification({
    users,
  }: {
    users: User[];
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";

    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const { render, sendEmail, AccountFrozenNotificationTemplate } =
            await loadEmailRuntime();
          const html = await render(
            AccountFrozenNotificationTemplate({
              url,
              user,
              language: user?.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "account-frozen.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendAccountActivatedNotification({
    users,
  }: {
    users: User[];
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";

    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const { render, sendEmail, AccountUnFrozenNotificationTemplate } =
            await loadEmailRuntime();
          const html = await render(
            AccountUnFrozenNotificationTemplate({
              url,
              user,
              language: user?.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "account-unfrozen.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendChangeToCityAccessNotification({
    email,
    cities,
    brandInformation,
    user,
  }: {
    email: string;
    cities: City[];
    brandInformation?: {
      color: string;
      logoUrl: string;
    };
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    try {
      const { render, sendEmail, RemoveUserFromMultipleCitiesTemplate } =
        await loadEmailRuntime();
      const html = await render(
        RemoveUserFromMultipleCitiesTemplate({
          url,
          email: email as string,
          cities,
          brandInformation,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "remove-multiple-cities.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { email, cities, error: err instanceof Error ? err.message : err },
        "Failed to send change to city access notification email",
      );
      throw err;
    }
  }

  public static async sendRoleUpdateNotification({
    email,
    organizationName,
    brandInformation,
    user,
  }: {
    email: string;
    organizationName: string;
    brandInformation?: {
      color?: string;
      logoUrl?: string;
    };
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    try {
      const { render, sendEmail, RoleUpdateNotificationTemplate } =
        await loadEmailRuntime();
      const html = await render(
        RoleUpdateNotificationTemplate({
          url,
          email: email as string,
          organizationName,
          brandInformation,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "role-update.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { email },
        "Failed to send change to organization role notification email",
      );
      throw err;
    }
  }

  public static async sendCityAddedNotification({
    users,
    brandInformation,
    project,
    organizationName,
    cities,
  }: {
    users: User[];
    brandInformation?: {
      color: string;
      logoUrl: string;
    };
    project: Project;
    organizationName: string;
    cities: City[];
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    await Promise.all(
      users.map(async (user) => {
        try {
          const {
            render,
            sendEmail,
            CitiesAddedToProjectNotificationTemplate,
          } = await loadEmailRuntime();
          const html = await render(
            CitiesAddedToProjectNotificationTemplate({
              url,
              user: {
                name: user.name as string,
                email: user.email as string,
              },
              project: {
                name: project.name,
              },
              organizationName,
              cities,
              brandInformation,
              language: user.preferredLanguage,
            }),
          );

          const translatedSubject = (
            await this.getTranslation(user, "cities-added.subject")
          ).subject;

          await sendEmail({
            to: user.email as string,
            subject: translatedSubject,
            html,
          });
        } catch {
          logger.error(`Failed to send email to ${user.email}`);
        }
      }),
    );
  }

  public static async sendInviteToMultipleCities({
    email,
    cities,
    brandInformation,
    user,
  }: {
    email: string;
    cities: City[];
    brandInformation?: {
      color: string;
      logoUrl: string;
    };
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    try {
      const { render, sendEmail, InviteUserToMultipleCitiesTemplate } =
        await loadEmailRuntime();
      const html = await render(
        InviteUserToMultipleCitiesTemplate({
          url,
          email,
          cities,
          brandInformation,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "invite-multiple.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch (error) {
      logger.error({ error }, `Failed to send email to ${email}`);
    }
  }

  public static async sendRemoveUserFromMultipleCities({
    email,
    cities,
    brandInformation,
    user,
  }: {
    email: string;
    cities: City[];
    brandInformation?: {
      color: string;
      logoUrl: string;
    };
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    try {
      const { render, sendEmail, RemoveUserFromMultipleCitiesTemplate } =
        await loadEmailRuntime();
      const html = await render(
        RemoveUserFromMultipleCitiesTemplate({
          url,
          email,
          cities,
          brandInformation,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "remove-multiple-cities.subject")
      ).subject;
      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch {
      logger.error(`Failed to send email to ${email}`);
    }
  }

  public static async sendInviteToOrganization({
    url,
    user,
  }: {
    url: string;
    user: User | null;
  }) {
    try {
      const { render, sendEmail, InviteToOrganizationTemplate } =
        await loadEmailRuntime();
      const html = await render(
        InviteToOrganizationTemplate({
          url,
          user,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "invite-organization.subject")
      ).subject;

      await sendEmail({
        to: user?.email as string,
        subject: translatedSubject,
        html,
      });
    } catch {
      logger.error(`Failed to send email to ${user?.email}`);
    }
  }

  public static async sendAdminNotification({
    user,
    file,
    adminNames,
    inventoryId,
    userEmail,
    language,
  }: {
    user: { name: string; email: string; cityName: string };
    file: UserFileResponse;
    adminNames: string;
    inventoryId: string;
    userEmail: string;
    language?: string;
  }) {
    try {
      const { render, sendEmail, AdminNotificationTemplate } =
        await loadEmailRuntime();
      const html = await render(
        AdminNotificationTemplate({
          user,
          file,
          adminNames,
          inventoryId,
          language: language || LANGUAGES.en,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(
          { preferredLanguage: (language as LANGUAGES) || LANGUAGES.en },
          "admin-notification.subject",
        )
      ).subject;

      await sendEmail({
        to: userEmail,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { userEmail, error: err instanceof Error ? err.message : err },
        "Failed to send admin notification email",
      );
      throw err;
    }
  }

  public static async sendForgotPassword({
    email,
    token,
    user,
  }: {
    email: string;
    token: string;
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/reset-password?token=${token}`;

    try {
      const { render, sendEmail, ForgotPasswordTemplate } =
        await loadEmailRuntime();
      const html = await render(
        ForgotPasswordTemplate({
          url,
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "reset-password.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { email, error: err instanceof Error ? err.message : err },
        "Failed to send forgot password email",
      );
      throw err;
    }
  }

  public static async sendInviteUser({
    url,
    user,
    city,
    invitingUser,
    members,
    userEmail,
    language,
  }: {
    url?: string;
    user?: { name: string; email: string; cityId?: string };
    city?: CityAttributes;
    invitingUser?: { name: string; email: string };
    members: UserAttributes[];
    userEmail: string;
    language?: string;
  }) {
    try {
      const { render, sendEmail, InviteUserTemplate } =
        await loadEmailRuntime();
      const html = await render(
        InviteUserTemplate({
          url,
          user,
          city,
          invitingUser,
          members,
          language: language || LANGUAGES.en,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(
          { preferredLanguage: (language as LANGUAGES) || LANGUAGES.en },
          "invite.subject",
        )
      ).subject;

      await sendEmail({
        to: userEmail,
        subject: translatedSubject,
        html,
      });
    } catch {
      logger.error(`Failed to send email to ${userEmail}`);
    }
  }

  public static async sendConfirmRegistration({
    email,
    token,
    user,
  }: {
    email: string;
    token: string;
    user: User | null;
  }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/confirm-registration?token=${token}`;

    try {
      const { render, sendEmail, confirmRegistrationTemplate } =
        await loadEmailRuntime();
      const html = await render(
        confirmRegistrationTemplate({
          url,
          user: { name: user?.name || "User" },
          language: user?.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "welcome.subject")
      ).subject;

      await sendEmail({
        to: email,
        subject: translatedSubject,
        html,
      });
    } catch {
      logger.error({ email }, "Failed to send confirm registration email");
    }
  }

  public static async sendAdminInviteAccepted({ user }: { user: User }) {
    const host = process.env.HOST ?? "http://localhost:3000";
    const url = `${host}/login`;

    try {
      const { render, sendEmail, AdminInviteAcceptedTemplate } =
        await loadEmailRuntime();
      const html = await render(
        AdminInviteAcceptedTemplate({
          url,
          user,
          language: user.preferredLanguage,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "admin-invite-accepted.subject")
      ).subject;

      await sendEmail({
        to: user.email as string,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        { email: user.email, error: err instanceof Error ? err.message : err },
        "Failed to send admin invite accepted email",
      );
      throw err;
    }
  }

  public static async sendHiapRankingReadyEmail({
    actionType,
    user,
    cityId,
    inventoryId,
  }: {
    actionType: ACTION_TYPES;
    user: User;
    cityId: string;
    inventoryId: string;
  }) {
    const language = user.preferredLanguage || LANGUAGES.en;
    // Must be the city-scoped HIAP page — `/hiap/` is not a valid app route (CC-746).
    const url = buildHiapInventoryUrl(cityId, inventoryId, language);
    try {
      const { render, sendEmail, HiapRankingReadyTemplate } =
        await loadEmailRuntime();
      const html = await render(
        HiapRankingReadyTemplate({
          url,
          user: user,
          language,
        }),
      );

      const translatedSubject = (
        await this.getTranslation(user, "hiap-ranking-ready.subject")
      ).subject;

      await sendEmail({
        to: user?.email as string,
        subject: translatedSubject,
        html,
      });
    } catch (err) {
      logger.error(
        {
          user: user?.email as string,
          actionType,
          error: err instanceof Error ? err.message : err,
        },
        "Failed to send hiap ranking ready email",
      );
      throw err;
    }
  }
}
