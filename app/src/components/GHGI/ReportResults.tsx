"use client";
import { useTranslation } from "@/i18n/client";
import type {
  InventoryResponse,
  ResultsResponse,
  SectorEmission,
} from "@/util/types";
import { Box, Card, Heading, HStack, Icon, Tabs, Text } from "@chakra-ui/react";
import { Button } from "@/components/ui/button";
import { MdOpenInNew } from "react-icons/md";
import { useRouter } from "next/navigation";
import { TabHeader } from "@/components/GHGIHomePage/TabHeader";
import { BlueSubtitle } from "@/components/package/Texts/BlueSubtitle";
import type { PopulationAttributes } from "@/models/Population";
import type { InventoryAttributes } from "@/models/Inventory";
import type { TFunction } from "i18next";
import { toKebabCase } from "@/util/helpers";
import { useEffect, useMemo, useState } from "react";
import {
  api,
  useGetCityYearsQuery,
  useGetYearOverYearResultsQuery,
} from "@/services/api";
import { SectorHeader } from "@/components/GHGI/inventory-result/SectorHeader";
import { getSectorsForInventory, SECTORS } from "@/util/constants";
import { isBreakdownEmpty } from "@/util/GHGI/reported-totals";
import { EmptyStateCardContent } from "@/components/GHGI/inventory-result/EmptyStateCardContent";
import { Trans } from "react-i18next/TransWithoutContext";
import ButtonGroupToggle from "@/components/button-group-toggle";
import { MdBarChart, MdTableChart } from "react-icons/md";
import { UseErrorToast } from "@/hooks/Toasts";
import Decimal from "decimal.js";
import { logger } from "@/services/logger";
import ProgressLoader from "../ProgressLoader";

import dynamic from "next/dynamic";
import DeferredReportSection from "./DeferredReportSection";

const EmissionsWidget = dynamic(
  () => import("./inventory-result/EmissionsWidget"),
  { loading: () => <ProgressLoader /> },
);
const TopEmissionsWidget = dynamic(
  () => import("./inventory-result/TopEmissionsWidget"),
  { loading: () => <ProgressLoader /> },
);
const EmissionsForecastSection = dynamic(() =>
  import("./inventory-result/EmissionsForecast/EmissionsForecastSection").then(
    (module) => module.EmissionsForecastSection,
  ),
);
const OtherScope3Section = dynamic(
  () => import("./inventory-result/OtherScope3Section"),
);
const ByActivityView = dynamic(() =>
  import("./inventory-result/ByActivityView").then(
    (module) => module.ByActivityView,
  ),
);
const ByScopeView = dynamic(() => import("./inventory-result/ByScopeView"), {
  loading: () => <ProgressLoader />,
});
const EmissionBySectorTableSection = dynamic(
  () => import("./inventory-result/EmissionBySectorTable"),
  { loading: () => <ProgressLoader /> },
);
const EmissionBySectorChartSection = dynamic(
  () => import("./inventory-result/EmissionBySectorChartSection"),
  {
    loading: () => (
      <Box minH="600px">
        <ProgressLoader />
      </Box>
    ),
  },
);

type InventoryYear = Pick<InventoryAttributes, "year" | "inventoryId">;

enum TableView {
  BY_ACTIVITY = "by-activity",
  BY_SCOPE = "by-scope",
}

