"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { FetchBaseQueryError } from "@reduxjs/toolkit/query";
import { BsPlus } from "react-icons/bs";
import Cookies from "js-cookie";

import Footer from "@/components/Sections/Footer";
import { useTranslation } from "@/i18n/client";
import {
  api,
  useGetCityPopulationQuery,
  useGetCityYearsQuery,
} from "@/services/api";
import { CheckUserSession } from "@/util/check-user-session";
import { formatEmissions } from "@/util/helpers";
import { Box, Icon, Tabs, Text, VStack } from "@chakra-ui/react";
import MissingInventory from "@/components/missing-inventory";
import InventoryCalculationTab from "./InventoryCalculationTab";
import InventoryReportTab, {
  warmInventoryReportViews,
} from "@/components/GHGI/inventory-result";
import NotAvailable from "@/components/NotAvailable";
import { Hero } from "./Hero";
import { AddCollaboratorButton } from "./AddCollaboratorButton";
import DownloadButton from "./DownloadButton";
import { PublishButton } from "./PublishButton";
import { InventoryPreferencesCard } from "./InventoryPreferencesCard";
import { YearSelectorCard } from "@/components/Cards/years-selection-card";
import { Button } from "@/components/ui/button";
import ProgressLoader from "@/components/ProgressLoader";
import { useOrganizationContext } from "@/hooks/organization-context-provider/use-organizational-context";
import { useUserPermissions } from "@/hooks/useUserPermissions";
import { UserRole } from "@/util/types";
import { logger } from "@/services/logger";
import { useInventoryOrganization } from "@/hooks/use-inventory-organization";
import InventoryVersions from "@/components/GHGI/inventory-versions/InventoryVersions";
import { SECTORS } from "@/util/constants";

const INVENTORY_RESULTS_TAB = "tab-emission-inventory-results-title";

function isFetchBaseQueryError(error: unknown): error is FetchBaseQueryError {
  return typeof error === "object" && error != null && "status" in error;
}

