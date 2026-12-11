"use client";

import { Suspense, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "@/i18n/client";
import InventoryLoading from "@/app/[lng]/cities/[cityId]/GHGI/[inventory]/loading";

const subscribeNoop = () => () => {};

/**
 * Wraps a data-entry page whose content needs the "data" namespace (about
 * 100 KB, loaded on first use). The page subscribes to its queries outside
 * this component, so they and the namespace load at the same time instead of
 * one after the other. While the namespace loads it shows the skeleton of the
 * enclosing [inventory] loading boundary.
 *
 * The content is rendered only once the namespace is there, rather than left
 * to suspend: React renders content that a Suspense boundary reveals at low
 * priority, in time slices, and a sub-sector table with thousands of
 * activities then takes several seconds longer to appear.
 */
export function DataPageBoundary({
  lng,
  children,
}: {
  lng: string;
  children: ReactNode;
}) {
  const { ready } = useTranslation(lng, "data", { useSuspense: false });
  // While hydrating, render what the server rendered (the content, which
  // suspends inside the boundary if the namespace is missing).
  const isHydrated = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  return (
    <Suspense fallback={<InventoryLoading />}>
      {ready || !isHydrated ? children : <InventoryLoading />}
    </Suspense>
  );
}