function SectorTabs({
  t,
  inventory,
  lng,
  isPublic,
  numberFormat,
  prefetchedResults,
}: {
  t: TFunction;
  inventory: InventoryResponse;
  lng: string;
  isPublic: boolean;
  numberFormat?: string;
  prefetchedResults?: ResultsResponse;
}) {
  const { t: tData } = useTranslation(lng, "data");
  const [selectedTab, setSelectedTab] = useState(SECTORS[0].name);
  const [selectedTableView] = useState<TableView>(TableView.BY_ACTIVITY);
  const getDataForSector = (sectorName: string) =>
    results?.totalEmissions.bySector.find(
      (e) =>
        toKebabCase(e.sectorName).toLowerCase() === toKebabCase(sectorName),
    );

  const { currentData, isLoading: isTopEmissionsResponseLoading } =
    api.useGetResultsQuery(inventory.inventoryId, {
      skip: !!prefetchedResults,
    });
  const results = prefetchedResults ?? currentData;

  const {
    currentData: sectorBreakdown,
    isFetching,
    error,
  } = api.useGetSectorBreakdownQuery({
    inventoryId: inventory!.inventoryId!,
    sector: selectedTab,
    view: "summary",
  });
  const isResultsLoading = isFetching && !sectorBreakdown;

  const { showErrorToast } = UseErrorToast({
    title: t("something-went-wrong"),
    description: t("error-fetching-sector-breakdown"),
  });

  // Show error toast and log error only when error changes
  useEffect(() => {
    if (error) {
      showErrorToast();
      logger.error({ err: error }, "Error fetching sector breakdown:");
    }
  }, [error, showErrorToast]);

  const isEmptyInventory =
    !isResultsLoading && isBreakdownEmpty(sectorBreakdown);

  return (
    <Tabs.Root
      variant="line"
      lazyMount
      defaultValue={SECTORS[0].name}
      onValueChange={(event) => setSelectedTab(event.value)}
    >
      <Tabs.List>
        {getSectorsForInventory(inventory?.inventoryType).map(
          ({ icon, name }, index) => (
            <Tabs.Trigger
              key={index}
              value={name}
              minWidth="200px"
              height="64px"
              fontFamily="heading"
            >
              <Icon
                as={icon}
                height="24px"
                w="24px"
                color={
                  selectedTab === name ? "content.link" : "content.tertiary"
                }
              />
              <Text
                fontFamily="heading"
                fontSize="16"
                lineClamp={2}
                wordBreak="keep-all"
                textAlign="left"
                fontWeight={selectedTab === name ? 600 : 400}
                fontStyle="normal"
                color={
                  selectedTab === name ? "content.link" : "content.tertiary"
                }
              >
                {t(name)}
              </Text>
            </Tabs.Trigger>
          ),
        )}
      </Tabs.List>

      {SECTORS.map(({ icon, name }) => {
        const shouldShowTableByActivity =
          !isEmptyInventory &&
          !isResultsLoading &&
          false && // ON-3126 restore view by activity
          selectedTableView === TableView.BY_ACTIVITY;
        const shouldShowTableByScope =
          name === selectedTab && !!sectorBreakdown && !isEmptyInventory; // &&
        // selectedTableView === TableView.BY_SCOPE; ON-3126 restore view by activity
        return (
          <Tabs.Content value={name} key={name}>
            {isTopEmissionsResponseLoading ? (
              <ProgressLoader />
            ) : (
              <Card.Root p={4}>
                <Card.Header>
                  <HStack>
                    <SectorHeader
                      icon={icon}
                      sectorName={t(name)}
                      dataForSector={getDataForSector(name)}
                      t={t}
                      numberFormat={numberFormat}
                    />
                    <Box flex={1} />
                    {isResultsLoading && <ProgressLoader />}
                  </HStack>
                </Card.Header>
                <Card.Body>
                  <HStack justifyContent="space-between" width="100%">
                    <Text
                      fontFamily="heading"
                      fontSize="title.md"
                      fontWeight="medium"
                    >
                      {t("breakdown-of-sub-sector-emissions")}
                    </Text>
                    {/*<Box paddingBottom={"12px"}>
                      <Selector
                        options={[TableView.BY_ACTIVITY, TableView.BY_SCOPE]}
                        value={selectedTableView}
                        onChange={handleViewChange}
                        t={t}
                      />
                    </Box>
                    {***[ON-3126 restore view by activity]*/}
                  </HStack>
                  {isEmptyInventory && (
                    <EmptyStateCardContent
                      t={t}
                      inventoryId={inventory.inventoryId}
                      width={"1042px"}
                      height={"592px"}
                      isPublic={isPublic}
                    />
                  )}
                  {shouldShowTableByActivity && (
                    <ByActivityView
                      sectorBreakdown={sectorBreakdown!}
                      tData={tData}
                      tDashboard={t}
                      sectorName={name}
                      numberFormat={numberFormat}
                    />
                  )}
                  {shouldShowTableByScope && (
                    <ByScopeView
                      inventoryId={inventory.inventoryId}
                      inventoryType={inventory.inventoryType}
                      data={sectorBreakdown!.byScope}
                      omittedFromTotal={sectorBreakdown!.omittedFromTotal}
                      grossTotalEmissions={
                        new Decimal(sectorBreakdown!.grossTotalEmissions)
                      }
                      tData={tData}
                      tDashboard={t}
                      sectorName={name}
                      numberFormat={numberFormat}
                    />
                  )}
                </Card.Body>
              </Card.Root>
            )}
          </Tabs.Content>
        );
      })}
    </Tabs.Root>
  );
}

