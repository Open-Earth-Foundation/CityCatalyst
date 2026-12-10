/** @jest-environment jsdom */
import { beforeEach, expect, it, jest } from "@jest/globals";
import { act, useState } from "react";
import {
  keyDown,
  setupDomShims,
  setupTestRoot,
  typeInto,
} from "./helpers/concept-note-ui";

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const { ChatChoices } =
  await import("@/components/ConceptNoteWorkspace/chat-choices");
const reply = jest.fn<(answer: string) => Promise<void>>();
setupDomShims();
const view = setupTestRoot();
beforeEach(() => {
  reply.mockReset().mockResolvedValue(undefined);
});
async function render(
  disabled = false,
  answered = false,
  selectedAnswer?: string,
  choices = ["Budget", "Partners", "Scope"],
) {
  await view.render(
    <ChoicesFixture
      choices={choices}
      disabled={disabled}
      answered={answered}
      selectedAnswer={selectedAnswer}
      lng="en"
      onReply={reply}
    />,
  );
}
function ChoicesFixture(
  props: Omit<Parameters<typeof ChatChoices>[0], "draft" | "onDraftChange">,
) {
  const [draft, setDraft] = useState("");
  return <ChatChoices {...props} draft={draft} onDraftChange={setDraft} />;
}
const send = () =>
  view.container.querySelector<HTMLButtonElement>(
    '[aria-label="chat-choices-send"]',
  )!;
const option = () =>
  view.container.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
const input = () => view.container.querySelector("textarea")!;
const type = (text: string) => typeInto(input(), text);
const enter = (options: KeyboardEventInit = {}) =>
  keyDown(input(), "Enter", options);
it("sends a clicked choice immediately and blocks duplicate clicks while sending", async () => {
  let finish!: () => void;
  reply.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await render();
  expect(send().disabled).toBe(true);
  await act(async () => {
    option().focus();
    option().click();
    option().click();
  });
  expect(option().getAttribute("aria-pressed")).toBe("false");
  expect(reply).toHaveBeenCalledTimes(1);
  expect(reply).toHaveBeenCalledWith("Budget");
  expect(option().disabled).toBe(true);
  expect(send().disabled).toBe(true);
  await act(async () => finish());
}, 90_000);

it("locks previous questions and choices while a response is generating", async () => {
  await render(true);
  expect(option().disabled).toBe(true);
  expect(send().disabled).toBe(true);
  await render(false, true);
  expect(option().disabled).toBe(true);
  expect(view.container.querySelector("textarea")).toBeNull();
}, 90_000);

it("restores the persisted selection on mount and clears it when the parent removes the reply", async () => {
  await render(false, true, "Budget");
  expect(option().getAttribute("aria-pressed")).toBe("true");

  await render(false, false);
  expect(option().getAttribute("aria-pressed")).toBe("false");
  expect(option().disabled).toBe(false);
  expect(reply).not.toHaveBeenCalled();
}, 90_000);

it("does not mark a suggestion selected for a custom answer", async () => {
  await render(false, true, "Custom scope");
  expect(
    view.container.querySelectorAll('button[aria-pressed="true"]'),
  ).toHaveLength(0);
}, 90_000);

it("sends a long suggested answer with its paragraph breaks intact", async () => {
  const choice =
    "First paragraph.\n\nSecond paragraph with  extra spaces.\n" +
    "Details ".repeat(200);
  await render(false, false, undefined, [choice, "Other"]);
  await act(async () => option().click());
  expect(reply).toHaveBeenCalledWith(choice);
}, 90_000);

it("sends the sole edit action in one click", async () => {
  await view.render(
    <ChatChoices
      lng="en"
      choices={["Update timeline to quarters"]}
      choiceAction="propose_edit"
      disabled={false}
      answered={false}
      draft=""
      onDraftChange={() => {}}
      onReply={reply}
    />,
  );
  expect(view.container.textContent).toContain("chat-choices-proposes-edit");
  await act(async () => {
    option().click();
  });
  expect(reply).toHaveBeenCalledTimes(1);
  expect(reply).toHaveBeenCalledWith("Update timeline to quarters");
}, 90_000);
it("keeps the arrow available for custom answers", async () => {
  await render();
  await type("  Start with project scope  ");
  expect(reply).not.toHaveBeenCalled();
  await act(async () => send().click());
  expect(reply).toHaveBeenCalledWith("Start with project scope");
}, 75_000);

it("allows Shift+Enter and sends multiline custom text with only outer whitespace trimmed", async () => {
  await render();
  await type("  First paragraph");
  expect((await enter({ shiftKey: true })).defaultPrevented).toBe(false);
  expect(reply).not.toHaveBeenCalled();
  // jsdom does not insert text for keyboard default actions.
  await type("  First paragraph\n\nSecond paragraph with  extra spaces.  ");
  await enter();
  expect(reply).toHaveBeenCalledTimes(1);
  expect(reply).toHaveBeenCalledWith(
    "First paragraph\n\nSecond paragraph with  extra spaces.",
  );
}, 75_000);

it("blocks blank replies and IME-confirming Enter including Safari's keyCode fallback", async () => {
  await render();
  await type(" \n\t ");
  expect(send().disabled).toBe(true);
  await enter();
  await act(async () => send().click());
  expect(reply).not.toHaveBeenCalled();

  await type("Composition candidate");
  await enter({ isComposing: true });
  await enter({ keyCode: 229 });
  expect(reply).not.toHaveBeenCalled();
  await enter();
  expect(reply).toHaveBeenCalledTimes(1);
}, 75_000);

it("retains a failed custom draft and enables a retry", async () => {
  reply.mockRejectedValueOnce(new Error("Request rejected"));
  await render();
  const draft = "  First line\nSecond line  ";
  await type(draft);
  await act(async () => send().click());
  expect(input().value).toBe(draft);
  expect(send().disabled).toBe(false);
  expect(option().disabled).toBe(false);
  expect(option().getAttribute("aria-pressed")).toBe("false");
  await act(async () => send().click());
  expect(reply).toHaveBeenCalledTimes(2);
  expect(reply).toHaveBeenLastCalledWith("First line\nSecond line");
}, 75_000);

it("keeps a custom answer over the edit limit unsent and says how much to shorten it", async () => {
  await render();
  await type("x".repeat(8_003));

  expect(send().disabled).toBe(true);
  expect(view.container.textContent).toContain("chat-message-too-long");
  expect(input().getAttribute("aria-invalid")).toBe("true");
  const event = await enter();
  expect(event.defaultPrevented).toBe(true);
  expect(reply).not.toHaveBeenCalled();
  expect(input().value).toHaveLength(8_003);

  await type("x".repeat(8_000));
  expect(send().disabled).toBe(false);
  expect(view.container.textContent).not.toContain("chat-message-too-long");
}, 75_000);
