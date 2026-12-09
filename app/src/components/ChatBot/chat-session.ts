import { readConceptNoteThreadMessages } from "@/components/ConceptNoteWorkspace/chat-utils";
import type { Message } from "@/utils/chatUtils";
import { readScreenPreviews, type ScreenPreview } from "@/util/clima-screens";
import type { VisibleLink } from "./screen-context";

export function threadStorageKey(userId: string) {
  return `clima-chat:${userId}:thread`;
}

export function readSessionItem(key: string) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSessionItem(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // When browser storage is unavailable, the mounted chat still works.
  }
}

function linkStorageKey(userId: string, threadId: string, linkId: string) {
  return `clima-chat:${userId}:${threadId}:link:${linkId}`;
}

/** Keep only URLs actually used by a preview, scoped to the issuing tab and user. */
export function savePreviewLink(
  userId: string,
  threadId: string,
  preview: ScreenPreview,
  links: VisibleLink[],
) {
  if (preview.screen !== "visible_link" || !preview.linkId) return;
  const link = links.find((item) => item.id === preview.linkId);
  if (link)
    writeSessionItem(
      linkStorageKey(userId, threadId, preview.linkId),
      link.href,
    );
}

export function readChatHistory(
  payload: { messages: Record<string, unknown>[] },
  userId: string,
  threadId: string,
): Message[] {
  const previewsById = new Map(
    payload.messages
      .filter((row) => row?.role === "assistant")
      .map((row) => [row.message_id, readScreenPreviews(row.screen_previews)]),
  );
  return readConceptNoteThreadMessages(payload).map((message) => {
    const screenPreviews = previewsById.get(message.id) ?? [];
    const visibleLinks: VisibleLink[] = [];
    for (const preview of screenPreviews) {
      if (preview.screen !== "visible_link" || !preview.linkId) continue;
      const href = readSessionItem(
        linkStorageKey(userId, threadId, preview.linkId),
      );
      if (!href || !href.startsWith("/")) continue;
      try {
        const url = new URL(href, window.location.origin);
        if (url.origin === window.location.origin) {
          visibleLinks.push({ id: preview.linkId, href, label: preview.title });
        }
      } catch {
        // An invalid or expired tab-local target remains unavailable.
      }
    }
    return { ...message, screenPreviews, visibleLinks };
  });
}
