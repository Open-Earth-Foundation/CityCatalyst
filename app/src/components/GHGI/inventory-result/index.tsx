"use client";
import { PopulationAttributes } from "@/models/Population";
import { InventoryResponse } from "@/util/types";
import ReportResults from "@/components/GHGI/ReportResults";

let defaultViewsWarmup: Promise<unknown> | undefined;

export function warmInventoryReportViews() {
  // The inventory Results tab always uses these views. The charts and
  // activity view keep their own loading boundaries.
  defaultViewsWarmup ??= Promise.all([
    import("./EmissionsWidget"),
    import("./TopEmissionsWidget"),
    import("./EmissionBySectorTable"),
    import("./ByScopeView"),
    import("./OtherScope3Section"),
  ]).catch(() => {
    defaultViewsWarmup = undefined;
  });
}

export default function InventoryResultTab({
  lng,
  inventory,
  isPublic,
  population,
}: {
  lng: string;
  inventory?: InventoryResponse;
  population?: PopulationAttributes;
  isPublic: boolean;
}) {
  return (
    <ReportResults
      lng={lng}
      inventory={inventory}
      isPublic={isPublic}
      population={population}
    />
  );
}
