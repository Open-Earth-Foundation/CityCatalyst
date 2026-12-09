"use client";

import { Box, HStack, Icon, Skeleton, Text, VStack } from "@chakra-ui/react";
import { useRouter } from "next/navigation";
import type { TFunction } from "i18next";
import type { IconType } from "react-icons";
import {
  LuArrowUpRight,
  LuBuilding2,
  LuChartColumn,
  LuFilePlus2,
  LuFileText,
  LuLayoutDashboard,
  LuLink,
  LuSettings,
} from "react-icons/lu";

import { ReviewButton as Button } from "@/components/ConceptNoteWorkspace/review-button";
import { api } from "@/services/api";
import {
  INVENTORY_NUMBER_SCREENS,
  screenModule,
  type ClimaScreen,
  type ScreenPreview,
} from "@/util/clima-screens";
import { Modules } from "@/util/constants";
import { convertKgToTonnes, toDecimal } from "@/util/helpers";

import {
  accessibleCities,
  resolveScreenTarget,
  type ResolvedScreenTarget,
  type VisibleLink,
} from "./screen-context";

const MAX_SECTORS = 4;

function screenIcon(screen: ClimaScreen): IconType {
  if (screen === "new_concept_note") return LuFilePlus2;
  if (screen === "concept_notes") return LuFileText;
  if (screen === "visible_link") return LuLink;
  if (screen === "cities" || screen === "city_inventories") return LuBuilding2;
  if (screen === "city_dashboard") return LuLayoutDashboard;
  if (screen.startsWith("settings")) return LuSettings;
  return LuChartColumn;
}

/** Real totals for an inventory preview, read from the inventory results API. */
function InventoryNumbers({
  inventoryId,
  numberFormat,
  t,
}: {
  inventoryId: string;
  numberFormat?: string;
  t: TFunction;
}) {
  const { data, isLoading, isError } = api.useGetResultsQuery(inventoryId);

  if (isLoading) {
    return (
      <VStack align="stretch" gap={2} data-testid="screen-preview-loading">
        <Skeleton h="28px" w="40%" />
        <Skeleton h="12px" />
        <Skeleton h="12px" />
      </VStack>
    );
  }
  if (isError || !data) {
    return (
      <Text fontSize="body.sm" color="content.tertiary">
        {t("screen-preview-numbers-unavailable")}
      </Text>
    );
  }

  const total = toDecimal(data.totalEmissions.total);
  const sectors = [...data.totalEmissions.bySector]
    .filter((sector) => toDecimal(sector.co2eq)?.isPositive())
    .sort((a, b) => (b.percentage ?? 0) - (a.percentage ?? 0))
    .slice(0, MAX_SECTORS);

  if (!total || total.isZero()) {
    return (
      <Text fontSize="body.sm" color="content.tertiary">
        {t("screen-preview-no-emissions")}
      </Text>
    );
  }

  return (
    <VStack align="stretch" gap={3} data-testid="screen-preview-numbers">
      <Box>
        <Text fontSize="label.sm" color="content.tertiary">
          {t("screen-preview-total")}
        </Text>
        <Text
          fontFamily="heading"
          fontSize="headline.sm"
          fontWeight="semibold"
          color="content.primary"
        >
          {convertKgToTonnes(total, numberFormat)}
        </Text>
      </Box>
      {sectors.length > 0 && (
        <VStack
          as="ul"
          align="stretch"
          gap={2}
          listStyleType="none"
          aria-label={t("screen-preview-sectors")}
        >
          {sectors.map((sector) => (
            <Box as="li" key={sector.sectorName}>
              <HStack justify="space-between" fontSize="body.sm" gap={3}>
                <Text color="content.secondary" truncate>
                  {sector.sectorName}
                </Text>
                <Text color="content.primary" flexShrink={0}>
                  {convertKgToTonnes(sector.co2eq, numberFormat)}
                  {" · "}
                  {sector.percentage}%
                </Text>
              </HStack>
              <Box
                mt={1}
                h="6px"
                borderRadius="full"
                bg="background.neutral"
                overflow="hidden"
              >
                <Box
                  h="full"
                  w={`${Math.min(100, Math.max(2, sector.percentage ?? 0))}%`}
                  bg="interactive.secondary"
                  borderRadius="full"
                />
              </Box>
            </Box>
          ))}
        </VStack>
      )}
    </VStack>
  );
}

/**
 * Resolves a preview against the user's cities. `/user/cities` lists direct
 * memberships only, so a city reached through a project or platform role is
 * checked with the authenticated city-years read before it is rejected.
 */
