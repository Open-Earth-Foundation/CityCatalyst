"use client";
import React, { useMemo, useState } from "react";
import {
  Box,
  Button,
  chakra,
  Grid,
  HStack,
  Icon,
  Link,
  Text,
  VStack,
} from "@chakra-ui/react";
import NextLink from "next/link";
import { LuArrowRight, LuChevronDown, LuChevronUp } from "react-icons/lu";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";
import { TitleLarge, TitleMedium } from "@/components/package/Texts/Title";
import { FOCUS_RING } from "@/app/[lng]/cities/[cityId]/MEED/focusRing";
import { cityFromSlug } from "../../_lib/useTrack";
import { useDemoT } from "../../_lib/useDemoT";
import { SCREEN_IDS, trackHref } from "../../_lib/hrefs";
import { pick } from "../../_lib/localized";
import {
  GPC_SECTORS,
  MITIGATION_CO_BENEFITS,
  SHIFT_KINDS,
  SHIFT_SECTORS,
  sectorShares,
  shiftRows,
  type ShiftRow,
} from "../../_lib/mitigationNext";
import { DemoHero, HeroLink } from "../DemoHero";
import { TrackTabs } from "../TrackTabs";
import { ConceptNotice } from "../ConceptNotice";
import { countSelected, FacetFilters } from "./FacetPanel";
import { FiltersToggle, useFilterPanel } from "./LiveFilters";
import { ListBox, RowFact } from "./RankedActionsTable";
import { Level } from "./Level";
import {
  ChoiceMenu,
  FilterChip,
  useSearchParam,
  useUrlSelection,
  writeSearchParams,
} from "./ListControls";
import {
  formatTonnes,
  GPC_ICON,
  REDUCTION_TONE,
  SECTOR_ICON,
  ShiftDrawer,
} from "./ShiftDrawer";
import { TextLink } from "./TextLink";
import { matchesFacets, selectionIsEmpty, type Facet } from "./facets";

type SortKey = "priority" | "timeline";
const SORT_KEYS: SortKey[] = ["priority", "timeline"];
const TIMELINE_ORDER = { "5-10 years": 0, ">10 years": 1, none: 2 };
const FACET_KEYS = ["sector", "kind", "reduction", "timeline", "benefit"];
/** The shifts the list sets apart, as the adaptation list does. */
const START_COUNT = 3;

const scrollTo = (id: string) =>
  requestAnimationFrame(() =>
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" }),
  );

/**
 * BR-M1 — the mitigation home on the same kit as adaptation (review round
 * 3). What the list orders is the shift; its interventions wait in the
 * detail. Same page shape: a short band, the city's top emitting sectors,
 * then one list with one Filters button and one sort. Values are
 * illustrative until the mitigation method is final.
 */
