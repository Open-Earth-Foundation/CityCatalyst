"use client";

import { useEffect } from "react";
import Cookies from "js-cookie";
import QueryError from "@/components/QueryError";

import { useTranslation } from "@/i18n/client";
import { fallbackLng } from "@/i18n/settings";
import { TitleMedium } from "@/components/package/Texts/Title";
import { logger } from "@/services/logger";
import { BodyMedium } from "@/components/package/Texts/Body";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logger.error(error);
  }, [error]);

  const cookieLanguage = Cookies.get("i18next");
  const { t } = useTranslation(cookieLanguage ?? fallbackLng, "error");

  return (
    <QueryError
      lng={cookieLanguage ?? fallbackLng}
      messageKey="something-went-wrong"
      retry={reset}
    >
      <TitleMedium>{t("error-details")}</TitleMedium>
      <BodyMedium>
        {error.message}
        {error.digest}
      </BodyMedium>
    </QueryError>
  );
}
