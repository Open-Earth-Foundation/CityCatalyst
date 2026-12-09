"use client";

import { useRef, useState } from "react";
import { chakra, Flex, Icon, Input, Text, VStack } from "@chakra-ui/react";
import { LuArrowRight, LuCheck, LuPencil } from "react-icons/lu";
import { useTranslation } from "@/i18n/client";

/**
 * The choices a sent reply picked, so an answered question keeps its pills
 * after a remount. Multiple answers are joined with "; ", and a choice may
 * itself contain "; ", so longer choices are matched (and consumed) first.
 */
function chosenFrom(
  choices: string[],
  answer: string | undefined,
  multiple: boolean,
) {
  if (!answer) return [];
  if (!multiple) return choices.filter((choice) => choice === answer);
  let rest = `; ${answer}; `;
  const picked = new Set<string>();
  for (const choice of [...choices].sort((a, b) => b.length - a.length)) {
    const segment = `; ${choice}; `;
    const at = rest.indexOf(segment);
    if (at === -1) continue;
    picked.add(choice);
    rest = `${rest.slice(0, at)}; ${rest.slice(at + segment.length)}`;
  }
  return choices.filter((choice) => picked.has(choice));
}

/** Suggested and custom replies stay inside the message that asked the question. */
export function ChatChoices({
  choices,
  allowMultiple = false,
  disabled,
  answered,
  answer: sentAnswer,
  lng,
  onReply,
}: {
  choices: string[];
  allowMultiple?: boolean;
  disabled: boolean;
  answered: boolean;
  /** The user's reply to this question, when it has been answered. */
  answer?: string;
  lng: string;
  onReply: (answer: string) => Promise<void>;
}) {
  const { t } = useTranslation(lng, "concept-notes");
  const [selected, setSelected] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const locked = disabled || answered || sending;
  const answer = allowMultiple
    ? [...selected, custom.trim()].filter(Boolean).join("; ")
    : custom.trim();
  const shown =
    answered && selected.length === 0
      ? chosenFrom(choices, sentAnswer, allowMultiple)
      : selected;
  const count = selected.length + (custom.trim() ? 1 : 0);

  async function submit(reply: string) {
    if (locked || !reply || submitting.current) return;
    submitting.current = true;
    setSending(true);
    try {
      await onReply(reply);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  return (
    <VStack
      align="stretch"
      gap={2}
      mt={3}
      data-testid="concept-note-chat-choices"
    >
      {allowMultiple && !answered && (
        <Text fontSize="13px" lineHeight="20px" color="content.tertiary">
          {t("chat-choices-pick-several")}
        </Text>
      )}
      <Flex
        wrap="wrap"
        gap={2}
        role="group"
        aria-label={t("chat-choices-label")}
      >
        {choices.map((choice) => {
          const isSelected = shown.includes(choice);
          return (
            <chakra.button
              key={choice}
              type="button"
              disabled={locked}
              aria-pressed={isSelected}
              onClick={() => {
                if (allowMultiple) {
                  setSelected((previous) =>
                    previous.includes(choice)
                      ? previous.filter((item) => item !== choice)
                      : [...previous, choice],
                  );
                } else {
                  setSelected([choice]);
                  void submit(choice);
                }
              }}
              display="inline-flex"
              alignItems="center"
              gap={1.5}
              maxW="full"
              minH="40px"
              py={2}
              pl={isSelected ? 3 : 4}
              pr={4}
              textAlign="left"
              fontSize="14px"
              lineHeight="20px"
              borderRadius="20px"
              border="1px solid"
              borderColor={
                isSelected
                  ? "content.link"
                  : answered
                    ? "border.overlay"
                    : "border.neutral"
              }
              bg={
                isSelected
                  ? "content.link/12"
                  : answered
                    ? "transparent"
                    : "content.link/4"
              }
              color={
                isSelected
                  ? "content.link"
                  : answered
                    ? "content.tertiary"
                    : "content.primary"
              }
              fontWeight={isSelected ? "semibold" : "normal"}
              cursor={locked ? "default" : "pointer"}
              transition="background 0.15s ease, border-color 0.15s ease, color 0.15s ease"
              _hover={
                locked
                  ? {}
                  : {
                      color: "content.link",
                      borderColor: "content.link",
                      bg: "content.link/8",
                    }
              }
              _focusVisible={{
                outline: "2px solid",
                outlineColor: "content.link",
                outlineOffset: "2px",
              }}
            >
              {isSelected && (
                <Icon as={LuCheck} boxSize={3.5} flexShrink={0} aria-hidden />
              )}
              <Text as="span" overflowWrap="anywhere">
                {choice}
              </Text>
            </chakra.button>
          );
        })}
      </Flex>
      {!answered && (
        <>
          <Flex
            gap={2}
            align="center"
            minH="44px"
            py={1}
            pl={4}
            pr={1}
            borderRadius="22px"
            border="1px dashed"
            borderColor="border.neutral"
            bg="base.light"
            transition="border-color 0.15s ease, box-shadow 0.15s ease"
            _focusWithin={{
              borderStyle: "solid",
              borderColor: "content.link",
              boxShadow: "0 0 0 3px {colors.content.link/12}",
            }}
          >
            <Icon
              as={LuPencil}
              boxSize={3.5}
              color="content.tertiary"
              flexShrink={0}
              aria-hidden
            />
            <Input
              unstyled
              aria-label={t("chat-choices-custom")}
              placeholder={t("chat-choices-custom")}
              value={custom}
              disabled={locked}
              onFocus={() => {
                if (!allowMultiple) setSelected([]);
              }}
              onChange={(event) => {
                setCustom(event.target.value);
                if (!allowMultiple) setSelected([]);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void submit(answer);
                }
              }}
              border={0}
              bg="transparent"
              px={0}
              py={1}
              minH="32px"
              fontSize="14px"
              lineHeight="20px"
              color="content.primary"
              flex={1}
              minW={0}
              _placeholder={{ color: "content.tertiary" }}
              _focusVisible={{ outline: "none" }}
            />
            {!allowMultiple && (
              <chakra.button
                type="button"
                aria-label={t("chat-choices-send")}
                disabled={locked || !answer}
                onClick={() => void submit(answer)}
                boxSize="36px"
                flexShrink={0}
                borderRadius="full"
                border={0}
                bg="content.link"
                color="base.light"
                display="flex"
                alignItems="center"
                justifyContent="center"
                cursor="pointer"
                _hover={{ boxShadow: "inset 0 0 0 999px rgba(0, 0, 31, 0.14)" }}
                _disabled={{
                  bg: "background.neutral",
                  color: "content.tertiary",
                  cursor: "default",
                }}
                _focusVisible={{
                  outline: "2px solid",
                  outlineColor: "content.link",
                  outlineOffset: "2px",
                }}
              >
                <Icon as={LuArrowRight} boxSize={4} />
              </chakra.button>
            )}
          </Flex>
          {allowMultiple && (
            <Flex justify="flex-end">
              <chakra.button
                type="button"
                aria-label={t("chat-choices-submit")}
                disabled={locked || !answer}
                onClick={() => void submit(answer)}
                display="inline-flex"
                alignItems="center"
                gap={2}
                minH="40px"
                px={4}
                borderRadius="20px"
                border={0}
                bg="content.link"
                color="base.light"
                fontSize="14px"
                fontWeight="semibold"
                cursor="pointer"
                _hover={{ boxShadow: "inset 0 0 0 999px rgba(0, 0, 31, 0.14)" }}
                _disabled={{
                  bg: "background.neutral",
                  color: "content.tertiary",
                  cursor: "default",
                }}
                _focusVisible={{
                  outline: "2px solid",
                  outlineColor: "content.link",
                  outlineOffset: "2px",
                }}
              >
                {t("chat-choices-submit")}
                {count > 0 && (
                  <Text
                    as="span"
                    minW="20px"
                    h="20px"
                    px={1.5}
                    borderRadius="full"
                    bg="base.light/20"
                    fontSize="12px"
                    lineHeight="20px"
                    textAlign="center"
                  >
                    {count}
                  </Text>
                )}
              </chakra.button>
            </Flex>
          )}
        </>
      )}
    </VStack>
  );
}
