"use client";

import {
  Box,
  chakra,
  HStack,
  Icon,
  Skeleton,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { TFunction } from "i18next";
import type { IconType } from "react-icons";
import {
  LuArrowRight,
  LuBuilding2,
  LuChartColumn,
  LuFilePlus2,
  LuFileText,
  LuLayoutDashboard,
  LuLink,
  LuLock,
  LuSettings,
} from "react-icons/lu";

import {
  defaultConceptNoteName,
  useStartBlankConceptNote,
} from "@/components/ConceptNoteDashboard/start-concept-note";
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
  const sectorsId = useId();

  if (isLoading) {
    return (
      <VStack align="stretch" gap={2} data-testid="screen-preview-loading">
        <Skeleton h="44px" borderRadius="8px" />
        <Skeleton h="12px" />
        <Skeleton h="12px" w="70%" />
      </VStack>
    );
  }
  if (isError || !data) {
    return (
      <Text fontSize="13px" lineHeight="20px" color="content.tertiary">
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
      <Text fontSize="13px" lineHeight="20px" color="content.tertiary">
        {t("screen-preview-no-emissions")}
      </Text>
    );
  }

  return (
    <VStack align="stretch" gap={3} data-testid="screen-preview-numbers">
      <HStack
        justify="space-between"
        align="baseline"
        gap={3}
        px={3}
        py={2}
        borderRadius="8px"
        bg="background.backgroundLight"
      >
        <Text fontSize="12px" lineHeight="16px" color="content.tertiary">
          {t("screen-preview-total")}
        </Text>
        <Text
          fontFamily="heading"
          fontSize="20px"
          lineHeight="28px"
          fontWeight="semibold"
          color="content.primary"
          css={{ fontVariantNumeric: "tabular-nums" }}
        >
          {convertKgToTonnes(total, numberFormat)}
        </Text>
      </HStack>
      {sectors.length > 0 && (
        <Box>
          <Text
            id={sectorsId}
            fontSize="12px"
            lineHeight="16px"
            fontWeight="semibold"
            color="content.tertiary"
            mb={2}
          >
            {t("screen-preview-sectors")}
          </Text>
          <VStack
            as="ul"
            align="stretch"
            gap={2}
            listStyleType="none"
            m={0}
            p={0}
            aria-labelledby={sectorsId}
          >
            {sectors.map((sector) => (
              <Box as="li" key={sector.sectorName}>
                <HStack fontSize="13px" lineHeight="20px" gap={2}>
                  <Text color="content.secondary" flex={1} minW={0} truncate>
                    {sector.sectorName}
                  </Text>
                  <Text
                    color="content.primary"
                    fontWeight="semibold"
                    flexShrink={0}
                    css={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {convertKgToTonnes(sector.co2eq, numberFormat)}
                  </Text>
                  <Text
                    color="content.tertiary"
                    w="36px"
                    textAlign="right"
                    flexShrink={0}
                    css={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {sector.percentage}%
                  </Text>
                </HStack>
                <Box
                  mt={1}
                  h="4px"
                  borderRadius="full"
                  bg="background.neutral"
                  overflow="hidden"
                  aria-hidden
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
        </Box>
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
  const screenModuleName = screenModule(preview.screen);
  const cityId = target.ok ? target.city?.cityId : undefined;
  const needsAccess = !!screenModuleName && !!cityId;
  const access = api.useGetCityModuleAccessQuery(
    {
      cityId: cityId ?? "",
      moduleId: screenModuleName ? Modules[screenModuleName].id : "",
    },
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
  onNavigate?: (href: string) => void;
}

type RowVariant = "default" | "primary" | "disabled";

const ROW_TILE: Record<RowVariant, { bg: string; color: string }> = {
  default: { bg: "content.link/8", color: "content.link" },
  primary: { bg: "base.light/16", color: "base.light" },
  disabled: { bg: "background.neutral", color: "content.tertiary" },
};

/** Icon tile, one-line title, context line and trailing arrow; the whole row opens the screen. */
function PreviewRow({
  icon,
  title,
  context,
  variant = "default",
  busy = false,
  onOpen,
}: {
  icon: IconType;
  title: string;
  context?: ReactNode;
  variant?: RowVariant;
  /** Disables the row and swaps the arrow for a spinner while it works. */
  busy?: boolean;
  onOpen?: () => void;
}) {
  const interactive = variant !== "disabled" && Boolean(onOpen);
  const primary = variant === "primary";
  const tile = ROW_TILE[variant];
  const content = (
    <>
      <Box
        display="flex"
        alignItems="center"
        justifyContent="center"
        boxSize="36px"
        borderRadius="8px"
        bg={tile.bg}
        color={tile.color}
        flexShrink={0}
        aria-hidden
      >
        <Icon as={icon} boxSize="18px" />
      </Box>
      <Box flex={1} minW={0} textAlign="left">
        <Text
          fontFamily="heading"
          fontSize="14px"
          lineHeight="20px"
          fontWeight="semibold"
          color={primary ? "base.light" : "content.primary"}
          truncate={variant === "default"}
        >
          {title}
        </Text>
        {context && (
          <Text
            fontSize="12px"
            lineHeight="16px"
            mt="2px"
            color={
              primary
                ? "base.light"
                : variant === "disabled"
                  ? "content.secondary"
                  : "content.tertiary"
            }
            truncate={variant === "default"}
          >
            {context}
          </Text>
        )}
      </Box>
      <Box
        className="preview-row-arrow"
        display="flex"
        alignItems="center"
        justifyContent="center"
        boxSize="28px"
        borderRadius="full"
        flexShrink={0}
        bg={primary ? "base.light/16" : "transparent"}
        color={
          primary
            ? "base.light"
            : variant === "disabled"
              ? "content.tertiary"
              : "content.link"
        }
        transition="transform 0.15s ease, background 0.15s ease, color 0.15s ease"
        aria-hidden
      >
        {busy ? (
          <Spinner size="xs" />
        ) : (
          <Icon
            as={variant === "disabled" ? LuLock : LuArrowRight}
            boxSize={4}
          />
        )}
      </Box>
    </>
  );

  const layout = {
    display: "flex",
    alignItems: primary || variant === "disabled" ? "flex-start" : "center",
    gap: 3,
    w: "full",
    minH: "56px",
    px: 3,
    py: primary ? 3 : 2,
  } as const;

  if (!interactive) return <Box {...layout}>{content}</Box>;

  return (
    <chakra.button
      type="button"
      onClick={onOpen}
      disabled={busy}
      aria-busy={busy || undefined}
      {...layout}
      bg={primary ? "content.link" : "transparent"}
      border={0}
      borderRadius="11px"
      cursor={busy ? "progress" : "pointer"}
      transition="background 0.15s ease"
      _hover={{
        bg: primary ? "content.link" : "content.link/4",
        // Darken the primary row so white text keeps its contrast on hover.
        boxShadow: primary
          ? "inset 0 0 0 999px rgba(0, 0, 31, 0.14)"
          : undefined,
        "& .preview-row-arrow": {
          bg: primary ? "base.light/24" : "content.link",
          color: "base.light",
          transform: "translateX(2px)",
        },
      }}
      _focusVisible={{
        outline: "2px solid",
        outlineColor: primary ? "base.light" : "content.link",
        outlineOffset: "-3px",
      }}
    >
      {content}
    </chakra.button>
  );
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

  const isNewNote = preview.screen === "new_concept_note";
  const title =
    preview.screen === "inventory_review" ||
    preview.screen === "inventory_results"
      ? t(`screen-${preview.screen}`)
      : preview.title;
  const place =
    target?.ok && target.city
      ? [target.city.name, target.year].filter(Boolean).join(" · ")
      : null;
  // A visible link's scope is often its own title; never repeat the title.
  const scope =
    target?.ok && target.link?.scope && target.link.scope !== title
      ? target.link.scope
      : null;
  const context = place ?? scope ?? t(`screen-${preview.screen}`);
  const showInventoryNumbers =
    target?.ok &&
    Boolean(target.inventoryId) &&
    INVENTORY_NUMBER_SCREENS.has(preview.screen);
  const showYears =
    target?.ok &&
    preview.screen === "city_inventories" &&
    Boolean(target.city?.inventories.length);

  const startNote = useStartBlankConceptNote();
  const { data: noteCity } = api.useGetCityQuery(
    target?.ok && target.city ? target.city.cityId : "",
    { skip: !isNewNote || !target?.ok || !target.city },
  );
  const [creating, setCreating] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);
  const creatingRef = useRef(false);

  const go = (href: string) => {
    onNavigate?.(href);
    router.push(href);
  };
  const open = () => {
    if (!target?.ok) return;
    go(target.href);
  };
  // A new concept note is created here and opened straight in its workspace.
  const createNote = async () => {
    if (!target?.ok || !target.city || creatingRef.current) return;
    const cityId = target.city.cityId;
    creatingRef.current = true;
    setCreating(true);
    setCreateFailed(false);
    try {
      const runId = await startNote({
        cityId,
        name: defaultConceptNoteName(lng, t("screen-preview-untitled-note")),
        projectId: noteCity?.projectId ?? null,
      });
      go(`/${lng}/cities/${cityId}/concept-notes/${runId}`);
    } catch {
      setCreateFailed(true);
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const unavailable = !isLoading && !target?.ok;
  const primary = Boolean(isNewNote && target?.ok);

  return (
    <Box
      border="1px solid"
      borderColor={
        primary
          ? "content.link"
          : unavailable
            ? "border.overlay"
            : "border.neutral"
      }
      borderRadius="12px"
      bg={unavailable ? "background.backgroundLight" : "base.light"}
      overflow="hidden"
      flexShrink={0}
      transition="border-color 0.15s ease"
      _hover={
        unavailable || primary ? undefined : { borderColor: "content.link/40" }
      }
      data-testid="clima-screen-preview"
    >
      {isLoading ? (
        <HStack gap={3} minH="56px" px={3} py={2}>
          <Skeleton boxSize="36px" borderRadius="8px" flexShrink={0} />
          <VStack align="stretch" gap={2} flex={1}>
            <Skeleton h="12px" w="62%" />
            <Skeleton h="12px" w="38%" />
          </VStack>
        </HStack>
      ) : !target?.ok ? (
        <PreviewRow
          icon={screenIcon(preview.screen)}
          title={title}
          context={t(`screen-preview-${target?.reason ?? "unknown_city"}`)}
          variant="disabled"
        />
      ) : primary ? (
        <PreviewRow
          icon={LuFilePlus2}
          title={t("screen-preview-start-concept-note")}
          context={
            creating
              ? t("screen-preview-creating-note")
              : createFailed
                ? t("screen-preview-create-note-failed")
                : target.city
                  ? t("screen-preview-new-concept-note", {
                      city: target.city.name,
                      interpolation: { escapeValue: false },
                    })
                  : undefined
          }
          variant="primary"
          busy={creating}
          onOpen={target.city ? createNote : open}
        />
      ) : (
        <>
          <PreviewRow
            icon={screenIcon(preview.screen)}
            title={title}
            context={context}
            onOpen={open}
          />
          {showYears && target.city && (
            <Text
              px={3}
              pb={3}
              pl="60px"
              fontSize="13px"
              lineHeight="20px"
              color="content.secondary"
            >
              {t("screen-preview-inventory-years", {
                years: target.city.inventories
                  .map(({ year }) => year)
                  .sort((a, b) => b - a)
                  .join(", "),
              })}
            </Text>
          )}
          {showInventoryNumbers && target.inventoryId && (
            <Box px={3} pb={3}>
              <InventoryNumbers
                inventoryId={target.inventoryId}
                numberFormat={userInfo?.numberFormat}
                t={t}
              />
            </Box>
          )}
        </>
      )}
    </Box>
  );
}
