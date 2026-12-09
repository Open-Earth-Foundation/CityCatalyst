/** @jest-environment jsdom */

import {
  afterAll,
  afterEach,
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

function Harness({ userId }: { userId?: string }) {
  chat = useChat({ userId, inventoryId: "inv", t, getTurnContext });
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
  sessionStorage.clear();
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

afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

it("retains a second draft when Enter is pressed before the current response finishes", async () => {
  const submit = { preventDefault() {} } as React.FormEvent;
  await act(async () => chat.setUserInput("My next question"));
  await act(async () => chat.handleSubmit(submit));
  expect(chat.userInput).toBe("My next question");
  expect(startStream).toHaveBeenCalledTimes(1);
  await act(async () => streamOptions.onComplete?.());
  await act(async () => chat.handleSubmit(submit));
  expect(chat.userInput).toBe("");
  expect(JSON.parse(String(startStream.mock.calls[1][1].body)).content).toBe(
    "My next question",
  );
});

const savedHistory = {
  thread_id: "saved-1",
  messages: [
    { message_id: "user-1", role: "user", text: "Which inventory?" },
    {
      message_id: "answer-1",
      role: "assistant",
      text: "Pick a year.",
      choices: ["2022", "2024"],
      visuals: [{ title: "Two baselines", html: "<p>Chart</p>" }],
      screen_previews: [
        {
          kind: "screen_preview",
          screen: "inventory",
          city_id: "la",
          inventory_id: "inv",
          title: "LA",
        },
      ],
    },
  ],
};

it("rehydrates saved tools and continues the same user-scoped tab thread", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn<typeof fetch>().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => savedHistory,
  } as Response);
  try {
    sessionStorage.setItem("clima-chat:owner:thread", "saved-1");
    await act(async () => root.render(<Harness key="owner" userId="owner" />));
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/chat/threads/saved-1/messages",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(lastAssistant()).toMatchObject({
      text: "Pick a year.",
      choices: ["2022", "2024"],
      visuals: [{ title: "Two baselines", html: "<p>Chart</p>" }],
      screenPreviews: [
        { screen: "inventory", title: "LA", inventoryId: "inv" },
      ],
    });
    await act(async () => chat.replyToChoice("2024"));
    expect(
      JSON.parse(String(startStream.mock.calls.at(-1)?.[1].body)).threadId,
    ).toBe("saved-1");

    await act(async () => root.render(<Harness key="other" userId="other" />));
    expect(chat.messages).toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    await act(async () => chat.handleSuggestionClick("New conversation"));
    expect(sessionStorage.getItem("clima-chat:other:thread")).toBe("thread-1");
    expect(sessionStorage.getItem("clima-chat:owner:thread")).toBe("saved-1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it("restores only same-origin links for the issuing user and thread", async () => {
  const { readChatHistory, savePreviewLink } =
    await import("@/components/ChatBot/chat-session");
  const preview = {
    screen: "visible_link",
    title: "Inventory",
    linkId: "captured-1",
  } as const;
  const link = {
    id: preview.linkId,
    href: "/en/cities/la/GHGI",
    label: preview.title,
  };
  const history = {
    messages: [
      {
        message_id: "link-reply",
        role: "assistant",
        text: "",
        screen_previews: [
          {
            kind: "screen_preview",
            screen: preview.screen,
            title: preview.title,
            link_id: preview.linkId,
          },
        ],
      },
    ],
  };
  savePreviewLink("user-1", "thread-1", preview, [link]);
  expect(
    readChatHistory(history, "user-1", "thread-1")[0].visibleLinks,
  ).toEqual([link]);
  expect(
    readChatHistory(history, "user-2", "thread-1")[0].visibleLinks,
  ).toEqual([]);
  expect(
    readChatHistory(history, "user-1", "thread-2")[0].visibleLinks,
  ).toEqual([]);
  savePreviewLink("user-1", "thread-1", preview, [
    { ...link, href: "//example.org/page" },
  ]);
  expect(
    readChatHistory(history, "user-1", "thread-1")[0].visibleLinks,
  ).toEqual([]);
});

it("blocks a send while history is unavailable, retains the draft and allows retry", async () => {
  const originalFetch = globalThis.fetch;
  const get = jest
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => savedHistory,
    } as Response);
  globalThis.fetch = get;
  try {
    sessionStorage.setItem("clima-chat:owner:thread", "saved-1");
    await act(async () => root.render(<Harness key="owner" userId="owner" />));
    expect(chat.historyStatus).toBe("error");
    await act(async () => chat.setUserInput("Draft"));
    await act(async () =>
      chat.handleSubmit({ preventDefault() {} } as React.FormEvent),
    );
    expect(chat.userInput).toBe("Draft");
    expect(startStream).toHaveBeenCalledTimes(1);
    await act(async () => chat.retryHistory());
    expect(chat.historyStatus).toBe("ready");
    expect(chat.userInput).toBe("Draft");
    expect(lastAssistant().id).toBe("answer-1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
