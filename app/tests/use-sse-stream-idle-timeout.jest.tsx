/** @jest-environment jsdom */

import { expect, it, jest } from "@jest/globals";
import { ReadableStream } from "node:stream/web";
import { TextEncoder } from "node:util";
import { act } from "react";
import { STREAM_STALLED_CODE } from "@/hooks/useSSEStream";
import { setupSSEHarness } from "./helpers/sse-harness";

const IDLE_TIMEOUT_MS = 60;
const onError = jest.fn();
const onComplete = jest.fn();
const encoder = new TextEncoder();
const sse = setupSSEHarness({
  onError,
  onComplete,
  idleTimeoutMs: IDLE_TIMEOUT_MS,
});

// A fetch whose body follows the request's abort signal, like the browser's.
function mockStreamingFetch(
  write: (send: (chunk: string) => void, close: () => void) => void,
): void {
  globalThis.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        init?.signal?.addEventListener("abort", () =>
          stream.error(new DOMException("Aborted", "AbortError")),
        );
        write(
          (chunk) => stream.enqueue(encoder.encode(chunk)),
          () => stream.close(),
        );
      },
    });
    return { ok: true, status: 200, body };
  }) as unknown as typeof fetch;
}

it("cancels a silent stream and reports it as stalled, not as a user cancel", async () => {
  mockStreamingFetch((send) => send(": keep-alive\n\n"));

  await act(async () => {
    await expect(
      sse.controller.startStream("/api/v1/chat/messages"),
    ).rejects.toMatchObject({ name: "StreamStalledError" });
  });

  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith(
    "The response stream stalled",
    STREAM_STALLED_CODE,
    { status: 200, streamStarted: true, interrupted: true },
  );
});

it("treats heartbeats as activity so a slow answer is not cut off", async () => {
  mockStreamingFetch((send, close) => {
    let beats = 0;
    const timer = setInterval(() => {
      beats += 1;
      if (beats < 5) {
        send(": keep-alive\n\n");
        return;
      }
      clearInterval(timer);
      send('event: done\ndata: {"ok":true}\n\n');
      close();
    }, IDLE_TIMEOUT_MS / 2);
  });

  await act(async () => sse.controller.startStream("/api/v1/chat/messages"));

  expect(onError).not.toHaveBeenCalled();
  expect(onComplete).toHaveBeenCalledTimes(1);
});

it("passes the error code and stream state from an SSE error event", async () => {
  mockStreamingFetch((send, close) => {
    send('event: error\ndata: {"message":"Boom","code":"provider_error"}\n\n');
    send('event: done\ndata: {"ok":false}\n\n');
    close();
  });

  await act(async () => sse.controller.startStream("/api/v1/chat/messages"));

  expect(onError).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledWith("Boom", "provider_error", {
    streamStarted: true,
  });
});
