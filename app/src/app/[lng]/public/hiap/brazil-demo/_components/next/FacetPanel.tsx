"use client";
import React from "react";
import type { TFunction } from "i18next";
import { LiveFilterPanel, type FilterGroup } from "./LiveFilters";
import { matchesFacets, type Facet, type FacetSelection } from "./facets";

export const countSelected = (s: FacetSelection) =>
  Object.values(s).reduce((n, v) => n + v.length, 0);

/**
 * The filters for any list of items, on the same live panel as the
 * adaptation home: beside the list from `lg` up, in a sheet below, every
 * choice applied at once. Driven by the generic facets.
 */
export function FacetFilters<T>({
  items,
  facets,
  selected,
  onChange,
  showLabel,
  wide,
  open,
  onClose,
  t,
}: {
  items: T[];
  facets: Facet<T>[];
  selected: FacetSelection;
  onChange: (next: FacetSelection) => void;
  /** "Show 3 shifts": the sheet's closing button. */
  showLabel: (count: number) => string;
  wide: boolean;
  open: boolean;
  onClose: () => void;
  t: TFunction;
}) {
  const shown = items.filter((i) => matchesFacets(i, facets, selected)).length;
  const groups: FilterGroup[] = facets.map((f) => ({
    key: f.key,
    title: f.title,
    options: f.options,
    selected: selected[f.key] ?? [],
    onChange: (next: string[]) => onChange({ ...selected, [f.key]: next }),
  }));
  return (
    <LiveFilterPanel
      wide={wide}
      open={open}
      onClose={onClose}
      groups={groups}
      defaultOpen={facets.slice(0, 2).map((f) => f.key)}
      activeCount={countSelected(selected)}
      onClear={() =>
        onChange(Object.fromEntries(facets.map((f) => [f.key, [] as string[]])))
      }
      doneLabel={shown === 0 ? t("next-filters-none-any") : showLabel(shown)}
      t={t}
    />
  );
}
