/** @jest-environment jsdom */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";
import type {
  ConceptNoteFunderImport,
  ConceptNoteFunderImportResponse,
} from "@/util/types";
import type { FunderImportFlow } from "@/components/ConceptNoteWorkspace/use-funder-import";
import { cases } from "./helpers/cases";

const currentImport: ConceptNoteFunderImport = {
  import_id: "import-1",
  upload_id: "upload-1",
  filename: "call.pdf",
  kind: "funder",
  status: "processing",
  stage: "converting",
  draft: null,
  error_code: null,
};
let serverImport: ConceptNoteFunderImport | null;
let uploadResult: PromiseWithResolvers<{ uploadId: string }>;
let flow: FunderImportFlow;
const start = jest.fn<() => Promise<ConceptNoteFunderImportResponse>>();
const discard =
  jest.fn<(args: { runId: string; importId: string }) => Promise<void>>();
const dispatch = jest.fn();
const uploadSource = jest.fn(() => ({ unwrap: () => uploadResult.promise }));
const startImport = jest.fn(() => ({ unwrap: start }));
const discardImport = jest.fn((args: { runId: string; importId: string }) => ({
  unwrap: () => discard(args),
}));
const retryUpload = jest.fn(() => ({ unwrap: async () => undefined }));

jest.unstable_mockModule("@/components/ConceptNoteWiringHarness/utils", () => ({
  conceptNoteSourceLabel: (name: string) => name,
  validateConceptNoteSourceFile: async () => null,
}));
jest.unstable_mockModule("@/lib/hooks", () => ({
  useAppDispatch: () => dispatch,
}));
jest.unstable_mockModule("@/services/api", () => ({
  api: {
    useGetConceptNoteFunderImportQuery: () => ({
      currentData: { funder_import: serverImport },
    }),
    useUploadConceptNoteSourceMutation: () => [uploadSource, {}],
    useRetryConceptNoteUploadMutation: () => [
      retryUpload,
      { isLoading: false },
    ],
    useStartConceptNoteFunderImportMutation: () => [
      startImport,
      { isLoading: false },
    ],
    useDiscardConceptNoteFunderImportMutation: () => [
      discardImport,
      { isLoading: false },
    ],
    util: {
      upsertQueryData: (
        _endpoint: string,
        _runId: string,
        value: ConceptNoteFunderImportResponse,
      ) => value,
    },
  },
}));

let useFunderImport: typeof import("@/components/ConceptNoteWorkspace/use-funder-import").useFunderImport;
let root: Root;
let container: HTMLDivElement;
function Harness({
  runId = "run",
  kind,
}: {
  runId?: string;
  kind?: "funder" | "template";
}) {
  const current = useFunderImport({ cityId: "city", runId, kind });
  useEffect(() => {
    flow = current;
  }, [current]);
  return null;
}
async function render(runId = "run", kind?: "funder" | "template") {
  await act(async () => root.render(<Harness runId={runId} kind={kind} />));
}
async function upload(name = "call.pdf", uploadId = "upload-1") {
  await act(async () => {
    const pending = flow.uploadFile(new File(["pdf"], name));
    uploadResult.resolve({ uploadId });
    await pending;
  });
}

