"use client";

import React, { useState, useSyncExternalStore } from "react";
import { api, useGetUserAccessStatusQuery } from "@/services/api";
import { usePathname } from "next/navigation";
import ProgressLoader from "@/components/ProgressLoader";
import NoAccess from "@/components/NoAccess";
import { hasFeatureFlag, FeatureFlags } from "@/util/feature-flags";
import { isAccessDenied } from "./access-gate";
import "./nextauth-trailing-slash";

const subscribeNoop = () => () => {};

// False during SSR and hydration, true afterwards. Keeps the server HTML (and
// the hydration pass) the spinner alone, as before.
function useIsHydrated() {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

export function ClientRootLayout({
  lng,
  children,
  mountChildrenEarly = false,
}: {
  children: React.ReactNode;
  lng: string;
  /**
   * Mount the page hidden while the user and access-status requests are in
   * flight, so its own requests start at the same time. Only for sessions
   * whose role passes the gate regardless (see canMountBeforeAccessCheck).
   */
  mountChildrenEarly?: boolean;
}) {
  const pathname = usePathname();
  const isPublic = pathname.includes("public");
  const isInvitePage = pathname.includes("invites");
  const isAuthPage = pathname.includes("auth");
  const EnterpriseMode = hasFeatureFlag(FeatureFlags.ENTERPRISE_MODE);
  const isHydrated = useIsHydrated();

  const { data: userInfo, isLoading: isUserInfoLoading } =
    api.useGetUserInfoQuery(undefined, {
      skip: isPublic || isAuthPage || !EnterpriseMode || isInvitePage,
    });

  const { data: userAccessStatus, isLoading: isLoadingUserAccessStatus } =
    useGetUserAccessStatusQuery(
      {},
      {
        skip: isPublic || isAuthPage || !EnterpriseMode || isInvitePage,
      },
    );

  const isCheckingAccess = isUserInfoLoading || isLoadingUserAccessStatus;
  const showNoAccess =
    !isCheckingAccess && isAccessDenied(userAccessStatus, userInfo?.role);
  // Mount early only on the page the app was loaded on. A page mounted hidden
  // during a client-side navigation would miss Next's scroll-to-top, which
  // cannot find a target inside display:none.
  const [initialPathname] = useState(pathname);
  const canMountEarly =
    mountChildrenEarly && isHydrated && pathname === initialPathname;
  const mountChildren = !showNoAccess && (!isCheckingAccess || canMountEarly);

  // The three slots keep their positions in every state, so a page mounted
  // early is revealed in place rather than remounted. display: contents keeps
  // the wrapper out of layout once the page is visible.
  return (
    <>
      {isCheckingAccess && <ProgressLoader />}
      {showNoAccess && <NoAccess lng={lng} email={userInfo?.email as string} />}
      {mountChildren && (
        <div style={{ display: isCheckingAccess ? "none" : "contents" }}>
          {children}
        </div>
      )}
    </>
  );
}

export default ClientRootLayout;
