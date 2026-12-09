import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import createHttpError from "http-errors";
import { NextRequest } from "next/server";
import type { AppSession } from "@/lib/auth";
import { Roles } from "@/util/types";
import { cases } from "./helpers/cases";

const runId = "11111111-1111-4111-8111-111111111111";
const cityId = "22222222-2222-4222-8222-222222222222";
const targetId = "33333333-3333-4333-8333-333333333333";
const key = "44444444-4444-4444-8444-444444444444";
const otherCity = "55555555-5555-4555-8555-555555555555";
const session: AppSession = {
  expires: "2027-01-01T00:00:00Z",
  user: { id: "owner-user", role: Roles.User },
};
const getSession = jest.fn<() => Promise<AppSession | null>>();
const canAccessCity = jest.fn<(...args: unknown[]) => Promise<void>>();
const issueToken =
  jest.fn<(...args: unknown[]) => Promise<{ access_token: string }>>();
type UpstreamRequest = {
  path: string;
  method?: string;
  body?: unknown;
  searchParams?: Record<string, string>;
  headers?: Record<string, string>;
};
const upstream = jest.fn<(request: UpstreamRequest) => Promise<Response>>();

jest.unstable_mockModule("@/models", () => ({ db: { initialized: true } }));
jest.unstable_mockModule("@/lib/auth", () => ({
  Auth: { getServerSession: getSession },
}));
jest.unstable_mockModule("@/lib/auth/access-token-validator", () => ({
  isPATToken: jest.fn(),
  validatePAT: jest.fn(),
}));
jest.unstable_mockModule("@/lib/highlight", () => ({ H: null }));
jest.unstable_mockModule("@/modules/shared/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.unstable_mockModule("@/backend/permissions/PermissionService", () => ({
  PermissionService: { canAccessCity },
}));
jest.unstable_mockModule("@/backend/climate-advisor-token", () => ({
  issueClimateAdvisorUserToken: issueToken,
}));
jest.unstable_mockModule("@/backend/chat/climate-advisor", () => ({
  callClimateAdvisorChat: upstream,
}));
// Loading the client error parser does not require the runtime environment script.
jest.unstable_mockModule("@/modules/shared/runtime-env/env", () => ({
  env: () => undefined,
}));

const structure =
  await import("@/app/api/v1/concept-notes/[runId]/structure/route");
const structureBody = {
  expected_fingerprint: "a".repeat(64),
  chapters: [
    {
      chapter_id: targetId,
      template_section_id: "summary",
      required: true,
      title: "Summary",
      description: "Guidance",
    },
  ],
};
const collection =
  await import("@/app/api/v1/concept-notes/[runId]/edit-proposals/route");
const read =
  await import("@/app/api/v1/concept-notes/[runId]/edit-proposals/[proposalId]/route");
const apply =
  await import("@/app/api/v1/concept-notes/[runId]/edit-proposals/[proposalId]/apply/route");
const reject =
  await import("@/app/api/v1/concept-notes/[runId]/edit-proposals/[proposalId]/reject/route");
const refine =
  await import("@/app/api/v1/concept-notes/[runId]/edit-proposals/[proposalId]/refine/route");
const confirm =
  await import("@/app/api/v1/concept-notes/[runId]/chapters/[chapterId]/confirm/route");
const startChat =
  await import("@/app/api/v1/concept-notes/[runId]/chat/threads/route");
const gapAnswers =
  await import("@/app/api/v1/concept-notes/[runId]/gaps/[gapId]/answers/route");
const gapAnswersBody = {
  gap_version: 2,
  answers: "1. Amount?\nEUR 2 million",
  expected_previous: null,
};
const { editErrorCode } = await import("@/services/concept-note-edit-api");

