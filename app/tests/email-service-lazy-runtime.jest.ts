import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { User } from "@/models/User";

// EmailService and NotificationService load the renderer, templates, i18n
// and SMTP client on first use; these tests check that the mocks registered
// here still reach those lazily loaded modules and that the output is unchanged.
const sendEmailMock = jest.fn<(data: unknown) => Promise<void>>();
jest.unstable_mockModule("@/modules/shared/mail", () => ({
  sendEmail: sendEmailMock,
  smtpOptions: { host: "smtp.test" },
}));
const sendMail =
  jest.fn<(options: unknown) => Promise<{ messageId: string }>>();
const createTransport = jest.fn(() => ({ sendMail }));
jest.unstable_mockModule("nodemailer", () => ({ createTransport }));

const { default: EmailService } = await import("@/backend/EmailService");
const { default: NotificationService } =
  await import("@/backend/NotificationService");

describe("EmailService with the lazily loaded email runtime", () => {
  beforeEach(() => {
    sendEmailMock.mockReset();
    sendEmailMock.mockResolvedValue(undefined);
    sendMail.mockReset();
    createTransport.mockClear();
  });

  it("translates subjects in the user's language", async () => {
    await expect(
      EmailService.getTranslation(
        { preferredLanguage: "de" as User["preferredLanguage"] },
        "invite-organization.subject",
      ),
    ).resolves.toEqual({
      subject:
        "Sie sind dabei! Richten Sie Ihre erste Stadt in CityCatalyst ein",
    });
  });

  it("renders and sends an invitation through the mocked mailer", async () => {
    await EmailService.sendInviteToOrganization({
      url: "https://example.test/invite",
      user: { email: "invitee@example.test" } as User,
    });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sent = sendEmailMock.mock.calls[0][0] as {
      to: string;
      subject: string;
      html: string;
    };
    expect(sent.to).toBe("invitee@example.test");
    expect(sent.subject).toBe(
      "You’re in! Set up your first city in CityCatalyst",
    );
    expect(sent.html).toContain("https://example.test/invite");
  });

  it("sends NotificationService mail through the lazily loaded transport", async () => {
    sendMail.mockResolvedValue({ messageId: "message-1" });

    const result = await NotificationService.sendEmail({
      to: "admin@example.test",
      subject: "Subject",
      text: "Text",
      html: "<p>Html</p>",
    });

    expect(result).toEqual({ success: true, messageId: "message-1" });
    expect(createTransport).toHaveBeenCalledWith({ host: "smtp.test" });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "admin@example.test", subject: "Subject" }),
    );
  });
});
