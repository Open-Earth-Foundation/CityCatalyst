import { useTranslation } from "@/i18n/client";
import { useUserPermissions } from "@/hooks/useUserPermissions";
import {
  api,
  useGetCityYearsQuery,
  useGetOrganizationForInventoryQuery,
} from "@/services/api";

/**
 * Starts loading a translation namespace without suspending the caller.
 * The client loads each namespace as its own chunk on first use, and a
 * component that suspends on it cannot start its queries until the chunk has
 * arrived; calling this from a parent that does not suspend lets both run at
 * the same time.
 */
export function usePreloadNamespace(lng: string, ns: string): void {
  useTranslation(lng, ns, { useSuspense: false });
}

/**
 * The GHGI inventory home (GHGIHomePage/HomePage) mounts only after
 * GET inventory/{id} has answered, and then asks for these. Their arguments
 * are already in the URL, so subscribing here sends them in the same round
 * trip as the inventory, and HomePage gets cache hits. The arguments must stay
 * identical to HomePage's (and useInventoryOrganization's), or RTK Query sends
 * a second request instead. Population needs the inventory year and stays in
 * HomePage.
 */
export function useGhgiInventoryHomePrefetch({
  lng,
  cityId,
  inventoryId,
}: {
  lng: string;
  cityId?: string;
  inventoryId?: string;
}): void {
  api.useGetInventoryProgressQuery(inventoryId!, { skip: !inventoryId });
  useGetOrganizationForInventoryQuery(inventoryId!, { skip: !inventoryId });
  api.useGetCityQuery(cityId!, { skip: !cityId });
  useGetCityYearsQuery(cityId!, { skip: !cityId });
  useUserPermissions({ cityId, skip: !cityId });
  usePreloadNamespace(lng, "dashboard");
  // The sector cards link straight to the data step and sub-sector pages,
  // whose content suspends on "data" inside DataPageBoundary. Having it loaded
  // here means a soft navigation from home does not show that boundary's
  // skeleton (React shows a newly mounted boundary's fallback even inside a
  // transition); it keeps the home on screen as before.
  usePreloadNamespace(lng, "data");
}
