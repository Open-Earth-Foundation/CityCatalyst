/** @jest-environment jsdom */

import { expect, it, jest } from "@jest/globals";
import { TextEncoder } from "node:util";
import { logger } from "@/modules/shared/logger";
import { setupSSEHarness } from "./helpers/sse-harness";

const onError = jest.fn();
const onMessage = jest.fn();
const onComplete = jest.fn();
const onProgress = jest.fn();
const onReasoning = jest.fn();
const sse = setupSSEHarness({
  onError,
  onMessage,
  onComplete,
  onProgress,
  onReasoning,
});

function mockStream(chunks: string[]) {
  const releaseLock = jest.fn();
  const encoder = new TextEncoder();
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          const chunk = chunks.shift();
          return chunk === undefined
            ? { done: true }
            : { done: false, value: encoder.encode(chunk) };
        },
        releaseLock,
      }),
    },
  })) as unknown as typeof fetch;
  return releaseLock;
}

it("ignores split heartbeat comments while delivering messages and completion", async () => {
  const warn = jest.spyOn(logger, "warn").mockImplementation(() => {});
  const releaseLock = mockStream([
    'event: reasoning\ndata: {"id":"one","stage":"chat","delta":"Checking the draft."}\n\n',
    ": keep-",
    'alive\n\nevent: progress\ndata: {"stage":"planning","chapter_title":"Budget","completed":0,"total":12}\n',
    "\n: keep-",
    'alive\n\n: keep-alive\n\nevent: message\ndata: {"content":"Review ready","index":0}\n\n',
    ': keep-alive\n\nevent: done\ndata: {"ok":true}\n\n',
  ]);
  await sse.controller.startStream("/api/v1/chat/messages", { method: "POST" });
  expect(onMessage).toHaveBeenCalledTimes(1);
  expect(onReasoning).toHaveBeenCalledWith({
    id: "one",
    stage: "chat",
    delta: "Checking the draft.",
  });
  expect(onProgress).toHaveBeenCalledWith({
    stage: "planning",
    chapter_title: "Budget",
    completed: 0,
    total: 12,
  });
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(onMessage).toHaveBeenCalledWith("Review ready", 0);
  expect(onComplete).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(releaseLock).toHaveBeenCalledTimes(1);
});

it("passes the HTTP readiness code to the chat error handler exactly once", async () => {
  globalThis.fetch = jest.fn(async () => ({
    ok: false,
    status: 409,
    json: async () => ({
      code: "concept_note_context_not_ready",
      message: "Context is not ready",
    }),
  })) as unknown as typeof fetch;
  await expect(
    sse.controller.startStream("/api/v1/chat/messages", { method: "POST" }),
  ).rejects.toThrow("Context is not ready");
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(
    "Context is not ready",
    "concept_note_context_not_ready",
    { status: 409, streamStarted: false },
  );
});

it("reports a stream that closes without a terminal event so chat can recover", async () => {
  const releaseLock = mockStream([
    'event: progress\ndata: {"stage":"planning"}\n\n',
  ]);
  await expect(
    sse.controller.startStream("/api/v1/chat/messages"),
  ).rejects.toThrow("ended before completion");
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onComplete).not.toHaveBeenCalled();
  expect(releaseLock).toHaveBeenCalledTimes(1);
});
