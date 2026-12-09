import { useState, useRef, useEffect } from "react";
import { useCreateChatThreadMutation } from "@/services/api";
import { UseErrorToast } from "@/hooks/Toasts";
import { useSSEStream, type ToolResultPayload } from "@/hooks/useSSEStream";
import { ChatService } from "@/services/chatService";
import {
  Message,
  createInitialMessage,
  removeLastEmptyAssistantMessage,
} from "@/utils/chatUtils";
import {
  readConceptNoteChoices,
  readConceptNoteToolVisual,
} from "@/components/ConceptNoteWorkspace/chat-utils";
import {
  readScreenPreview,
  readScreenPreviews,
  sameScreenPreview,
  type ScreenPreview,
} from "@/util/clima-screens";
import type { VisibleLink } from "@/components/ChatBot/screen-context";
import {
  readChatHistory,
  readSessionItem,
  savePreviewLink,
  threadStorageKey,
  writeSessionItem,
} from "@/components/ChatBot/chat-session";
import { TFunction } from "i18next";
import { trackEvent } from "@/lib/analytics";

/** Request context captured when a turn is sent. */
export interface ChatTurnContext {
  context: Record<string, unknown>;
  links: VisibleLink[];
}

interface UseChatProps {
  userId?: string;
  inventoryId?: string;
  t: TFunction;
  /** Captures the current screen for each turn; called at send time. */
  getTurnContext?: () => ChatTurnContext;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function addPreviews(message: Message, previews: ScreenPreview[]): Message {
  const current = message.screenPreviews ?? [];
  const added = previews.filter(
    (preview) => !current.some((item) => sameScreenPreview(item, preview)),
  );
  return added.length
    ? { ...message, screenPreviews: [...current, ...added] }
    : message;
}

/** Applies one tool result to the assistant message of the running turn. */
export function applyToolResult(
  message: Message,
  result: ToolResultPayload,
): Message {
  let next = message;
  const choices = readConceptNoteChoices(result);
  if (choices) next = { ...next, ...choices };
  const visual = readConceptNoteToolVisual(result);
  if (
    visual &&
    !next.visuals?.some(
      (item) => item.html === visual.html && item.title === visual.title,
    )
  ) {
    next = { ...next, visuals: [...(next.visuals ?? []), visual] };
  }
  const preview = readScreenPreview(result);
  if (preview) next = addPreviews(next, [preview]);
  return next;
}

/**
 * Clima chat hook — Climate Advisor only (no OpenAI Assistants fallback).
 * Shares the Concept Note chat's choices and visuals and adds screen previews.
 */
export function useChat({
  userId,
  inventoryId,
  t,
  getTurnContext,
}: UseChatProps) {
  const threadIdRef = useRef("");
  const mounted = useRef(false);
  const turnLinks = useRef<VisibleLink[]>([]);
  // ChatBot is keyed by authenticated user, so each mount gets that user's tab pointer.
  const [savedThread] = useState(() =>
    userId ? readSessionItem(threadStorageKey(userId)) : null,
  );
  const [historyStatus, setHistoryStatus] = useState<
    "loading" | "ready" | "error"
  >(savedThread ? "loading" : "ready");
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const assistantIdRef = useRef<string | null>(null);
  const [userInput, setUserInput] = useState("");
  const [messages, setMessages] = useState<Message[]>(() => [
    { id: "initial", ...createInitialMessage(t) },
  ]);
  const [inputDisabled, setInputDisabled] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [assistantStartedResponding, setAssistantStartedResponding] =
    useState(false);

  const [createChatThread] = useCreateChatThreadMutation();

  const handleError = (_error: unknown, errorMessage: string) => {
    const { showErrorToast } = UseErrorToast({
      title: t("an-error-occurred"),
      description: errorMessage,
    });
    showErrorToast();
  };

  const chatService = new ChatService({
    inventoryId,
    onError: handleError,
  });

  const updateAssistant = (update: (message: Message) => Message) => {
    const assistantId = assistantIdRef.current;
    if (!assistantId) return;
    setMessages((prev) =>
      prev.map((message) =>
        message.id === assistantId ? update(message) : message,
      ),
    );
  };

  const finishTurn = () => {
    assistantIdRef.current = null;
    setInputDisabled(false);
    setIsGenerating(false);
    setAssistantStartedResponding(false);
  };

  // An assistant turn with only a visual or a preview still counts as an answer.
  const dropEmptyAssistant = () => {
    const assistantId = assistantIdRef.current;
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (
        last?.id === assistantId &&
        (last.visuals?.length || last.screenPreviews?.length)
      ) {
        return prev;
      }
      return removeLastEmptyAssistantMessage(prev);
    });
  };

  const saveLink = (preview: ScreenPreview) => {
    if (userId && threadIdRef.current) {
      savePreviewLink(userId, threadIdRef.current, preview, turnLinks.current);
    }
  };

  const { startStream, stopStream } = useSSEStream({
    onMessage: (content: string) => {
      setAssistantStartedResponding(true);
      updateAssistant((message) => ({
        ...message,
        text: message.text + content,
      }));
    },
    onToolResult: (result) => {
      const preview = readScreenPreview(result);
      if (preview) saveLink(preview);
      updateAssistant((message) => applyToolResult(message, result));
    },
    onDone: (data) => {
      const previews = readScreenPreviews(data.screen_previews);
      if (previews.length) {
        previews.forEach(saveLink);
        updateAssistant((message) => addPreviews(message, previews));
      }
    },
    onComplete: finishTurn,
    onError: (error: string) => {
      dropEmptyAssistant();
      handleError(
        new Error(error),
        "Failed to send message. Please try again.",
      );
      finishTurn();
    },
    onWarning: (warning: string) => {
      console.warn("Chat warning:", warning);
    },
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopStream();
    };
  }, [stopStream]);

  const initializeThread = async () => {
    if (!threadIdRef.current) {
      const threadId = await chatService.initializeThread(async (data) => {
        const result = await createChatThread(data).unwrap();
        return { threadId: result.threadId };
      }, t);
      if (!mounted.current) return;
      threadIdRef.current = threadId;
      if (userId) writeSessionItem(threadStorageKey(userId), threadId);
    }
  };

  const sendMessage = async (text: string, turn?: ChatTurnContext) => {
    setAssistantStartedResponding(false);

    try {
      await initializeThread();
      if (!mounted.current) return;

      trackEvent("chat_message_sent", {
        inventory_id: inventoryId,
      });

      await startStream(`/api/v1/chat/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: threadIdRef.current,
          content: text,
          inventory_id: inventoryId,
          ...(turn ? { context: turn.context } : {}),
        }),
      });
    } catch (error: unknown) {
      // onError already settled stream failures; this covers thread creation.
      if (!assistantIdRef.current) return;
      if (!(error instanceof Error) || error.name !== "AbortError") {
        dropEmptyAssistant();
        handleError(error, "Failed to send message. Please try again.");
      }
      finishTurn();
    }
  };

  const startTurn = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || assistantIdRef.current || historyStatus !== "ready")
      return false;
    // Capture before the reply renders, so the context is the user's screen.
    const turn = getTurnContext?.();
    turnLinks.current = turn?.links ?? [];
    const assistantId = newId();
    assistantIdRef.current = assistantId;
    setMessages((prev) => [
      ...prev,
      { id: newId(), role: "user", text },
      {
        id: assistantId,
        role: "assistant",
        text: "",
        ...(turn?.links.length ? { visibleLinks: turn.links } : {}),
      },
    ]);
    setInputDisabled(true);
    setIsGenerating(true);
    void sendMessage(text, turn);
    return true;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (startTurn(userInput)) setUserInput("");
  };

  const handleSuggestionClick = (message: string) => {
    startTurn(message);
  };

  /** Sends a suggested or custom answer from a choices block. */
  const replyToChoice = async (answer: string) => {
    startTurn(answer);
  };

  const stopGeneration = () => {
    stopStream();
    finishTurn();
  };

  useEffect(() => {
    if (!savedThread || !userId) return;
    const controller = new AbortController();
    const restore = async () => {
      try {
        const response = await fetch(
          `/api/v1/chat/threads/${encodeURIComponent(savedThread)}/messages`,
          {
            signal: controller.signal,
            cache: "no-store",
          },
        );
        if (controller.signal.aborted) return;
        if ([403, 404, 422].includes(response.status)) {
          writeSessionItem(threadStorageKey(userId), null);
        } else {
          if (!response.ok) throw new Error("Chat history unavailable");
          const history = await response.json();
          if (controller.signal.aborted) return;
          if (
            history?.thread_id !== savedThread ||
            !Array.isArray(history.messages)
          ) {
            throw new Error("Invalid chat history");
          }
          const restored = readChatHistory(history, userId, savedThread);
          threadIdRef.current = savedThread;
          setMessages((initial) => [...initial.slice(0, 1), ...restored]);
        }
        setHistoryStatus("ready");
      } catch {
        if (!controller.signal.aborted) setHistoryStatus("error");
      }
    };
    void restore();
    return () => controller.abort();
  }, [userId, savedThread, historyAttempt]);

  return {
    historyStatus,
    retryHistory: () => {
      setHistoryStatus("loading");
      setHistoryAttempt((n) => n + 1);
    },
    userInput,
    setUserInput,
    messages,
    inputDisabled,
    isGenerating,
    assistantStartedResponding,
    handleSubmit,
    handleSuggestionClick,
    replyToChoice,
    stopGeneration,
  };
}
