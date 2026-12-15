/** @jest-environment jsdom */

import { expect, it, jest } from "@jest/globals";
import { ReadableStream } from "node:stream/web";
import { TextEncoder } from "node:util";
import { act } from "react";
import { logger } from "@/modules/shared/logger";
import { setupSSEHarness } from "./helpers/sse-harness";

const onMessage = jest.fn();
const onComplete = jest.fn();
const sse = setupSSEHarness({ onMessage, onComplete });

it("ignores initial and recurring heartbeat comments while handling events", async () => {
  const warning = jest.spyOn(logger, "warn").mockImplementation(() => logger);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      stream.enqueue(encoder.encode(": keep-alive\n\n"));
      stream.enqueue(encoder.encode(": keep-alive\n\n"));
      stream.enqueue(
        encoder.encode(
          'event: message\ndata: {"content":"Hello","index":0}\n\n',
        ),
      );
      stream.enqueue(encoder.encode('event: done\ndata: {"ok":true}\n\n'));
      stream.close();
    },
  });
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    body,
  })) as unknown as typeof fetch;

  await act(async () => sse.controller.startStream("/api/v1/chat/messages"));

  expect(onMessage).toHaveBeenCalledWith("Hello", 0);
  expect(onComplete).toHaveBeenCalledTimes(1);
  expect(warning).not.toHaveBeenCalled();
});
