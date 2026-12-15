import { EmissionsForecastData } from "@/util/types";
import { TFunction } from "i18next";
import { useState } from "react";
import { GrowthRatesExplanationModal } from "@/components/GHGI/inventory-result/EmissionsForecast/GrowthRatesExplanationModal";
import { Box, Card, HStack, Icon } from "@chakra-ui/react";
import { MdInfoOutline } from "react-icons/md";
import { TitleMedium } from "@/components/package/Texts/Title";
import dynamic from "next/dynamic";

export const loadEmissionsForecastChart = () =>
  import("@/components/GHGI/inventory-result/EmissionsForecast/EmissionsForecastChart").then(
    (mod) => mod.EmissionsForecastChart,
  );

// @nivo/line is only needed here, so it stays out of the dashboard's initial
// JavaScript. The placeholder has the chart's own height so the card does not
// jump when the chart arrives.
const EmissionsForecastChart = dynamic(loadEmissionsForecastChart, {
  ssr: false,
  loading: () => <Box width="100%" height="500px" />,
});

export const EmissionsForecastCard = ({
  forecast,
  t,
  lng,
  numberFormat,
}: {
  forecast: EmissionsForecastData;
  t: TFunction;
  lng: string;
  numberFormat?: string;
}) => {
  const [isExplanationModalOpen, setIsExplanationModalOpen] = useState(false);

  return (
    <>
      <GrowthRatesExplanationModal
        t={t}
        isOpen={isExplanationModalOpen}
        onClose={() => setIsExplanationModalOpen(false)}
        emissionsForecast={forecast}
        lng={lng}
      />

      <Card.Root paddingY="0px" paddingX="0px" minHeight="650px" width="100%">
        <Card.Header>
          <HStack>
            <TitleMedium>
              {t("no-action-emissions-forecast-by-sector")}
            </TitleMedium>
            {" | "}
            <TitleMedium
              onClick={() => setIsExplanationModalOpen(true)}
              cursor="pointer"
              _hover={{ textDecoration: "underline" }}
              color="content.link"
              fontWeight="normal"
            >
              {t("learn-more")}
              <Icon as={MdInfoOutline} boxSize={5} ml={2} />
            </TitleMedium>
          </HStack>
        </Card.Header>
        <Card.Body
          py={6}
          paddingLeft={4}
          paddingRight={0}
          minHeight="600px"
          w="full"
        >
          <EmissionsForecastChart
            forecast={forecast}
            t={t}
            numberFormat={numberFormat}
          />
        </Card.Body>
      </Card.Root>
    </>
  );
};
