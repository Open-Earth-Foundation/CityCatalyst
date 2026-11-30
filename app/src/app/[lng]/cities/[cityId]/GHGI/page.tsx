"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  useGetCityModuleAccessQuery,
  useGetCityYearsQuery,
} from "@/services/api";
import { Modules } from "@/util/constants";
import { isFetchBaseQueryError } from "@/util/helpers";
import ProgressLoader from "@/components/ProgressLoader";
import MissingCityDashboard from "@/components/missing-city-dashboard";
import QueryError from "@/components/QueryError";

export default function GHGIPage() {
  const router = useRouter();
  const { lng, cityId } = useParams<{ lng: string; cityId: string }>();
  const { currentData, isSuccess, error, refetch } =
    useGetCityYearsQuery(cityId);
  // The layout handles denied access. Share its cached check before navigating.
  const { currentData: access } = useGetCityModuleAccessQuery({
    cityId,
    moduleId: Modules.GHGI.id,
  });

  useEffect(() => {
    if (!access?.hasAccess || !isSuccess || !currentData) return;
    const latest = [...currentData.years].sort((a, b) => b.year - a.year)[0];
    router.replace(
      `/${lng}/cities/${cityId}/GHGI/${latest?.inventoryId ?? "onboarding"}`,
    );
  }, [access, currentData, isSuccess, cityId, lng, router]);

  if (
    isFetchBaseQueryError(error) &&
    [401, 403, 404].includes(Number(error.status))
  ) {
    return <MissingCityDashboard lng={lng} error={error} />;
  }
  if (error) {
    return (
      <QueryError
        lng={lng}
        messageKey="inventory-years-load-failed"
        retry={refetch}
      />
    );
  }
  return <ProgressLoader />;
}
