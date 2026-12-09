import { Box, Heading, Text } from "@chakra-ui/react";
import { api } from "@/services/api";
import { BlueSubtitle } from "@/components/package/Texts/BlueSubtitle";
import type { TFunction } from "i18next";
import {
  EmissionsForecastCard,
  loadEmissionsForecastChart,
} from "@/components/GHGI/inventory-result/EmissionsForecast/EmissionsForecastCard";
import { useEffect } from "react";

export const EmissionsForecastSection = ({
  inventoryId,
  t,
  lng,
  numberFormat,
}: {
  inventoryId: string;
  t: TFunction;
  lng: string;
  numberFormat?: string;
}) => {
  const { data: forecast, isLoading: isForecastLoading } =
    api.useGetEmissionsForecastQuery(inventoryId);

  // Fetch the chart code alongside the forecast rather than after it, so the
  // lazy chart is not one more round trip behind the data. A failed fetch is
  // retried, and reported, when the chart itself renders.
  useEffect(() => {
    loadEmissionsForecastChart().catch(() => {});
  }, []);

  if (!forecast?.forecast || isForecastLoading) {
    return <div></div>;
  }
  return (
    <Box>
      <BlueSubtitle t={t} text={"projections-data"} />
      <Heading
        fontSize="title.lg"
        fontWeight="semibold"
        lineHeight="24"
        pb="8px"
      >
        {t("sector-emissions-forecast")}
      </Heading>
      <Text
        fontWeight="regular"
        fontSize="body.lg"
        color="interactive.control"
        letterSpacing="wide"
        mb="24px"
      >
        {t("sector-emissions-forecast-description")}
      </Text>
      <Box height="auto" width="100%">
        <EmissionsForecastCard
          t={t}
          forecast={forecast}
          lng={lng}
          numberFormat={numberFormat}
        />
      </Box>
    </Box>
  );
};
