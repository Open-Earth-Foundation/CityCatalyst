/** @jest-environment jsdom */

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
import { act } from "react";
import { ChakraProvider, defaultSystem } from "@chakra-ui/react";
import { createRoot, type Root } from "react-dom/client";
import { TextDecoder } from "node:util";
import type { ConceptNoteRun, ConceptNoteUploadResponse } from "@/util/types";
import type {
  useRetryConceptNoteUploadMutation,
  useUpdateConceptNotePopulationMutation,
} from "@/services/api";

import { cases } from "./helpers/cases";

let contextScenario: Pick<
  ConceptNoteRun,
  "progress_summary" | "uploads" | "manual_population"
> | null = null;
let cityPopulation:
  { cityId: string; population?: number; year?: number } | undefined;
let currentUpload: ConceptNoteUploadResponse | undefined;
let uploading = false;
const t = (key: string, values?: { population: string; year: number }) =>
  key === "population" && values
    ? `${values.population} residents · ${values.year}`
    : key;
const originalFetch = globalThis.fetch;
const stopStream = jest.fn();
const startStream = jest.fn(async () => undefined);
let streamOptions: { onError?: (message: string, code?: string) => void };
jest.unstable_mockModule("@/hooks/useSSEStream", () => ({
  STREAM_STALLED_CODE: "stream_stalled",
  useSSEStream: (options: typeof streamOptions) => {
    streamOptions = options;
    return { startStream, stopStream };
  },
}));

const persistedUploadId = "persisted-upload";
const refetchRun = jest.fn(async () => undefined);
const observeWorkspace = jest.fn();
const dispatch = jest.fn();
const upsertQueryEntries = jest.fn((entries: unknown) => ({ entries }));
const startedDraft = { run_id: "run-1", status: "running", chapters: [] };
const startDraft = jest.fn(() => ({ unwrap: async () => startedDraft }));
const getApplicationContext = jest.fn(() => ({
  data: undefined as unknown,
  isError: false,
  isLoading: false,
}));
jest.unstable_mockModule("@/lib/hooks", () => ({
  useAppDispatch: () => dispatch,
}));
const getDraftQuery = jest.fn(() => ({
  data: undefined,
  isError: false,
  isLoading: false,
  refetch: jest.fn(async () => undefined),
}));
const getCityYearsQuery = jest.fn(
  (_cityId: string, _options?: Record<string, unknown>) => ({
    data: undefined,
    isLoading: false,
  }),
);
const getRunQuery = jest.fn(() => ({
  data: contextScenario ?? {
    progress_summary: {},
    uploads: [
      {
        completed_at: "2026-09-03T09:59:00Z",
        error_code: "OCR_FAILED",
        filename: "evidence.pdf",
        page_count: null,
        received_at: "2026-09-03T09:50:00Z",
        run_id: "run-1",
        source_format: "pdf",
        source_label: "evidence.pdf",
        status: "failed",
        upload_id: persistedUploadId,
      },
    ],
  },
  isError: false,
  isLoading: false,
  refetch: refetchRun,
}));
// Per-upload status for rows other than the tracked one; others get currentUpload.
const uploadStatusById = new Map<string, ConceptNoteUploadResponse>();
const getUploadQuery = jest.fn(
  ({ uploadId }: { runId: string; uploadId: string }) => ({
    currentData: uploadStatusById.get(uploadId) ?? currentUpload,
    data: undefined,
    isError: false,
  }),
);
type UpdatePopulationInput = Parameters<
  ReturnType<typeof useUpdateConceptNotePopulationMutation>[0]
>[0];
const updateManualPopulation = jest.fn<
  (input: UpdatePopulationInput) => { unwrap: () => Promise<void> }
>(() => ({
  unwrap: async () => undefined,
}));
const uploadSourceMutation = jest.fn(() => ({
  unwrap: async (): Promise<unknown> => ({
    uploadId: "new",
    status: "queued",
    filename: "budget.pdf",
  }),
}));
const retryBundle = jest.fn();
type RetryUploadInput = Parameters<
  ReturnType<typeof useRetryConceptNoteUploadMutation>[0]
>[0];
const retryUpload = jest.fn<
  (input: RetryUploadInput) => { unwrap: () => Promise<ConceptNoteUploadResponse> }
