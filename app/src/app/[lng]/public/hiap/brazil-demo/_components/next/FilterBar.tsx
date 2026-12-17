"use client";
import React from "react";
import { HStack } from "@chakra-ui/react";
import type { TFunction } from "i18next";
import type { useLabels } from "../../_lib/useLabels";
import { ADAPTA_SECTORS, RISK_CELLS } from "../../_lib/riskCells";
import { CO_BENEFIT_KEYS } from "../../_lib/coBenefits";
import { pick } from "../../_lib/localized";
import { TextLink } from "./TextLink";
import { FilterChip } from "./ListControls";
import {
  LiveFilterPanel,
  type FilterGroup,
  type QuickPick,
} from "./LiveFilters";
import {
  EMPTY_FILTERS,
  FACET_KEYS,
  facetValues,
  LEVEL_TONE,
  matchesFilters,
  PRIORITY_SHORTCUTS,
  type FacetKey,
  type RankedRow,
  type RowFilters,
} from "./rows";

interface Option {
  value: string;
  label: string;
}

type Facets = Record<FacetKey, { title: string; options: Option[] }>;

/** The eight facets of the list, with their titles and option labels. */
function buildFacets(
  lng: string,
  t: TFunction,
  labels: ReturnType<typeof useLabels>,
): Facets {
  return {
    sector: {
      title: t("next-filter-sectors"),
      options: ADAPTA_SECTORS.map((k) => ({
        value: k,
        label: labels.sector(k),
      })),
    },
    hazard: {
      title: t("next-filter-hazards"),
      options: RISK_CELLS.map((c) => ({
        value: c.key,
        label: pick(c.label, lng),
      })),
    },
    level: {
      title: t("next-filter-level"),
      options: [
        { value: "high", label: t("risk-level-negative") },
        { value: "medium", label: t("risk-level-warning") },
        { value: "low", label: t("risk-level-positive") },
      ],
    },
    benefit: {
      title: t("next-filter-cobenefits"),
      options: CO_BENEFIT_KEYS.map((k) => ({
        value: k,
        label: labels.coBenefit(k),
      })),
    },
    cost: {
      title: t("next-filter-cost"),
      options: ["low", "medium", "high"].map((k) => ({
        value: k,
        label: t(`next-cost-${k}`),
      })),
    },
    legal: {
      title: t("next-filter-legal"),
      options: ["feasible", "adjustments", "heavy"].map((k) => ({
        value: k,
        label: t(`next-legal-bin-${k}`),
      })),
    },
    funding: {
      title: t("next-filter-funding"),
      options: ["self", "support", "both"].map((k) => ({
        value: k,
        label: t(`next-funding-bin-${k}`),
      })),
    },
    timeline: {
      title: t("next-filter-timeline"),
      options: ["<5 years", "5-10 years", ">10 years"].map((k) => ({
        value: k,
        label: labels.timeline(k),
      })),
    },
  };
}

export const countActive = (f: RowFilters) =>
  FACET_KEYS.reduce((n, k) => n + f[k].length, 0);

interface FilterProps {
  /** All rows on the list; options and "Show N actions" read them. */
  rows: RankedRow[];
  filters: RowFilters;
  onChange: (next: RowFilters) => void;
  lng: string;
  t: TFunction;
  labels: ReturnType<typeof useLabels>;
}

/**
 * The one place to narrow the list (review round 3): a few quick picks and
 * the eight facets as chips, nothing preselected. Every choice applies at
 * once, so the list is read while filtering. An option no action on the
 * list holds is left out. Filters never change the order.
 */
export function ActionFilters({
  rows,
  filters,
  onChange,
  lng,
  t,
  labels,
  wide,
  open,
  onClose,
}: FilterProps & { wide: boolean; open: boolean; onClose: () => void }) {
  const facets = buildFacets(lng, t, labels);
  const shown = rows.filter((r) => matchesFilters(r, filters)).length;
  const toggle = (key: FacetKey, value: string) =>
    onChange({
      ...filters,
      [key]: filters[key].includes(value)
        ? filters[key].filter((v) => v !== value)
        : [...filters[key], value],
    });
  const groups: FilterGroup[] = FACET_KEYS.map((k) => ({
    key: k,
    title: facets[k].title,
    options: facets[k].options.filter(
      (o) =>
        filters[k].includes(o.value) ||
        rows.some((r) => facetValues(r, k).includes(o.value)),
    ),
    selected: filters[k],
    onChange: (next: string[]) => onChange({ ...filters, [k]: next }),
  })).filter((g) => g.options.length > 1 || g.selected.length > 0);
  const quick: QuickPick[] = PRIORITY_SHORTCUTS.map((s) => ({
    id: s.id,
    label: t(`next-shortcut-${s.id}`),
    pressed: filters[s.key].includes(s.value),
    onToggle: () => toggle(s.key, s.value),
  }));
  return (
    <LiveFilterPanel
      wide={wide}
      open={open}
      onClose={onClose}
      groups={groups}
      quick={quick}
      quickTitle={t("next-quick-picks")}
      defaultOpen={["sector", "cost"]}
      activeCount={countActive(filters)}
      onClear={() => onChange(EMPTY_FILTERS)}
      doneLabel={
        shown === 0
          ? t("next-filters-none")
          : t("next-filters-show", { count: shown })
      }
      t={t}
    />
  );
}

/** The filters in use, above the list: one removable chip each, and "Clear". */
export function ActiveFilters({
  filters,
  onChange,
  lng,
  t,
  labels,
}: Omit<FilterProps, "rows">) {
  if (countActive(filters) === 0) return null;
  const facets = buildFacets(lng, t, labels);
  // A chip names its dimension once: "High risk", "Low cost", a sector or
  // hazard by its own name, the rest as "Legal feasibility: Feasible".
  const chipLabel = (key: FacetKey, value: string, label: string) => {
    if (key === "level") return t(`next-risk-level-${LEVEL_TONE[value]}`);
    if (
      key === "cost" ||
      key === "sector" ||
      key === "hazard" ||
      key === "benefit" ||
      key === "timeline"
    )
      return label;
    return `${facets[key].title}: ${label}`;
  };
  const active = FACET_KEYS.flatMap((k) =>
    filters[k].map((v) => ({
      key: k,
      value: v,
      label: facets[k].options.find((o) => o.value === v)?.label ?? v,
    })),
  );
  return (
    <HStack
      gap="s"
      flexWrap="wrap"
      alignItems="center"
      px={{ base: "l", md: "xl" }}
      data-testid="active-filters"
    >
      {active.map((a) => (
        <FilterChip
          key={`${a.key}-${a.value}`}
          label={chipLabel(a.key, a.value, a.label)}
          ariaLabel={t("next-filter-remove", {
            facet: facets[a.key].title,
            value: a.label,
          })}
          onRemove={() =>
            onChange({
              ...filters,
              [a.key]: filters[a.key].filter((v) => v !== a.value),
            })
          }
        />
      ))}
      <TextLink arrow={false} muted onClick={() => onChange(EMPTY_FILTERS)}>
        {t("next-filters-clear")}
      </TextLink>
    </HStack>
  );
}