export function useScreenTarget(
  preview: ScreenPreview,
  lng: string,
  links: VisibleLink[],
): { target: ResolvedScreenTarget | null; isLoading: boolean } {
  const { data: citiesAndYears, isLoading: citiesLoading } =
    api.useGetCitiesAndYearsQuery();
  const cities = accessibleCities(citiesAndYears);
  const fixedScreen = preview.screen !== "visible_link";
  const knownCity = preview.cityId
    ? cities.some(({ cityId }) => cityId === preview.cityId)
    : !preview.inventoryId ||
      cities.some(({ inventories }) =>
        inventories.some(
          ({ inventoryId }) => inventoryId === preview.inventoryId,
        ),
      );
  const needsLookup = fixedScreen && !citiesLoading && !knownCity;
  // Inventory-only previews name their city through the inventory itself.
  const { data: inventory, isLoading: inventoryLoading } =
    api.useGetInventoryQuery(preview.inventoryId ?? "", {
      skip: !needsLookup || Boolean(preview.cityId) || !preview.inventoryId,
    });
  const lookupCityId = preview.cityId ?? inventory?.cityId;
  const { data: cityYears, isLoading: cityLoading } = api.useGetCityYearsQuery(
    lookupCityId ?? "",
    { skip: !needsLookup || !lookupCityId },
  );

  const isLoading =
    citiesLoading || (needsLookup && (inventoryLoading || cityLoading));
  const allCities = cityYears
    ? [
        ...cities,
        ...accessibleCities([
          {
            city: cityYears.city,
            enabledModuleIds: cityYears.enabledModuleIds,
            years: [...cityYears.years].sort((a, b) => a.year - b.year),
          },
        ]),
      ]
    : cities;
  const target = resolveScreenTarget(preview, {
    lng,
    cities: allCities,
    links,
  });
  const module = screenModule(preview.screen);
  const cityId = target.ok ? target.city?.cityId : undefined;
  const needsAccess = !!module && !!cityId;
  const access = api.useGetCityModuleAccessQuery(
    { cityId: cityId ?? "", moduleId: module ? Modules[module].id : "" },
    { skip: !needsAccess, refetchOnMountOrArgChange: true },
  );
  if (isLoading || (needsAccess && access.isFetching)) {
    return { target: null, isLoading: true };
  }
  if (needsAccess && !access.currentData?.hasAccess) {
    return {
      target: {
        ok: false,
        reason: access.isError ? "module_unverified" : "module_unavailable",
      },
      isLoading: false,
    };
  }
  return { target, isLoading: false };
}

interface ScreenPreviewCardProps {
  preview: ScreenPreview;
  links: VisibleLink[];
  lng: string;
  t: TFunction;
  onNavigate?: () => void;
}

/** A tool-requested screen: what it will show, checked against the user's cities. */
export function ScreenPreviewCard({
  preview,
  links,
  lng,
  t,
  onNavigate,
}: ScreenPreviewCardProps) {
  const router = useRouter();
  const { target, isLoading } = useScreenTarget(preview, lng, links);
  const { data: userInfo } = api.useGetUserInfoQuery();

  const subtitle =
    target?.ok && target.city
      ? [target.city.name, target.year].filter(Boolean).join(" · ")
      : null;
  const isNewNote = preview.screen === "new_concept_note";
  const title =
    preview.screen === "inventory_review" ||
    preview.screen === "inventory_results"
      ? t(`screen-${preview.screen}`)
      : preview.title;

  const open = () => {
    if (!target?.ok) return;
    router.push(target.href);
    onNavigate?.();
  };

  return (
    <Box
      border="1px solid"
      borderColor="border.neutral"
      borderRadius="rounded"
      bg="base.light"
      overflow="hidden"
      flexShrink={0}
      data-testid="clima-screen-preview"
    >
      <HStack
        gap={3}
        px={4}
        py={3}
        borderBottom="1px solid"
        borderColor="border.neutral"
        bg="background.backgroundLight"
      >
        <Box
          display="flex"
          alignItems="center"
          justifyContent="center"
          boxSize="32px"
          borderRadius="md"
          bg="content.link/8"
          color="content.link"
          flexShrink={0}
        >
          <Icon as={screenIcon(preview.screen)} boxSize={4} />
        </Box>
        <Box flex={1} minW={0}>
          <Text
            fontSize="body.md"
            fontWeight="semibold"
            color="content.primary"
            truncate
          >
            {title}
          </Text>
          <Text fontSize="label.sm" color="content.tertiary" truncate>
            {subtitle ??
              ((target?.ok && target.link?.scope) ||
                t(`screen-${preview.screen}`))}
          </Text>
        </Box>
      </HStack>

      <VStack align="stretch" gap={3} px={4} py={3}>
        {isLoading ? (
          <Skeleton h="16px" w="60%" />
        ) : !target?.ok ? (
          <Text fontSize="body.sm" color="content.tertiary">
            {t(`screen-preview-${target?.reason ?? "unknown_city"}`)}
          </Text>
        ) : (
          <>
            {target.inventoryId &&
              INVENTORY_NUMBER_SCREENS.has(preview.screen) && (
                <InventoryNumbers
                  inventoryId={target.inventoryId}
                  numberFormat={userInfo?.numberFormat}
                  t={t}
                />
              )}
            {isNewNote && target.city && (
              <Text fontSize="body.sm" color="content.secondary">
                {t("screen-preview-new-concept-note", {
                  city: target.city.name,
                  interpolation: { escapeValue: false },
                })}
              </Text>
            )}
            {preview.screen === "city_inventories" && target.city && (
              <Text fontSize="body.sm" color="content.secondary">
                {t("screen-preview-inventory-years", {
                  years: target.city.inventories
                    .map(({ year }) => year)
                    .sort((a, b) => b - a)
                    .join(", "),
                })}
              </Text>
            )}
            <HStack justify="flex-end">
              <Button
                size="sm"
                variant={isNewNote ? "solid" : "outline"}
                onClick={open}
                aria-label={t("screen-preview-open-label", {
                  title,
                  interpolation: { escapeValue: false },
                })}
              >
                {isNewNote
                  ? t("screen-preview-start-concept-note")
                  : t("screen-preview-open")}
                <Icon as={isNewNote ? LuFilePlus2 : LuArrowUpRight} />
              </Button>
            </HStack>
          </>
        )}
      </VStack>
    </Box>
  );
}