>(() => ({
  unwrap: async () => ({
    filename: "evidence.pdf",
    receivedAt: "2026-09-03T10:00:00Z",
    runId: "run-1",
    sourceLabel: "evidence.pdf",
    status: "queued" as const,
    uploadId: persistedUploadId,
  }),
}));

jest.unstable_mockModule("@/i18n/client", () => ({
  useTranslation: () => ({ t }),
}));
jest.unstable_mockModule(
  "@/components/ConceptNoteWorkspace/use-concept-note-workspace-events",
  () => ({ useConceptNoteWorkspaceEvents: observeWorkspace }),
);

jest.unstable_mockModule("@/services/api", () => ({
  api: {
    util: { upsertQueryEntries },
    useGetCityQuery: () => ({ data: { name: "Test City" } }),
    useGetConceptNoteApplicationContextQuery: getApplicationContext,
    useGetConceptNoteChatThreadsQuery: () => ({
      data: undefined,
      refetch: jest.fn(),
    }),
    useStartConceptNoteChatMutation: () => [jest.fn(), { isLoading: false }],
    useActivateConceptNoteChatThreadMutation: () => [
      jest.fn(),
      { isLoading: false },
    ],
    useGetConceptNoteDraftQuery: getDraftQuery,
    useGetConceptNoteRunQuery: getRunQuery,
    useGetConceptNoteUploadStatusQuery: getUploadQuery,
    useGetInventoryByCityIdQuery: () => ({ data: undefined }),
    useGetCityDashboardQuery: () => ({ data: undefined }),
    useGetCityYearsQuery: getCityYearsQuery,
    useRefreshConceptNoteContextBundleMutation: () => [
      jest.fn(() => ({ unwrap: async () => ({ status: "current" }) })),
      { isLoading: false },
    ],
    useSelectConceptNoteInventoryMutation: () => [
      jest.fn(),
      { isLoading: false },
    ],
    useGetMostRecentCityPopulationQuery: () => ({
      data: cityPopulation,
      isError: false,
      isLoading: false,
    }),
    useUpdateConceptNotePopulationMutation: () => [
      updateManualPopulation,
      { isLoading: false },
    ],
    useGetUserFilesQuery: () => ({ data: [] }),
    useRetryConceptNoteContextBundleMutation: () => [
      jest.fn(),
      { isLoading: false },
    ],
    useRetryConceptNoteUploadMutation: () => [
      retryUpload,
      { isLoading: false },
    ],
    useStartConceptNoteDraftMutation: () => [
      startDraft,
      { isError: false, isLoading: false },
    ],
    useUploadConceptNoteSourceMutation: () => [
      uploadSourceMutation,
      { isLoading: uploading },
    ],
  },
}));

let useConceptNoteWorkspaceData: typeof import("@/components/ConceptNoteWorkspace/use-concept-note-workspace-data").useConceptNoteWorkspaceData;
let listConceptNoteUploads: typeof import("@/components/ConceptNoteWorkspace/use-concept-note-workspace-data").listConceptNoteUploads;
let container: HTMLDivElement;
let root: Root;
let Panel: typeof import("@/components/ConceptNoteWorkspace/chat-panel").ConceptNoteChatPanel;
let ContextTab: typeof import("@/components/ConceptNoteWorkspace/context-tab").ContextTab;
const composerRequest = { id: "draft", content: "Use the new document" };

function ChatHarness() {
  const { contextStatus } = useConceptNoteWorkspaceData({
    cityId: "city-1",
    lng: "en",
    runId: "run-1",
  });
  return (
    <ChakraProvider value={defaultSystem}>
      <Panel
        cityId="city-1"
        contextStatus={contextStatus}
        composerRequest={composerRequest}
        draftOverviewPending={false}
        lng="en"
        onOpenContext={() => {}}
        runId="run-1"
        threadId="thread-1"
        editScope={{ kind: "auto" }}
        edits={{ loadProposal: async () => {} } as never}
      />
    </ChakraProvider>
  );
}