beforeAll(async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  ({ useFunderImport } =
    await import("@/components/ConceptNoteWorkspace/use-funder-import"));
});
async function setUp() {
  jest.clearAllMocks();
  serverImport = null;
  uploadResult = Promise.withResolvers();
  // The accepted import replaces the cached query, as `upsertQueryData` does.
  start.mockImplementation(async () => {
    serverImport = currentImport;
    return { funder_import: currentImport };
  });
  discard.mockImplementation(async ({ importId }) => {
    if (serverImport?.import_id === importId) serverImport = null;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await render();
}
async function tearDown() {
  await act(async () => root.unmount());
  container.remove();
}
beforeEach(setUp);
afterEach(tearDown);
// Each merged case starts from a fresh mount, as a separate test would.
async function remount() {
  await tearDown();
  await setUp();
}

it("useFunderImport starts and follows an uploaded import", () =>
  cases(
    {
      "starts the import as soon as the file is uploaded and follows its stage":
        async () => {
          await upload();
          expect(startImport).toHaveBeenCalledWith({
            runId: "run",
            uploadId: "upload-1",
            kind: "funder",
          });
          await render();
          expect(flow.phase).toBe("converting");
          serverImport = { ...currentImport, stage: "reading" };
          await render();
          expect(flow.phase).toBe("reading");
        },
      "ignores a late old upload after choosing a replacement": async () => {
        let first!: Promise<void>;
        const oldResult = uploadResult;
        await act(async () => {
          first = flow.uploadFile(new File(["pdf"], "old.pdf"));
        });
        await act(async () => flow.chooseAnotherFile());
        uploadResult = Promise.withResolvers();
        await upload();
        await act(async () => {
          oldResult.resolve({ uploadId: "old-upload" });
          await first;
        });
        expect(startImport).toHaveBeenCalledTimes(1);
        expect(startImport).toHaveBeenCalledWith({
          runId: "run",
          uploadId: "upload-1",
          kind: "funder",
        });
        await render();
        expect(flow.filename).toBe("call.pdf");
      },
      "reads a template upload and ignores an import of the other kind":
        async () => {
          serverImport = currentImport;
          await render("run", "template");
          // The funder import belongs to the add-funder flow.
          expect(flow.phase).toBe("idle");
          start.mockImplementation(async () => {
            serverImport = { ...currentImport, kind: "template" };
            return { funder_import: serverImport };
          });
          await upload("form.pdf");
          expect(startImport).toHaveBeenCalledWith({
            runId: "run",
            uploadId: "upload-1",
            kind: "template",
          });
          await render("run", "template");
          expect(flow.kind).toBe("template");
          expect(flow.phase).toBe("converting");
        },
    },
    { reset: remount },
  ));

it("useFunderImport discards or preserves drafts", () =>
  cases(
    {
      "discards only the late accepted import when cancelled during POST":
        async () => {
          const accepted =
            Promise.withResolvers<ConceptNoteFunderImportResponse>();
          start.mockReturnValue(accepted.promise);
          let pending!: Promise<void>;
          await act(async () => {
            pending = flow.uploadFile(new File(["pdf"], "call.pdf"));
            uploadResult.resolve({ uploadId: "upload-1" });
          });
          expect(startImport).toHaveBeenCalledTimes(1);
          await act(async () => flow.discard());
          await act(async () => {
            accepted.resolve({ funder_import: currentImport });
            await pending;
          });
          expect(discardImport).toHaveBeenCalledWith({
            runId: "run",
            importId: "import-1",
          });
          expect(flow.phase).toBe("idle");
        },
      "preserves a ready draft before uploading into the funder flow":
        async () => {
          serverImport = { ...currentImport, status: "ready" };
          await render("run", "funder");
          await upload("replacement.pdf");
          expect(uploadSource).not.toHaveBeenCalled();
          expect(startImport).not.toHaveBeenCalled();
          expect(flow.error).toBe("funder-error-draft-pending");
          expect(serverImport.import_id).toBe("import-1");
        },
      "preserves a ready draft before uploading into the template flow":
        async () => {
          serverImport = { ...currentImport, status: "ready" };
          await render("run", "template");
          await upload("replacement.pdf");
          expect(uploadSource).not.toHaveBeenCalled();
          expect(startImport).not.toHaveBeenCalled();
          expect(flow.error).toBe("funder-error-draft-pending");
          expect(serverImport.import_id).toBe("import-1");
        },
      "uploads a replacement after explicitly discarding a ready draft":
        async () => {
          serverImport = { ...currentImport, status: "ready" };
          await render();
          await act(async () => flow.discard());
          await render();
          await upload("replacement.pdf");
          expect(discardImport).toHaveBeenCalledWith({
            runId: "run",
            importId: "import-1",
          });
          expect(startImport).toHaveBeenCalledTimes(1);
        },
    },
    { reset: remount },
  ));

it("useFunderImport reports failures and retries", () =>
  cases(
    {
      "keeps a failed start retryable on the same upload": async () => {
        start.mockRejectedValueOnce({
          data: { detail: { code: "funder_import_running" } },
        });
        await upload();
        expect(flow.phase).toBe("failed");
        expect(flow.error).toBe("funder-error-import-running");
        await act(async () => flow.retry());
        expect(startImport).toHaveBeenCalledTimes(2);
        expect(startImport).toHaveBeenLastCalledWith({
          runId: "run",
          uploadId: "upload-1",
          kind: "funder",
        });
        await render();
        expect(flow.phase).toBe("converting");
      },
      "retries the conversion before restarting an import whose upload failed":
        async () => {
          serverImport = {
            ...currentImport,
            status: "failed",
            error_code: "upload_failed",
          };
          await render();
          expect(flow.phase).toBe("failed");
          expect(flow.error).toBe("funder-upload-failed");
          await act(async () => flow.retry());
          expect(retryUpload).toHaveBeenCalledWith({
            runId: "run",
            uploadId: "upload-1",
          });
          expect(startImport).toHaveBeenCalledWith({
            runId: "run",
            uploadId: "upload-1",
            kind: "funder",
          });
        },
      "shows the pending-draft conflict if another client created a draft during upload":
        async () => {
          start.mockRejectedValueOnce({
            data: { detail: { code: "funder_import_pending" } },
          });
          await upload();
          expect(flow.error).toBe("funder-error-draft-pending");
          expect(discardImport).not.toHaveBeenCalled();
        },
    },
    { reset: remount },
  ));
