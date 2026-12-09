"use client";

import { Box, HStack, Icon, IconButton, Text } from "@chakra-ui/react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BsStars } from "react-icons/bs";
import { LuMaximize2, LuMinimize2, LuX } from "react-icons/lu";
import ChatBot, { type ChatBotProps } from "./chat-bot";
import ClimaAIAssistantDisclaimerDialog from "./clima-ai-assistant-disclaimer-dialog";
import { useTranslation } from "@/i18n/client";
import { AskAiIcon } from "../icons";

import { Button } from "@/components/ui/button";
import { api } from "@/services/api";
import { useAIButtonPosition } from "@/hooks/useAIButtonPosition";
import { hasOwnAssistant, routeScreen } from "@/util/clima-screens";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { CHAT_SURFACE_ATTRIBUTE } from "./screen-context";

const chatSurface = { [CHAT_SURFACE_ATTRIBUTE]: "" };

/** Width of the docked panel: part of the screen, so the page stays usable. */
const PANEL_WIDTH = {
  base: "100vw",
  md: "44vw",
  lg: "clamp(560px, 42vw, 760px)",
};
const WIDE_PANEL_WIDTH = {
  base: "100vw",
  md: "44vw",
  lg: "clamp(760px, 64vw, 1120px)",
};

export default function ChatPopover({
  lng,
  inventoryId,
}: {
  userName?: string;
  lng?: string;
  inventoryId?: string; // optional value to override the default inventory ID
}) {
  const language = lng ?? "en";
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const shouldFocusLauncher = useRef(false);
  const mountLauncher = useCallback((button: HTMLButtonElement | null) => {
    if (button && shouldFocusLauncher.current) {
      shouldFocusLauncher.current = false;
      button.focus({ preventScroll: true });
    }
  }, []);
  const { data: session } = useSession();
  const { t } = useTranslation(language, "chat");

  // Disclaimer dialog state
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [hasAcceptedDisclaimer, setHasAcceptedDisclaimer] = useState(false);

  // Context-specific suggestions injected by external components via custom event
  const [contextSuggestions, setContextSuggestions] =
    useState<ChatBotProps["contextSuggestions"]>(null);

  // get user info
  const { data: userInfo } = api.useGetUserInfoQuery();

  // The inventory on screen wins over the user's default, so "my inventory"
  // means the one being viewed. A city screen without an inventory sends none
  // rather than the default, which may belong to another city. Leave it
  // undefined when the user has no inventory yet (e.g. during onboarding) so
  // Clima opens an inventory-less thread instead of sending an invalid "".
  const route = routeScreen(usePathname() ?? "");
  const effectiveInventoryId =
    inventoryId ??
    route.inventoryId ??
    (route.cityId ? undefined : (userInfo?.defaultInventoryId ?? undefined));

  // Check if user has accepted disclaimer on mount
  useEffect(() => {
    const disclaimerAccepted = localStorage.getItem(
      "clima-ai-disclaimer-accepted",
    );
    setHasAcceptedDisclaimer(disclaimerAccepted === "true");
  }, []);

  const openChat = useCallback(() => {
    if (!hasAcceptedDisclaimer) {
      setShowDisclaimer(true);
    } else {
      setOpen(true);
    }
  }, [hasAcceptedDisclaimer]);

  const closeChat = useCallback(() => {
    shouldFocusLauncher.current = true;
    setOpen(false);
  }, []);

  const handleDisclaimerAccept = () => {
    localStorage.setItem("clima-ai-disclaimer-accepted", "true");
    setHasAcceptedDisclaimer(true);
    setShowDisclaimer(false);
    setOpen(true);
  };

  // Allow external components to open the chat via a custom event.
  // The event detail may include context-specific suggestions to replace the defaults.
  const handleOpenClimaAI = useCallback(
    (e: Event) => {
      const detail = (
        e as CustomEvent<{
          suggestions?: { preview: string; message: string }[];
        }>
      ).detail;
      setContextSuggestions(detail?.suggestions ?? null);
      openChat();
    },
    [openChat],
  );

  useEffect(() => {
    window.addEventListener("open-clima-ai", handleOpenClimaAI);
    return () => window.removeEventListener("open-clima-ai", handleOpenClimaAI);
  }, [handleOpenClimaAI]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Opening a screen with its own assistant (a Concept Note workspace or the
  // agentic Stationary Energy flow) hands over to it, so Clima closes. On
  // phones the panel covers the page, so opening any screen closes it.
  const handleNavigate = useCallback((href: string) => {
    const { pathname } = new URL(href, window.location.href);
    if (
      hasOwnAssistant(pathname) ||
      !window.matchMedia("(min-width: 48em)").matches
    ) {
      setOpen(false);
    }
  }, []);

  // Use the new hook to position the AI button
  const dynamicBottomPosition = useAIButtonPosition();

  return (
    <>
      <ClimaAIAssistantDisclaimerDialog
        t={t}
        open={showDisclaimer}
        onOpenChange={setShowDisclaimer}
        onAccept={handleDisclaimerAccept}
      />
      {!open && (
        <Button
          ref={mountLauncher}
          position="fixed"
          zIndex={1300}
          right={6}
          transition="all 300ms"
          bottom={dynamicBottomPosition}
          fontSize="button.md"
          fontStyle="normal"
          fontWeight="600"
          letterSpacing="wider"
          py="26px"
          px="24px"
          bg="interactive.tertiary"
          w="fit-content"
          maxW="280px"
          whiteSpace="nowrap"
          fontFamily="heading"
          aria-label={t("ai-expert")}
          aria-expanded={false}
          variant="solid"
          onClick={openChat}
          data-ai-button
          {...chatSurface}
        >
          <Icon as={AskAiIcon} h={24} w={24} />
          {t("ask-ai")}
        </Button>
      )}
      {/* Kept mounted while closed so the conversation survives closing. */}
      <Box
        as="section"
        role="dialog"
        aria-modal={false}
        aria-label={t("ask-clima")}
        position="fixed"
        zIndex={1400}
        right={{ base: 0, md: 6 }}
        bottom={{ base: 0, md: 6 }}
        w={wide ? WIDE_PANEL_WIDTH : PANEL_WIDTH}
        h={{
          base: "min(88dvh, calc(100dvh - 24px))",
          md: "min(880px, calc(100dvh - 48px))",
        }}
        display={open ? "flex" : "none"}
        flexDirection="column"
        overflow="hidden"
        bg="background.backgroundLight"
        borderRadius={{ base: "16px 16px 0 0", md: "16px" }}
        borderWidth="1px"
        borderColor="border.neutral"
        boxShadow="0 24px 64px rgba(0, 0, 0, 0.18), 0 2px 8px rgba(0, 0, 0, 0.08)"
        transition="width 200ms ease"
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            event.target instanceof Node &&
            event.currentTarget.contains(event.target)
          ) {
            closeChat();
          }
        }}
        data-testid="clima-chat-panel"
        {...chatSurface}
      >
        <HStack
          gap={3}
          px={{ base: 4, md: 5 }}
          py={3}
          bg="interactive.tertiary"
          color="base.light"
          flexShrink={0}
        >
          <Box
            boxSize="32px"
            borderRadius="full"
            bg="whiteAlpha.300"
            display="flex"
            alignItems="center"
            justifyContent="center"
            flexShrink={0}
          >
            <Icon as={BsStars} boxSize={4} />
          </Box>
          <Box flex={1} minW={0}>
            <Text
              fontFamily="heading"
              fontWeight="600"
              fontSize="title.lg"
              lineHeight="28px"
              truncate
            >
              {t("ask-clima")}
            </Text>
            <Text fontSize="label.md" color="whiteAlpha.800" truncate>
              {t("panel-subtitle")}
            </Text>
          </Box>
          <IconButton
            variant="ghost"
            color="base.light"
            size="sm"
            display={{ base: "none", lg: "inline-flex" }}
            aria-label={wide ? t("panel-shrink") : t("panel-expand")}
            aria-pressed={wide}
            onClick={() => setWide((value) => !value)}
            _hover={{ bg: "whiteAlpha.200" }}
          >
            <Icon as={wide ? LuMinimize2 : LuMaximize2} boxSize={4} />
          </IconButton>
          <IconButton
            variant="ghost"
            color="base.light"
            size="sm"
            aria-label={t("panel-close")}
            onClick={closeChat}
            _hover={{ bg: "whiteAlpha.200" }}
          >
            <Icon as={LuX} boxSize={5} />
          </IconButton>
        </HStack>
        {session?.user?.id && (
          <ChatBot
            key={session.user.id}
            userId={session.user.id}
            inputRef={inputRef}
            t={t}
            lng={language}
            inventoryId={effectiveInventoryId}
            contextSuggestions={contextSuggestions}
            onNavigate={handleNavigate}
          />
        )}
      </Box>
    </>
  );
}
