"use client";
import React, { useState } from "react";
import {
  Box,
  chakra,
  Collapsible,
  Drawer,
  HStack,
  Icon,
  Portal,
  useBreakpointValue,
  VStack,
} from "@chakra-ui/react";
import {
  LuChevronDown,
  LuChevronUp,
  LuSlidersHorizontal,
} from "react-icons/lu";
import type { TFunction } from "i18next";
import { CloseButton } from "@/components/ui/close-button";
import { TitleLarge, TitleMedium } from "@/components/package/Texts/Title";
import { MeedButton } from "@/app/[lng]/cities/[cityId]/MEED/components/MeedButton";
import { MeedChipGroup } from "@/app/[lng]/cities/[cityId]/MEED/components/MeedChipGroup";
import { FOCUS_RING } from "@/app/[lng]/cities/[cityId]/MEED/focusRing";
import { TextLink } from "./TextLink";

/** One filter of a list: a title, its options and what is picked. */
export interface FilterGroup {
  key: string;
  title: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
}

/** A shortcut to one option of one filter. */
export interface QuickPick {
  id: string;
  label: string;
  pressed: boolean;
  onToggle: () => void;
}

/** From `lg` up the filters sit beside the list; below, in a sheet. */
export function useWideList(): boolean {
  return useBreakpointValue({ base: false, lg: true }) ?? false;
}

/**
 * Whether the filters are showing. Beside the list they start open, so the
 * list and its filters are read together; in a sheet they start closed.
 */
export function useFilterPanel() {
  const wide = useWideList();
  const [state, setState] = useState<boolean | null>(null);
  const open = state ?? wide;
  return { wide, open, setOpen: setState, toggle: () => setState(!open) };
}

/** The button that shows or hides the filters, with how many are on. */
export function FiltersToggle({
  count,
  open,
  onClick,
  t,
}: {
  count: number;
  open: boolean;
  onClick: () => void;
  t: TFunction;
}) {
  return (
    <MeedButton
      variant="outlined"
      minW="auto"
      px="m"
      leftIcon={<Icon as={LuSlidersHorizontal} boxSize="16px" />}
      onClick={onClick}
      aria-expanded={open}
      _focusVisible={FOCUS_RING}
      data-testid="filters-button"
    >
      {count > 0
        ? t("next-filters-button-count", { count })
        : t("next-filters-button")}
    </MeedButton>
  );
}

function QuickPicks({ quick }: { quick: QuickPick[] }) {
  return (
    <HStack gap="s" flexWrap="wrap" data-testid="quick-picks">
      {quick.map((q) => (
        <chakra.button
          key={q.id}
          type="button"
          px="m"
          py="s"
          borderRadius="pill"
          borderWidth="1px"
          borderColor={q.pressed ? "content.link" : "border.neutral"}
          bg={q.pressed ? "content.link" : "base.light"}
          color={q.pressed ? "base.light" : "content.primary"}
          fontFamily="heading"
          fontSize="label.md"
          fontWeight="medium"
          aria-pressed={q.pressed}
          onClick={q.onToggle}
          _hover={{ borderColor: "content.link" }}
          _focusVisible={FOCUS_RING}
        >
          {q.label}
        </chakra.button>
      ))}
    </HStack>
  );
}

