"use client";

import { useRef, useState } from "react";
import { chakra, Flex, Icon, Input, Text, VStack } from "@chakra-ui/react";
import { LuArrowRight, LuCheck } from "react-icons/lu";
import { useTranslation } from "@/i18n/client";

/** Suggested and custom replies stay inside the message that asked the question. */
export function ChatChoices({
  choices,
  allowMultiple = false,
  disabled,
  answered,
  lng,
  onReply,
}: {
  choices: string[];
  allowMultiple?: boolean;
  disabled: boolean;
  answered: boolean;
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
      gap={1}
      mt={3}
      data-testid="concept-note-chat-choices"
    >
      {allowMultiple && !answered && (
        <Text fontSize="body.sm">{t("chat-choices-pick-several")}</Text>
      )}
      <VStack
        align="stretch"
        gap={0}
        role="group"
        aria-label={t("chat-choices-label")}
      >
        {choices.map((choice, index) => (
          <chakra.button
            key={choice}
            type="button"
            disabled={locked}
            aria-pressed={selected.includes(choice)}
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
            display="flex"
            alignItems="center"
            gap={2.5}
            minH="42px"
            py={1}
            pr={2}
            textAlign="left"
            fontSize="body.sm"
            bg={selected.includes(choice) ? "content.link/6" : "transparent"}
            border={0}
            color={
              selected.includes(choice) ? "content.link" : "content.primary"
            }
            fontWeight={selected.includes(choice) ? "semibold" : "normal"}
            cursor={locked ? "default" : "pointer"}
            borderRadius="sm"
            _hover={
              locked ? {} : { color: "content.link", bg: "content.link/6" }
            }
            _focusVisible={{
              outline: "2px solid",
              outlineColor: "content.link",
              outlineOffset: "2px",
            }}
          >
            <Text
              as="span"
              display="flex"
              alignItems="center"
              justifyContent="center"
              flexShrink={0}
              boxSize="24px"
              borderRadius="sm"
              bg={
                selected.includes(choice) ? "content.link/12" : "content.link/8"
              }
              fontSize="body.sm"
              fontWeight="medium"
              aria-hidden="true"
            >
              {String.fromCharCode(65 + index)}
            </Text>
            <Text as="span" overflowWrap="anywhere">
              {choice}
            </Text>
            {selected.includes(choice) && (
              <Icon as={LuCheck} boxSize={3.5} flexShrink={0} />
            )}
          </chakra.button>
        ))}
      </VStack>
      {!answered && (
        <>
          <Text fontSize="body.sm" mt={2}>
            {t(allowMultiple ? "chat-choices-add-custom" : "chat-choices-or")}
          </Text>
          <Flex gap={2} align="center">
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
              borderRadius="sm"
              bg="transparent"
              px={0}
              py={1}
              minH="36px"
              fontSize="body.sm"
              flex={1}
              minW={0}
              _focusVisible={{
                outline: "2px solid",
                outlineColor: "content.link",
                outlineOffset: "2px",
              }}
            />
            <chakra.button
              type="button"
              aria-label={t(
                allowMultiple ? "chat-choices-submit" : "chat-choices-send",
              )}
              disabled={locked || !answer}
              onClick={() => void submit(answer)}
              minW="40px"
              minH="40px"
              color="content.link"
              bg="transparent"
              display="flex"
              alignItems="center"
              justifyContent="center"
              borderRadius="sm"
              _disabled={{ opacity: 0.4 }}
              _focusVisible={{
                outline: "2px solid",
                outlineColor: "content.link",
              }}
            >
              {allowMultiple ? (
                t("chat-choices-submit")
              ) : (
                <Icon as={LuArrowRight} boxSize={5} />
              )}
            </chakra.button>
          </Flex>
        </>
      )}
    </VStack>
  );
}
