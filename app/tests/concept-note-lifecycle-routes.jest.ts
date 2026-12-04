import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ZodError } from "zod";

import { cases } from "./helpers/cases";

const ownerId = "owner-user";
const cityId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
const idempotencyKey = "44444444-4444-4444-8444-444444444444";
const callAuthorizedConceptNoteApi = jest.fn<() => Promise<Response>>();

jest.unstable_mockModule("@/backend/concept-notes", () => ({
  callAuthorizedConceptNoteApi,
  conceptNoteRunResponse: (response: Response) => response,
  readConceptNoteApiPayload: (response: Response) => response.json(),
}));
jest.unstable_mockModule("@/util/api", () => ({
  apiHandler: (handler: unknown) => handler,
}));

type RouteContext = {
  session: { user: { id: string } } | null;
  params: { runId: string };
  searchParams: { city_id: string };
};

let getRun: typeof import("@/app/api/v1/concept-notes/[runId]/route").GET;
let renameRun: typeof import("@/app/api/v1/concept-notes/[runId]/route").PATCH;
let updatePopulation: typeof import("@/app/api/v1/concept-notes/[runId]/population/route").PATCH;
let deleteRun: typeof import("@/app/api/v1/concept-notes/[runId]/route").DELETE;
let duplicateRun: typeof import("@/app/api/v1/concept-notes/[runId]/duplicate/route").POST;
let listChats: typeof import("@/app/api/v1/concept-notes/[runId]/chat/threads/route").GET;
let activateChat: typeof import("@/app/api/v1/concept-notes/[runId]/chat/threads/[threadId]/activate/route").POST;
const threadId = "55555555-5555-4555-8555-555555555555";

const context: RouteContext = {
  session: { user: { id: ownerId } },
  params: { runId },
  searchParams: { city_id: cityId },
};

beforeAll(async () => {
  ({
    GET: getRun,
    PATCH: renameRun,
    DELETE: deleteRun,
  } = await import("@/app/api/v1/concept-notes/[runId]/route"));
  ({ POST: duplicateRun } =
    await import("@/app/api/v1/concept-notes/[runId]/duplicate/route"));
  ({ PATCH: updatePopulation } =
    await import("@/app/api/v1/concept-notes/[runId]/population/route"));
  ({ GET: listChats } =
    await import("@/app/api/v1/concept-notes/[runId]/chat/threads/route"));
  ({ POST: activateChat } =
    await import("@/app/api/v1/concept-notes/[runId]/chat/threads/[threadId]/activate/route"));
});

