import React, { useCallback, useEffect, useRef } from "react";
import { Box, HStack, Icon, IconButton, VStack } from "@chakra-ui/react";
import type { TFunction } from "i18next";
import { BsStars } from "react-icons/bs";
import { MdCheckCircle, MdContentCopy } from "react-icons/md";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { createChatMarkdownComponents } from "@/components/shared/chat-markdown-components";
import { ChatChoices } from "@/components/ConceptNoteWorkspace/chat-choices";
import { ChatVisualFrame } from "@/components/ConceptNoteWorkspace/chat-visual-frame";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { Message } from "@/utils/chatUtils";
import { PulsingAIIcon } from "./PulsingAIIcon";
import { ScreenPreviewCard } from "./screen-preview-card";

const markdownComponents = createChatMarkdownComponents({
  paragraph: {
    fontSize: "15px",
    lineHeight: "24px",
    color: "inherit",
  },
  h1: {
    fontSize: "xl",
    lineHeight: "1.4",
    color: "inherit",
  },
  h2: {
    fontSize: "lg",
    lineHeight: "1.4",
    color: "inherit",
  },
  h3: {
    fontSize: "md",
    lineHeight: "1.4",
    color: "inherit",
  },
  list: {
    lineHeight: "24px",
    color: "inherit",
  },
  inlineColor: "inherit",
  code: {
    bg: "blackAlpha.100",
    fontSize: "sm",
    color: "inherit",
  },
  pre: {
    bg: "blackAlpha.100",
    borderRadius: "md",
    fontSize: "sm",
  },
  table: {
    fontSize: "sm",
    headBg: "blackAlpha.100",
    color: "inherit",
  },
  borderColor: "border.overlay",
});

interface ChatMessageListProps {
  messages: Message[];
  isGenerating?: boolean;
  assistantStartedResponding?: boolean;
  lng: string;
  t: TFunction;
  onReply?: (answer: string) => Promise<void>;
  onNavigate?: (href: string) => void;
}

function AssistantAvatar() {
  return (
    <Box
      w={8}
      h={8}
      p="7px"
      borderRadius="full"
      bg="interactive.tertiary"
      flexShrink={0}
    >
      <Icon as={BsStars} boxSize="18px" color="base.light" display="block" />
    </Box>
  );
}

export function ChatMessageList({
  messages,
  isGenerating,
  assistantStartedResponding,
  lng,
  t,
  onReply,
  onNavigate,
}: ChatMessageListProps) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const showPulsingIcon = isGenerating && !assistantStartedResponding;

  const scrollToBottom = useCallback(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop =
        scrollContainerRef.current.scrollHeight;
    }
  }, []);

  // Auto-scroll to bottom when messages change
  useEffect(scrollToBottom, [messages, isGenerating, scrollToBottom]);

  return (
    <Box
      ref={scrollContainerRef}
      overflowY="auto"
      flex="1"
      minH={0}
      px={{ base: 4, md: 6 }}
      py={4}
      css={{
        scrollBehavior: "smooth",
      }}
      data-testid="clima-chat-messages"
    >
      {messages.map((m, i) => {
        const isUser = m.role === "user";
        const isLast = i === messages.length - 1;
        const hasWidgets = Boolean(
          m.visuals?.length || m.choices?.length || m.screenPreviews?.length,
        );
        const isEmptyAssistantMessage = !isUser && !m.text.trim();
        const shouldShowPulsing =
          isEmptyAssistantMessage && !hasWidgets && showPulsingIcon && isLast;

        if (isUser) {
          return (
            <HStack key={m.id ?? i} justify="flex-end" mb={4}>
              <Box
                maxW="85%"
                borderRadius="2xl"
                borderTopRightRadius="sm"
                px={4}
                py={3}
                bg="interactive.tertiary"
                color="base.light"
                whiteSpace="pre-wrap"
                fontSize="15px"
                lineHeight="24px"
                overflowWrap="anywhere"
              >
                {m.text}
              </Box>
            </HStack>
          );
        }

        return (
          <HStack key={m.id ?? i} align="flex-start" gap={3} mb={5}>
            {shouldShowPulsing ? (
              <PulsingAIIcon size={8} />
            ) : (
              <AssistantAvatar />
            )}
            {!shouldShowPulsing && (
              <VStack align="stretch" gap={3} flex={1} minW={0}>
                {m.text.trim() && (
                  <Box
                    borderRadius="2xl"
                    borderTopLeftRadius="sm"
                    px={4}
                    py={3}
                    bg="base.light"
                    minW={0}
                    color="content.secondary"
                    fontSize="15px"
                    lineHeight="24px"
                    borderWidth="1px"
                    borderColor="border.overlay"
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={markdownComponents}
                    >
                      {m.text}
                    </ReactMarkdown>
                    {m.choices && onReply && (
                      <ChatChoices
                        choices={m.choices}
                        allowMultiple={m.allowMultiple}
                        disabled={Boolean(isGenerating)}
                        answered={!isLast}
                        answer={
                          messages[i + 1]?.role === "user"
                            ? messages[i + 1].text
                            : undefined
                        }
                        lng={lng}
                        onReply={onReply}
                      />
                    )}
                    {isLast && messages.length > 1 && !isGenerating && (
                      <HStack mt={2} justify="flex-end">
                        <IconButton
                          onClick={() => copyToClipboard(m.text)}
                          variant="ghost"
                          size="sm"
                          aria-label={t("copy-text")}
                          color={
                            isCopied
                              ? "sentiment.positiveDefault"
                              : "content.tertiary"
                          }
                        >
                          <Icon
                            as={isCopied ? MdCheckCircle : MdContentCopy}
                            boxSize={4}
                          />
                        </IconButton>
                      </HStack>
                    )}
                  </Box>
                )}
                {m.visuals?.map((visual, index) => (
                  <ChatVisualFrame
                    key={`${visual.title}-${index}`}
                    html={visual.html}
                    title={visual.title}
                    lng={lng}
                    onHeightChange={isLast ? scrollToBottom : undefined}
                  />
                ))}
                {m.screenPreviews?.map((preview) => (
                  <ScreenPreviewCard
                    key={`${preview.screen}-${preview.cityId}-${preview.inventoryId}-${preview.title}`}
                    preview={preview}
                    links={m.visibleLinks ?? []}
                    lng={lng}
                    t={t}
                    onNavigate={onNavigate}
                  />
                ))}
              </VStack>
            )}
          </HStack>
        );
      })}
    </Box>
  );
}