function EmissionsBreakdown({
  t,
  inventory,
  lng,
  isPublic,
  numberFormat,
  prefetchedResults,
  deferDetails,
}: {
  t: TFunction;
  inventory: InventoryResponse;
  lng: string;
  isPublic: boolean;
  numberFormat?: string;
  prefetchedResults?: ResultsResponse;
  deferDetails: boolean;
}) {
  return (
    <>
      <BlueSubtitle t={t} text={"sector-data"} />
      <Heading fontSize="headline.sm" fontWeight="semibold" lineHeight="32">
        <Trans
          i18nKey="sector-emissions-in"
          values={{ year: inventory?.year }}
          t={t}
        />
      </Heading>
      <Text
        fontFamily="heading"
        fontWeight="regular"
        fontSize="body.lg"
        color="interactive.control"
        letterSpacing="wide"
      >
        {t("view-total-emissions-data-by-GPC-required-sectors")}
      </Text>
      <SectorTabs
        prefetchedResults={prefetchedResults}
        t={t}
        inventory={inventory}
        lng={lng}
        isPublic={isPublic}
        numberFormat={numberFormat}
      />
      <DeferredReportSection enabled={deferDetails}>
        <OtherScope3Section
          t={t}
          inventoryId={inventory.inventoryId}
          numberFormat={numberFormat}
        />
      </DeferredReportSection>
    </>
  );
}

export function EmissionPerSectors({
  t,
  inventory,
  lng,
  isPublic,
  numberFormat,
  inventories,
}: {
  t: TFunction;
  inventory: InventoryResponse;
  lng: string;
  isPublic: boolean;
  numberFormat?: string;
  inventories?: InventoryYear[];
}) {
  const [selectedView, setSelectedView] = useState("table");

  const { data: yearlyGhgResult, isLoading: isLoadingYearlgyGhg } =
    useGetYearOverYearResultsQuery(inventory.cityId ?? "", {
      skip: !inventory.cityId,
    });

  const { data: cityYears, isLoading } = useGetCityYearsQuery(
    inventory.cityId ?? "",
    { skip: !inventory.cityId || inventories !== undefined },
  );

  const loadingState = isLoading || isLoadingYearlgyGhg;

  const authorizedYears = inventories ?? cityYears?.years;
  const targetYears = useMemo(
    () =>
      new Map(
        authorizedYears?.map(({ inventoryId, year }) => [inventoryId, year]),
      ),
    [authorizedYears],
  );

  const transformedYearOverYearData = useMemo(() => {
    if (yearlyGhgResult && targetYears.size > 0) {
      const yearlyMap: Record<string, SectorEmission[]> = {};
      const response = Object.keys(yearlyGhgResult)
        .map((inventoryId) => {
          const year = targetYears.get(inventoryId);
          if (year === undefined) return null;
          const totalEmissions = yearlyGhgResult[inventoryId].totalEmissions;
          yearlyMap[year] = totalEmissions.totalEmissionsBySector;

          return {
            bySector: [...totalEmissions.totalEmissionsBySector],
            year,
            inventoryId,
          };
        })
        .filter((data) => !!data);

      // taking the response object let's working on getting the percentage increase for each year
      return response
        .map((data) => {
          const yearWithPercentageIncrease = data.bySector.map((sectorData) => {
            // % of gross emissions for this sector, already computed backend-side
            // (ResultsService.ts's calculatePercentage) - see CC-749.
            const totalInventoryPercentage = sectorData.percentage;

            let percentageChange: number | null = null;
            if (data.year - 1 in yearlyMap) {
              const lastYearData = yearlyMap[data.year - 1].find(
                (sector) => sector.sectorName === sectorData.sectorName,
              );

              if (lastYearData) {
                if (BigInt(lastYearData.co2eq) === 0n) {
                  percentageChange = 100;
                } else {
                  const sectorAmount = BigInt(sectorData.co2eq);
                  const lastYearDifference =
                    sectorAmount - BigInt(lastYearData.co2eq);
                  percentageChange = Number(
                    (lastYearDifference * 100n) / BigInt(lastYearData.co2eq),
                  );
                }
              }
            }

            return {
              ...sectorData,
              percentageChange,
              totalInventoryPercentage,
            };
          });

          return {
            ...data,
            bySector: yearWithPercentageIncrease,
          };
        })
        .filter((data) => !!data)
        .sort((a, b) => b.year - a.year);
    }
    return [];
  }, [targetYears, yearlyGhgResult]);

  const options = [
    {
      label: t("table-view"),
      value: "table",
      onClick: () => setSelectedView("table"),
      icon: MdTableChart,
    },
    {
      label: t("chart-view"),
      value: "chart",
      onClick: () => setSelectedView("chart"),
      icon: MdBarChart,
    },
  ];

  return (
    <Box display="flex" flexDirection="column" gap={8} w="full">
      <Card.Root>
        <Card.Body>
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
          >
            <Card.Header padding={0}>
              <Heading size="sm">{t("ghg-by-sector-heading")}</Heading>
            </Card.Header>
            <ButtonGroupToggle options={options} activeOption={selectedView} />
          </Box>
          {loadingState && <ProgressLoader />}
          {!loadingState && transformedYearOverYearData.length === 0 && (
            <EmptyStateCardContent
              t={t}
              inventoryId={inventory.inventoryId}
              width={"1042px"}
              height={"592px"}
              isPublic={isPublic}
            />
          )}
          {
            // if we have data, we can display the table or the chart
            !loadingState && transformedYearOverYearData.length > 0 && (
              <Box pt={6}>
                {selectedView === "table" ? (
                  <EmissionBySectorTableSection
                    lng={lng}
                    data={transformedYearOverYearData}
                    numberFormat={numberFormat}
                  />
                ) : (
                  <EmissionBySectorChartSection
                    data={transformedYearOverYearData}
                    lng={lng}
                    numberFormat={numberFormat}
                  />
                )}
              </Box>
            )
          }
        </Card.Body>
      </Card.Root>
    </Box>
  );
}

