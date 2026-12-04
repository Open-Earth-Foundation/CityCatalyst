import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { NextRequest } from "next/server";
import { POST as postChatMessage } from "@/app/api/v1/chat/messages/route";
import { GET as getThreadMessages } from "@/app/api/v1/chat/threads/[threadId]/messages/route";
import { POST as postChatThread } from "@/app/api/v1/chat/threads/route";
import { Auth, type AppSession } from "@/lib/auth";
import { db } from "@/models";
import type { User } from "@/models/User";
import { issueClimateAdvisorUserToken } from "@/backend/climate-advisor-token";
import { Roles } from "@/util/types";
import { cases } from "../helpers/cases";

const testUserID = "beb9634a-b68c-4c1b-a20b-2ab0ced5e3c2";
const testInventoryId = "22222222-2222-4222-8222-222222222222";

/**
 * Create a route request with an optional mocked JSON body.
 */
function makeRequest(
  url: string,
  method: "GET" | "POST",
  body?: unknown,
): NextRequest {
  const request = new NextRequest(new URL(url), { method });
  if (body !== undefined) {
    request.json = jest.fn(async () => body) as unknown as typeof request.json;
  }
  return request;
}

/**
 * Create a JSON fetch response for route proxy tests.
 */
function jsonResponse(payload: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(payload), { ...init, headers });
}