const proposalBody = {
  instruction: "Improve wording",
  scope: { kind: "auto" },
  idempotency_key: key,
};
const applyBody = {
  expected_revisions: { [targetId]: 2 },
  selected_change_ids: [key],
  idempotency_key: key,
};
const confirmBody = { expected_revision: 2, idempotency_key: key };
const routes = [
  {
    name: "structure-read",
    handler: structure.GET,
    method: "GET",
    suffix: "/structure",
    body: undefined,
  },
  {
    name: "structure-save",
    handler: structure.PUT,
    method: "PUT",
    suffix: "/structure",
    body: structureBody,
  },
  {
    name: "list",
    handler: collection.GET,
    method: "GET",
    suffix: "/edit-proposals",
    body: undefined,
  },
  {
    name: "propose",
    handler: collection.POST,
    method: "POST",
    suffix: "/edit-proposals",
    body: {
      ...proposalBody,
      scope: {
        kind: "auto",
        focused_chapter_id: targetId,
        gap_id: key,
        gap_version: 2,
        answer_complete: true,
      },
    },
  },
  {
    name: "read",
    handler: read.GET,
    method: "GET",
    suffix: `/edit-proposals/${targetId}`,
    body: undefined,
  },
  {
    name: "apply",
    handler: apply.POST,
    method: "POST",
    suffix: `/edit-proposals/${targetId}/apply`,
    body: applyBody,
  },
  {
    name: "reject",
    handler: reject.POST,
    method: "POST",
    suffix: `/edit-proposals/${targetId}/reject`,
    body: undefined,
  },
  {
    name: "refine",
    handler: refine.POST,
    method: "POST",
    suffix: `/edit-proposals/${targetId}/refine`,
    body: {
      ...proposalBody,
      scope: {
        kind: "auto",
        focused_chapter_id: null,
        gap_id: null,
        gap_version: null,
        answer_complete: false,
      },
    },
  },
  {
    name: "confirm",
    handler: confirm.POST,
    method: "POST",
    suffix: `/chapters/${targetId}/confirm`,
    body: confirmBody,
  },
  {
    name: "gap-answers",
    handler: gapAnswers.POST,
    method: "POST",
    suffix: `/gaps/${targetId}/answers`,
    body: gapAnswersBody,
  },
  {
    name: "start-chat",
    handler: startChat.POST,
    method: "POST",
    suffix: "/chat/threads",
    body: undefined,
  },
];
type Route = (typeof routes)[number];
class RouteRequest extends NextRequest {
  async json() {
    // Keep SyntaxError in Jest's realm; native Undici parses outside its VM.
    return JSON.parse(await this.text());
  }
}
function request(
  route: Route,
  options: {
    params?: Record<string, string>;
    body?: unknown;
    query?: string;
    rawBody?: string;
  } = {},
) {
  return route.handler(
    new RouteRequest(
      `http://localhost/api/v1/concept-notes/${runId}${route.suffix}?${options.query ?? `city_id=${cityId}`}`,
      {
        method: route.method,
        headers: {
          "Content-Type": "application/json",
          "x-request-id": "review-test",
        },
        body:
          options.rawBody ??
          (route.method === "GET"
            ? undefined
            : JSON.stringify(options.body ?? route.body)),
      },
    ),
    {
      params: Promise.resolve({
        runId,
        proposalId: targetId,
        chapterId: targetId,
        gapId: targetId,
        ...options.params,
      }),
    },
  );
}

function resetMocks() {
  jest.clearAllMocks();
  getSession.mockResolvedValue(session);
  canAccessCity.mockResolvedValue();
  issueToken.mockResolvedValue({ access_token: "test-user-token" });
  upstream.mockImplementation(async () =>
    Response.json({ run_id: runId, city_id: cityId }),
  );
}
const reset = { reset: resetMocks };
const routeNamed = (name: string) =>
  routes.find((route) => route.name === name)!;

beforeEach(resetMocks);

