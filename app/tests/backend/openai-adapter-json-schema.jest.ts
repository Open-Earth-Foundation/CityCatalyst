/** CC-1162: strict json_schema response format, which wins over jsonMode. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const create = jest.fn<(body: Record<string, unknown>) => Promise<unknown>>();

jest.unstable_mockModule("openai", () => ({
  default: class OpenAI {
    chat = { completions: { create } };
  },
}));

const { openaiComplete } = await import("@/modules/shared/llm/openai-adapter");

const config = { apiKey: "test", timeoutMs: 1000 } as never;
const model = { name: "gpt-4o-mini" };
const schema = { type: "object", properties: {} };

const call = async (extra: Record<string, unknown>) => {
  create.mockResolvedValue({
    choices: [{ message: { content: "{}" } }],
    usage: {},
  });
  await openaiComplete(
    { messages: [{ role: "user", content: "x" }], ...extra } as never,
    config,
    model,
  );
  return create.mock.calls[create.mock.calls.length - 1][0];
};

beforeEach(() => create.mockReset());

describe("openaiComplete response_format", () => {
  it("sends a strict json_schema", async () => {
    const body = await call({ jsonSchema: { name: "rows", schema } });
    expect(body.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "rows", schema, strict: true },
    });
  });

  it("prefers jsonSchema over jsonMode", async () => {
    const body = await call({
      jsonSchema: { name: "rows", schema },
      jsonMode: true,
    });
    expect((body.response_format as { type: string }).type).toBe("json_schema");
  });

  it("sends json_object for jsonMode only", async () => {
    const body = await call({ jsonMode: true });
    expect(body.response_format).toEqual({ type: "json_object" });
  });
});

it("attaches a full page image only to the requesting user message", async () => {
  const url = "data:image/png;base64,abc";
  const body = await call({
    messages: [
      { role: "system", content: "correct" },
      { role: "user", content: "ocr", imageDataUrl: url },
    ],
  });
  expect(body.messages).toEqual([
    { role: "system", content: "correct" },
    {
      role: "user",
      content: [
        { type: "text", text: "ocr" },
        { type: "image_url", image_url: { url, detail: "high" } },
      ],
    },
  ]);
});

it("forces a single structured function and returns its arguments without executing it", async () => {
  const functionCall = { name: "inspect_pages", parameters: schema };
  const args = '{"pages":[2]}';
  const tool = {
    type: "function",
    function: { name: functionCall.name, arguments: args },
  };
  create.mockResolvedValue({
    choices: [
      {
        finish_reason: "tool_calls",
        message: { content: null, tool_calls: [tool] },
      },
    ],
  });
  const options = { use: "visual_pdf" as const, messages: [], functionCall };
  const result = await openaiComplete(options, config, model);
  expect(result.content).toBe(args);
  expect(create.mock.calls[0][0]).toMatchObject({
    tools: [{ type: "function", function: { ...functionCall, strict: true } }],
    tool_choice: { type: "function", function: { name: "inspect_pages" } },
    parallel_tool_calls: false,
  });
  expect(create.mock.calls[0][0]).not.toHaveProperty("response_format");
  for (const calls of [
    [],
    [tool, tool],
    [{ ...tool, function: { name: "other", arguments: args } }],
  ]) {
    create.mockResolvedValueOnce({
      choices: [
        {
          finish_reason: "stop",
          message: { content: args, tool_calls: calls },
        },
      ],
    });
    await expect(openaiComplete(options, config, model)).rejects.toThrow(
      "Missing or unexpected function call",
    );
  }
});
