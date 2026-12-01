"use client";

import { useTranslation } from "@/i18n/client";
import { api } from "@/services/api";
import { useInventoryOrganization } from "@/hooks/use-inventory-organization";
import { Box, HStack, useDisclosure, Image } from "@chakra-ui/react";
import { use, useEffect, useState } from "react";
import ProgressLoader from "../ProgressLoader";
import { Hero } from "../HomePageJN/Hero";
import { MdBarChart } from "react-icons/md";
import { HeadlineMedium } from "@/components/package/Texts/Headline";
import { CityWithProjectDataResponse, InventoryResponse } from "@/util/types";
import { Button } from "../ui/button";
import dynamic from "next/dynamic";
import MissingCityDashboard from "../missing-city-dashboard";
import { isFetchBaseQueryError } from "@/util/helpers";
import Footer from "../Sections/Footer";

const loadWidgets = () =>
  import("../ModuleWidgets").then((module) => module.ModuleDashboardWidgets);
const ModuleDashboardWidgets = dynamic(loadWidgets, {
  loading: () => <ProgressLoader />,
});

const ModalPublish = dynamic(
  () => import("../GHGIHomePage/DownloadAndShareModals/ModalPublish"),
);

export default function CitiesDashboardPage({
  params,
  isPublic,
}: {
  params: Promise<{ lng: string; cityId: string }>;
  isPublic: boolean;
}) {
  const { lng, cityId } = use(params);
  const { t } = useTranslation(lng, "dashboard");

  const { data: userInfo, isLoading: isUserInfoLoading } =
    api.useGetUserInfoQuery();

  // Get the city ID from params or user's default
  const cityIdFromParam = (cityId as string) ?? userInfo?.defaultCityId;

  const {
    open: isPublishOpen,
    onOpen: openPublish,
    onClose: onPublishClose,
  } = useDisclosure();

  const [hasOpenedPublish, setHasOpenedPublish] = useState(false);
  const onPublishOpen = () => {
    setHasOpenedPublish(true);
    openPublish();
  };

  const {
    currentData: dashboardData,
    isFetching: isDashboardFetching,
    error: dashboardError,
  } = api.useGetCityDashboardQuery(
    {
      cityId: cityIdFromParam!,
      lng,
      isPublic,
      deferCcra: !isPublic,
    },
    {
      skip: !cityIdFromParam,
    },
  );

  // Fetch the widget code while the overview loads, and let the header render independently.
  useEffect(() => {
    void loadWidgets().catch(() => {});
  }, []);

  const { currentData: privateCcra, isFetching: isPrivateCcraFetching } =
    api.useGetCityCCRADashboardQuery(
      { cityId: cityIdFromParam!, inventoryId: "latest" },
      { skip: isPublic || !cityIdFromParam },
    );

  // Extract data from consolidated response
  const city = dashboardData?.city;
  const inventories = dashboardData?.inventories || [];
  const population = dashboardData?.population;
  const organization = dashboardData?.organization;
  const widgets = dashboardData?.widgets;

  const latestInventory = inventories?.[0] as InventoryResponse | undefined;

  const ccraData = isPublic
    ? (widgets?.ccra ?? null)
    : privateCcra?.inventoryId === latestInventory?.inventoryId
      ? (privateCcra ?? null)
      : null;

  // Use inventory organization hook for theming - pass pre-fetched organization data if available
  const { isInventoryOrgDataLoading } = useInventoryOrganization(
    organization ? (latestInventory?.inventoryId ?? "") : "",
    organization ?? undefined,
  );

  if (isFetchBaseQueryError(dashboardError)) {
    return (
      <MissingCityDashboard
        lng={lng}
        cityId={cityIdFromParam}
        error={dashboardError}
        isPublic={isPublic}
      />
    );
  }

  if (
    (isDashboardFetching && !dashboardData) ||
    (!cityIdFromParam && isUserInfoLoading) ||
    isInventoryOrgDataLoading
  ) {
    return <ProgressLoader />;
  }

  // Always render the dashboard - let widgets handle their own empty states
  return (
    <Box h="100%" minH="100vh" bg="base.light">
      {cityIdFromParam && city && (
        <>
          <Hero
            city={city as CityWithProjectDataResponse}
            ghgiCityData={latestInventory as InventoryResponse}
            isPublic={isPublic}
            isLoading={isInventoryOrgDataLoading}
            t={t}
            population={population ?? undefined}
            numberFormat={userInfo?.numberFormat}
          />
          <Box maxW="1090px" mx="auto">
            <HStack justifyContent="space-between" w="full">
              <HStack gap={4}>
                <MdBarChart color="#7A7B9A" />
                <HeadlineMedium>
                  {t("journey.your-city-dashboard")}
                </HeadlineMedium>
              </HStack>
              {!isPublic && latestInventory && (
                <Button variant="outline" onClick={onPublishOpen}>
                  <Image
                    fill="pink"
                    src="/assets/public_blue.svg"
                    alt="publish-to-web"
                    width="24px"
                    height="24px"
                  />
                  {t("publish")}
                </Button>
              )}
            </HStack>
            <Box h="1px" mt="6" bg="border.neutral" />
            <ModuleDashboardWidgets
              key={latestInventory?.inventoryId ?? cityIdFromParam}
              cityId={cityIdFromParam!}
              lng={lng}
              t={t}
              isPublic={isPublic}
              ghgiData={widgets?.ghgi ?? null}
              hiapData={widgets?.hiap ?? null}
              ccraData={ccraData}
              ccraLoading={!isPublic && isPrivateCcraFetching && !ccraData}
              inventories={inventories}
              city={city as CityWithProjectDataResponse | undefined}
              population={population ?? null}
            />
          </Box>
        </>
      )}
      {hasOpenedPublish && latestInventory && (
        <ModalPublish
          // Todo: add close state action
          setModalOpen={() => {}}
          t={t}
          isPublishOpen={isPublishOpen}
          onPublishClose={onPublishClose}
          inventoryId={latestInventory.inventoryId}
          inventory={latestInventory as InventoryResponse}
        />
      )}
      <Footer lng={lng} />
    </Box>
  );
}
