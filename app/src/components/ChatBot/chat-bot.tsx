"use client";

import React, { useCallback } from "react";
import { Box, Button, Text } from "@chakra-ui/react";
import { TFunction } from "i18next";
import { usePathname } from "next/navigation";
import { useChat, type ChatTurnContext } from "@/hooks/useChat";
import { routeScreen } from "@/util/clima-screens";
import { api } from "@/services/api";
import { createSuggestions } from "@/utils/chatUtils";
import { ChatMessageList } from "./ChatMessageList";
import { ChatSuggestions } from "./ChatSuggestions";
import { ChatInput } from "./ChatInput";
import {
  accessibleCities,
  buildScreenContext,
  captureVisibleScreen,
} from "./screen-context";

export interface ChatBotProps {
  userId: string;
  userName?: string;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  t: TFunction;
  lng: string;
  inventoryId?: string;
  contextSuggestions?: { preview: string; message: string }[] | null;
  /** Called after a preview opens another screen. */
  onNavigate?: (href: string) => void;
}

/** Builds the per-turn context from the screen the user is looking at. */
export function useScreenTurnContext(lng: string): () => ChatTurnContext {
  const pathname = usePathname();
  const { data: citiesAndYears } = api.useGetCitiesAndYearsQuery();
  const currentCityId = routeScreen(pathname).cityId;
  const listedCity = citiesAndYears?.some(
    ({ city }) => city.cityId === currentCityId,
  );
  const { currentData: inheritedCity } = api.useGetCityYearsQuery(
    currentCityId ?? "",
    {
      skip: !currentCityId || !citiesAndYears || listedCity,
    },
  );

  return useCallback(() => {
    const captured = captureVisibleScreen();
    return {
      context: {
        ui_locale: lng,
        screen_context: buildScreenContext({
          // Path only: query strings can carry tokens.
          pathname,
          inventoryResultsTab:
            new URLSearchParams(window.location.search).get("tab") ===
            "results",
          captured,
          cities: accessibleCities(
            inheritedCity && !listedCity
              ? [...(citiesAndYears ?? []), inheritedCity]
              : citiesAndYears,
          ),
        }),
      },
      links: captured.links,
    };
  }, [citiesAndYears, inheritedCity, listedCity, lng, pathname]);
}

export default function ChatBot({
  userId,
  inputRef,
  t,
  lng,
  inventoryId,
  contextSuggestions,
  onNavigate,
}: ChatBotProps) {
  const getTurnContext = useScreenTurnContext(lng);
  const {
    historyStatus,
    retryHistory,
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
  } = useChat({ userId, inventoryId, t, getTurnContext });

  const suggestions = contextSuggestions ?? createSuggestions(t);
  const hasConversation = messages.some((message) => message.role === "user");

  return (
    <Box display="flex" flexDirection="column" w="full" flex="1" minH={0}>
      {historyStatus === "error" && (
        <Box p={4} role="alert">
          <Text>{t("chat-history-error")}</Text>
          <Button size="sm" onClick={retryHistory}>
            {t("chat-history-retry")}
          </Button>
        </Box>
      )}
      {historyStatus === "loading" && (
        <Text p={4} role="status">
          {t("chat-history-loading")}
        </Text>
      )}
      <ChatMessageList
        messages={messages}
        isGenerating={isGenerating}
        assistantStartedResponding={assistantStartedResponding}
        lng={lng}
        t={t}
        onReply={replyToChoice}
        onNavigate={onNavigate}
      />

      <Box
        px={{ base: 4, md: 6 }}
        pt={3}
        pb={{ base: 4, md: 5 }}
        borderTop="1px solid"
        borderColor="border.neutral"
        bg="base.light"
      >
        {historyStatus === "ready" && !hasConversation && (
          <ChatSuggestions
            suggestions={suggestions}
            onSuggestionClick={handleSuggestionClick}
            disabled={inputDisabled}
          />
        )}

        <ChatInput
          value={userInput}
          onChange={setUserInput}
          onSubmit={handleSubmit}
          onStop={stopGeneration}
          disabled={inputDisabled || historyStatus !== "ready"}
          isGenerating={isGenerating}
          placeholder={t("ask-assistant")}
          sendLabel={t("send-message")}
          stopLabel={t("stop-generation")}
          inputRef={inputRef}
        />
      </Box>
    </Box>
  );
}