export default function HomePage({
  lng,
  isPublic,
  inventoryId,
}: {
  lng: string;
  isPublic: boolean;
  inventoryId?: string;
}) {
  const { t, i18n } = useTranslation(lng, "dashboard");
  const cookieLanguage = Cookies.get("i18next");
  const router = useRouter();
  // Check if user is authenticated otherwise route to login page
  if (!isPublic) {
    CheckUserSession();
  }
  const language = cookieLanguage ?? lng;
  const { inventory: inventoryParam, cityId: cityIdParam } = useParams();
  const inventoryParamValue: string | undefined = Array.isArray(inventoryParam)
    ? inventoryParam[0]
    : inventoryParam;
  const cityIdParamValue: string | undefined = Array.isArray(cityIdParam)
    ? cityIdParam[0]
    : cityIdParam;

  const { data: userInfo, isLoading: isUserInfoLoading } =
    api.useGetUserInfoQuery();

  function redirectToOnboarding() {
    setTimeout(() => {
      if (!cityIdParamValue || cityIdParamValue === "null") {
        // Check if user has a default city
        if (userInfo?.defaultCityId) {
          router.push(`/${language}/cities/${userInfo.defaultCityId}`);
          return;
        }
        router.push(`/${language}/onboarding`);
        return;
      }

      router.push(`/${language}/cities/${cityIdParamValue}/GHGI/onboarding`);
    }, 0);
  }

  // make sure that the inventory ID is using valid values
  let inventoryIdFromParam: string | undefined;
  if (inventoryId && inventoryId != "null") {
    inventoryIdFromParam = inventoryId;
  } else if (inventoryParamValue && inventoryParamValue != "null") {
    inventoryIdFromParam = inventoryParamValue;
  } else if (userInfo?.defaultInventoryId) {
    // If we have a default inventory, use it
    inventoryIdFromParam = userInfo.defaultInventoryId;
  } else if (cityIdParamValue) {
    // If we're in a city context but no inventory, we'll need to fetch the most recent one
    // For now, set to undefined so we can redirect to onboarding
    inventoryIdFromParam = undefined;
  } else {
    inventoryIdFromParam = undefined;
  }

  // If no inventory ID, redirect appropriately
  useEffect(() => {
    if (!isUserInfoLoading && !inventoryIdFromParam) {
      // If we're in a city context (GHGI route), redirect to city GHGI onboarding
      if (cityIdParamValue) {
        router.push(`/${language}/cities/${cityIdParamValue}/GHGI/onboarding`);
      } else if (userInfo?.defaultCityId) {
        // If we have a default city but no inventory, redirect to the city page
        router.push(`/${language}/cities/${userInfo.defaultCityId}/GHGI/`);
      } else {
        // If we're not in a city context and no default city, redirect to general onboarding
        router.push(`/${language}/onboarding`);
      }
    }
  }, [
    isUserInfoLoading,
    inventoryIdFromParam,
    language,
    router,
    cityIdParamValue,
    userInfo?.defaultCityId,
  ]);

  const {
    data: inventory,
    isLoading: isInventoryLoading,
    error: inventoryError,
  } = api.useGetInventoryQuery(inventoryIdFromParam!, {
    skip: !inventoryIdFromParam,
  });

  useEffect(() => {
    if (inventoryError) {
      logger.error(
        { inventoryError, inventoryId: inventoryIdFromParam },
        "Failed to load inventory",
      );

      // 401 status can be cached from logged-out state, ignore it but redirect to GHGI onboarding on other errors
      if (
        !isFetchBaseQueryError(inventoryError) ||
        inventoryError.status !== 401
      ) {
        redirectToOnboarding();
      }
    } else if (!inventoryIdFromParam && !isInventoryLoading && inventory) {
      if (inventory.inventoryId) {
        // fix inventoryId in URL without reloading page
        const newPath = "/" + language + "/" + inventory.inventoryId;
        history.replaceState(null, "", newPath);
        if (typeof window !== "undefined") {
          const currentPath = window.location.pathname;
          if (!currentPath.endsWith("/")) {
            router.replace(`${currentPath}/`);
          }
        } else {
          return;
        }
      } else {
        // fixes warning "Cannot update a component (`Router`) while rendering a different component (`Home`)"
        // If we have a cityId, redirect to GHGI onboarding, otherwise go to general onboarding
        redirectToOnboarding();
      }
    }
  }, [
    isInventoryLoading,
    inventory,
    inventoryIdFromParam,
    language,
    router,
    inventoryError,
  ]);

  // query API data
  // TODO maybe rework this logic into one RTK query:
  // https://redux-toolkit.js.org/rtk-query/usage/customizing-queries#performing-multiple-requests-with-a-single-query

  const { data: inventoryProgress, isLoading: isInventoryProgressLoading } =
    api.useGetInventoryProgressQuery(inventoryIdFromParam!, {
      skip: !inventoryIdFromParam,
    });

  const { data: city } = api.useGetCityQuery(inventory?.cityId ?? "", {
    skip: !inventory?.cityId,
  });

  const { data: population } = useGetCityPopulationQuery(
    { cityId: inventory?.cityId ?? "", year: inventory?.year ?? 0 },
    { skip: !inventory?.cityId || !inventory?.year },
  );

  const { data: cityYears } = useGetCityYearsQuery(
    inventory?.cityId as string,
    { skip: !inventory?.cityId || !inventory?.year },
  );

  const formattedEmissions = inventory?.totalEmissions
    ? formatEmissions(inventory.totalEmissions, userInfo?.numberFormat)
    : { value: t("no-data-for-inventory-yet"), unit: "" };

  const inventoriesForCurrentCity = useMemo(() => {
    if (!cityYears) return [];
    return [...cityYears.years].sort((a, b) => a.year - b.year) || [];
  }, [cityYears]);

  // Check user permissions for this city
  const { userRole } = useUserPermissions({
    cityId: inventory?.cityId,
    skip: !inventory?.cityId,
  });

  const { isInventoryOrgDataLoading } = useInventoryOrganization(
    inventoryIdFromParam!,
  );

  const { isFrozenCheck, organization } = useOrganizationContext();

  const [selectedTab, setSelectedTab] = useState<string>(
    "tab-emission-inventory-calculation-title",
  );
  const prefetchResults = api.usePrefetch("getResults");
  const prefetchSector = api.usePrefetch("getSectorBreakdown");
  const reportInventoryId =
    !isPublic &&
    !isInventoryOrgDataLoading &&
    inventory?.inventoryId === inventoryIdFromParam
      ? inventoryIdFromParam
      : undefined;

  useEffect(() => {
    if (!reportInventoryId) return;

    const warmReport = () => {
      warmInventoryReportViews();
      void i18n.loadNamespaces("data").catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const callback = window.requestIdleCallback(warmReport);
      return () => window.cancelIdleCallback(callback);
    }

    const timer = window.setTimeout(warmReport, 300);
    return () => window.clearTimeout(timer);
  }, [i18n, reportInventoryId]);

  const changeTab = (value: string) => {
    if (value === INVENTORY_RESULTS_TAB && reportInventoryId) {
      prefetchResults(reportInventoryId);
      prefetchSector({
        inventoryId: reportInventoryId,
        sector: SECTORS[0].name,
        view: "summary",
      });
      warmInventoryReportViews();
    }
    setSelectedTab(value);
  };

  if (isUserInfoLoading) {
    return <ProgressLoader />;
  }

  // If we have an inventory ID but it's still loading, show loader
  if (
    inventoryIdFromParam &&
    (isInventoryLoading || isInventoryOrgDataLoading)
  ) {
    return <ProgressLoader />;
  }

  return (
    <>
      {inventory === null && !isInventoryLoading && !isUserInfoLoading && (
        <>
          {isPublic ? (
            <NotAvailable lng={language} />
          ) : (
            <MissingInventory lng={language} cityId={cityIdParamValue} />
          )}
          <Footer lng={language} />
        </>
      )}
      {inventory && (
        <>
          <Hero
            inventory={inventory}
            isPublic={isPublic}
            currentInventoryId={inventory?.inventoryId}
            isInventoryLoading={isInventoryLoading}
            formattedEmissions={formattedEmissions}
            lng={lng}
            population={population}
            numberFormat={userInfo?.numberFormat}
          />

          <Box display="flex" mx="auto" mt="80px" w="full" maxW="1090px">
            <VStack align="start">
              <InventoryPreferencesCard t={t} isPublic={isPublic} />
            </VStack>
          </Box>
          <Box
            h="full"
            pt="48px"
            pb="100px"
            bg="background.backgroundLight"
            px={8}
          >
            <Box mx="auto" w="full" maxW="1090px">
              {/* Years section */}
              {!isPublic ? (
                <>
                  <Box
                    w="full"
                    mb={6}
                    display="flex"
                    alignItems="center"
                    justifyContent="space-between"
                    flexWrap="wrap"
                    gap={4}
                  >
                    <Text
                      color="content.secondary"
                      fontWeight="semibold"
                      lineHeight="32px"
                      fontSize="headline.sm"
                      fontFamily="heading"
                      fontStyle="normal"
                      data-testid="inventory-year-title"
                    >
                      {t("inventories")}
                    </Text>
                    <Box display="flex" flexWrap="wrap" alignItems="center" gap="16px">
                      <AddCollaboratorButton
                        lng={language}
                        organizationId={organization?.organizationId}
                      />
                      <DownloadButton
                        lng={language}
                        inventoryId={inventory.inventoryId}
                        city={city}
                        inventory={inventory}
                      />
                      <PublishButton
                        lng={language}
                        inventoryId={inventory.inventoryId}
                        inventory={inventory}
                      />
                      {/* Only show add inventory button for ORG_ADMIN and PROJECT_ADMIN */}
                      {userRole !== UserRole.COLLABORATOR &&
                        userRole !== UserRole.NO_ACCESS && (
                          <Button
                            data-testid="add-new-inventory-button"
                            title={t("add-new-inventory")}
                            h="48px"
                            aria-label="activity-button"
                            fontSize="button.md"
                            gap="8px"
                            onClick={() => {
                              if (isFrozenCheck()) {
                                return;
                              }

                              redirectToOnboarding();
                            }}
                          >
                            <Icon as={BsPlus} h="16px" w="16px" />
                            {t("add-new-inventory")}
                          </Button>
                        )}
                    </Box>
                  </Box>
                  <YearSelectorCard
                    cityId={inventory.cityId as string}
                    inventories={inventoriesForCurrentCity}
                    currentInventoryId={inventory.inventoryId}
                    lng={language}
                    t={t}
                  />
                  <Tabs.Root
                    mt={12}
                    variant="line"
                    lazyMount
                    value={selectedTab}
                    onValueChange={(details) => changeTab(details.value)}
                  >
                    <Tabs.List flexWrap="wrap">
                      {[
                        "tab-emission-inventory-calculation-title",
                        INVENTORY_RESULTS_TAB,
                        "tab-emission-versions-title",
                      ].map((tab, index) => (
                        <Tabs.Trigger key={index} value={tab}>
                          <Text
                            fontFamily="heading"
                            fontSize="title.md"
                            fontWeight="medium"
                            data-testid={tab}
                          >
                            {t(tab)}
                          </Text>
                        </Tabs.Trigger>
                      ))}
                    </Tabs.List>
                    {/*
                      Each panel gets its own Suspense boundary. A lazily mounted
                      tab can suspend on first open (e.g. loading the "data" i18n
                      namespace); without a local boundary that suspends the whole
                      page, React disconnects the other panels' effects, and the
                      previously open panel never gets hidden (CC-1199).
                    */}
                    <Tabs.Content value="tab-emission-inventory-calculation-title">
                      <Suspense fallback={<ProgressLoader />}>
                        <InventoryCalculationTab
                          lng={language}
                          inventory={inventory}
                          inventoryProgress={inventoryProgress}
                          isInventoryProgressLoading={isInventoryProgressLoading}
                          numberFormat={userInfo?.numberFormat}
                        />
                      </Suspense>
                    </Tabs.Content>
                    <Tabs.Content value={INVENTORY_RESULTS_TAB}>
                      <Suspense fallback={<ProgressLoader />}>
                        <InventoryReportTab
                          isPublic={isPublic}
                          lng={language}
                          population={population}
                          inventory={inventory}
                        />
                      </Suspense>
                    </Tabs.Content>
                    <Tabs.Content value="tab-emission-versions-title">
                      <Suspense fallback={<ProgressLoader />}>
                        <InventoryVersions
                          lng={language}
                          inventoryId={inventory?.inventoryId}
                        />
                      </Suspense>
                    </Tabs.Content>
                  </Tabs.Root>
                </>
              ) : (
                <InventoryReportTab
                  lng={language}
                  population={population}
                  inventory={inventory}
                  isPublic={isPublic}
                />
              )}
            </Box>
          </Box>
          <Footer lng={language} />
        </>
      )}
    </>
  );
}