function ContextHarness() {
  const data = useConceptNoteWorkspaceData({
    cityId: "city-1",
    lng: "en",
    runId: "run-1",
  });
  return (
    <ChakraProvider value={defaultSystem}>
      <ContextTab
        applicationContext={null}
        onSelectFunding={() => {}}
        fundingLoading={false}
        fundingError={false}
        onRetryFunding={() => {}}
        bundle={data.bundle}
        contextStatus={data.contextStatus}
        cityDashboard={null}
        cityDashboardFailed={false}
        cityDashboardLoading={false}
        cityFilesCount={0}
        cityId="city-1"
        cityName="Test City"
        country={null}
        firstCityFile={null}
        inventoryAvailable={false}
        inventoryFailed={false}
        inventoryHasData={false}
        inventoryId={null}
        inventoryLoading={false}
        inventoryOptions={[]}
        inventorySelectionSaving={false}
        inventoryYear={null}
        onSelectInventory={async () => {}}
        isDraftRunning={false}
        isRetryingBundle={false}
        retryingUploadId={data.retryingUploadId}
        isUploading={false}
        livePopulation={data.populationData}
        lng="en"
        manualPopulation={null}
        manualPopulationSaving={false}
        onRetryBundle={retryBundle}
        onRetryUpload={(uploadId) => void data.retrySourceUpload(uploadId)}
        onSaveManualPopulation={async () => {}}
        onUploadFile={async () => {}}
        populationFailed={false}
        populationLabel="population-unavailable"
        populationLoading={false}
        runId="run-1"
        uploads={data.uploads}
        uploadError={null}
      />
    </ChakraProvider>
  );
}

function source(
  status: "ready" | "failed" | "processing",
  id: string,
): NonNullable<ConceptNoteRun["uploads"]>[number] {
  return {
    upload_id: id,
    run_id: "run-1",
    status,
    filename: `${id}.pdf`,
    source_format: "pdf",
    received_at: "2026-09-14T12:00:00Z",
  };
}

function Harness() {
  const { retrySourceUpload, contextStatus } = useConceptNoteWorkspaceData({
    cityId: "city-1",
    lng: "en",
    runId: "run-1",
  });

  return (
    <button
      data-testid="retry"
      onClick={() => void retrySourceUpload(persistedUploadId)}
    >
      {contextStatus.state}
    </button>
  );
}

function PopulationHarness() {
  const { populationLabel, saveManualPopulation } = useConceptNoteWorkspaceData(
    {
      cityId: "city-1",
      lng: "en",
      runId: "run-1",
    },
  );
  return (
    <button
      onClick={() =>
        void saveManualPopulation({ population: 123456, year: 2024 })
      }
    >
      {populationLabel}
    </button>
  );
}

function UploadHarness({ file }: { file: File }) {
  const { effectiveUploadError, uploadSource } = useConceptNoteWorkspaceData({
    cityId: "city-1",
    lng: "en",
    runId: "run-1",
  });
  return (
    <button onClick={() => void uploadSource(file)}>
      {effectiveUploadError ?? "no-error"}
    </button>
  );
}

function TrackingHarness({ initialUploadId }: { initialUploadId?: string }) {
  const { contextStatus, uploads } = useConceptNoteWorkspaceData({
    cityId: "city-1",
    initialUploadId,
    lng: "en",
    runId: "run-1",
  });
  return (
    <p data-state={contextStatus.state}>
      {uploads.map((upload) => upload.filename).join(",")}
    </p>
  );
}

const readyEvidence = {
  context_bundle: {
    status: "ready",
    document_grounding: "uploaded_evidence",
    source_counts: { ready: 1 },
  },
};

function pdf(name = "budget.pdf"): File {
  const file = new File(["%PDF-1.7 budget"], name, {
    type: "application/pdf",
  });
  // jsdom blobs cannot be read; serve the PDF signature validation checks.
  return Object.assign(file, {
    slice: () => ({
      arrayBuffer: async () => Uint8Array.from(Buffer.from("%PDF-")).buffer,
    }),
  });
}

function DraftStartHarness() {
  const { startDrafting } = useConceptNoteWorkspaceData({
    cityId: "city-1",
    lng: "en",
    runId: "run-1",
  });
  return <button onClick={startDrafting}>{t("start-draft")}</button>;
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // Source validation reads the PDF signature; jsdom lacks TextDecoder.
  Object.assign(globalThis, { TextDecoder });
  // Chakra recipes are JSON-compatible; jsdom does not provide structuredClone.
  globalThis.structuredClone = (value) =>
    value === undefined ? value : JSON.parse(JSON.stringify(value));
  ({ useConceptNoteWorkspaceData, listConceptNoteUploads } =
    await import("@/components/ConceptNoteWorkspace/use-concept-note-workspace-data"));
  ({ ConceptNoteChatPanel: Panel } =
    await import("@/components/ConceptNoteWorkspace/chat-panel"));
  ({ ContextTab } =
    await import("@/components/ConceptNoteWorkspace/context-tab"));
});

afterAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  globalThis.fetch = originalFetch;
});

function setUp() {
  jest.clearAllMocks();
  contextScenario = null;
  cityPopulation = undefined;
  updateManualPopulation.mockClear();
  retryBundle.mockClear();
  currentUpload = undefined;
  uploadStatusById.clear();
  uploading = false;
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ messages: [] }),
  })) as unknown as typeof fetch;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
}

async function tearDown() {
  await act(async () => root.unmount());
  container.remove();
}

beforeEach(setUp);
afterEach(tearDown);

async function resetCase() {
  await tearDown();
  setUp();
}

describe("useConceptNoteWorkspaceData", () => {
  it(
    "wires initial reads, draft seeding and workspace observation",
    () =>
      cases(
        {
          "reloads the city's inventories on focus so the picker sees new ones":
            async () => {
              await act(async () => root.render(<DraftStartHarness />));

              expect(getCityYearsQuery).toHaveBeenCalledWith(
                "city-1",
                expect.objectContaining({ refetchOnFocus: true }),
              );
            },
          "seeds running state from the start response even when the status GET failed":
            async () => {
              getApplicationContext.mockReturnValueOnce({
                data: {
                  funder: {},
                  opportunity: {},
                  template: { chapter_schema: [{}] },
                },
                isError: false,
                isLoading: false,
              });
              getDraftQuery.mockReturnValueOnce({
                data: undefined,
                isError: true,
                isLoading: false,
                refetch: jest.fn(async () => undefined),
              });
              await act(async () => root.render(<DraftStartHarness />));
              await act(async () => container.querySelector("button")!.click());
              expect(upsertQueryEntries).toHaveBeenCalledWith([
                {
                  endpointName: "getConceptNoteDraft",
                  arg: "run-1",
                  value: startedDraft,
                },
              ]);
            },
          "observes a failed initial draft read even without cached running state":
            async () => {
              getDraftQuery.mockReturnValueOnce({
                data: undefined,
                isError: true,
                isLoading: false,
                refetch: jest.fn(async () => undefined),
              });
              await act(async () => root.render(<Harness />));
              expect(observeWorkspace).toHaveBeenCalledWith(
                expect.objectContaining({ observeDraft: true }),
              );
            },
          "observes a failed run read so the first successful snapshot can initialize the cache":
            async () => {
              getRunQuery.mockReturnValueOnce({
                data: undefined as never,
                isError: true,
                isLoading: false,
                refetch: refetchRun,
              });
              await act(async () => root.render(<Harness />));
              expect(observeWorkspace).toHaveBeenCalledWith(
                expect.objectContaining({ observeRun: true }),
              );
            },
          "uses initial reads without recurring workspace polling":
            async () => {
              await act(async () => root.render(<Harness />));

              const revalidation = {
                refetchOnMountOrArgChange: true,
                refetchOnFocus: true,
                refetchOnReconnect: true,
              };
              expect(getRunQuery).toHaveBeenCalledWith(
                {
                  cityId: "city-1",
                  runId: "run-1",
                },
                revalidation,
              );
              expect(getDraftQuery).toHaveBeenCalledWith("run-1", revalidation);
              expect(getUploadQuery).toHaveBeenCalledWith(
                { runId: "run-1", uploadId: persistedUploadId },
                { skip: false, ...revalidation },
              );
              expect(observeWorkspace).toHaveBeenCalledWith(
                expect.objectContaining({
                  observeDraft: false,
                  observeRun: false,
                  observeUpload: false,
                }),
              );
            },
        },
        { reset: resetCase },
      ),
    75_000,
  );

  it(
    "labels file processing states from the context bundle",
    () =>
      cases(
        {
          "keeps both file labels processing until OCR evidence reaches the chat context":
            async () => {
              contextScenario = {
                uploads: [source("ready", "A")],
                progress_summary: { context_bundle: { status: "building" } },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(container.textContent).toContain("A.pdf");
              expect(
                container.textContent?.match(/status-processing/g),
              ).toHaveLength(2);
              expect(container.textContent).not.toContain("status-ready");

              contextScenario.progress_summary = {
                context_bundle: {
                  status: "ready",
                  document_grounding: "uploaded_evidence",
                  source_counts: { ready: 1 },
                },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(
                container.textContent?.match(/status-ready/g),
              ).toHaveLength(2);
              expect(container.textContent).not.toContain("status-processing");

              contextScenario.progress_summary = {
                context_bundle: { status: "failed" },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(
                container.textContent?.match(/status-failed/g),
              ).toHaveLength(2);
              expect(container.textContent).not.toContain("status-ready");
            },
          "labels a file that is still converting as converting, not processing":
            async () => {
              contextScenario = {
                uploads: [source("processing", "A")],
                progress_summary: { context_bundle: { status: "building" } },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(container.textContent).toContain("status-converting");
              expect(container.textContent).not.toContain("status-processing");
            },
        },
        { reset: resetCase },
      ),
    30_000,
  );
  it(
    "labels and saves population from the run and city sources",
    () =>
      cases(
        {
          "shows a run-scoped manual population when the city source has no value":
            async () => {
              cityPopulation = { cityId: "city-1" };
              contextScenario = {
                progress_summary: {},
                uploads: [],
                manual_population: null,
              };
              await act(async () => root.render(<PopulationHarness />));
              expect(container.textContent).toBe("population-unavailable");

              contextScenario.manual_population = {
                population: 123456,
                year: 2024,
              };
              await act(async () => root.render(<PopulationHarness />));
              expect(container.textContent).toBe("123,456 residents · 2024");

              await act(async () => {
                container.querySelector("button")!.click();
              });
              expect(updateManualPopulation).toHaveBeenCalledWith({
                cityId: "city-1",
                runId: "run-1",
                manualPopulation: { population: 123456, year: 2024 },
              });
            },
          "reports whether the city population reached the run context":
            async () => {
              cityPopulation = {
                cityId: "city-1",
                population: 1_000_000,
                year: 2025,
              };
              const readyBundle = {
                status: "ready",
                source_counts: { ready: 1 },
              };
              const statusOf = () =>
                [
                  "not-included-in-run",
                  "included-in-run",
                  "bundle-source-pending",
                ].find((key) => container.textContent?.includes(key));
              const refreshButton = () =>
                [...container.querySelectorAll("button")].find(
                  (button) => button.textContent === "population-refresh",
                );

              // A run built before the city profile existed must not claim it.
              contextScenario = {
                uploads: [source("ready", "A")],
                progress_summary: { context_bundle: readyBundle },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(statusOf()).toBe("not-included-in-run");
              expect(container.textContent).toContain(
                "population-refresh-hint",
              );
              await act(async () => refreshButton()!.click());
              expect(retryBundle).toHaveBeenCalledTimes(1);

              contextScenario.progress_summary = {
                context_bundle: { ...readyBundle, status: "building" },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(statusOf()).toBe("bundle-source-pending");
              expect(refreshButton()).toBeUndefined();

              contextScenario.progress_summary = {
                context_bundle: {
                  ...readyBundle,
                  city_population: { population: 1_000_000, year: 2025 },
                },
              };
              await act(async () => root.render(<ContextHarness />));
              expect(statusOf()).toBe("included-in-run");
              expect(refreshButton()).toBeUndefined();

              // CityCatalyst changed after the build: keep the run figure, offer a refresh.
              cityPopulation = {
                cityId: "city-1",
                population: 1_010_000,
                year: 2026,
              };
              await act(async () => root.render(<ContextHarness />));
              expect(statusOf()).toBe("included-in-run");
              expect(container.textContent).toContain(
                "population-refresh-outdated",
              );
            },
          "labels the population with the run figure before the live city record":
            async () => {
              cityPopulation = {
                cityId: "city-1",
                population: 1_010_000,
                year: 2026,
              };
              contextScenario = {
                uploads: [],
                progress_summary: {
                  context_bundle: {
                    status: "ready",
                    city_population: { population: 1_000_000, year: 2025 },
                  },
                },
                manual_population: null,
              };
              await act(async () => root.render(<PopulationHarness />));
              expect(container.textContent).toBe("1,000,000 residents · 2025");
            },
        },
        { reset: resetCase },
      ),
    45_000,
  );

  it(
    "gates chat sending on upload and context readiness",
    () =>
      cases(
        {
          "enables sending after failed A is superseded by ready B, including reload":
            async () => {
              contextScenario = {
                progress_summary: {},
                uploads: [source("failed", "A")],
              };
              await act(async () => root.render(<ChatHarness />));
              expect(container.querySelector("textarea")!.disabled).toBe(false);
              expect(
                container.querySelector<HTMLButtonElement>(
                  'button[type="submit"]',
                )!.disabled,
              ).toBe(true);

              contextScenario = {
                uploads: [source("ready", "B"), source("failed", "A")],
                progress_summary: {
                  context_bundle: {
                    status: "ready",
                    document_grounding: "uploaded_evidence",
                    source_counts: { ready: 1, failed: 1 },
                  },
                },
              };
              await act(async () => root.render(<ChatHarness />));
              expect(container.querySelector("textarea")!.disabled).toBe(false);
              await act(async () => root.unmount());
              root = createRoot(container);
              await act(async () => root.render(<ChatHarness />));
              await act(async () => {
                await new Promise(requestAnimationFrame);
              });
              expect(container.querySelector("textarea")!.disabled).toBe(false);
              const send = container.querySelector<HTMLButtonElement>(
                'button[type="submit"]',
              )!;
              expect(send.disabled).toBe(false);
              await act(async () => send.click());
              expect(startStream).toHaveBeenCalledTimes(1);
              expect(
                JSON.parse(String(startStream.mock.calls[0]?.[1]?.body)),
              ).toEqual({
                threadId: "thread-1",
                content: composerRequest.content,
                context: {
                  concept_note_run_id: "run-1",
                  ui_locale: "en",
                  concept_note_edit: {
                    scope: { kind: "auto" },
                    idempotency_key: expect.any(String),
                  },
                },
              });

              // A backend readiness rejection must not leave a phantom accepted turn.
              await act(async () =>
                streamOptions.onError?.(
                  "Not ready",
                  "concept_note_context_not_ready",
                ),
              );
              expect(container.textContent).toContain("chat-context-not-ready");
              expect(container.textContent).not.toContain(
                composerRequest.content,
              );
              expect(container.querySelector("textarea")!.disabled).toBe(false);
            },
          "allows composing but blocks sending for pending uploads and the latest failed upload":
            async () => {
              contextScenario = {
                uploads: [source("ready", "B"), source("processing", "A")],
                progress_summary: {
                  context_bundle: {
                    status: "ready",
                    document_grounding: "uploaded_evidence",
                    source_counts: { ready: 1 },
                  },
                },
              };
              await act(async () => root.render(<ChatHarness />));
              expect(container.querySelector("textarea")!.disabled).toBe(false);
              expect(
                container.querySelector<HTMLButtonElement>(
                  'button[type="submit"]',
                )!.disabled,
              ).toBe(true);
              await act(async () =>
                container.querySelector("form")!.requestSubmit(),
              );
              expect(startStream).not.toHaveBeenCalled();
              contextScenario.uploads = [
                source("failed", "B"),
                source("ready", "A"),
              ];
              await act(async () => root.render(<ChatHarness />));
              expect(container.querySelector("textarea")!.disabled).toBe(false);
              expect(
                container.querySelector<HTMLButtonElement>(
                  'button[type="submit"]',
                )!.disabled,
              ).toBe(true);
              await act(async () =>
                container.querySelector("form")!.requestSubmit(),
              );
              expect(startStream).not.toHaveBeenCalled();
            },
          "blocks chat until upload processing and the context bundle are both ready":
            async () => {
              contextScenario = { progress_summary: {}, uploads: [] };
              currentUpload = { uploadId: "new", status: "processing" };
              await act(async () => root.render(<Harness />));
              expect(container.textContent).toBe("processing");
              currentUpload = { uploadId: "new", status: "ready" };
              contextScenario.progress_summary = {
                context_bundle: { status: "building" },
              };
              await act(async () => root.render(<Harness />));
              expect(container.textContent).toBe("processing");
              contextScenario.progress_summary = {
                context_bundle: {
                  status: "ready",
                  document_grounding: "uploaded_evidence",
                  source_counts: { ready: 1 },
                },
              };
              await act(async () => root.render(<Harness />));
              expect(container.textContent).toBe("ready");
              uploading = true;
              await act(async () => root.render(<Harness />));
              expect(container.textContent).toBe("uploading");
            },
        },
        { reset: resetCase },
      ),
    45_000,
  );

  it("keeps watching the run until the context catches up with every upload", async () => {
    jest.useFakeTimers();
    try {
      // One file is ready and another still processing; no rebuild is running.
      contextScenario = {
        progress_summary: readyEvidence,
        uploads: [source("ready", "small"), source("processing", "large")],
      };
      await act(async () => root.render(<Harness />));
      expect(container.textContent).toBe("processing");
      expect(observeWorkspace).toHaveBeenLastCalledWith(
        expect.objectContaining({ observeRun: true }),
      );

      // The run stream may already have closed, so the run is polled with backoff.
      await act(async () => jest.advanceTimersByTime(4_000));
      expect(refetchRun).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTime(8_000));
      expect(refetchRun).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it(
    "retries failed uploads from their own rows",
    () =>
      cases(
        {
          "retries a failed upload restored from the persisted run":
            async () => {
              await act(async () => root.render(<Harness />));

              const retryButton = container.querySelector("button");
              if (!(retryButton instanceof HTMLButtonElement)) {
                throw new Error("Retry button not found");
              }

              await act(async () => {
                retryButton.click();
                await Promise.resolve();
                await Promise.resolve();
              });

              expect(retryUpload).toHaveBeenCalledWith({
                runId: "run-1",
                uploadId: persistedUploadId,
              });
              expect(refetchRun).not.toHaveBeenCalled();
            },
          "retries older failed A from its own row while newer ready B is tracked":
            async () => {
              const newerStatus = "ready" as const;
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: [source(newerStatus, "B"), source("failed", "A")],
              };
              currentUpload = {
                uploadId: "B",
                status: newerStatus,
                canRetry: false,
              };
              uploadStatusById.set("A", {
                uploadId: "A",
                status: "failed",
                canRetry: true,
              });
              await act(async () => root.render(<ContextHarness />));

              const rows = Array.from(
                container.querySelectorAll('ul[aria-label="your-files"] li'),
              );
              expect(
                rows.map((row) => row.querySelector("p")?.textContent),
              ).toEqual(["B.pdf", "A.pdf"]);
              expect(rows[0].querySelector("button")).toBeNull();
              const retry = rows[1].querySelector("button");
              expect(retry?.textContent).toContain("retry");

              await act(async () => {
                retry!.click();
                await Promise.resolve();
              });

              expect(retryUpload).toHaveBeenCalledTimes(1);
              expect(retryUpload).toHaveBeenCalledWith({
                runId: "run-1",
                uploadId: "A",
              });
            },
          "retries older failed A from its own row while newer processing B is tracked":
            async () => {
              const newerStatus = "processing" as const;
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: [source(newerStatus, "B"), source("failed", "A")],
              };
              currentUpload = {
                uploadId: "B",
                status: newerStatus,
                canRetry: false,
              };
              uploadStatusById.set("A", {
                uploadId: "A",
                status: "failed",
                canRetry: true,
              });
              await act(async () => root.render(<ContextHarness />));

              const rows = Array.from(
                container.querySelectorAll('ul[aria-label="your-files"] li'),
              );
              expect(
                rows.map((row) => row.querySelector("p")?.textContent),
              ).toEqual(["B.pdf", "A.pdf"]);
              expect(rows[0].querySelector("button")).toBeNull();
              const retry = rows[1].querySelector("button");
              expect(retry?.textContent).toContain("retry");

              await act(async () => {
                retry!.click();
                await Promise.resolve();
              });

              expect(retryUpload).toHaveBeenCalledTimes(1);
              expect(retryUpload).toHaveBeenCalledWith({
                runId: "run-1",
                uploadId: "A",
              });
            },
        },
        { reset: resetCase },
      ),
    45_000,
  );

  it(
    "reports upload limit and other upload failures",
    () =>
      cases(
        {
          "tells the user when Climate Advisor rejects a file over the limit (problem body)":
            async () => {
              const data = {
                code: "concept_note_upload_limit_reached",
                detail: "A concept note can have at most 10 files",
                status: 409,
              };
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: Array.from({ length: 9 }, (_, index) =>
                  source("ready", `file-${index}`),
                ),
              };
              uploadSourceMutation.mockReturnValueOnce({
                unwrap: async () => {
                  throw { status: 409, data };
                },
              });
              await act(async () =>
                root.render(<UploadHarness file={pdf()} />),
              );
              await act(async () => container.querySelector("button")!.click());
              expect(uploadSourceMutation).toHaveBeenCalledTimes(1);
              expect(container.textContent).toBe("upload-limit-reached");
            },
          "tells the user when Climate Advisor rejects a file over the limit (nested detail)":
            async () => {
              const data = {
                detail: { code: "concept_note_upload_limit_reached" },
              };
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: Array.from({ length: 9 }, (_, index) =>
                  source("ready", `file-${index}`),
                ),
              };
              uploadSourceMutation.mockReturnValueOnce({
                unwrap: async () => {
                  throw { status: 409, data };
                },
              });
              await act(async () =>
                root.render(<UploadHarness file={pdf()} />),
              );
              await act(async () => container.querySelector("button")!.click());
              expect(uploadSourceMutation).toHaveBeenCalledTimes(1);
              expect(container.textContent).toBe("upload-limit-reached");
            },
          "keeps the generic message for other upload failures": async () => {
            contextScenario = { progress_summary: {}, uploads: [] };
            uploadSourceMutation.mockReturnValueOnce({
              unwrap: async () => {
                throw {
                  status: 409,
                  data: { detail: { code: "other_conflict" } },
                };
              },
            });
            await act(async () => root.render(<UploadHarness file={pdf()} />));
            await act(async () => container.querySelector("button")!.click());
            expect(container.textContent).toBe("upload-source-error");
          },
          "does not send an 11th file once the note has 10 uploads":
            async () => {
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: Array.from({ length: 10 }, (_, index) =>
                  source(index ? "ready" : "failed", `file-${index}`),
                ),
              };
              await act(async () =>
                root.render(<UploadHarness file={pdf()} />),
              );
              await act(async () => container.querySelector("button")!.click());
              expect(uploadSourceMutation).not.toHaveBeenCalled();
              expect(container.textContent).toBe("upload-limit-reached");
            },
        },
        { reset: resetCase },
      ),
    60_000,
  );

  it(
    "tracks a new upload until the run lists it",
    () =>
      cases(
        {
          "stops tracking ?uploadId once the run lists it and drops it from the URL":
            async () => {
              window.history.replaceState(
                null,
                "",
                "/en/cities/city-1/concept-notes/run-1?uploadId=A&chapterId=ch-1",
              );
              contextScenario = {
                progress_summary: readyEvidence,
                uploads: [source("ready", "B"), source("failed", "A")],
              };
              await act(async () =>
                root.render(<TrackingHarness initialUploadId="A" />),
              );

              // The newest upload drives status; the stale failed first file does not.
              expect(getUploadQuery).toHaveBeenLastCalledWith(
                { runId: "run-1", uploadId: "B" },
                expect.anything(),
              );
              const view = container.querySelector("p")!;
              expect(view.dataset.state).toBe("ready");
              expect(view.textContent).toBe("B.pdf,A.pdf");
              expect(window.location.pathname).toBe(
                "/en/cities/city-1/concept-notes/run-1",
              );
              expect(window.location.search).toBe("?chapterId=ch-1");
            },
          "tracks a new note's first upload until the run lists it":
            async () => {
              window.history.replaceState(
                null,
                "",
                "/en/cities/city-1/concept-notes/run-1?uploadId=A",
              );
              contextScenario = { progress_summary: {}, uploads: [] };
              await act(async () =>
                root.render(<TrackingHarness initialUploadId="A" />),
              );

              expect(getUploadQuery).toHaveBeenLastCalledWith(
                { runId: "run-1", uploadId: "A" },
                expect.anything(),
              );
              expect(container.querySelector("p")!.dataset.state).toBe(
                "processing",
              );
              expect(window.location.search).toBe("?uploadId=A");
            },
          "merges the tracked upload into the list and leads with a file the run has not listed":
            async () => {
              const runUploads = [source("processing", "A")];
              expect(
                listConceptNoteUploads(runUploads, {
                  uploadId: "A",
                  status: "ready",
                  pageCount: 4,
                  canRetry: false,
                }),
              ).toEqual([
                expect.objectContaining({
                  uploadId: "A",
                  filename: "A.pdf",
                  status: "ready",
                  pageCount: 4,
                }),
              ]);
              expect(
                listConceptNoteUploads(runUploads, {
                  uploadId: "new",
                  status: "queued",
                  filename: "new.pdf",
                }).map((upload) => upload.uploadId),
              ).toEqual(["new", "A"]);
            },
        },
        { reset: resetCase },
      ),
    45_000,
  );
});
