import { describe, expect, it } from "@jest/globals";
import { cases } from "../helpers/cases";
import { buildClimateAdvisorMessagePayload } from "@/backend/chat/message-payload";

describe("buildClimateAdvisorMessagePayload", () => {
  it("builds the payload with the server-issued token for legacy and workflow bodies", () =>
    cases({
      "accepts the legacy inventoryId spelling": () => {
        const payload = buildClimateAdvisorMessagePayload({
          userId: "user-1",
          accessToken: "fresh-token",
          body: {
            threadId: "thread-1",
            content: "Hello",
            inventoryId: "inventory-legacy",
          },
        });

        expect(payload.inventory_id).toBe("inventory-legacy");
        expect(payload.context).toEqual({ access_token: "fresh-token" });
        expect(payload.options).toEqual({});
      },

      "replaces client token aliases while preserving workflow context": () => {
        const payload = buildClimateAdvisorMessagePayload({
          userId: "user-1",
          accessToken: "server-issued-token",
          body: {
            threadId: "thread-1",
            content: "Validate the chapter",
            context: {
              access_token: "expired-token",
              cc_access_token: "client-supplied-token",
              concept_note_run_id: "run-1",
              concept_note_question_message_id: "question-message-id",
            },
          },
        });

        expect(payload.context).toEqual({
          concept_note_run_id: "run-1",
          concept_note_question_message_id: "question-message-id",
          access_token: "server-issued-token",
        });
      },
    }));
});
