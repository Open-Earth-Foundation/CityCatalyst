"use client";
import { useEffect } from "react";

import dynamic from "next/dynamic";
import { NavigationBar } from "@/components/navigation-bar";
import { Box } from "@chakra-ui/react";
import { useRouter } from "next/navigation";
import { api } from "@/services/api";
import ProgressLoader from "@/components/ProgressLoader";
import { useOrganizationContext } from "@/hooks/organization-context-provider/use-organizational-context";
import { getClientLandingPath } from "./root-landing";

// Only rendered when loading the user fails. Loaded on demand so that the
// redirect, which is what nearly every visit does, does not wait for it.
const HomePage = dynamic(() => import("@/components/GHGIHomePage/HomePage"), {
  ssr: false,
  loading: () => <ProgressLoader />,
});

export default function PrivateHomeClient({ lng }: { lng: string }) {
  const router = useRouter();
  const { organization } = useOrganizationContext();

  // Get user info to check if they have default city/inventory
  const {
    data: userInfo,
    isLoading: userInfoLoading,
    isError,
  } = api.useGetUserInfoQuery();

  // Get the user's projects to decide between the Journey Navigator and the
  // All Projects view for multi-project users
  const { data: projects, isLoading: projectsLoading } =
    api.useGetUserProjectsQuery({});

  // Handle routing based on user's default city/inventory status
  useEffect(() => {
    if (userInfoLoading || projectsLoading) return; // Wait for user info and projects to load
    // RTK Query reports isLoading: false for a not-yet-initiated query on the
    // first render, before its fetch has actually been dispatched, so also
    // wait for the projects data itself to arrive before deciding.
    if (!projects) return;

    // Don't redirect to onboarding if there was an API error (e.g., rate limiting)
    // The user should stay on the current page and retry
    if (isError) return;

    // Match whichever organization is active in the sidebar org switcher
    // (same source of truth as JNDrawer).
    router.replace(
      getClientLandingPath(lng, projects, organization?.organizationId),
    );
  }, [
    lng,
    router,
    userInfo,
    userInfoLoading,
    isError,
    projects,
    projectsLoading,
    organization,
  ]);

  // Only render the (deprecated) fallback home page when there was an error
  // fetching user info, so the user has something to retry from. In every
  // other case a redirect is either pending or about to be dispatched by the
  // effect above, so keep showing the loading state — otherwise this page
  // briefly mounts, and its own onboarding-redirect effects race the
  // redirect above.
  if (!userInfoLoading && !projectsLoading && isError) {
    return (
      <Box
        h="full"
        display="flex"
        flexDirection="column"
        bg="background.backgroundLight"
      >
        <NavigationBar showMenu lng={lng} />
        <HomePage lng={lng} isPublic={false} />
      </Box>
    );
  }

  return (
    <Box
      h="full"
      display="flex"
      flexDirection="column"
      bg="background.backgroundLight"
    >
      <NavigationBar showMenu lng={lng} />
      <ProgressLoader />
    </Box>
  );
}
