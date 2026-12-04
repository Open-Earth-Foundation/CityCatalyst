import {
  getConceptNoteContextState,
  getConceptNoteUploadRowPresentation,
} from "@/components/ConceptNoteWorkspace/context-status";
import { describe, expect, it } from "@jest/globals";

import {
  readConceptNoteChoices,
  readConceptNoteThreadMessages,
} from "@/components/ConceptNoteWorkspace/chat-utils";
import { getConceptNoteBundleProgress } from "@/components/ConceptNoteDashboard/utils";
import type { ConceptNoteUploadStatus } from "@/util/types";
import { cases } from "./helpers/cases";

describe("chat context readiness", () => {
  const readyBundle = getConceptNoteBundleProgress({
    context_bundle: {
      status: "ready",
      document_grounding: "uploaded_evidence",
      source_counts: { ready: 1 },
    },
  });
  const base = {
    bundle: readyBundle,
    activeUpload: null,
    isUploading: false,
    isRetrying: false,
  };

  it("derives the context state from uploads and the bundle", () =>
    cases([
      ...(["queued", "processing"] as ConceptNoteUploadStatus[]).map(
        (status) =>
          [
            `blocks ${status} uploads even when old evidence is ready`,
            () => {
              expect(
                getConceptNoteContextState({
                  ...base,
                  activeUpload: { uploadId: "new", status },
                }),
              ).toBe("processing");
            },
          ] as const,
      ),
      [
        "waits for the wizard upload to appear in the run",
        () => {
          expect(
            getConceptNoteContextState({ ...base, initialUploadId: "new" }),
          ).toBe("processing");
        },
      ],
      [
        "waits for context assembly after OCR, then unlocks",
        () => {
          const activeUpload = { uploadId: "new", status: "ready" as const };
          expect(
            getConceptNoteContextState({
              ...base,
              activeUpload,
              bundle: { ...readyBundle, status: "building" },
            }),
          ).toBe("processing");
          expect(
            getConceptNoteContextState({
              ...base,
              activeUpload,
              bundle: { ...readyBundle, readySources: 0 },
            }),
          ).toBe("processing");
          expect(getConceptNoteContextState({ ...base, activeUpload })).toBe(
            "ready",
          );
        },
      ],
      [
        "reports failure and stays blocked until retry completes",
        () => {
          const activeUpload = { uploadId: "new", status: "failed" as const };
          expect(getConceptNoteContextState({ ...base, activeUpload })).toBe(
            "failed",
          );
          expect(
            getConceptNoteContextState({
              ...base,
              activeUpload,
              isRetrying: true,
            }),
          ).toBe("processing");
        },
      ],
      [
        "blocks an upload in flight and context failure",
        () => {
          expect(
            getConceptNoteContextState({ ...base, isUploading: true }),
          ).toBe("uploading");
          expect(
            getConceptNoteContextState({
              ...base,
              bundle: { ...readyBundle, status: "failed" },
            }),
          ).toBe("failed");
        },
      ],
      [
        "allows a city-only run after its context is ready",
        () => {
          const bundle = {
            ...readyBundle,
            documentGrounding: "none" as const,
            readySources: 0,
          };
          expect(getConceptNoteContextState({ ...base, bundle })).toBe("none");
          expect(
            getConceptNoteContextState({
              ...base,
              bundle: { ...bundle, status: "building" },
            }),
          ).toBe("preparing");
        },
      ],
      [
        "checks every persisted upload, not only the selected file",
        () => {
          const uploads = ["ready", "processing"].map((status, index) => ({
            upload_id: String(index),
            run_id: "run",
            status: status as ConceptNoteUploadStatus,
            filename: "test.pdf",
            source_format: "pdf" as const,
            received_at: "2026-09-09T00:00:00Z",
          }));
          expect(
            getConceptNoteContextState({
              ...base,
              uploads,
              activeUpload: { uploadId: "0", status: "ready" },
            }),
          ).toBe("processing");
          uploads[1].status = "ready";
          expect(getConceptNoteContextState({ ...base, uploads })).toBe(
            "processing",
          );
          expect(
            getConceptNoteContextState({
              ...base,
              uploads,
              bundle: { ...readyBundle, readySources: 2 },
            }),
          ).toBe("ready");
        },
      ],
    ]));
});

describe("Concept Note chat helpers", () => {
  it("reads stored thread messages and their visuals", () =>
    cases({
      "keeps supported messages and drops malformed entries": () => {
        expect(
          readConceptNoteThreadMessages({
            messages: [
              { message_id: "message-1", role: "user", text: "Start thin" },
              {
                message_id: "message-2",
                role: "assistant",
                text: "We can start with the available context.",
              },
              null,
              { role: "system", text: "internal" },
              { role: "user", text: 12 },
            ],
          }),
        ).toEqual([
          { id: "message-1", role: "user", text: "Start thin" },
          {
            id: "message-2",
            role: "assistant",
            text: "We can start with the available context.",
          },
        ]);
        expect(readConceptNoteThreadMessages({})).toEqual([]);
      },
      "keeps valid stored visuals, including on a visual-only reply": () => {
        const chart = { title: "Emissions", html: "<svg></svg>" };
        expect(
          readConceptNoteThreadMessages({
            messages: [
              {
                message_id: "message-1",
                role: "assistant",
                text: "",
                visuals: [
                  chart,
                  { title: "No html", html: "" },
                  { title: 3, html: "<p></p>" },
                  "<script></script>",
                  null,
                ],
              },
              {
                message_id: "message-2",
                role: "assistant",
                text: "Plain",
                visuals: "not-a-list",
              },
            ],
          }),
        ).toEqual([
          { id: "message-1", role: "assistant", text: "", visuals: [chart] },
          { id: "message-2", role: "assistant", text: "Plain" },
        ]);
      },
    }));
});