describe("Concept Note lifecycle proxy routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("forwards run reads, renames and population saves", () =>
    cases({
      "forwards the requested city when loading a run": async () => {
        callAuthorizedConceptNoteApi.mockResolvedValueOnce(
          Response.json({ run_id: runId, city_id: cityId }),
        );

        const response = await getRun(
          new Request("http://localhost", {
            headers: { "x-request-id": "request-0" },
          }),
          context,
        );

        expect(response.status).toBe(200);
        expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
          cityId,
          path: `/v1/concept-notes/${runId}`,
          requestId: "request-0",
          searchParams: { user_id: ownerId },
          session: context.session,
        });
      },
      "forwards a trimmed rename": async () => {
        callAuthorizedConceptNoteApi.mockResolvedValueOnce(
          Response.json({
            run_id: runId,
            city_id: cityId,
            name: "Cooling schools",
          }),
        );

        const response = await renameRun(
          new Request("http://localhost", {
            method: "PATCH",
            headers: { "x-request-id": "request-1" },
            body: JSON.stringify({ name: "  Cooling schools  " }),
          }),
          context,
        );

        expect(response.status).toBe(200);
        expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
          cityId,
          path: `/v1/concept-notes/${runId}`,
          method: "PATCH",
          body: { name: "Cooling schools" },
          requestId: "request-1",
          searchParams: { user_id: ownerId },
          session: context.session,
        });
      },
      "saves population on the concept-note route, never the city route":
        async () => {
          callAuthorizedConceptNoteApi.mockResolvedValueOnce(
            Response.json({
              run_id: runId,
              manual_population: { population: 0, year: 2024 },
            }),
          );

          const response = await updatePopulation(
            new Request("http://localhost", {
              method: "PATCH",
              body: JSON.stringify({
                manual_population: { population: 0, year: 2024 },
              }),
            }),
            context,
          );

          expect(response.status).toBe(200);
          expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
            cityId,
            path: `/v1/concept-notes/${runId}/population`,
            method: "PATCH",
            body: { manual_population: { population: 0, year: 2024 } },
            requestId: undefined,
            searchParams: { user_id: ownerId },
            session: context.session,
          });
        },
    }));

  it("forwards duplicate, delete and chat requests, preserving upstream responses", () =>
    cases({
      "forwards duplicate idempotency and preserves a conflict": async () => {
        callAuthorizedConceptNoteApi.mockResolvedValueOnce(
          Response.json(
            { detail: { code: "concept_note_lifecycle_conflict" } },
            { status: 409 },
          ),
        );

        const response = await duplicateRun(
          new Request("http://localhost", {
            method: "POST",
            headers: { "Idempotency-Key": idempotencyKey },
          }),
          context,
        );

        expect(response.status).toBe(409);
        expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
          cityId,
          path: `/v1/concept-notes/${runId}/duplicate`,
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          requestId: undefined,
          searchParams: { user_id: ownerId },
          session: context.session,
        });
      },
      "forwards permanent delete and returns an empty 204": async () => {
        callAuthorizedConceptNoteApi.mockResolvedValueOnce(
          new Response(null, { status: 204 }),
        );

        const response = await deleteRun(
          new Request("http://localhost", {
            method: "DELETE",
          }),
          context,
        );

        expect(response.status).toBe(204);
        expect(await response.text()).toBe("");
        expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
          cityId,
          path: `/v1/concept-notes/${runId}`,
          method: "DELETE",
          requestId: undefined,
          searchParams: { user_id: ownerId },
          session: context.session,
        });
      },
      "lists attached chats and preserves the upstream payload and status":
        async () => {
          const payload = {
            active_thread_id: threadId,
            threads: [{ thread_id: threadId, message_count: 2 }],
          };
          callAuthorizedConceptNoteApi.mockResolvedValueOnce(
            Response.json(payload),
          );

          const response = await listChats(
            new Request("http://localhost", {
              headers: { "x-request-id": "request-2" },
            }),
            context,
          );

          expect(response.status).toBe(200);
          expect(await response.json()).toEqual(payload);
          expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
            cityId,
            path: `/v1/concept-notes/${runId}/chat/threads`,
            requestId: "request-2",
            searchParams: { user_id: ownerId },
            session: context.session,
          });
        },
      "forwards chat activation for a validated thread and keeps a 404":
        async () => {
          callAuthorizedConceptNoteApi.mockResolvedValueOnce(
            Response.json({ detail: "Chat thread not found" }, { status: 404 }),
          );

          const response = await activateChat(
            new Request("http://localhost", { method: "POST" }),
            { ...context, params: { runId, threadId } },
          );

          expect(response.status).toBe(404);
          expect(callAuthorizedConceptNoteApi).toHaveBeenCalledWith({
            cityId,
            path: `/v1/concept-notes/${runId}/chat/threads/${threadId}/activate`,
            method: "POST",
            requestId: undefined,
            searchParams: { user_id: ownerId },
            session: context.session,
          });
        },
    }));

  it("rejects invalid or unauthenticated requests before proxying", () =>
    cases({
      "rejects a missing year before saving population": async () => {
        await expect(
          updatePopulation(
            new Request("http://localhost", {
              method: "PATCH",
              body: JSON.stringify({ manual_population: { population: 10 } }),
            }),
            context,
          ),
        ).rejects.toBeInstanceOf(ZodError);
        expect(callAuthorizedConceptNoteApi).not.toHaveBeenCalled();
      },
      "rejects an invalid thread before activating": async () => {
        await expect(
          activateChat(new Request("http://localhost", { method: "POST" }), {
            ...context,
            params: { runId, threadId: "not-a-uuid" },
          }),
        ).rejects.toBeInstanceOf(ZodError);

        expect(callAuthorizedConceptNoteApi).not.toHaveBeenCalled();
      },
      "rejects an invalid city before proxying": async () => {
        await expect(
          renameRun(new Request("http://localhost"), {
            ...context,
            searchParams: { city_id: "not-a-uuid" },
          }),
        ).rejects.toBeInstanceOf(ZodError);

        expect(callAuthorizedConceptNoteApi).not.toHaveBeenCalled();
      },
      "requires authentication": async () => {
        await expect(
          duplicateRun(
            new Request("http://localhost", {
              method: "POST",
              headers: { "Idempotency-Key": idempotencyKey },
            }),
            { ...context, session: null },
          ),
        ).rejects.toMatchObject({ statusCode: 401 });

        expect(callAuthorizedConceptNoteApi).not.toHaveBeenCalled();
      },
    }));
});
