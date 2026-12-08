/** @jest-environment jsdom */

import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SSEStreamOptions } from "@/hooks/useSSEStream";
import type { Message } from "@/utils/chatUtils";

const startStream =
  jest.fn<(url: string, init: RequestInit) => Promise<void>>();
const createThread =
  jest.fn<(data: unknown) => { unwrap: () => Promise<{ threadId: string }> }>();
let streamOptions: SSEStreamOptions = {};

jest.unstable_mockModule("@/services/api", () => ({
  useCreateChatThreadMutation: () => [createThread],
}));
jest.unstable_mockModule("@/hooks/Toasts", () => ({
  UseErrorToast: () => ({ showErrorToast: jest.fn() }),
}));
jest.unstable_mockModule("@/hooks/useSSEStream", () => ({
  useSSEStream: (options: SSEStreamOptions) => {
    streamOptions = options;
    return { startStream, stopStream: jest.fn() };
  },
}));
jest.unstable_mockModule("@/lib/analytics", () => ({ trackEvent: jest.fn() }));

let useChat: typeof import("@/hooks/useChat").useChat;
let root: Root;
let chat: ReturnType<typeof import("@/hooks/useChat").useChat>;

const t = ((key: string) => key) as never;
const links = [{ label: "Add data", href: "/en/cities/la/GHGI/inv/data" }];
const getTurnContext = () => ({
  context: { ui_locale: "en", screen_context: { screen: "inventory" } },
  links,
});

function Harness() {
  chat = useChat({ inventoryId: "inv", t, getTurnContext });
  return null;
}

const lastAssistant = (): Message => chat.messages[chat.messages.length - 1];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ useChat } = await import("@/hooks/useChat"));
});

afterAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
});

beforeEach(async () => {
  startStream.mockReset().mockResolvedValue(undefined);
  createThread
    .mockReset()
    .mockReturnValue({ unwrap: async () => ({ threadId: "thread-1" }) });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Harness />));
  await act(async () => chat.handleSuggestionClick("show LA numbers"));
});

it("sends the captured screen context with the turn", () => {
  const body = JSON.parse(String(startStream.mock.calls[0][1].body));
  expect(body.context).toEqual({
    ui_locale: "en",
    screen_context: { screen: "inventory" },
  });
  expect(lastAssistant().visibleLinks).toEqual(links);
});

it("renders CNB choices, visuals and live screen previews on the reply", async () => {
  await act(async () => {
    streamOptions.onMessage?.("Here you go.", 0);
    streamOptions.onToolResult?.({
      name: "concept_note_ask_question",
      message: "Which?",
      options: ["A", "B"],
    });
    streamOptions.onToolResult?.({
      action: "concept_note.visual.render",
      success: true,
      data: { title: "Sectors" },
      arguments: { html: "<p>chart</p>" },
    });
    streamOptions.onToolResult?.({
      name: "preview_screen",
      kind: "screen_preview",
      screen: "inventory",
      title: "Los Angeles 2023",
      city_id: "la",
      inventory_id: "inv",
    });
  });

  expect(lastAssistant()).toMatchObject({
    role: "assistant",
    text: "Here you go.",
    choices: ["A", "B"],
    visuals: [{ title: "Sectors", html: "<p>chart</p>" }],
    screenPreviews: [
      {
        screen: "inventory",
        title: "Los Angeles 2023",
        cityId: "la",
        inventoryId: "inv",
      },
    ],
  });
});

it("adds done-event previews once, even when also reported live", async () => {
  const preview = {
    kind: "screen_preview",
    screen: "new_concept_note",
    title: "New concept note",
    city_id: "la",
  };
  await act(async () => {
    streamOptions.onToolResult?.({ name: "preview_screen", ...preview });
    streamOptions.onDone?.({ ok: true, screen_previews: [preview] });
    streamOptions.onComplete?.();
  });

  expect(lastAssistant().screenPreviews).toEqual([
    { screen: "new_concept_note", title: "New concept note", cityId: "la" },
  ]);
  expect(chat.isGenerating).toBe(false);
});

it("keeps a preview-only reply when the stream later fails", async () => {
  await act(async () => {
    streamOptions.onToolResult?.({
      kind: "screen_preview",
      screen: "cities",
      title: "Your cities",
    });
    streamOptions.onError?.("boom");
  });

  expect(lastAssistant().screenPreviews).toHaveLength(1);
});

it("answers a choice as the next user turn", async () => {
  await act(async () => streamOptions.onComplete?.());
  await act(async () => chat.replyToChoice("B"));

  const body = JSON.parse(String(startStream.mock.calls[1][1].body));
  expect(body.content).toBe("B");
  expect(chat.messages.filter((m) => m.role === "user")).toHaveLength(2);
});