describe("Chat routes", () => {
  const originalFetch = global.fetch;
  const originalCaBaseUrl = process.env.CA_BASE_URL;
  const originalServiceKey = process.env.CC_SERVICE_API_KEY;
  const originalHost = process.env.HOST;
  const originalDbInitialized = db.initialized;
  let sessionSpy: ReturnType<typeof jest.spyOn>;
  let userLookup: jest.SpiedFunction<typeof db.models.User.findByPk>;

  beforeAll(() => {
    userLookup = jest.spyOn(db.models.User, "findByPk");
    const expires = new Date();
    expires.setDate(expires.getDate() + 1);

    sessionSpy = jest.spyOn(Auth, "getServerSession").mockResolvedValue({
      user: {
        id: testUserID,
        name: "Test User",
        email: "test@example.com",
        image: null,
        role: Roles.User,
      },
      expires: expires.toISOString(),
    } as AppSession);
  });

  const prepareEnvironment = () => {
    Reflect.deleteProperty(
      globalThis,
      Symbol.for("citycatalyst.ca-user-token-cache.v1"),
    );
    process.env.CA_BASE_URL = "http://ca.example";
    process.env.CC_SERVICE_API_KEY = "cc-service-key";
    process.env.HOST = "http://cc.example";
    db.initialized = true;
    userLookup.mockReset().mockResolvedValue({ userId: testUserID } as User);
    global.fetch = jest.fn() as unknown as typeof fetch;
  };

  const restoreFetch = () => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  };

  beforeEach(prepareEnvironment);
  afterEach(restoreFetch);

  // What a separate test would start from: the afterEach work, then the beforeEach work.
  const resetState = () => {
    restoreFetch();
    prepareEnvironment();
  };

  afterAll(() => {
    db.initialized = originalDbInitialized;
    process.env.CA_BASE_URL = originalCaBaseUrl;
    process.env.CC_SERVICE_API_KEY = originalServiceKey;
    process.env.HOST = originalHost;
    sessionSpy.mockRestore();
    userLookup.mockRestore();
  });

  it("rejects a deleted user's thread creation with a cold or a warm token cache", () =>
    cases(
      ["cold", "warm"].map(
        (cache) =>
          [
            `rejects a deleted user's thread creation with a ${cache} token cache`,
            async () => {
              const fetchMock = global.fetch as jest.MockedFunction<
                typeof fetch
              >;
              if (cache === "warm") {
                fetchMock.mockResolvedValueOnce(
                  jsonResponse({
                    access_token: "cached-token",
                    expires_in: 3600,
                    token_type: "Bearer",
                  }),
                );
                await issueClimateAdvisorUserToken({ userId: testUserID });
                fetchMock.mockReset();
              }
              userLookup.mockResolvedValue(null);
              fetchMock.mockImplementation(async (url) =>
                String(url).includes("user-token")
                  ? jsonResponse({
                      access_token: "token",
                      expires_in: 3600,
                      token_type: "Bearer",
                    })
                  : jsonResponse({ thread_id: "unexpected-thread" }),
              );

              const response = await postChatThread(
                makeRequest(
                  "http://localhost:3000/api/v1/chat/threads",
                  "POST",
                  {},
                ),
                { params: Promise.resolve({}) },
              );
              expect(response.status).toBe(404);
              await expect(response.json()).resolves.toEqual({
                error: { message: "User not found" },
              });
              expect(fetchMock).not.toHaveBeenCalled();
            },
          ] as const,
      ),
      { reset: resetState },
    ));

  it("rejects a deleted user's message with a cold or a warm token cache before streaming", () =>
    cases(
      ["cold", "warm"].map(
        (cache) =>
          [
            `rejects a deleted user's message with a ${cache} token cache before streaming`,
            async () => {
              const fetchMock = global.fetch as jest.MockedFunction<
                typeof fetch
              >;
              if (cache === "warm") {
                fetchMock.mockResolvedValueOnce(
                  jsonResponse({
                    access_token: "cached-token",
                    expires_in: 3600,
                    token_type: "Bearer",
                  }),
                );
                await issueClimateAdvisorUserToken({ userId: testUserID });
                fetchMock.mockReset();
              }
              userLookup.mockResolvedValue(null);
              fetchMock.mockImplementation(async (url) =>
                String(url).includes("user-token")
                  ? jsonResponse({
                      access_token: "token",
                      expires_in: 3600,
                      token_type: "Bearer",
                    })
                  : new Response('event: done\ndata: {"ok":true}\n\n'),
              );

              const response = await postChatMessage(
                makeRequest(
                  "http://localhost:3000/api/v1/chat/messages",
                  "POST",
                  {
                    threadId: "existing-thread",
                    content: "Hello",
                  },
                ),
                { params: Promise.resolve({}) },
              );
              expect(response.status).toBe(404);
              await expect(response.json()).resolves.toEqual({
                error: { message: "User not found" },
              });
              expect(fetchMock).not.toHaveBeenCalled();
            },
          ] as const,
      ),
      { reset: resetState },
    ));

  it("rechecks the user while sharing a cached token across threads and messages", async () => {
    const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
    fetchMock.mockImplementation(async (url) => {
      if (String(url).includes("user-token")) {
        return jsonResponse({
          access_token: "shared-token",
          expires_in: 3600,
          token_type: "Bearer",
        });
      }
      return String(url).endsWith("/threads")
        ? jsonResponse({ thread_id: "thread-1" })
        : new Response('event: done\ndata: {"ok":true}\n\n');
    });
    const createThread = () =>
      postChatThread(
        makeRequest("http://localhost:3000/api/v1/chat/threads", "POST", {}),
        { params: Promise.resolve({}) },
      );
    expect((await createThread()).status).toBe(200);
    expect((await createThread()).status).toBe(200);
    const response = await postChatMessage(
      makeRequest("http://localhost:3000/api/v1/chat/messages", "POST", {
        threadId: "thread-1",
        content: "Hello",
      }),
      { params: Promise.resolve({}) },
    );
    await expect(response.text()).resolves.toContain('"ok":true');
    expect(userLookup).toHaveBeenCalledTimes(3);
    expect(
      userLookup.mock.calls.every(([userId]) => userId === testUserID),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes("user-token"),
      ),
    ).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("creates a CA thread with the session user, normalized service URLs and an optional inventory", () =>
    cases(
      {
        "creates a CA thread through the shared backend helper": async () => {
          const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
          fetchMock
            .mockResolvedValueOnce(
              jsonResponse({
                access_token: "token-123",
                expires_in: 3600,
                token_type: "Bearer",
              }),
            )
            .mockResolvedValueOnce(
              jsonResponse(
                {
                  thread_id: "thread-1",
                },
                { status: 201 },
              ),
            );

          const response = await postChatThread(
            makeRequest("http://localhost:3000/api/v1/chat/threads", "POST", {
              title: "Stationary energy",
              inventory_id: testInventoryId,
            }),
            { params: Promise.resolve({}) },
          );

          expect(response.status).toBe(200);
          await expect(response.json()).resolves.toEqual({
            threadId: "thread-1",
          });
          expect(fetchMock).toHaveBeenCalledTimes(2);
          expect(fetchMock).toHaveBeenNthCalledWith(
            1,
            "http://cc.example/api/v1/internal/ca/user-token/",
            expect.objectContaining({
              method: "POST",
              body: JSON.stringify({
                user_id: testUserID,
                inventory_id: testInventoryId,
              }),
            }),
          );

          const [, createThreadRequest] = fetchMock.mock.calls[1] ?? [];
          const createThreadHeaders = new Headers(createThreadRequest?.headers);
          const createThreadBody = JSON.parse(
            String(createThreadRequest?.body),
          );
          expect(fetchMock.mock.calls[1]?.[0]).toBe(
            "http://ca.example/v1/threads",
          );
          expect(createThreadRequest?.method).toBe("POST");
          expect(createThreadBody).toEqual({
            user_id: testUserID,
            inventory_id: testInventoryId,
            context: expect.objectContaining({
              access_token: "token-123",
              expires_in: expect.any(Number),
              token_type: "Bearer",
              issued_at: expect.any(String),
            }),
          });
          expect(createThreadHeaders.get("Content-Type")).toBe(
            "application/json",
          );
          expect(createThreadHeaders.get("Authorization")).toBe(
            "Bearer token-123",
          );
        },

        "normalizes configured service URL slashes when creating a CA thread":
          async () => {
            process.env.HOST = "https://configured.example/";
            process.env.CA_BASE_URL = "http://ca.example/";
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "token-123",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse(
                  {
                    thread_id: "thread-1",
                  },
                  { status: 201 },
                ),
              );

            const response = await postChatThread(
              makeRequest(
                "https://request-origin.example/api/v1/chat/threads",
                "POST",
                {
                  inventory_id: testInventoryId,
                  user_id: "client-supplied-user-id",
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(200);
            expect(fetchMock.mock.calls[0]?.[0]).toBe(
              "https://configured.example/api/v1/internal/ca/user-token/",
            );
            expect(fetchMock.mock.calls[1]?.[0]).toBe(
              "http://ca.example/v1/threads",
            );

            const [, tokenRequest] = fetchMock.mock.calls[0] ?? [];
            const [, threadRequest] = fetchMock.mock.calls[1] ?? [];
            expect(JSON.parse(String(tokenRequest?.body))).toEqual({
              inventory_id: testInventoryId,
              user_id: testUserID,
            });
            expect(JSON.parse(String(threadRequest?.body))).toEqual(
              expect.objectContaining({
                inventory_id: testInventoryId,
                user_id: testUserID,
              }),
            );
          },

        "creates an inventory-less thread when inventory_id is an empty string":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "token-123",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse({ thread_id: "thread-1" }, { status: 201 }),
              );

            // A user with no inventory yet (e.g. during onboarding) sends "".
            const response = await postChatThread(
              makeRequest("http://localhost:3000/api/v1/chat/threads", "POST", {
                title: "Onboarding chat",
                inventory_id: "",
              }),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(200);
            await expect(response.json()).resolves.toEqual({
              threadId: "thread-1",
            });
            expect(fetchMock).toHaveBeenCalledTimes(2);
          },
      },
      { reset: resetState },
    ));

  it("rejects thread creation on a malformed token payload, a CA error or a malformed inventory_id", () =>
    cases(
      {
        "rejects malformed token payloads before creating a CA thread":
          async () => {
            const malformedPayloads = [
              {},
              { access_token: null, expires_in: 3600, token_type: "Bearer" },
              {
                access_token: "token-123",
                expires_in: 3600,
                token_type: "Basic",
              },
              { access_token: "token-123", token_type: "Bearer" },
              {
                access_token: "token-123",
                expires_in: 0,
                token_type: "Bearer",
              },
              {
                access_token: "token-123",
                expires_in: -1,
                token_type: "Bearer",
              },
              {
                access_token: "token-123",
                expires_in: "3600",
                token_type: "Bearer",
              },
            ];

            for (const malformedPayload of malformedPayloads) {
              const fetchMock = global.fetch as jest.MockedFunction<
                typeof fetch
              >;
              fetchMock.mockResolvedValueOnce(jsonResponse(malformedPayload));

              const response = await postChatThread(
                makeRequest(
                  "http://localhost:3000/api/v1/chat/threads",
                  "POST",
                  {
                    inventory_id: testInventoryId,
                  },
                ),
                { params: Promise.resolve({}) },
              );

              expect(response.status).toBe(502);
              await expect(response.json()).resolves.toEqual({
                error: {
                  code: undefined,
                  data: undefined,
                  message: "Invalid CA token response",
                },
              });
              expect(fetchMock).toHaveBeenCalledTimes(1);
              fetchMock.mockClear();
            }
          },

        "preserves JSON CA thread creation errors from the shared backend helper":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "token-123",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse(
                  {
                    detail: "thread limit reached",
                  },
                  { status: 429 },
                ),
              );

            const response = await postChatThread(
              makeRequest("http://localhost:3000/api/v1/chat/threads", "POST", {
                title: "Stationary energy",
                inventory_id: testInventoryId,
              }),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(429);
            await expect(response.json()).resolves.toEqual({
              error: {
                message: "thread limit reached",
                code: undefined,
                data: {
                  detail: "thread limit reached",
                },
              },
            });
            expect(fetchMock).toHaveBeenCalledTimes(2);
          },

        "rejects a malformed non-empty inventory_id without calling CA":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;

            const response = await postChatThread(
              makeRequest("http://localhost:3000/api/v1/chat/threads", "POST", {
                inventory_id: "not-a-uuid",
              }),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(400);
            expect(fetchMock).not.toHaveBeenCalled();
          },
      },
      { reset: resetState },
    ));

  // 403 is not transient, so it fails after one attempt; 502, 503 and 504
  // are retried until the three attempts are exhausted.
  it("returns each token-issuance failure status with a sanitized message, retrying only transient ones", () =>
    cases(
      [
        [403, 1],
        [502, 3],
        [503, 3],
        [504, 3],
      ].map(
        ([status, attempts]) =>
          [
            `returns token-issuance status ${status} with a sanitized message through apiHandler after ${attempts} attempt(s)`,
            async () => {
              jest.useFakeTimers();
              try {
                const fetchMock = global.fetch as jest.MockedFunction<
                  typeof fetch
                >;
                fetchMock.mockImplementation(async () =>
                  jsonResponse(
                    { detail: "private upstream diagnostics" },
                    { status },
                  ),
                );
                const pending = postChatThread(
                  makeRequest(
                    "http://localhost:3000/api/v1/chat/threads",
                    "POST",
                    {},
                  ),
                  { params: Promise.resolve({}) },
                );
                await jest.runAllTimersAsync();
                const response = await pending;
                expect(response.status).toBe(status);
                await expect(response.json()).resolves.toEqual({
                  error: {
                    message: "Unable to obtain Climate Advisor access token",
                  },
                });
                expect(fetchMock).toHaveBeenCalledTimes(attempts);
                expect(
                  fetchMock.mock.calls.every(([url]) =>
                    String(url).includes("user-token"),
                  ),
                ).toBe(true);
              } finally {
                jest.useRealTimers();
              }
            },
          ] as const,
      ),
      { reset: resetState },
    ));

  it("streams chat messages to CA with a fresh access token", () =>
    cases(
      {
        "streams chat messages through the shared CA proxy helper":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "fresh-token",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                new Response(
                  'event: message\ndata: {"index":0,"content":"Hello"}\n\n' +
                    'event: done\ndata: {"ok":true}\n\n',
                  {
                    status: 200,
                    headers: {
                      "Content-Type": "text/event-stream",
                    },
                  },
                ),
              );

            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "thread-1",
                  content: "Hello",
                  inventory_id: testInventoryId,
                  context: {
                    stationary_energy_draft_run_id: "draft-1",
                  },
                  options: {
                    stationary_energy_draft_run_id: "draft-1",
                  },
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(200);
            await expect(response.text()).resolves.toContain("event: message");

            expect(fetchMock).toHaveBeenCalledTimes(2);
            const [url, requestInit] = fetchMock.mock.calls[1] ?? [];
            const headers = new Headers(requestInit?.headers);
            expect(url).toBe("http://ca.example/v1/messages");
            expect(requestInit).toEqual(
              expect.objectContaining({
                method: "POST",
                body: JSON.stringify({
                  thread_id: "thread-1",
                  user_id: testUserID,
                  content: "Hello",
                  inventory_id: testInventoryId,
                  context: {
                    stationary_energy_draft_run_id: "draft-1",
                    access_token: "fresh-token",
                  },
                  options: {
                    stationary_energy_draft_run_id: "draft-1",
                  },
                }),
              }),
            );
            expect(headers.get("Content-Type")).toBe("application/json");
            expect(headers.get("X-Request-ID")).toMatch(/^cc-/);
          },

        "refreshes authorization when sending through a reopened CNB thread":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "current-user-token",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                new Response('event: done\ndata: {"ok":true}\n\n', {
                  status: 200,
                  headers: { "Content-Type": "text/event-stream" },
                }),
              );

            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "reopened-thread",
                  content: "Mark the final chapter ready",
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(200);
            const [, tokenRequest] = fetchMock.mock.calls[0] ?? [];
            expect(JSON.parse(String(tokenRequest?.body))).toEqual({
              user_id: testUserID,
            });
            const [, messageRequest] = fetchMock.mock.calls[1] ?? [];
            expect(JSON.parse(String(messageRequest?.body))).toEqual({
              thread_id: "reopened-thread",
              user_id: testUserID,
              content: "Mark the final chapter ready",
              context: { access_token: "current-user-token" },
              options: {},
            });
            expect(
              new Headers(messageRequest?.headers).get("Authorization"),
            ).toBe("Bearer current-user-token");
          },
      },
      { reset: resetState },
    ));

  it("preserves each CNB rejection as HTTP 409 with its stable code", () =>
    cases(
      [
        "concept_note_context_not_ready",
        "concept_note_question_stale",
        "concept_note_thread_mismatch",
        "concept_note_reply_in_progress",
      ].map(
        (code) =>
          [
            `preserves the CNB ${code} rejection as HTTP 409 with its stable code`,
            async () => {
              const fetchMock = global.fetch as jest.MockedFunction<
                typeof fetch
              >;
              const detail = {
                code,
                message: "Context is not ready",
              };
              fetchMock
                .mockResolvedValueOnce(
                  jsonResponse({
                    access_token: "fresh-token",
                    expires_in: 3600,
                    token_type: "Bearer",
                  }),
                )
                .mockResolvedValueOnce(
                  jsonResponse({ detail }, { status: 409 }),
                );
              const response = await postChatMessage(
                makeRequest(
                  "http://localhost:3000/api/v1/chat/messages",
                  "POST",
                  {
                    threadId: "thread-1",
                    content: "Hello",
                  },
                ),
                { params: Promise.resolve({}) },
              );
              expect(response.status).toBe(409);
              await expect(response.json()).resolves.toEqual(detail);
            },
          ] as const,
      ),
      { reset: resetState },
    ));

  it("returns a JSON error instead of a stream when CA or the token service fails", () =>
    cases(
      {
        "propagates a Climate Advisor 401 without starting a stream":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "fresh-token",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse(
                  {
                    title: "CityCatalyst authentication failed",
                    detail: "CityCatalyst authentication failed",
                    status: 401,
                  },
                  { status: 401 },
                ),
              );

            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "thread-1",
                  content: "Hello",
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(401);
            expect(response.headers.get("Content-Type")).toContain(
              "application/json",
            );
            await expect(response.json()).resolves.toEqual({
              message: "CityCatalyst authentication failed",
            });
            const [, messageRequest] = fetchMock.mock.calls[1] ?? [];
            expect(
              new Headers(messageRequest?.headers).get("Authorization"),
            ).toBe("Bearer fresh-token");
          },

        "propagates a Climate Advisor identity 503 without starting a stream":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "fresh-token",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse(
                  {
                    title: "CityCatalyst identity service is unavailable",
                    detail: "CityCatalyst identity service is unavailable",
                    status: 503,
                  },
                  { status: 503 },
                ),
              );

            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "thread-1",
                  content: "Hello",
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(503);
            expect(response.headers.get("Content-Type")).toContain(
              "application/json",
            );
            await expect(response.json()).resolves.toEqual({
              message: "CityCatalyst identity service is unavailable",
            });
          },

        "preserves a CA storage failure instead of reporting a successful stream":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock
              .mockResolvedValueOnce(
                jsonResponse({
                  access_token: "fresh-token",
                  expires_in: 3600,
                  token_type: "Bearer",
                }),
              )
              .mockResolvedValueOnce(
                jsonResponse(
                  { detail: { code: "cnb_storage_unavailable" } },
                  { status: 503 },
                ),
              );
            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "thread-1",
                  content: "Hello",
                  context: { concept_note_run_id: "run-1" },
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(503);
            expect(response.headers.get("Content-Type")).toContain(
              "application/json",
            );
            await expect(response.json()).resolves.toEqual({
              message: "CA service error (503)",
            });
          },

        "preserves a token failure instead of reporting a successful stream":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock.mockResolvedValueOnce(
              jsonResponse(
                { detail: "service token rejected" },
                { status: 403 },
              ),
            );

            const response = await postChatMessage(
              makeRequest(
                "http://localhost:3000/api/v1/chat/messages",
                "POST",
                {
                  threadId: "thread-1",
                  content: "Hello",
                  context: { concept_note_run_id: "run-1" },
                },
              ),
              { params: Promise.resolve({}) },
            );

            expect(response.status).toBe(403);
            expect(response.headers.get("Content-Type")).toContain(
              "application/json",
            );
            await expect(response.json()).resolves.toEqual({
              message: "Unable to obtain Climate Advisor access token",
            });
            expect(fetchMock).toHaveBeenCalledTimes(1);
          },
      },
      { reset: resetState },
    ));

  it("proxies thread messages and their CA errors", () =>
    cases(
      {
        "loads thread messages through the shared CA proxy helper":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock.mockResolvedValueOnce(
              jsonResponse({
                thread_id: "thread-1",
                reply_in_progress: true,
                messages: [
                  {
                    message_id: "message-1",
                    role: "user",
                    text: "Hello",
                    created_at: "2026-06-04T12:00:00Z",
                  },
                ],
              }),
            );

            const response = await getThreadMessages(
              makeRequest(
                "http://localhost:3000/api/v1/chat/threads/thread-1/messages?limit=2",
                "GET",
              ),
              { params: Promise.resolve({ threadId: "thread-1" }) },
            );

            expect(response.status).toBe(200);
            await expect(response.json()).resolves.toEqual({
              thread_id: "thread-1",
              reply_in_progress: true,
              messages: [
                {
                  message_id: "message-1",
                  role: "user",
                  text: "Hello",
                  created_at: "2026-06-04T12:00:00Z",
                },
              ],
            });

            const requestUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
            expect(requestUrl.origin + requestUrl.pathname).toBe(
              "http://ca.example/v1/threads/thread-1/messages",
            );
            expect(requestUrl.searchParams.get("user_id")).toBe(testUserID);
            expect(requestUrl.searchParams.get("limit")).toBe("2");
          },

        "forwards CA error payloads when loading thread messages fails":
          async () => {
            const fetchMock = global.fetch as jest.MockedFunction<typeof fetch>;
            fetchMock.mockResolvedValueOnce(
              jsonResponse(
                {
                  detail: "thread not found",
                },
                { status: 404 },
              ),
            );

            const response = await getThreadMessages(
              makeRequest(
                "http://localhost:3000/api/v1/chat/threads/thread-missing/messages",
                "GET",
              ),
              { params: Promise.resolve({ threadId: "thread-missing" }) },
            );

            expect(response.status).toBe(404);
            await expect(response.json()).resolves.toEqual({
              detail: "thread not found",
            });
          },
      },
      { reset: resetState },
    ));
});