/** A filter beside the list: its title opens and closes its options. */
function RailGroup({
  group,
  open,
  onToggle,
}: {
  group: FilterGroup;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onToggle}
      borderTopWidth="1px"
      borderColor="border.overlay"
      data-testid={`filter-group-${group.key}`}
    >
      <Collapsible.Trigger asChild>
        <chakra.button
          type="button"
          w="full"
          py="m"
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          gap="s"
          textAlign="start"
          fontFamily="heading"
          fontSize="label.lg"
          fontWeight="semibold"
          color="content.primary"
          _hover={{ color: "content.link" }}
          _focusVisible={FOCUS_RING}
        >
          <HStack gap="s">
            <span>{group.title}</span>
            {group.selected.length > 0 && (
              <Box
                as="span"
                minW="20px"
                px="xs"
                borderRadius="pill"
                bg="content.link"
                color="base.light"
                fontSize="label.sm"
                textAlign="center"
              >
                {group.selected.length}
              </Box>
            )}
          </HStack>
          <Icon
            as={open ? LuChevronUp : LuChevronDown}
            boxSize="16px"
            color="content.tertiary"
          />
        </chakra.button>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <Box pb="m">
          <MeedChipGroup
            options={group.options}
            selected={group.selected}
            onChange={group.onChange}
            ariaLabel={group.title}
          />
        </Box>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * The filters of a list, live: every choice narrows the list at once, so
 * the list is read while filtering (review round 3: as on a travel site).
 * From `lg` up it is a column beside the list, each filter folding under
 * its title; below, the same filters in a sheet over the list. Nothing is
 * preselected and filters never change the order.
 */
export function LiveFilterPanel({
  wide,
  open,
  onClose,
  groups,
  quick,
  quickTitle,
  defaultOpen = [],
  activeCount,
  onClear,
  doneLabel,
  t,
}: {
  wide: boolean;
  open: boolean;
  onClose: () => void;
  groups: FilterGroup[];
  quick?: QuickPick[];
  quickTitle?: string;
  /** Filters that start unfolded beside the list. */
  defaultOpen?: string[];
  activeCount: number;
  onClear: () => void;
  /** The sheet's closing button: "Show 3 actions". */
  doneLabel: string;
  t: TFunction;
}) {
  const [unfolded, setUnfolded] = useState<string[]>(() => [
    ...defaultOpen,
    ...groups.filter((g) => g.selected.length > 0).map((g) => g.key),
  ]);
  if (!open) return null;

  const clear =
    activeCount > 0 ? (
      <TextLink arrow={false} muted onClick={onClear}>
        {t("next-filters-clear")}
      </TextLink>
    ) : null;

  if (wide)
    return (
      <Box
        as="aside"
        aria-label={t("next-filters-button")}
        data-testid="filter-panel"
        w="264px"
        flexShrink={0}
        position="sticky"
        top="l"
        maxH="calc(100vh - 48px)"
        overflowY="auto"
        bg="base.light"
        borderWidth="1px"
        borderColor="border.neutral"
        borderRadius="rounded"
        px="l"
        pt="m"
      >
        <HStack justifyContent="space-between" alignItems="center" pb="m">
          <HStack gap="s">
            <Icon
              as={LuSlidersHorizontal}
              boxSize="16px"
              color="content.secondary"
            />
            <TitleMedium as="h3" color="content.primary">
              {t("next-filters-button")}
            </TitleMedium>
            {activeCount > 0 && (
              <Box
                as="span"
                minW="20px"
                px="xs"
                borderRadius="pill"
                bg="content.link"
                color="base.light"
                fontFamily="heading"
                fontSize="label.sm"
                fontWeight="semibold"
                textAlign="center"
                data-testid="filters-count"
              >
                {activeCount}
              </Box>
            )}
          </HStack>
          <TextLink arrow={false} muted onClick={onClose}>
            {t("next-filters-hide")}
          </TextLink>
        </HStack>
        {quick && quick.length > 0 && (
          <Box pb="m">
            <QuickPicks quick={quick} />
          </Box>
        )}
        {groups.map((g) => (
          <RailGroup
            key={g.key}
            group={g}
            open={unfolded.includes(g.key)}
            onToggle={() =>
              setUnfolded((u) =>
                u.includes(g.key)
                  ? u.filter((k) => k !== g.key)
                  : [...u, g.key],
              )
            }
          />
        ))}
      </Box>
    );

  return (
    <Drawer.Root
      open
      onOpenChange={(e) => {
        if (!e.open) onClose();
      }}
      placement="end"
      size={{ base: "full", md: "md" }}
    >
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content bg="base.light" data-testid="filter-panel">
            <Drawer.Header
              display="flex"
              justifyContent="space-between"
              alignItems="center"
              px="xl"
              pt="xl"
              pb="l"
              borderBottomWidth="1px"
              borderColor="border.overlay"
            >
              <Drawer.Title asChild>
                <TitleLarge color="content.primary">
                  {t("next-filters-button")}
                </TitleLarge>
              </Drawer.Title>
              <Drawer.CloseTrigger asChild>
                <CloseButton
                  size="md"
                  variant="outline"
                  borderRadius="full"
                  color="content.primary"
                  flexShrink={0}
                  aria-label={t("next-filters-close-aria")}
                  _focusVisible={FOCUS_RING}
                />
              </Drawer.CloseTrigger>
            </Drawer.Header>
            <Drawer.Body px="xl" py="0">
              {quick && quick.length > 0 && (
                <SheetGroup title={quickTitle ?? ""}>
                  <QuickPicks quick={quick} />
                </SheetGroup>
              )}
              {groups.map((g) => (
                <SheetGroup key={g.key} title={g.title}>
                  <MeedChipGroup
                    options={g.options}
                    selected={g.selected}
                    onChange={g.onChange}
                    ariaLabel={g.title}
                  />
                </SheetGroup>
              ))}
            </Drawer.Body>
            <Drawer.Footer
              px="xl"
              py="l"
              borderTopWidth="1px"
              borderColor="border.overlay"
              display="flex"
              alignItems="center"
              justifyContent="space-between"
              gap="m"
            >
              {clear ?? <Box />}
              <MeedButton
                minW="auto"
                px="l"
                onClick={onClose}
                _focusVisible={FOCUS_RING}
                data-testid="apply-filters"
              >
                {doneLabel}
              </MeedButton>
            </Drawer.Footer>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}

/** One block of the sheet: a title and its chips. */
function SheetGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <VStack
      alignItems="stretch"
      gap="s"
      py="l"
      borderTopWidth="1px"
      borderColor="border.overlay"
      _first={{ borderTopWidth: 0 }}
    >
      <TitleMedium as="h3" color="content.primary">
        {title}
      </TitleMedium>
      {children}
    </VStack>
  );
}
