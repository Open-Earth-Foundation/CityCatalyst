"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Box, HStack, Text, VStack } from "@chakra-ui/react";
import { BodyMedium } from "@/components/package/Texts/Body";
import { TitleLarge } from "@/components/package/Texts/Title";
import { useTrack } from "../../_lib/useTrack";
import { useDemoState } from "../../_lib/state";
import { useDemoT, useTrackT } from "../../_lib/useDemoT";
import { useLabels } from "../../_lib/useLabels";
import { SCREEN_IDS, trackHref } from "../../_lib/hrefs";
import { ACTION_BY_ID } from "../../_lib/actions";
import { buildDemoReport } from "../../_lib/report";
import { downloadCsv } from "../../_lib/csv";
import { pick } from "../../_lib/localized";
import { DemoHero, HeroLink } from "../DemoHero";
import { TrackTabs } from "../TrackTabs";
import { ConceptNotice } from "../ConceptNotice";
import { useSearchParam, writeSearchParams } from "./ListControls";
import {
  DEFAULT_PRIORITIES,
  PreferencesSheet,
  samePriorities,
  SHOW_PREFERENCES,
  type RankingPriorities,
} from "./PreferencesSheet";
import { RankingRecipe } from "./RankingRecipe";
import { TopRisks } from "./TopRisks";
import { RankedActionsTable } from "./RankedActionsTable";
import { ActionDrawer } from "./ActionDrawer";
import { CityContextDialog } from "./CityContextDialog";
import {
  applyCityOrder,
  buildRows,
  EMPTY_FILTERS,
  FACET_KEYS,
  filtersFromSearch,
  filtersToSearch,
  type RankedRow,
  type RowFilters,
} from "./rows";

/** A section of the home: title, one line, content. */
function Section({
  id,
  title,
  body,
  children,
}: {
  id?: string;
  title: string;
  body?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <VStack id={id} alignItems="stretch" gap="l" scrollMarginTop="l">
      <VStack alignItems="stretch" gap="xs">
        <TitleLarge as="h2" color="content.primary">
          {title}
        </TitleLarge>
        {body}
      </VStack>
      {children}
    </VStack>
  );
}

const scrollTo = (id: string) =>
  requestAnimationFrame(() =>
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" }),
  );

/**
 * BR-N1 — the proposed adaptation home, after review round 2: a short blue
 * band that says what the tool does and how many actions it found; the
 * city's top three climate risks in their own box; then one list of actions
 * with every control at its head (shortcuts, filters, preferences), the
 * first three grouped as "start with these". Selection, the city's order and
 * actions marked as implemented are kept in this browser.
 */
