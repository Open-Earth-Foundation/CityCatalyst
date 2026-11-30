import { Box, Card, Center, Heading, Table } from "@chakra-ui/react";
import { TFunction } from "i18next";
import type {
  InventoryResponse,
  ResultsResponse,
  SectorEmission,
  TopEmission,
} from "@/util/types";
import {
  capitalizeFirstLetter,
  formatEmissionsOrRemoval,
  formatNumber,
  toKebabCase,
} from "@/util/helpers";
import { api } from "@/services/api";
import {
  SegmentedProgress,
  SegmentedProgressValues,
} from "@/components/SegmentedProgress";
import { EmptyStateCardContent } from "@/components/GHGI/inventory-result/EmptyStateCardContent";
import { allSectorColors, SECTORS } from "@/util/constants";

import {
  ProgressCircleRing,
  ProgressCircleRoot,
} from "@/components/ui/progress-circle";
import { ButtonSmall } from "@/components/package/Texts/Button";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";

const EmissionsTable = ({
  topEmissions,
  t,
  numberFormat,
}: {
  topEmissions: TopEmission[];
  t: TFunction;
  numberFormat?: string;
}) => {
  return (
    <Table.Root my={4} variant="outline">
      <Table.Header
        textTransform="uppercase"
        backgroundColor="background.backgroundLight"
      >
        <Table.Row>
          <Table.ColumnHeader>
            <ButtonSmall>{t("subsector")}</ButtonSmall>
          </Table.ColumnHeader>
          <Table.ColumnHeader>
            <ButtonSmall>{t("total-emissions-CO2eq")}</ButtonSmall>
          </Table.ColumnHeader>
          <Table.ColumnHeader>
            <ButtonSmall>{t("%-of-emissions")}</ButtonSmall>
          </Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {(topEmissions || []).map((emission, index) => (
          <Table.Row key={index}>
            <Table.Cell css={{ maxWidth: "50%", wordBreak: "break-word" }}>
              <BodyMedium>{t(toKebabCase(emission.subsectorName))}</BodyMedium>
              <BodySmall>
                {`${capitalizeFirstLetter(t("scope"))} ${t(toKebabCase(emission.scopeName))} - ${t(toKebabCase(emission.sectorName))}`}
              </BodySmall>
            </Table.Cell>
            <Table.Cell>
              <BodyMedium>
                {formatEmissionsOrRemoval(
                  emission.co2eq,
                  numberFormat,
                  t("removed"),
                )}
              </BodyMedium>
            </Table.Cell>
            <Table.Cell>
              <BodyMedium>
                {emission.percentage === null
                  ? t("removal")
                  : `${formatNumber(emission.percentage, numberFormat)}%`}
              </BodyMedium>
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

const TopEmissionsWidget = ({
  t,
  inventory,
  isPublic,
  numberFormat,
  prefetchedResults,
}: {
  t: TFunction<"translation", undefined>;
  inventory?: InventoryResponse;
  isPublic: boolean;
  prefetchedResults?: ResultsResponse;
  numberFormat?: string;
}) => {
  const { currentData, isLoading: isTopEmissionsResponseLoading } =
    api.useGetResultsQuery(inventory?.inventoryId ?? "", {
      skip: !!prefetchedResults || !inventory?.inventoryId,
    });
  const results = prefetchedResults ?? currentData;

  function getPercentagesForProgress(): SegmentedProgressValues[] {
    const bySector: SectorEmission[] = results?.totalEmissions.bySector ?? [];
    return SECTORS.map(({ name }) => {
      const sector = bySector.find((sector) => sector.sectorName === name)!;
      return {
        name,
        value: sector?.co2eq || 0,
        percentage: sector?.percentage || 0,
      } as SegmentedProgressValues;
    });
  }

  if (isTopEmissionsResponseLoading) {
    return (
      <Card.Root
        marginLeft={"4"}
        backgroundColor={"white"}
        p={4}
        w="full"
        h={450}
      >
        <Card.Body>
          <Center w="full" h="full">
            <ProgressCircleRoot value={null} size="md">
              <ProgressCircleRing cap="round" />
            </ProgressCircleRoot>
          </Center>
        </Card.Body>
      </Card.Root>
    );
  } else if (
    !results ||
    !results.totalEmissions ||
    results.totalEmissions.total === null ||
    results.totalEmissions.total === undefined ||
    !results.totalEmissions.bySector ||
    !Array.isArray(results.totalEmissions.bySector) ||
    results.totalEmissions.bySector.length === 0
  ) {
    return (
      <Card.Root width={"713px"} height={"448px"}>
        <Card.Header>
          <Heading size="sm">{t("top-emissions")}</Heading>
        </Card.Header>
        <Card.Body>
          <EmptyStateCardContent
            width={"665px"}
            height={"344px"}
            t={t}
            inventoryId={inventory?.inventoryId}
            isPublic={isPublic}
          />
        </Card.Body>
      </Card.Root>
    );
  } else {
    return (
      <Card.Root marginLeft={1} backgroundColor="white">
        <Card.Header>
          <Heading size="sm" my={4}>
            {t("total-emissions")}
          </Heading>
        </Card.Header>
        <Card.Body>
          <SegmentedProgress
            values={getPercentagesForProgress()}
            total={results?.totalEmissions.total}
            t={t}
            colors={allSectorColors}
            showLabels
            showHover
            numberFormat={numberFormat}
          />
          <Box>
            <Heading size="sm" marginTop={10} marginBottom={4}>
              {t("top-emissions")}
            </Heading>
          </Box>
          <EmissionsTable
            topEmissions={results?.topEmissions?.bySubSector?.slice(0, 3) ?? []}
            t={t}
            numberFormat={numberFormat}
          />
        </Card.Body>
      </Card.Root>
    );
  }
};

export default TopEmissionsWidget;
