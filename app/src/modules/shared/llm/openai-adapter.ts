/**
 * OpenAI adapter for the universal LLM wrapper.
 * Uses chat completions, including single structured function calls.
 */

import OpenAI from "openai";
import type {
  LLMCompleteOptions,
  LLMCompleteResult,
  LLMConfig,
  LLMMessage,
  LLMModelConfig,
} from "./types";
import { LLMError, LLMErrorCode } from "./types";

function toOpenAIMessage(
  message: LLMMessage,
): OpenAI.Chat.ChatCompletionMessageParam {
  const { role, content, imageDataUrl } = message;
  if (role === "user" && imageDataUrl) {
    return {
      role,
      content: [
        { type: "text", text: content },
        { type: "image_url", image_url: { url: imageDataUrl, detail: "high" } },
      ],
    };
  }
  return { role, content };
}

/**
 * Maps OpenAI API errors to app-level LLMError with LLMErrorCode.
 */
function normalizeError(err: unknown): LLMError {
  if (err instanceof LLMError) return err;
  const openaiError = err as {
    status?: number;
    message?: string;
    code?: string;
  };
  const status = openaiError?.status;
  const message = openaiError?.message ?? String(err);
  if (status === 401) {
    return new LLMError(message, LLMErrorCode.AUTH, err);
  }
  if (status === 429) {
    return new LLMError(message, LLMErrorCode.RATE_LIMIT, err);
  }
  if (status === 400 || status === 422) {
    return new LLMError(message, LLMErrorCode.BAD_REQUEST, err);
  }
  if (
    (typeof openaiError?.code === "string" &&
      openaiError.code.toLowerCase().includes("timeout")) ||
    message.toLowerCase().includes("timeout") ||
    message.toLowerCase().includes("request was aborted")
  ) {
    return new LLMError(message, LLMErrorCode.TIMEOUT, err);
  }
  return new LLMError(message, LLMErrorCode.PROVIDER_ERROR, err);
}

export async function openaiComplete(
  options: LLMCompleteOptions,
  config: LLMConfig,
  model: LLMModelConfig,
): Promise<LLMCompleteResult> {
  const client = new OpenAI({
    apiKey: config.apiKey,
    ...(config.baseURL && { baseURL: config.baseURL }),
    // The LLM client (client.ts) is the one retry layer; the SDK default of 2
    // retries would multiply with it.
    maxRetries: 0,
  });

  const fn = options.functionCall;
  const body: OpenAI.Chat.ChatCompletionCreateParams = {
    model: model.name,
    messages: options.messages.map(toOpenAIMessage),
    ...(model.temperature !== undefined && { temperature: model.temperature }),
    // Newer models (e.g. gpt-4o-mini) require max_completion_tokens; older accept both
    ...(options.maxTokens !== undefined && {
      max_completion_tokens: options.maxTokens,
    }),
    ...(model.reasoningEffort !== undefined && {
      // The API accepts "none"; the openai v4 SDK types predate it.
      reasoning_effort: model.reasoningEffort as OpenAI.ReasoningEffort,
    }),
    ...(fn
      ? {
          tools: [{ type: "function", function: { ...fn, strict: true } }],
          tool_choice: { type: "function", function: { name: fn.name } },
          parallel_tool_calls: false,
        }
      : options.jsonSchema
        ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: options.jsonSchema.name,
                schema: options.jsonSchema.schema,
                strict: true,
              },
            },
          }
        : options.jsonMode && { response_format: { type: "json_object" } }),
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const response = await client.chat.completions.create(
      body as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
      { signal: controller.signal },
    );
    clearTimeout(timeoutId);

    const choice = response.choices?.[0];
    let content = choice?.message?.content ?? "";
    if (fn) {
      const calls = choice?.message?.tool_calls;
      if (
        calls?.length !== 1 ||
        calls[0].type !== "function" ||
        calls[0].function.name !== fn.name
      ) {
        throw new LLMError(
          "Missing or unexpected function call",
          LLMErrorCode.BAD_REQUEST,
        );
      }
      content = calls[0].function.arguments;
    }
    const usage = response.usage
      ? {
          promptTokens: response.usage.prompt_tokens,
          completionTokens: response.usage.completion_tokens,
          totalTokens: response.usage.total_tokens,
          reasoningTokens:
            response.usage.completion_tokens_details?.reasoning_tokens,
        }
      : undefined;

    return {
      content,
      model: response.model ?? model.name,
      usage,
      finishReason: choice?.finish_reason ?? undefined,
      raw: response,
    };
  } catch (err) {
    clearTimeout(timeoutId);
    const msg = err instanceof Error ? err.message : String(err);
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      /request was aborted|aborted/i.test(msg);
    if (isAbort) {
      throw new LLMError("Request timed out", LLMErrorCode.TIMEOUT, err);
    }
    throw normalizeError(err);
  }
}