describe("uploaded file rows", () => {
  const readyBundle = getConceptNoteBundleProgress({
    context_bundle: {
      status: "ready",
      document_grounding: "uploaded_evidence",
      source_counts: { ready: 2 },
    },
  });

  it("presents each upload row status", () =>
    cases({
      "marks a converted file ready only once the bundle holds every converted file":
        () => {
          expect(
            getConceptNoteUploadRowPresentation("ready", readyBundle, 2),
          ).toEqual({ labelKey: "status-ready", tone: "positive" });
          expect(
            getConceptNoteUploadRowPresentation("ready", readyBundle, 3),
          ).toEqual({ labelKey: "status-processing", tone: "neutral" });
          expect(
            getConceptNoteUploadRowPresentation(
              "ready",
              { ...readyBundle, status: "failed" },
              2,
            ),
          ).toEqual({ labelKey: "status-failed", tone: "warning" });
        },
      "uses the raw upload status for files that are not converted": () => {
        expect(
          getConceptNoteUploadRowPresentation("processing", readyBundle, 2),
        ).toEqual({ labelKey: "status-converting", tone: "neutral" });
        expect(
          getConceptNoteUploadRowPresentation("failed", readyBundle, 2),
        ).toEqual({ labelKey: "status-failed", tone: "warning" });
      },
    }));
});

it("reads live and saved reply choices", () =>
  cases([
    [
      "restores valid choices but ignores malformed and user-supplied choices",
      () => {
        const messages = readConceptNoteThreadMessages({
          messages: [
            {
              message_id: "1",
              role: "assistant",
              text: "Which?",
              choices: ["Budget", "Scope"],
            },
            {
              message_id: "2",
              role: "assistant",
              text: "Broken",
              choices: ["Budget", " budget "],
            },
            {
              message_id: "3",
              role: "user",
              text: "Budget",
              choices: ["A", "B"],
            },
          ],
        });
        expect(messages[0].choices).toEqual(["Budget", "Scope"]);
        expect(messages[1].choices).toBeUndefined();
        expect(messages[2].choices).toBeUndefined();
      },
    ],
    ...[8, 12].map(
      (count) =>
        [
          `preserves all ${count} individually selectable alternatives in live and saved replies`,
          () => {
            const options = Array.from(
              { length: count },
              (_, index) => `Title ${index + 1}`,
            );
            expect(
              readConceptNoteChoices({
                name: "concept_note_ask_question",
                options,
              }),
            ).toEqual(options);
            const [restored] = readConceptNoteThreadMessages({
              messages: [
                {
                  message_id: "titles",
                  role: "assistant",
                  text: "Which title?",
                  choices: options,
                },
              ],
            });
            expect(restored.choices).toEqual(options);
          },
        ] as const,
    ),
    [
      "rejects more than twelve choices instead of silently truncating them",
      () => {
        const options = Array.from(
          { length: 13 },
          (_, index) => `Title ${index + 1}`,
        );
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options,
          }),
        ).toBeUndefined();
      },
    ],
    [
      "trims option labels so they match the trimmed answer that is sent",
      () => {
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options: ["  Use quarters ", "Use months\n"],
          }),
        ).toEqual(["Use quarters", "Use months"]);
      },
    ],
    [
      "accepts a single edit option in live and saved replies only",
      () => {
        const options = ["Update timeline to quarters"];
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options,
            on_answer: "propose_edit",
          }),
        ).toEqual(options);
        // A reply card still needs two answers, with or without the explicit action.
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options,
          }),
        ).toBeUndefined();
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options,
            on_answer: "reply",
          }),
        ).toBeUndefined();
        const [restored] = readConceptNoteThreadMessages({
          messages: [
            {
              message_id: "confirm",
              role: "assistant",
              text: "Prepare this change?",
              choices: options,
              choice_action: "propose_edit",
            },
          ],
        });
        expect(restored.questionMessageId).toBe("confirm");
        expect(restored.choices).toEqual(options);
        expect(restored.choiceAction).toBe("propose_edit");
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options: [],
            on_answer: "propose_edit",
          }),
        ).toBeUndefined();
        expect(
          readConceptNoteChoices({
            name: "concept_note_ask_question",
            options: Array.from(
              { length: 13 },
              (_, index) => `Change ${index + 1}`,
            ),
            on_answer: "propose_edit",
          }),
        ).toBeUndefined();
      },
    ],
  ]));
