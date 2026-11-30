import { Button, Center, VStack } from "@chakra-ui/react";
import { TitleLarge } from "@/components/package/Texts/Title";
import { useTranslation } from "@/i18n/client";

export default function QueryError({
  lng,
  messageKey,
  retry,
  children,
}: {
  lng: string;
  messageKey: string;
  retry: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation(lng, "error");
  return (
    <Center minH="40vh">
      <VStack p={4} gap={4}>
        <TitleLarge role="alert">{t(messageKey)}</TitleLarge>
        {children}
        <Button onClick={retry}>{t("try-again")}</Button>
      </VStack>
    </Center>
  );
}
