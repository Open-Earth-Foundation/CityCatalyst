/** @jest-environment jsdom */

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { TextDecoder, TextEncoder } from "node:util";
import { act, type ReactElement } from "react";
import { setupDomShims, setupTestRoot } from "./helpers/concept-note-ui";

jest.unstable_mockModule("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-1" } } }),
}));
jest.unstable_mockModule("@/services/concept-note-edit-api", () => ({
  editApi: {
    util: {
      upsertQueryEntries: (entries: unknown) => upsertQueryEntries(entries),
    },
  },
}));
const dispatch = jest.fn();
const upsertQueryEntries = jest.fn((entries: unknown) => ({ entries }));
const invalidateTags = jest.fn((tags: unknown) => ({ tags }));
const updateQueryData = jest.fn(
  (endpoint: string, args: unknown, update: (current: object) => void) => ({
    args,
    endpoint,
    update,
  }),
);

jest.unstable_mockModule("@/lib/hooks", () => ({
  useAppDispatch: () => dispatch,
}));
jest.unstable_mockModule("@/services/api", () => ({
  api: { util: { updateQueryData, upsertQueryEntries, invalidateTags } },
}));
jest.unstable_mockModule("@/modules/shared/logger", () => ({
  logger: { warn: jest.fn() },
}));

let useConceptNoteWorkspaceEvents: typeof import("@/components/ConceptNoteWorkspace/use-concept-note-workspace-events").useConceptNoteWorkspaceEvents;
setupDomShims();
const view = setupTestRoot();
const originalFetch = globalThis.fetch;

function Harness({
  upload = false,
  run = false,
}: {
  upload?: boolean;
  run?: boolean;
}): null {
  useConceptNoteWorkspaceEvents({
    cityId: "city-1",
    observeDraft: !upload,
    observeRun: run,
    observeUpload: upload,
    runId: "run-1",
    uploadId: upload ? "upload-1" : null,
  });
  return null;
}

beforeAll(async () => {
  Object.assign(globalThis, { TextDecoder, TextEncoder });
  ({ useConceptNoteWorkspaceEvents } =
    await import("@/components/ConceptNoteWorkspace/use-concept-note-workspace-events"));
});

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(async () => {
  if (originalFetch) {
    globalThis.fetch = originalFetch;
  } else {
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  }
  jest.restoreAllMocks();
});

async function streamInto(element: ReactElement, payload: string) {
  let delivered = false;
  const releaseLock = jest.fn();
  const fetchMock = jest.fn(async () => ({
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (delivered) return { done: true, value: undefined };
          delivered = true;
          return { done: false, value: new TextEncoder().encode(payload) };
        },
        releaseLock,
      }),
    },
  }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await act(async () => {
    view.root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { fetchMock, releaseLock };
}

describe("useConceptNoteWorkspaceEvents", () => {
  it("hydrates terminal upload state without requiring an existing cache value", async () => {
    const snapshot = {
      sequence: 1,
      upload: { uploadId: "upload-1", runId: "run-1", status: "ready" },
    };
    const { fetchMock } = await streamInto(
      <Harness upload />,
      `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\nevent: done\ndata: {}\n\n`,
    );
    expect(upsertQueryEntries).toHaveBeenCalledWith([
      {
        endpointName: "getConceptNoteUploadStatus",
        arg: { runId: "run-1", uploadId: "upload-1" },
        value: snapshot.upload,
      },
    ]);
    expect(updateQueryData).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["ready", "failed"])(
    "refreshes the city list once when a bundle becomes %s",
    async (status) => {
      const run = {
        run_id: "run-1",
        progress_summary: {
          context_bundle: {
            status,
            build_id: "build-1",
            included_upload_ids: ["plan-1"],
          },
        },
      };
      const frames =
        [1, 2]
          .map(
            (sequence) =>
              `event: snapshot\ndata: ${JSON.stringify({ sequence, run })}\n\n`,
          )
          .join("") + "event: done\ndata: {}\n\n";
      await streamInto(<Harness run />, frames);
      expect(invalidateTags).toHaveBeenCalledTimes(1);
      expect(invalidateTags).toHaveBeenCalledWith([
        { type: "ConceptNoteRuns", id: "city-1" },
      ]);
    },
  );

  it("updates the draft cache and does not reconnect after terminal state", async () => {
    const payload =
      [
        "event: snapshot",
        'data: {"sequence":1,"draft":{"run_id":"run-1","status":"complete"}}',
        "",
        "event: done",
        'data: {"ok":true}',
        "",
      ].join("\n") + "\n";
    const { fetchMock, releaseLock } = await streamInto(<Harness />, payload);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(upsertQueryEntries).toHaveBeenCalledWith([
      {
        endpointName: "getConceptNoteDraft",
        arg: "run-1",
        value: { run_id: "run-1", status: "complete" },
      },
    ]);
    expect(invalidateTags).toHaveBeenCalledWith([
      { type: "ConceptNoteRuns", id: "run-1" },
    ]);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });
});
