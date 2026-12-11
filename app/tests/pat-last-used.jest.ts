/**
 * validatePAT records when a personal access token was last used, at most
 * once a minute per token.
 */
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { validatePAT } from "@/lib/auth/access-token-validator";
import { db } from "@/models";

function mockToken(lastUsedAt: Date | null) {
  const update = jest.fn(async () => undefined);
  const pat = {
    lastUsedAt,
    expiresAt: null,
    scopes: ["read"],
    update,
    user: {
      userId: "22222222-2222-4222-8222-222222222222",
      name: "PAT User",
      email: "pat@example.com",
      pictureUrl: null,
      role: "user",
    },
  };
  jest
    .spyOn(db.models.PersonalAccessToken, "findOne")
    .mockResolvedValue(pat as never);
  return update;
}

describe("validatePAT lastUsedAt", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("records the first use", async () => {
    const update = mockToken(null);
    const { session } = await validatePAT("cc_pat_x", "GET");
    expect(session.user.email).toBe("pat@example.com");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("skips the write when the token was used within the last minute", async () => {
    const update = mockToken(new Date(Date.now() - 30 * 1000));
    await validatePAT("cc_pat_x", "GET");
    expect(update).not.toHaveBeenCalled();
  });

  it("writes again once a minute has passed", async () => {
    const update = mockToken(new Date(Date.now() - 61 * 1000));
    await validatePAT("cc_pat_x", "GET");
    expect(update).toHaveBeenCalledTimes(1);
    const [{ lastUsedAt }] = update.mock.calls[0] as unknown as [
      { lastUsedAt: Date },
    ];
    expect(Date.now() - lastUsedAt.getTime()).toBeLessThan(5000);
  });
});