export function AdaptationHomeNext({
  lng,
  citySlug,
}: {
  lng: string;
  citySlug: string;
}) {
  const track = "adaptation" as const;
  const data = useTrack(lng, citySlug, track);
  const {
    city,
    ranked,
    adaptation,
    state,
    isReady,
    setPreferences,
    setCityOrder,
  } = data;
  const { setSelectedIds, setImplementedIds } = useDemoState(city.slug, track);
  const { t } = useDemoT(lng);
  const tResults = useTrackT(lng, track, "meed-results");
  const tPre = useTrackT(lng, track, "meed-preflight");
  const labels = useLabels(lng, track);

  // Panel and drawer can be opened from the URL (?panel=open, ?action=<id>
  // or ?action=top), so old wizard links and the review guide land on them.
  const urlPanel = useSearchParam("panel");
  const urlAction = useSearchParam("action");
  const [panelState, setPanelState] = useState<boolean | null>(null);
  const panelOpen = panelState ?? urlPanel === "open";
  const setPanelOpen = useCallback((open: boolean) => {
    setPanelState(open);
    writeSearchParams({ panel: open ? "open" : null });
  }, []);
  const [contextOpen, setContextOpen] = useState(false);
  // Filters live in the URL so a filtered view can be shared. The list only
  // renders after hydration (isReady), so reading window here is safe.
  const [filters, setFiltersState] = useState<RowFilters>(() =>
    typeof window === "undefined"
      ? EMPTY_FILTERS
      : filtersFromSearch(window.location.search),
  );
  const setFilters = useCallback((next: RowFilters) => {
    setFiltersState(next);
    // Only the facet keys change; sort, panel and action stay in the URL.
    const qs = new URLSearchParams(filtersToSearch(next));
    writeSearchParams(
      Object.fromEntries(FACET_KEYS.map((k) => [k, qs.get(k)])),
    );
  }, []);
  const [openState, setOpenState] = useState<string | null | undefined>(
    undefined,
  );
  const setOpenId = useCallback((id: string | null) => {
    setOpenState(id);
    writeSearchParams({ action: id });
  }, []);
  const [isGenerating, setIsGenerating] = useState(false);

  // Selection and "already implemented" are kept with the city's order.
  const selectedIds = useMemo(
    () => state.selectedIds ?? [],
    [state.selectedIds],
  );
  const implementedIds = useMemo(
    () => state.implementedIds ?? [],
    [state.implementedIds],
  );

  const allRows = useMemo(() => buildRows(data, lng), [data, lng]);
  // The list leaves out what the city already implemented.
  const rows = useMemo(
    () => allRows.filter((r) => !implementedIds.includes(r.action.id)),
    [allRows, implementedIds],
  );
  const cityOrder = useMemo(() => state.cityOrder ?? [], [state.cityOrder]);
  const openId =
    openState !== undefined
      ? openState
      : urlAction === "top"
        ? (applyCityOrder(rows, cityOrder)[0]?.action.id ?? null)
        : urlAction;
  const rowById = useMemo(
    () => new Map(allRows.map((r) => [r.action.id, r])),
    [allRows],
  );
  const implemented = useMemo(
    () => implementedIds.flatMap((id) => ACTION_BY_ID[id] ?? []),
    [implementedIds],
  );
  const leftOut = useMemo(
    () =>
      (adaptation?.notRanked ?? [])
        .filter((n) => n.reason === "excluded_by_city")
        .map((n) => n.action),
    [adaptation],
  );
  const notRankedBy = (reasons: string[]) =>
    (adaptation?.notRanked ?? [])
      .filter((n) => reasons.includes(n.reason))
      .map((n) => n.action);
  // Outside the order, never hidden: what prepares or accompanies the
  // actions above, and what AdaptaBrasil has no municipal data for.
  const supporting = notRankedBy(["complementary"]);
  const outsideData = notRankedBy(["outside_coverage"]);
  const reasonOf = (id: string) =>
    adaptation?.notRanked.find((n) => n.action.id === id)?.reason ?? null;

  const prefs = state.preferences;
  const hasPreferences =
    prefs.coBenefits.length +
      prefs.priorityRisks.length +
      prefs.sectors.length +
      prefs.timeline.length >
    0;
  const applied: RankingPriorities = {
    coBenefits: prefs.coBenefits,
    priorityRisks: prefs.priorityRisks,
    sectors: prefs.sectors,
    timeline: prefs.timeline,
    weights: prefs.weights,
  };
  // Without preferences the order always uses the method's defaults: any
  // priorities kept from an earlier version are dropped once.
  const stalePriorities =
    !SHOW_PREFERENCES && !samePriorities(applied, DEFAULT_PRIORITIES);
  useEffect(() => {
    if (isReady && stalePriorities) setPreferences({ ...DEFAULT_PRIORITIES });
  }, [isReady, stalePriorities, setPreferences]);

  // A new order from the city's preferences: apply, say how many actions
  // changed place, and bring the list into view where that is said.
  const runRanking = (next: RankingPriorities) => {
    setPreferences(next);
    setPanelOpen(false);
    scrollTo("actions");
  };

  const toggleSelect = useCallback(
    (id: string) =>
      setSelectedIds(
        selectedIds.includes(id)
          ? selectedIds.filter((x) => x !== id)
          : [...selectedIds, id],
      ),
    [selectedIds, setSelectedIds],
  );
  const exclude = (id: string) =>
    setPreferences({
      excludedActionIds: [
        ...prefs.excludedActionIds.filter((x) => x !== id),
        id,
      ],
    });
  const include = (id: string) =>
    setPreferences({
      excludedActionIds: prefs.excludedActionIds.filter((x) => x !== id),
    });
  const markImplemented = (id: string) => {
    setImplementedIds([...implementedIds.filter((x) => x !== id), id]);
    // Implemented actions are not exported, so they leave the selection.
    if (selectedIds.includes(id))
      setSelectedIds(selectedIds.filter((x) => x !== id));
  };
  const unmarkImplemented = (id: string) =>
    setImplementedIds(implementedIds.filter((x) => x !== id));
  const currentOrder = () =>
    applyCityOrder(rows, cityOrder).map((r) => r.action.id);
  const move = (id: string, delta: -1 | 1) => {
    const order = currentOrder();
    const i = order.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    setCityOrder(order);
  };
  const pin = (id: string) =>
    setCityOrder([id, ...currentOrder().filter((x) => x !== id)]);

  // Only actions still on the list go into the report.
  const exportIds = useMemo(
    () =>
      applyCityOrder(rows, cityOrder)
        .map((r) => r.action.id)
        .filter((id) => selectedIds.includes(id)),
    [rows, cityOrder, selectedIds],
  );
  const generateReport = useCallback(async () => {
    if (exportIds.length === 0) return;
    setIsGenerating(true);
    try {
      const documents = buildDemoReport(
        exportIds,
        data,
        lng,
        t,
        labels.timeline,
      );
      // jsPDF loads on the first export rather than with the page.
      const { buildReportPdf } =
        await import("@/app/[lng]/cities/[cityId]/MEED/[inventory]/results/report/meedReportPdf");
      const pdf = await buildReportPdf(documents, {
        title: tResults("report-title"),
        cityName: `${city.name}, ${city.state}`,
        subtitle: tResults("report-subtitle", { count: documents.length }),
        limitationsLabel: tResults("report-limitations"),
        generatedBy: t("report-generated-by-demo"),
        generatedOn: `${tResults("report-footer-generated-on")} ${new Date().toLocaleDateString(lng)}`,
        pageLabel: tResults("report-footer-page"),
        ofLabel: tResults("report-footer-of"),
      });
      pdf.save(`hiap-brazil-demo-${city.slug}-${track}.pdf`);
    } finally {
      setIsGenerating(false);
    }
  }, [exportIds, data, lng, t, tResults, city, track, labels]);

  // The list as shown: its position in the current order and whether the
  // city selected it (review: the CSV should say both).
  const exportCsv = (ordered: RankedRow[]) =>
    downloadCsv(
      `hiap-brazil-demo-${city.slug}-actions.csv`,
      [
        t("next-col-position"),
        t("next-col-selected"),
        t("next-col-action"),
        t("next-col-sector"),
        t("next-col-risk"),
        t("next-col-cost"),
        t("next-col-legal"),
        t("next-col-funding"),
        t("next-col-policy"),
        t("next-col-timeline"),
      ],
      ordered.map((r, i) => [
        String(i + 1),
        selectedIds.includes(r.action.id) ? t("next-yes") : t("next-no"),
        pick(r.action.name, lng),
        r.sectorLabel,
        `${r.hazardLabel} · ${t(`next-risk-level-${r.riskTone}`)}`,
        t(`next-cost-${r.cost}`),
        r.legalLabel,
        r.fundingLabel,
        t(`next-policy-${r.policy}`),
        labels.timeline(r.timeline),
      ]),
    );

  const openAction = ACTION_BY_ID[openId ?? ""] ?? null;
  const openRow: RankedRow | null = openId
    ? (rowById.get(openId) ?? null)
    : null;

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
        screenId={SCREEN_IDS.next.home}
        headline={t("next-hero-headline")}
        cityAside={
          <HeroLink onClick={() => setContextOpen(true)}>
            {t("next-context-link")}
          </HeroLink>
        }
        line={
          isReady ? (
            <HStack gap="s" flexWrap="wrap" data-testid="hero-status">
              <Text fontSize="body.md" color="background.overlay">
                {t("next-hero-identified", { count: ranked.length })}
              </Text>
              <HeroLink onClick={() => scrollTo("action-list")}>
                {t("next-hero-see")}
              </HeroLink>
            </HStack>
          ) : null
        }
      />
      <TrackTabs lng={lng} city={city.slug} track={track} />

      <Box
        mx="auto"
        pt="l"
        pb="xxl-6"
        px="l"
        w="full"
        // Same column as the hero, tabs and sub-pages.
        maxW="1090px"
      >
        {!isReady ? null : (
          <VStack alignItems="stretch" gap="xxl" minW={0}>
            <TopRisks
              city={city}
              lng={lng}
              t={t}
              title={t("next-section-risks")}
              href={trackHref(lng, city.slug, track, "risk")}
            />
            <Section
              id="actions"
              title={t("next-section-actions")}
              body={
                <BodyMedium color="content.secondary">
                  {t("next-section-actions-body")}
                </BodyMedium>
              }
            >
              <Box id="action-list" scrollMarginTop="l">
                <RankedActionsTable
                  rows={rows}
                  cityOrder={cityOrder}
                  filters={filters}
                  onFiltersChange={setFilters}
                  lng={lng}
                  t={t}
                  tResults={tResults}
                  labels={labels}
                  selectedIds={selectedIds}
                  onToggleSelect={toggleSelect}
                  onSelectMany={setSelectedIds}
                  onOpen={(row) => setOpenId(row.action.id)}
                  supporting={supporting}
                  outsideData={outsideData}
                  implemented={implemented}
                  leftOut={leftOut}
                  onImplemented={markImplemented}
                  onUnimplemented={unmarkImplemented}
                  onExclude={exclude}
                  onInclude={include}
                  onMove={move}
                  onPin={pin}
                  onResetOrder={() => setCityOrder([])}
                  onExportCsv={exportCsv}
                  onExportPdf={generateReport}
                  isGenerating={isGenerating}
                  savedAt={state.savedAt ?? null}
                  onOpenAction={setOpenId}
                />
              </Box>
            </Section>
            <Section title={t("next-section-built")}>
              <RankingRecipe
                lng={lng}
                data={data}
                hasPreferences={hasPreferences}
                t={t}
              />
            </Section>
          </VStack>
        )}
      </Box>

      {SHOW_PREFERENCES && panelOpen && isReady && (
        <PreferencesSheet
          cityName={city.name}
          applied={applied}
          onApply={runRanking}
          onClose={() => setPanelOpen(false)}
          lng={lng}
          labels={labels}
          t={t}
          tPre={tPre}
        />
      )}

      <CityContextDialog
        city={city}
        lng={lng}
        open={contextOpen}
        onOpenChange={setContextOpen}
        t={t}
      />

      {openAction && (
        <ActionDrawer
          action={openAction}
          row={openRow}
          reason={openRow ? null : reasonOf(openAction.id)}
          data={data}
          lng={lng}
          t={t}
          tResults={tResults}
          labels={labels}
          onClose={() => setOpenId(null)}
          onOpenAction={setOpenId}
          isSelected={selectedIds.includes(openAction.id)}
          onToggleSelect={toggleSelect}
        />
      )}

      <ConceptNotice
        lng={lng}
        points={[
          t("next-notice-round3"),
          t("next-notice-filters-only"),
          t("next-notice-groups"),
        ]}
      />
    </Box>
  );
}