export function MitigationHomeNext({
  lng,
  citySlug,
}: {
  lng: string;
  citySlug: string;
}) {
  const track = "mitigation" as const;
  const city = cityFromSlug(citySlug);
  const { t } = useDemoT(lng);
  const sectorLabel = (k: string) => t(`m-sector-${k}`);
  const bankSector = (k: string) => t(`m-bsector-${k}`);

  const rows = useMemo(() => shiftRows(city), [city]);
  const panel = useFilterPanel();
  const shares = useMemo(() => sectorShares(city), [city]);
  const topSectors = [...GPC_SECTORS]
    .sort((a, b) => shares[b] - shares[a])
    .slice(0, 3);

  const timelineOf = (r: ShiftRow) => r.shift.timeline ?? "none";
  const facets: Facet<ShiftRow>[] = [
    {
      key: "sector",
      title: t("next-filter-sectors"),
      options: SHIFT_SECTORS.map((k) => ({ value: k, label: bankSector(k) })),
      values: (r) => [r.sector],
      chip: (o) => o.label,
    },
    {
      key: "kind",
      title: t("m-next-filter-kind"),
      options: SHIFT_KINDS.map((k) => ({
        value: k,
        label: t(`m-kind-${k}`),
      })),
      values: (r) => [r.shift.kind],
      chip: (o) => o.label,
    },
    {
      key: "reduction",
      title: t("m-next-fact-reduction"),
      options: ["high", "medium", "low"].map((k) => ({
        value: k,
        label: t(`m-next-reduction-${k}`),
      })),
      values: (r) => [r.reduction],
      chip: (o) => o.label,
    },
    {
      key: "timeline",
      title: t("m-next-fact-timeline"),
      options: ["5-10 years", ">10 years", "none"].map((k) => ({
        value: k,
        label: t(`m-next-timeline-${k}`),
      })),
      values: (r) => [timelineOf(r)],
      chip: (o) => o.label,
    },
    {
      // Present when any intervention of the shift delivers it.
      key: "benefit",
      title: t("next-filter-cobenefits"),
      options: MITIGATION_CO_BENEFITS.filter((k) =>
        rows.some((r) => r.coBenefits[k]),
      ).map((k) => ({ value: k, label: t(`m-cb-${k}`) })),
      values: (r) => Object.keys(r.coBenefits),
      chip: (o) => o.label,
    },
  ];
  const [selected, setSelected] = useUrlSelection(FACET_KEYS);

  const urlSort = useSearchParam("sort");
  const urlDir = useSearchParam("dir");
  const sort: SortKey = SORT_KEYS.includes(urlSort as SortKey)
    ? (urlSort as SortKey)
    : "priority";
  const reversed = urlDir === "rev";
  const by = (r: ShiftRow) =>
    sort === "timeline" ? TIMELINE_ORDER[timelineOf(r)] : r.rank;
  const visible = rows
    .filter((r) => matchesFacets(r, facets, selected))
    .sort(
      (a, b) =>
        (sort !== "priority" && reversed ? -1 : 1) * (by(a) - by(b)) ||
        a.rank - b.rank,
    );

  const urlShift = useSearchParam("shift");
  const [openState, setOpenState] = useState<string | null | undefined>(
    undefined,
  );
  const openId = openState !== undefined ? openState : urlShift;
  const setOpenId = (id: string | null) => {
    setOpenState(id);
    writeSearchParams({ shift: id });
  };
  const openRow = rows.find((r) => r.shift.id === openId) ?? null;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const grouped =
    sort === "priority" &&
    selectionIsEmpty(selected) &&
    visible.length > START_COUNT;

  const active = facets.flatMap((f) =>
    (selected[f.key] ?? []).map((v) => {
      const option = f.options.find((o) => o.value === v) ?? {
        value: v,
        label: v,
      };
      return {
        facet: f,
        value: v,
        optionLabel: option.label,
        label: f.chip ? f.chip(option) : `${f.title}: ${option.label}`,
      };
    }),
  );
  const emissionsHref = trackHref(lng, city.slug, track, "emissions");

  // One row, as on the adaptation list: the name, where it sits and three
  // readings. It opens in place; the detail panel is one step further.
  const shiftRow = (row: ShiftRow, featured: boolean, first: boolean) => {
    const { shift } = row;
    const name = pick(shift.name, lng);
    const expanded = expandedId === shift.id;
    return (
      <Box
        key={shift.id}
        data-testid="shift-row"
        data-shift-id={shift.id}
        position="relative"
        borderTopWidth={first ? "0" : "1px"}
        borderColor="border.overlay"
        px={{ base: "l", md: "xl" }}
        py={featured ? "l" : "m"}
        transition="background-color 0.15s"
        _hover={{ bg: "background.backgroundLight" }}
      >
        <HStack alignItems="center" gap="m">
          <Box
            display={{ base: "none", sm: "flex" }}
            alignItems="center"
            justifyContent="center"
            boxSize="36px"
            borderRadius="rounded"
            bg="background.neutral"
            flexShrink={0}
            title={bankSector(row.sector)}
          >
            <Icon
              as={SECTOR_ICON[row.sector]}
              boxSize="18px"
              color="content.secondary"
            />
          </Box>
          <Box
            flex="1"
            minW={0}
            display="flex"
            flexDirection="column"
            gap="xs"
            css={{
              "@container (min-width: 880px)": {
                flexDirection: "row",
                alignItems: "center",
                gap: "24px",
              },
            }}
          >
            <VStack alignItems="flex-start" gap="xs" minW={0} flex="1">
              <chakra.button
                type="button"
                textAlign="start"
                onClick={() => setExpandedId(expanded ? null : shift.id)}
                aria-expanded={expanded}
                _before={{ content: '""', position: "absolute", inset: 0 }}
                _hover={{ "& > *": { color: "content.link" } }}
                _focusVisible={FOCUS_RING}
              >
                <TitleMedium as="span" display="block" color="content.primary">
                  {name}
                </TitleMedium>
              </chakra.button>
              {featured && !expanded && (
                <BodySmall color="content.secondary" lineClamp={1}>
                  {pick(shift.definition, lng)}
                </BodySmall>
              )}
              <BodySmall color="content.tertiary" data-testid="shift-meta">
                {bankSector(row.sector)} · {t(`m-kind-${shift.kind}`)}
              </BodySmall>
            </VStack>
            <Box
              display="flex"
              flexWrap="wrap"
              columnGap="l"
              rowGap="xs"
              flexShrink={0}
              data-testid="shift-indicators"
              css={{
                "@container (min-width: 880px)": {
                  display: "grid",
                  gridTemplateColumns: "150px 180px",
                  columnGap: "16px",
                  alignItems: "center",
                },
              }}
            >
              <Level tone={REDUCTION_TONE[row.reduction]}>
                {t(`m-next-reduction-${row.reduction}`)}
              </Level>
              <BodySmall
                color={shift.timeline ? "content.primary" : "content.tertiary"}
                fontWeight={shift.timeline ? "medium" : "normal"}
                data-testid="shift-timeline"
              >
                {t(`m-next-timeline-${timelineOf(row)}`)}
              </BodySmall>
            </Box>
          </Box>
          <Icon
            as={expanded ? LuChevronUp : LuChevronDown}
            boxSize="18px"
            color="content.tertiary"
            flexShrink={0}
            aria-hidden
          />
        </HStack>
        {expanded && (
          <VStack
            alignItems="flex-start"
            gap="m"
            position="relative"
            zIndex={1}
            mt="m"
            ps={{ base: "0", sm: "52px" }}
            data-testid="row-expanded"
          >
            <BodyMedium color="content.secondary" maxW="72ch">
              {pick(shift.definition, lng)}
            </BodyMedium>
            {shift.groups.length > 0 && (
              <BodySmall color="content.secondary" maxW="72ch">
                {t("m-next-covers")}:{" "}
                {shift.groups.map((g) => pick(g, lng)).join(" · ")}
              </BodySmall>
            )}
            <HStack gap="xl" rowGap="s" flexWrap="wrap" alignItems="flex-start">
              <RowFact label={t("m-next-fact-range")}>
                {t("m-next-range", {
                  min: formatTonnes(row.reductionRange[0], lng),
                  max: formatTonnes(row.reductionRange[1], lng),
                })}
              </RowFact>
              <RowFact label={t("m-next-fact-reference")}>
                {shift.policyDocuments[0] ?? t("m-next-ref-no")}
              </RowFact>
              <RowFact label={t("m-next-fact-interventions")}>
                {t("m-next-interventions", {
                  count: row.interventions.length,
                })}
              </RowFact>
            </HStack>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOpenId(shift.id)}
              aria-label={t("m-next-view-details-for", { name })}
              data-testid="row-details"
            >
              {t("next-view-details")}
            </Button>
          </VStack>
        )}
      </Box>
    );
  };

  return (
    <Box
      h="full"
      bg="background.backgroundLight"
      display="flex"
      flexDirection="column"
    >
      <DemoHero
        lng={lng}
        city={city}
        track={track}
        screenId={SCREEN_IDS.mitigation.home}
        headline={t("next-hero-headline")}
        line={
          <HStack gap="s" flexWrap="wrap" data-testid="hero-status">
            <Text fontSize="body.md" color="background.overlay">
              {t("m-next-hero-identified", { count: rows.length })}
            </Text>
            <HeroLink onClick={() => scrollTo("shift-list")}>
              {t("m-next-hero-see")}
            </HeroLink>
          </HStack>
        }
      />
      <TrackTabs lng={lng} city={city.slug} track={track} />

      <Box mx="auto" pt="l" pb="xxl-6" px="l" w="full" maxW="1090px">
        <VStack alignItems="stretch" gap="xxl" minW={0}>
          {/* The city's top emitting sectors, in the box the risks use. */}
          <Box
            as="section"
            aria-labelledby="top-sectors-title"
            data-testid="top-sectors"
            bg="base.light"
            borderWidth="1px"
            borderColor="border.neutral"
            borderRadius="rounded"
            px={{ base: "l", md: "xl" }}
            py="l"
          >
            <HStack
              justifyContent="space-between"
              alignItems={{ base: "flex-start", sm: "center" }}
              flexDirection={{ base: "column", sm: "row" }}
              gap="m"
            >
              <VStack alignItems="flex-start" gap="xs">
                <TitleLarge
                  id="top-sectors-title"
                  as="h2"
                  color="content.primary"
                >
                  {t("m-next-sectors-title")}
                </TitleLarge>
                <BodySmall color="content.secondary">
                  {t("m-next-sectors-body", {
                    city: city.name,
                    year: city.inventory.year,
                  })}
                </BodySmall>
              </VStack>
              <Link
                asChild
                display="inline-flex"
                alignItems="center"
                gap="s"
                flexShrink={0}
                px="m"
                py="s"
                borderRadius="pill"
                borderWidth="1px"
                borderColor="content.link"
                color="content.link"
                fontFamily="heading"
                fontSize="label.lg"
                fontWeight="semibold"
                textDecoration="none"
                _hover={{ bg: "background.neutral", textDecoration: "none" }}
                _focusVisible={FOCUS_RING}
              >
                <NextLink href={emissionsHref}>
                  {t("m-next-sectors-link")}
                  <Icon as={LuArrowRight} boxSize="16px" />
                </NextLink>
              </Link>
            </HStack>
            <Grid
              templateColumns={{ base: "1fr", md: "repeat(3, minmax(0, 1fr))" }}
              mt="l"
            >
              {topSectors.map((k, i) => (
                <HStack
                  key={k}
                  data-testid="top-sector"
                  gap="m"
                  py="m"
                  px={{ base: "0", md: i === 0 ? "0" : "l" }}
                  borderTopWidth={{ base: i === 0 ? "0" : "1px", md: "0" }}
                  borderLeftWidth={{ base: "0", md: i === 0 ? "0" : "1px" }}
                  borderColor="border.overlay"
                >
                  <Box
                    display="inline-flex"
                    alignItems="center"
                    justifyContent="center"
                    boxSize="48px"
                    borderRadius="full"
                    bg="background.neutral"
                    flexShrink={0}
                    aria-hidden
                  >
                    <Icon
                      as={GPC_ICON[k]}
                      boxSize="26px"
                      color="content.secondary"
                    />
                  </Box>
                  <VStack alignItems="flex-start" gap="xs" minW={0}>
                    <BodySmall color="content.primary" fontWeight="semibold">
                      {t("m-next-share", {
                        share: Math.round(shares[k] * 100),
                      })}
                    </BodySmall>
                    <TitleMedium as="h3" color="content.primary">
                      {sectorLabel(k)}
                    </TitleMedium>
                  </VStack>
                </HStack>
              ))}
            </Grid>
          </Box>

          <VStack id="actions" alignItems="stretch" gap="l">
            <VStack alignItems="stretch" gap="xs">
              <TitleLarge as="h2" color="content.primary">
                {t("m-next-section-title")}
              </TitleLarge>
              <BodyMedium color="content.secondary">
                {t("m-next-section-body")}
              </BodyMedium>
            </VStack>

            <HStack
              id="shift-list"
              alignItems="flex-start"
              gap="xl"
              scrollMarginTop="l"
            >
              <FacetFilters
                items={rows}
                facets={facets}
                selected={selected}
                onChange={setSelected}
                showLabel={(count) => t("m-next-filters-show", { count })}
                wide={panel.wide}
                open={panel.open}
                onClose={() => panel.setOpen(false)}
                t={t}
              />
              <VStack
                alignItems="stretch"
                gap="m"
                flex="1"
                minW={0}
                containerType="inline-size"
              >
                <HStack
                  justifyContent="space-between"
                  alignItems="center"
                  gap="m"
                  rowGap="s"
                  flexWrap="wrap"
                  px={{ base: "l", md: "xl" }}
                  py="s"
                  data-testid="list-bar"
                >
                  <HStack
                    gap="l"
                    rowGap="s"
                    flexWrap="wrap"
                    alignItems="center"
                  >
                    {!(panel.wide && panel.open) && (
                      <FiltersToggle
                        count={countSelected(selected)}
                        open={panel.open}
                        onClick={panel.toggle}
                        t={t}
                      />
                    )}
                    <BodySmall color="content.secondary">
                      {t("m-next-summary-shown", {
                        shown: visible.length,
                        total: rows.length,
                      })}
                    </BodySmall>
                  </HStack>
                  <HStack gap="l" rowGap="s" flexWrap="wrap" ml="auto">
                    <HStack gap="m" data-testid="sort-controls">
                      <ChoiceMenu
                        label={t("next-sort-label")}
                        value={sort}
                        options={SORT_KEYS.map((k) => ({
                          value: k,
                          label: t(
                            k === "timeline"
                              ? "m-next-fact-timeline"
                              : `next-sort-${k}`,
                          ),
                        }))}
                        onChange={(k) =>
                          writeSearchParams({
                            sort: k === "priority" ? null : k,
                            dir: null,
                          })
                        }
                      />
                      {sort !== "priority" && (
                        <TextLink
                          arrow={false}
                          onClick={() =>
                            writeSearchParams({ dir: reversed ? null : "rev" })
                          }
                        >
                          {t(
                            `next-sort-dir-${sort}-${reversed ? "rev" : "nat"}`,
                          )}
                        </TextLink>
                      )}
                    </HStack>
                  </HStack>
                </HStack>

                {!selectionIsEmpty(selected) && (
                  <HStack
                    gap="s"
                    flexWrap="wrap"
                    alignItems="center"
                    px={{ base: "l", md: "xl" }}
                    data-testid="active-filters"
                  >
                    {active.map((a) => (
                      <FilterChip
                        key={`${a.facet.key}-${a.value}`}
                        label={a.label}
                        ariaLabel={t("next-filter-remove", {
                          facet: a.facet.title,
                          value: a.optionLabel,
                        })}
                        onRemove={() =>
                          setSelected({
                            ...selected,
                            [a.facet.key]: (selected[a.facet.key] ?? []).filter(
                              (v) => v !== a.value,
                            ),
                          })
                        }
                      />
                    ))}
                    <TextLink
                      arrow={false}
                      muted
                      onClick={() =>
                        setSelected(
                          Object.fromEntries(
                            FACET_KEYS.map((k) => [k, [] as string[]]),
                          ),
                        )
                      }
                    >
                      {t("next-filters-clear")}
                    </TextLink>
                  </HStack>
                )}

                {visible.length === 0 ? (
                  <Box px="xl" py="xl" bg="base.light" borderRadius="rounded">
                    <BodyMedium color="content.secondary">
                      {t("m-next-empty-filtered")}
                    </BodyMedium>
                  </Box>
                ) : (
                  <VStack alignItems="stretch" gap="m">
                    {grouped ? (
                      <>
                        <ListBox
                          accent
                          title={t("m-next-start-title")}
                          testId="start-with"
                        >
                          {visible
                            .slice(0, START_COUNT)
                            .map((r, i) => shiftRow(r, true, i === 0))}
                        </ListBox>
                        <ListBox
                          title={t("m-next-rest-title", {
                            count: visible.length - START_COUNT,
                          })}
                        >
                          {visible
                            .slice(START_COUNT)
                            .map((r, i) => shiftRow(r, false, i === 0))}
                        </ListBox>
                      </>
                    ) : (
                      <ListBox>
                        {visible.map((r, i) => shiftRow(r, false, i === 0))}
                      </ListBox>
                    )}
                  </VStack>
                )}
              </VStack>
            </HStack>
          </VStack>

          <BodyMedium color="content.secondary">{t("m-next-built")}</BodyMedium>
        </VStack>
      </Box>

      {openRow && (
        <ShiftDrawer
          row={openRow}
          sectorLabel={bankSector(openRow.sector)}
          lng={lng}
          t={t}
          onClose={() => setOpenId(null)}
        />
      )}

      <ConceptNotice
        lng={lng}
        points={[
          t("m-next-notice-shift"),
          t("m-next-notice-illustrative"),
          t("m-next-notice-subpages"),
        ]}
      />
    </Box>
  );
}
