"use client";

import { Button, Flex, Stack, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "@/i18n/client";

type Props = {
  lng: string;
  observation: {
    label: string;
    printedValue: string | null;
    unit: string | null;
    page: number | null;
    uncertainty: string | null;
  };
  /** The proposed value, classification or editor provided by the consumer. */
  children: ReactNode;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  onOpenPage?: (page: number) => void;
};

/** The consumer decides which observations to show and owns the decision. */
export function PdfObservationReview({
  lng,
  observation,
  children,
  confirmed,
  onConfirmedChange,
  onOpenPage,
}: Props) {
  const { t } = useTranslation(lng, "pdf-review");
  const { page, label, printedValue, unit, uncertainty } = observation;
  return (
    <Stack gap="3" borderWidth="1px" rounded="md" p="4" overflowWrap="anywhere">
      <Text fontWeight="semibold">{label}</Text>
      {children}
      <Text fontSize="sm" color="fg.muted">
        {t("printed-value", {
          value: [printedValue, unit].filter(Boolean).join(" ") || t("unknown"),
        })}
      </Text>
      {uncertainty && <Text>{t("uncertainty", { reason: uncertainty })}</Text>}
      <Flex gap="2" align="center" wrap="wrap" justify="space-between">
        {page === null ? (
          <Text>{t("unknown-page")}</Text>
        ) : onOpenPage ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenPage(page)}
          >
            {t("open-page", { page })}
          </Button>
        ) : (
          <Text>{t("page", { page })}</Text>
        )}
        <Button
          type="button"
          size="sm"
          variant={confirmed ? "outline" : "solid"}
          onClick={() => onConfirmedChange(!confirmed)}
        >
          {confirmed ? t("undo-confirmation") : t("confirm")}
        </Button>
      </Flex>
    </Stack>
  );
}