describe("route boundary", () => {
  test("every route returns 401 before any upstream call for an unauthenticated request", () =>
    cases(
      routes.map((route) => [
        `${route.name} route boundary returns 401 before any upstream call for an unauthenticated request`,
        async () => {
          getSession.mockResolvedValue(null);
          expect((await request(route)).status).toBe(401);
          expect(upstream).not.toHaveBeenCalled();
          expect(issueToken).not.toHaveBeenCalled();
        },
      ]),
      reset,
    ));
  test("every route returns 400 for an invalid run UUID before any upstream call", () =>
    cases(
      routes.map((route) => [
        `${route.name} route boundary returns 400 for an invalid run UUID before any upstream call`,
        async () => {
          expect(
            (await request(route, { params: { runId: "not-a-uuid" } })).status,
          ).toBe(400);
          expect(upstream).not.toHaveBeenCalled();
        },
      ]),
      reset,
    ));
  test("every route returns 403 without forwarding the requested operation when city access is denied", () =>
    cases(
      routes.map((route) => [
        `${route.name} route boundary returns 403 without forwarding the requested operation when city access is denied`,
        async () => {
          canAccessCity.mockRejectedValueOnce(
            new createHttpError.Forbidden("City access denied"),
          );
          expect((await request(route)).status).toBe(403);
          expect(canAccessCity).toHaveBeenCalledWith(session, cityId, {
            includeResource: false,
          });
          // Run-scoped edit/confirm routes may look up the owning city first.
          expect(
            upstream.mock.calls.every(
              ([args]) =>
                args.path === `/v1/concept-notes/${runId}` && !args.method,
            ),
          ).toBe(true);
          if (route.name === "start-chat")
            expect(upstream).not.toHaveBeenCalled();
        },
      ]),
      reset,
    ));
  test("every route forwards validated input using the authenticated user and request ID", () =>
    cases(
      routes.map((route) => [
        `${route.name} route boundary forwards validated input using the authenticated user and request ID`,
        async () => {
          const response = await request(route, {
            query: `city_id=${cityId}&user_id=attacker`,
          });
          expect(response.status).toBe(200);
          expect(upstream).toHaveBeenLastCalledWith({
            path: `/v1/concept-notes/${runId}${route.suffix}`,
            method: route.method,
            body: route.body,
            searchParams: { user_id: session.user.id },
            headers: {
              Authorization: "Bearer test-user-token",
              "X-Request-ID": "review-test",
            },
          });
          expect(issueToken).toHaveBeenLastCalledWith({
            userId: session.user.id,
          });
          expect(canAccessCity.mock.invocationCallOrder[0]).toBeLessThan(
            upstream.mock.invocationCallOrder.at(-1)!,
          );
        },
      ]),
      reset,
    ));
});

test("target-scoped routes reject an invalid target UUID", () =>
  cases(
    routes
      .filter((route) =>
        [
          "read",
          "apply",
          "reject",
          "refine",
          "confirm",
          "gap-answers",
        ].includes(route.name),
      )
      .map((route) => [
        `${route.name} rejects an invalid target UUID`,
        async () => {
          expect(
            (
              await request(route, {
                params: { proposalId: "bad", chapterId: "bad", gapId: "bad" },
              })
            ).status,
          ).toBe(400);
          expect(upstream).not.toHaveBeenCalled();
        },
      ]),
    reset,
  ));

test("body routes reject invalid bodies", () =>
  cases(
    (
      [
        ["apply", {}],
        ["apply", { ...applyBody, idempotency_key: "bad" }],

        ["apply", { ...applyBody, expected_revisions: { [targetId]: 0 } }],
        ["apply", { ...applyBody, selected_change_ids: [] }],
        ["apply", { ...applyBody, selected_change_ids: [key, key] }],
        ["apply", { ...applyBody, selected_change_ids: ["bad"] }],
        ["apply", { ...applyBody, user_id: "attacker" }],
        ["propose", { ...proposalBody, instruction: " " }],
        ["refine", { ...proposalBody, instruction: " " }],
        ["refine", { ...proposalBody, scope: { kind: "all" } }],
        ["refine", { ...proposalBody, refines_proposal_id: "bad" }],
        ["refine", { ...proposalBody, user_id: "attacker" }],
        ["confirm", { ...confirmBody, expected_revision: 0 }],
        ["confirm", { ...confirmBody, expected_revision: 1.5 }],
        ["confirm", { ...confirmBody, idempotency_key: "bad" }],
        ["gap-answers", { answers: "x" }],
        ["gap-answers", { ...gapAnswersBody, gap_version: 0 }],
        ["gap-answers", { ...gapAnswersBody, user_id: "attacker" }],
      ] as const
    ).map(([name, body]) => [
      `${name} rejects invalid body ${JSON.stringify(body)}`,
      async () => {
        expect((await request(routeNamed(name), { body })).status).toBe(400);
        expect(upstream).not.toHaveBeenCalled();
      },
    ]),
    reset,
  ));