export default function ReportResults({
  lng,
  inventory,
  isPublic,
  population,
  prefetchedResults,
  showTabHeader = true,
  context = "inventory",
  inventories,
}: {
  lng: string;
  inventory?: InventoryResponse;
  population?: PopulationAttributes;
  isPublic: boolean;
  prefetchedResults?: ResultsResponse;
  showTabHeader?: boolean;
  context?: "dashboard" | "inventory";
  inventories?: InventoryYear[];
}) {
  const { t } = useTranslation(lng, "dashboard");
  const router = useRouter();

  const { data: userInfo } = api.useGetUserInfoQuery(undefined, {
    skip: isPublic || !inventory,
  });

  if (!inventory) {
    return null;
  }

  const showOpenCCInventories = context === "dashboard" && !isPublic;

  return (
    <Box display="flex" flexDirection="column" gap={8} w="full">
      {showTabHeader && (
        <TabHeader
          t={t}
          inventory={inventory}
          title={"tab-emission-inventory-results-title"}
          isPublic={isPublic}
          showActionButtons={false}
          inventories={inventories}
        />
      )}

      {showOpenCCInventories && (
        <HStack justifyContent="space-between" mb={2}>
          <Text color="content.link">{t("inventories")}</Text>
          <Button
            onClick={() => {
              router.push(`/cities/${inventory.cityId}/GHGI`);
            }}
            variant="outline"
            borderColor="border.neutral"
            color="content.primary"
          >
            <Text>{t("open-cc-inventories")}</Text>
            <MdOpenInNew />
          </Button>
        </HStack>
      )}

      <BlueSubtitle t={t} text={"overview"} />
      <Heading fontSize="headline.sm" fontWeight="semibold" lineHeight="32">
        <Trans
          i18nKey="total-emissions-in"
          values={{ year: inventory?.year }}
          t={t}
        ></Trans>
      </Heading>
      <Text
        fontWeight="regular"
        fontSize="body.lg"
        color="interactive.control"
        letterSpacing="wide"
      >
        {t("see-your-citys-emissions")}
      </Text>
      <HStack my={4} alignItems={"start"}>
        <EmissionsWidget
          t={t}
          inventory={inventory}
          population={population}
          numberFormat={userInfo?.numberFormat}
        />
        <TopEmissionsWidget
          prefetchedResults={prefetchedResults}
          t={t}
          inventory={inventory}
          isPublic={isPublic}
          numberFormat={userInfo?.numberFormat}
        />
      </HStack>
      <DeferredReportSection enabled={context === "dashboard"}>
        <EmissionsForecastSection
          inventoryId={inventory.inventoryId}
          t={t}
          lng={lng}
          numberFormat={userInfo?.numberFormat}
        />
      </DeferredReportSection>
      <EmissionPerSectors
        inventories={inventories}
        t={t}
        inventory={inventory}
        lng={lng}
        isPublic={isPublic}
        numberFormat={userInfo?.numberFormat}
      />
      <EmissionsBreakdown
        deferDetails={context === "dashboard"}
        prefetchedResults={prefetchedResults}
        t={t}
        inventory={inventory}
        lng={lng}
        isPublic={isPublic}
        numberFormat={userInfo?.numberFormat}
      />
    </Box>
  );
}
