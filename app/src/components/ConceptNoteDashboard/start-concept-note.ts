"use client";

import { useCallback } from "react";
import { api } from "@/services/api";

export function defaultConceptNoteName(locale: string, label: string): string {
  const date = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());
  return `${label} · ${date}`;
}

/** Creates an empty concept note with its chat thread and returns the run id. */
export function useStartBlankConceptNote() {
  const [createChatThread] = api.useCreateChatThreadMutation();
  const [startRun] = api.useStartConceptNoteRunMutation();
  return useCallback(
    async ({
      cityId,
      name,
      projectId,
    }: {
      cityId: string;
      name: string;
      projectId?: string | null;
    }) => {
      const thread = await createChatThread({ title: name }).unwrap();
      const run = await startRun({
        cityId,
        initialUploads: [],
        idempotencyKey: crypto.randomUUID(),
        name,
        projectId: projectId ?? null,
        threadId: thread.threadId,
      }).unwrap();
      return run.run_id;
    },
    [createChatThread, startRun],
  );
}