test("body routes reject malformed JSON", () =>
  cases(
    routes
      .filter((route) => route.body)
      .map((route) => [
        `${route.name} rejects malformed JSON`,
        async () => {
          expect((await request(route, { rawBody: "{" })).status).toBe(400);
          expect(upstream).not.toHaveBeenCalled();
        },
      ]),
    reset,
  ));

test("run-scoped routes authorize the run's actual city despite a forged city query", () =>
  cases(
    ["apply", "refine", "confirm"].map((name) => [
      `${name} authorizes the run's actual city despite a forged city query`,
      async () => {
        canAccessCity.mockRejectedValueOnce(
          new createHttpError.Forbidden("City access denied"),
        );
        expect(
          (await request(routeNamed(name), { query: `city_id=${otherCity}` }))
            .status,
        ).toBe(403);
        expect(canAccessCity).toHaveBeenCalledWith(session, cityId, {
          includeResource: false,
        });
      },
    ]),
    reset,
  ));

test("run-scoped routes stop if the authenticated run lookup returns 404", () =>
  cases(
    ["apply", "refine", "confirm"].map((name) => [
      `${name} stops if the authenticated run lookup returns 404`,
      async () => {
        upstream.mockResolvedValueOnce(
          Response.json({ detail: "Run not found" }, { status: 404 }),
        );
        expect((await request(routeNamed(name))).status).toBe(404);
        expect(upstream).toHaveBeenCalledTimes(1);
        expect(canAccessCity).not.toHaveBeenCalled();
      },
    ]),
    reset,
  ));

test("routes preserve upstream error status, code and detail for the client", () =>
  cases(
    ["apply", "refine", "confirm", "start-chat"].map((name) => [
      `${name} preserves upstream error status, code and detail for the client`,
      async () => {
        const payload = { code: "stale_base", detail: "The draft has changed" };
        upstream.mockImplementation(async ({ path }) =>
          path === `/v1/concept-notes/${runId}`
            ? Response.json({ city_id: cityId })
            : Response.json(payload, { status: 409 }),
        );
        const response = await request(routeNamed(name));
        const body = await response.json();
        expect(response.status).toBe(409);
        expect(body).toEqual(payload);
        expect(editErrorCode({ status: response.status, data: body })).toBe(
          "stale_base",
        );
      },
    ]),
    reset,
  ));

test("starting a chat rejects a missing or invalid city", () =>
  cases(
    {
      ...Object.fromEntries(
        ["", "city_id=bad"].map((query) => [
          `starting a chat rejects missing/invalid city query ${query}`,
          async () => {
            expect((await request(routes.at(-1)!, { query })).status).toBe(400);
            expect(upstream).not.toHaveBeenCalled();
          },
        ]),
      ),
      "starting a chat rejects a successful response for a different city":
        async () => {
          upstream.mockResolvedValueOnce(Response.json({ city_id: otherCity }));
          const response = await request(routes.at(-1)!);
          // The API wrapper masks non-public upstream failures as 500.
          expect(response.status).toBe(500);
          expect(await response.json()).not.toHaveProperty("city_id");
        },
    },
    reset,
  ));

test("structural acceptance permits the empty content revision vector", async () => {
  expect(
    (
      await request(routeNamed("apply"), {
        body: { idempotency_key: key, expected_revisions: {} },
      })
    ).status,
  ).toBe(200);
});
test("structure rejects invalid snapshots", () =>
  cases(
    [
      { ...structureBody, chapters: [] },
      { ...structureBody, expected_fingerprint: "invalid" },
      {
        ...structureBody,
        chapters: [structureBody.chapters[0], structureBody.chapters[0]],
      },
      {
        ...structureBody,
        chapters: [{ ...structureBody.chapters[0], title: " " }],
      },
    ].map((body, index) => [
      `structure rejects invalid snapshots (row ${index})`,
      async () => {
        expect(
          (await request(routeNamed("structure-save"), { body })).status,
        ).toBe(400);
        expect(upstream).not.toHaveBeenCalled();
      },
    ]),
    reset,
  ));
