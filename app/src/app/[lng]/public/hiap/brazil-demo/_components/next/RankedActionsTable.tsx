"use client";
import React, { useMemo, useState } from "react";
import {
  Box,
  Button,
  chakra,
  Checkbox,
  Collapsible,
  HStack,
  Icon,
  IconButton,
  VStack,
} from "@chakra-ui/react";
import {
  LuArrowDown,
  LuArrowUp,
  LuCheck,
  LuChevronDown,
  LuChevronUp,
  LuCircleCheck,
  LuEllipsisVertical,
  LuEyeOff,
  LuPin,
} from "react-icons/lu";
import type { TFunction } from "i18next";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";
import { TitleMedium } from "@/components/package/Texts/Title";
import { Overline } from "@/components/package/Texts/Overline";
import {
  MenuContent,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { SelectActionCheckbox } from "@/app/[lng]/cities/[cityId]/MEED/[inventory]/results/components/SelectActionCheckbox";
import { FOCUS_RING } from "@/app/[lng]/cities/[cityId]/MEED/focusRing";
import type { AdaptationAction } from "../../_lib/types";
import type { useLabels } from "../../_lib/useLabels";
import { listName, pick } from "../../_lib/localized";
import { ActionFilters, ActiveFilters, countActive } from "./FilterBar";
import { FiltersToggle, useFilterPanel } from "./LiveFilters";
import { ExportMenu } from "./ReportControl";
import { Level } from "./Level";
import { SectorGlyph } from "./SectorIcon";
import { TextLink } from "./TextLink";
import { ChoiceMenu, useSearchParam, writeSearchParams } from "./ListControls";
import {
  applyCityOrder,
  COST_TONE,
  GAP_TONE,
  hasActiveFilters,
  matchesFilters,
  movedCount,
  SORT_KEYS,
  sortRows,
  type RankedRow,
  type RowFilters,
  type SortKey,
} from "./rows";

/** How many actions open the list as "start with these". */
const START_COUNT = 3;

function RowMenu({
  row,
  name,
  t,
  onOpen,
  onMove,
  onPin,
  onExclude,
  onImplemented,
  isFirst,
  isLast,
}: {
  row: RankedRow;
  name: string;
  /** Position in the city's order, to disable moves that go nowhere. */
  isFirst: boolean;
  isLast: boolean;
  t: TFunction;
  onOpen: (row: RankedRow) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onPin: (id: string) => void;
  onExclude: (id: string) => void;
  onImplemented: (id: string) => void;
}) {
  return (
    <MenuRoot positioning={{ placement: "bottom-end" }}>
      <MenuTrigger asChild>
        <IconButton
          aria-label={t("next-row-menu-aria", { name })}
          size="sm"
          variant="ghost"
          borderRadius="full"
          _focusVisible={FOCUS_RING}
        >
          <Icon as={LuEllipsisVertical} color="content.secondary" />
        </IconButton>
      </MenuTrigger>
      <MenuContent>
        <MenuItem value="details" onClick={() => onOpen(row)}>
          {t("next-view-details")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          value="up"
          disabled={isFirst}
          onClick={() => onMove(row.action.id, -1)}
        >
          <Icon as={LuArrowUp} /> {t("next-move-up")}
        </MenuItem>
        <MenuItem
          value="down"
          disabled={isLast}
          onClick={() => onMove(row.action.id, 1)}
        >
          <Icon as={LuArrowDown} /> {t("next-move-down")}
        </MenuItem>
        <MenuItem
          value="pin"
          disabled={isFirst}
          onClick={() => onPin(row.action.id)}
        >
          <Icon as={LuPin} /> {t("next-pin-top")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          value="implemented"
          onClick={() => onImplemented(row.action.id)}
        >
          <Icon as={LuCircleCheck} /> {t("next-mark-implemented")}
        </MenuItem>
        <MenuItem value="exclude" onClick={() => onExclude(row.action.id)}>
          <Icon as={LuEyeOff} /> {t("next-exclude")}
        </MenuItem>
      </MenuContent>
    </MenuRoot>
  );
}

/**
 * A block of rows in one frame, divided by rules, in the shape of the
 * hazards list. `accent` marks the block the city starts with: a blue edge
 * and a tinted head, no rank or label on any row.
 */
export function ListBox({
  title,
  accent,
  testId,
  children,
}: {
  title?: string;
  accent?: boolean;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <Box
      bg="base.light"
      borderWidth="1px"
      borderColor={accent ? "content.link" : "border.neutral"}
      borderLeftWidth={accent ? "4px" : "1px"}
      borderRadius="rounded"
      boxShadow={accent ? "2dp" : "1dp"}
      overflow="hidden"
    >
      {title && (
        <Box
          px={{ base: "l", md: "xl" }}
          py="s"
          bg={accent ? "background.neutral" : "background.backgroundLight"}
          borderBottomWidth="1px"
          borderColor="border.overlay"
          data-testid={testId}
        >
          <Overline
            as="h3"
            color={accent ? "content.link" : "content.tertiary"}
          >
            {title}
          </Overline>
        </Box>
      )}
      {children}
    </Box>
  );
}

/**
 * A collapsed group at the end of the list: actions that support the ones
 * above, actions outside the data, and what the city implemented or left out.
 */
function SetAside({
  title,
  note,
  testId,
  items,
  actionLabel,
  onAction,
  lng,
}: {
  title: string;
  /** One line under the title, shown when the group is open. */
  note?: string;
  testId: string;
  items: AdaptationAction[];
  actionLabel: string;
  onAction: (id: string) => void;
  lng: string;
}) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      data-testid={testId}
    >
      <Collapsible.Trigger asChild>
        <chakra.button
          type="button"
          w="full"
          textAlign="start"
          px="xl"
          py="m"
          borderRadius="rounded"
          borderWidth="1px"
          borderStyle="dashed"
          borderColor="border.neutral"
          _hover={{ bg: "background.neutral" }}
          _focusVisible={FOCUS_RING}
        >
          <HStack justifyContent="space-between" gap="s">
            <TitleMedium as="span" color="content.secondary">
              {title}
            </TitleMedium>
            <Icon
              as={open ? LuChevronUp : LuChevronDown}
              boxSize="16px"
              color="content.tertiary"
            />
          </HStack>
        </chakra.button>
      </Collapsible.Trigger>
      <Collapsible.Content>
        {note && (
          <BodySmall color="content.secondary" px="xl" pt="s">
            {note}
          </BodySmall>
        )}
        <VStack
          alignItems="stretch"
          gap="0"
          bg="base.light"
          borderRadius="rounded"
          borderWidth="1px"
          borderColor="border.neutral"
          px="xl"
          mt="s"
        >
          {items.map((action, i) => (
            <HStack
              key={action.id}
              justifyContent="space-between"
              alignItems="center"
              gap="m"
              flexWrap="wrap"
              py="m"
              borderTopWidth={i === 0 ? "0" : "1px"}
              borderColor="border.overlay"
            >
              <HStack gap="s" minW={0} flex="1">
                <SectorGlyph sector={action.sector} size="16px" />
                <BodyMedium color="content.primary">
                  {listName(action, lng)}
                </BodyMedium>
              </HStack>
              <TextLink arrow={false} onClick={() => onAction(action.id)}>
                {actionLabel}
              </TextLink>
            </HStack>
          ))}
        </VStack>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * BR-N1's one list of actions, in order. The order is the result: no rank,
 * band or label. One bar at its head selects all, opens the filters, sorts
 * and exports; then the first three actions as "start with these", and the
 * rest. Each row says little (name, one line, the risk it acts on, three
 * levels) and opens the detail. Supporting actions, actions outside the
 * data, and what the city implemented or left out wait in collapsed groups
 * at the end.
 */
export function RankedActionsTable({
  rows,
  cityOrder,
  filters,
  onFiltersChange,
  lng,
  t,
  tResults,
  labels,
  selectedIds,
  onToggleSelect,
  onSelectMany,
  onOpen,
  supporting,
  outsideData,
  implemented,
  leftOut,
  onImplemented,
  onUnimplemented,
  onExclude,
  onInclude,
  onMove,
  onPin,
  onResetOrder,
  onExportCsv,
  onExportPdf,
  isGenerating,
  savedAt,
  onOpenAction,
}: {
  /** Ranked rows still on the list, in suggested order. */
  rows: RankedRow[];
  cityOrder?: string[];
  filters: RowFilters;
  onFiltersChange: (next: RowFilters) => void;
  lng: string;
  t: TFunction;
  tResults: TFunction;
  labels: ReturnType<typeof useLabels>;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  /** Replaces the selection (select all / clear). */
  onSelectMany: (ids: string[]) => void;
  onOpen: (row: RankedRow) => void;
  /** Actions that prepare or accompany the ones in the order. */
  supporting: AdaptationAction[];
  /** Actions for hazards AdaptaBrasil has no municipal data for. */
  outsideData: AdaptationAction[];
  /** Actions marked as already implemented, and those the city left out. */
  implemented: AdaptationAction[];
  leftOut: AdaptationAction[];
  onImplemented: (id: string) => void;
  onUnimplemented: (id: string) => void;
  onExclude: (id: string) => void;
  onInclude: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onPin: (id: string) => void;
  onResetOrder: () => void;
  /** Exports the list as shown, in this order. */
  onExportCsv: (ordered: RankedRow[]) => void;
  onExportPdf: () => void;
  isGenerating: boolean;
  /** When the city's changes were last kept in this browser. */
  savedAt: string | null;
  /** Opens any action's detail by id, for the groups under the list. */
  onOpenAction: (id: string) => void;
}) {
  const order = useMemo(() => cityOrder ?? [], [cityOrder]);
  const hasOwnOrder = order.length > 0;
  const panel = useFilterPanel();
  // Sort lives in the URL, like the filters, so it survives a reload.
  const urlSort = useSearchParam("sort");
  const [sortState, setSortState] = useState<SortKey | null>(null);
  const sort: SortKey =
    sortState ??
    (SORT_KEYS.includes(urlSort as SortKey)
      ? (urlSort as SortKey)
      : "priority");
  const urlDir = useSearchParam("dir");
  const [reversedState, setReversedState] = useState<boolean | null>(null);
  const reversed = reversedState ?? urlDir === "rev";
  const setSort = (k: SortKey) => {
    setSortState(k);
    setReversedState(false);
    writeSearchParams({ sort: k === "priority" ? null : k, dir: null });
  };
  const flipSort = () => {
    setReversedState(!reversed);
    writeSearchParams({ dir: reversed ? null : "rev" });
  };
  // The last action marked as implemented, so the move can be undone in place.
  const [justImplemented, setJustImplemented] = useState<string | null>(null);
  // One row open at a time: the row answers "what is this?" in place, and
  // the detail panel is one more step for whoever wants the evidence.
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const visible = useMemo(
    () => rows.filter((r) => matchesFilters(r, filters)),
    [rows, filters],
  );
  const ordered = useMemo(
    () =>
      hasOwnOrder
        ? applyCityOrder(visible, order)
        : sortRows(visible, sort, reversed),
    [visible, order, hasOwnOrder, sort, reversed],
  );
  const moved = useMemo(
    () => (hasOwnOrder ? movedCount(rows, applyCityOrder(rows, order)) : 0),
    [rows, order, hasOwnOrder],
  );
  // Moves act on the city's whole order, not on the filtered view.
  const fullOrder = useMemo(
    () =>
      (hasOwnOrder ? applyCityOrder(rows, order) : rows).map(
        (r) => r.action.id,
      ),
    [rows, order, hasOwnOrder],
  );
  const markImplemented = (id: string) => {
    setJustImplemented(id);
    onImplemented(id);
  };
  const menuProps = {
    t,
    onOpen,
    onMove,
    onPin,
    onExclude,
    onImplemented: markImplemented,
  };
  // The first three open the list only when it shows the whole order.
  const grouped =
    !hasActiveFilters(filters) &&
    (hasOwnOrder || sort === "priority") &&
    ordered.length > START_COUNT;

  const shownIds = ordered.map((r) => r.action.id);
  const selectedShown = shownIds.filter((id) => selectedIds.includes(id));
  const allChecked =
    selectedShown.length === 0
      ? false
      : selectedShown.length === shownIds.length
        ? true
        : ("indeterminate" as const);
  const toggleAll = () =>
    onSelectMany(
      allChecked === true
        ? selectedIds.filter((id) => !shownIds.includes(id))
        : Array.from(new Set([...selectedIds, ...shownIds])),
    );
  const exportCount = selectedIds.filter((id) =>
    rows.some((r) => r.action.id === id),
  ).length;

  const undoName = justImplemented
    ? implemented.find((a) => a.id === justImplemented)
    : undefined;

  // One row, in the format of the hazards list: the name, the risk it acts
  // on and three levels. The rows the city starts with add one line of
  // description. The whole row opens the detail. On a wide list the levels
  // line up in columns, so they can be read down the list.
  const card = (row: RankedRow, featured: boolean, first: boolean) => {
    const name = listName(row.action, lng);
    const selected = selectedIds.includes(row.action.id);
    const expanded = expandedId === row.action.id;
    return (
      <Box
        key={row.action.id}
        data-testid="ranked-action"
        data-action-name={name}
        data-expanded={expanded || undefined}
        position="relative"
        bg={selected ? "background.neutral" : "base.light"}
        borderTopWidth={first ? "0" : "1px"}
        borderColor="border.overlay"
        px={{ base: "l", md: "xl" }}
        py={featured ? "l" : "m"}
        transition="background-color 0.15s"
        _hover={{ bg: "background.backgroundLight" }}
      >
        <HStack alignItems="center" gap="m">
          <Box position="relative" zIndex={1}>
            <SelectActionCheckbox
              checked={selected}
              onToggle={() => onToggleSelect(row.action.id)}
              ariaLabel={t("next-select-action", { name })}
            />
          </Box>
          <Box
            display={{ base: "none", sm: "flex" }}
            alignItems="center"
            justifyContent="center"
            boxSize="36px"
            borderRadius="rounded"
            bg="background.neutral"
            flexShrink={0}
            title={row.sectorLabel}
          >
            <SectorGlyph sector={row.action.sector} size="18px" />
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
                onClick={() => setExpandedId(expanded ? null : row.action.id)}
                aria-expanded={expanded}
                // The name's click area covers the row; checkbox and menu sit above.
                _before={{
                  content: '""',
                  position: "absolute",
                  inset: 0,
                }}
                _hover={{ "& > *": { color: "content.link" } }}
                _focusVisible={FOCUS_RING}
              >
                <TitleMedium as="span" display="block" color="content.primary">
                  {name}
                </TitleMedium>
              </chakra.button>
              {featured && !expanded && (
                <BodySmall color="content.secondary" lineClamp={1}>
                  {pick(row.action.description, lng)}
                </BodySmall>
              )}
              {/* The colour is the city's risk level for the hazard, not a
                  verdict on the action: the hazard is named next to it. */}
              <HStack
                gap="s"
                rowGap="xs"
                flexWrap="wrap"
                data-testid="action-risk"
              >
                <BodySmall color="content.tertiary">
                  {t("next-acts-on-hazard", { hazard: row.hazardLabel })}
                </BodySmall>
                <Level tone={row.riskTone}>
                  {t(`next-risk-level-${row.riskTone}`)}
                </Level>
              </HStack>
            </VStack>
            <Box
              display="flex"
              flexWrap="wrap"
              columnGap="l"
              rowGap="xs"
              flexShrink={0}
              data-testid="action-indicators"
              css={{
                "@container (min-width: 880px)": {
                  display: "grid",
                  gridTemplateColumns: "104px 136px 176px",
                  columnGap: "16px",
                  alignItems: "center",
                },
              }}
            >
              <Level tone={COST_TONE[row.cost]}>
                {t(`next-cost-${row.cost}`)}
              </Level>
              <Level tone={row.legalTone}>{row.legalLabel}</Level>
              <Level tone={GAP_TONE[row.funding]}>{row.fundingShort}</Level>
            </Box>
          </Box>
          <Icon
            as={expanded ? LuChevronUp : LuChevronDown}
            boxSize="18px"
            color="content.tertiary"
            flexShrink={0}
            aria-hidden
          />
          <Box position="relative" zIndex={1} flexShrink={0}>
            <RowMenu
              row={row}
              name={name}
              isFirst={fullOrder[0] === row.action.id}
              isLast={fullOrder[fullOrder.length - 1] === row.action.id}
              {...menuProps}
            />
          </Box>
        </HStack>
        {expanded && (
          <VStack
            alignItems="flex-start"
            gap="m"
            position="relative"
            zIndex={1}
            mt="m"
            ps={{ base: "0", sm: "88px" }}
            pe={{ base: "0", md: "xl" }}
            data-testid="row-expanded"
          >
            <BodyMedium color="content.secondary" maxW="72ch">
              {pick(row.action.description, lng)}
            </BodyMedium>
            <HStack gap="xl" rowGap="s" flexWrap="wrap">
              <RowFact label={t("next-fact-timeline")}>
                {labels.timeline(row.timeline)}
              </RowFact>
              <RowFact label={t("next-fact-policy")}>
                {t(`next-policy-${row.policy}`)}
              </RowFact>
              <RowFact label={t("next-fact-funding")}>
                {row.fundingLabel}
              </RowFact>
            </HStack>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpen(row)}
              aria-label={tResults("select-action-details", { name })}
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
    <HStack alignItems="flex-start" gap="xl">
      <ActionFilters
        rows={rows}
        filters={filters}
        onChange={onFiltersChange}
        lng={lng}
        t={t}
        labels={labels}
        wide={panel.wide}
        open={panel.open}
        onClose={() => panel.setOpen(false)}
      />
      <VStack alignItems="stretch" gap="m" flex="1" minW={0}>
        {/* The list bar: select all, count and order; saved state and export. */}
        <HStack
          justifyContent="space-between"
          alignItems="center"
          gap="m"
          rowGap="s"
          flexWrap="wrap"
          px="xs"
          py="s"
          data-testid="list-bar"
        >
          <HStack gap="l" rowGap="s" flexWrap="wrap" alignItems="center">
            {/* Beside the list the filters carry their own "Hide". */}
            {!(panel.wide && panel.open) && (
              <FiltersToggle
                count={countActive(filters)}
                open={panel.open}
                onClick={panel.toggle}
                t={t}
              />
            )}
            <Checkbox.Root
              checked={allChecked}
              onCheckedChange={toggleAll}
              disabled={shownIds.length === 0}
              cursor="pointer"
              display="inline-flex"
              alignItems="center"
              gap="s"
            >
              <Checkbox.HiddenInput aria-label={t("next-select-all-actions")} />
              <Checkbox.Control
                borderWidth="1px"
                borderColor="border.neutral"
                bg="base.light"
                _checked={{
                  bg: "content.link",
                  borderColor: "content.link",
                  color: "base.light",
                }}
                _indeterminate={{
                  bg: "content.link",
                  borderColor: "content.link",
                  color: "base.light",
                }}
                _focusVisible={FOCUS_RING}
              >
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Checkbox.Label
                fontFamily="heading"
                fontSize="label.md"
                fontWeight="semibold"
                color="content.primary"
              >
                {selectedShown.length > 0
                  ? t("next-selected-count", { count: selectedShown.length })
                  : t("next-select-all")}
              </Checkbox.Label>
            </Checkbox.Root>
            <BodySmall color="content.secondary">
              {t("next-summary-shown", {
                shown: visible.length,
                total: rows.length,
              })}
            </BodySmall>
          </HStack>
          <HStack
            gap="l"
            rowGap="s"
            flexWrap="wrap"
            alignItems="center"
            ml="auto"
          >
            {hasOwnOrder ? (
              <HStack gap="m" flexWrap="wrap">
                <BodySmall color="content.primary" fontWeight="semibold">
                  {t("next-order-note", { count: moved })}
                </BodySmall>
                <TextLink arrow={false} onClick={onResetOrder}>
                  {t("next-order-reset")}
                </TextLink>
              </HStack>
            ) : (
              <HStack gap="m" data-testid="sort-controls">
                <ChoiceMenu
                  label={t("next-sort-label")}
                  value={sort}
                  options={SORT_KEYS.map((k) => ({
                    value: k,
                    label: t(`next-sort-${k}`),
                  }))}
                  onChange={setSort}
                />
                {sort !== "priority" && (
                  <TextLink arrow={false} onClick={flipSort}>
                    {t(`next-sort-dir-${sort}-${reversed ? "rev" : "nat"}`)}
                  </TextLink>
                )}
              </HStack>
            )}
            {savedAt && (
              <HStack gap="xs" data-testid="saved-hint" aria-live="polite">
                <Icon as={LuCheck} boxSize="14px" color="content.tertiary" />
                <BodySmall color="content.tertiary">
                  {t("next-saved-device")}
                </BodySmall>
              </HStack>
            )}
            <ExportMenu
              selectedCount={exportCount}
              isGenerating={isGenerating}
              onPdf={onExportPdf}
              onCsv={() => onExportCsv(ordered)}
              t={t}
            />
          </HStack>
        </HStack>

        <ActiveFilters
          filters={filters}
          onChange={onFiltersChange}
          lng={lng}
          t={t}
          labels={labels}
        />

        {undoName && (
          <HStack
            gap="m"
            flexWrap="wrap"
            px={{ base: "l", md: "xl" }}
            py="s"
            bg="background.neutral"
            borderRadius="rounded"
            aria-live="polite"
          >
            <BodySmall color="content.primary">
              {t("next-implemented-moved", { name: pick(undoName.name, lng) })}
            </BodySmall>
            <TextLink
              arrow={false}
              onClick={() => {
                onUnimplemented(undoName.id);
                setJustImplemented(null);
              }}
            >
              {t("next-undo")}
            </TextLink>
          </HStack>
        )}

        {ordered.length === 0 ? (
          <Box px="xl" py="xl" bg="base.light" borderRadius="rounded">
            <BodyMedium color="content.secondary">
              {t("next-empty-filtered")}
            </BodyMedium>
          </Box>
        ) : (
          <VStack alignItems="stretch" gap="m" containerType="inline-size">
            {grouped ? (
              <>
                <ListBox
                  accent
                  title={t("next-start-title")}
                  testId="start-with"
                >
                  {ordered
                    .slice(0, START_COUNT)
                    .map((r, i) => card(r, true, i === 0))}
                </ListBox>
                <ListBox
                  title={t("next-rest-title", {
                    count: ordered.length - START_COUNT,
                  })}
                >
                  {ordered
                    .slice(START_COUNT)
                    .map((r, i) => card(r, false, i === 0))}
                </ListBox>
              </>
            ) : (
              <ListBox>
                {ordered.map((r, i) => card(r, false, i === 0))}
              </ListBox>
            )}
          </VStack>
        )}

        <SetAside
          title={t("next-supporting-title", { count: supporting.length })}
          note={t("next-supporting-note")}
          testId="supporting-group"
          items={supporting}
          actionLabel={t("next-view-details")}
          onAction={onOpenAction}
          lng={lng}
        />
        <SetAside
          title={t("next-outside-title", { count: outsideData.length })}
          note={t("next-outside-note")}
          testId="outside-group"
          items={outsideData}
          actionLabel={t("next-view-details")}
          onAction={onOpenAction}
          lng={lng}
        />
        <SetAside
          title={t("next-implemented-title", { count: implemented.length })}
          testId="implemented-group"
          items={implemented}
          actionLabel={t("next-implemented-undo")}
          onAction={onUnimplemented}
          lng={lng}
        />
        <SetAside
          title={t("next-left-out-title", { count: leftOut.length })}
          testId="left-out-group"
          items={leftOut}
          actionLabel={t("next-include")}
          onAction={onInclude}
          lng={lng}
        />
      </VStack>
    </HStack>
  );
}

/** One labelled fact of an open row: a quiet label over its value. */
export function RowFact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <VStack alignItems="flex-start" gap="0">
      <BodySmall color="content.tertiary">{label}</BodySmall>
      <BodySmall color="content.primary" fontWeight="medium">
        {children}
      </BodySmall>
    </VStack>
  );
}
