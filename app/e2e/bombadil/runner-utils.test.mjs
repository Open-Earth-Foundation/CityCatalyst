import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChatEvents, withTimeout } from "./runner-utils.mjs";

test("parses Climate Advisor text messages with ids, heartbeats, and multiline JSON", () => {
  // Matches format_sse(..., event="message", id="0") in the CA service.
  const stream = [
    ': heartbeat\n\nevent: message\nid: 0\ndata: {"index": 0, "content": "Sources"}\n\n',
    'id: 1\r\nevent: message\r\nretry: 1000\r\ndata: {"index": 1,\r\ndata: "content": " ready"}\r\n\r\n',
    'event: done\ndata: {"ok": true}\n\n',
  ].join("");
  assert.deepEqual(parseChatEvents(stream), [
    { type: "message", data: { index: 0, content: "Sources" } },
    { type: "message", data: { index: 1, content: " ready" } },
    { type: "done", data: { ok: true } },
  ]);
  assert.deepEqual(
    parseChatEvents('event: error\nid: 2\ndata: {"message":"unavailable"}\n\n'),
    [{ type: "error", data: { message: "unavailable" } }],
  );
  assert.throws(
    () => parseChatEvents("event: message\ndata: {invalid}\n\n"),
    SyntaxError,
  );
});

test("bounds an unfinished stream and retains failures from completed work", async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 10, "stream stalled"),
    /stream stalled/,
  );
  const failure = new Error("stream failed");
  await assert.rejects(
    withTimeout(Promise.reject(failure), 1000, "deadline"),
    (error) => error === failure,
  );
  assert.equal(
    await withTimeout(Promise.resolve("complete"), 1000, "deadline"),
    "complete",
  );
});
