"use client";
import { use, useEffect } from "react";

import QueryError from "@/components/QueryError";
import { NavigationBar } from "@/components/navigation-bar";
import { Box } from "@chakra-ui/react";
import { useRouter } from "next/navigation";
import { api } from "@/services/api";
import ProgressLoader from "@/components/ProgressLoader";
import { useOrganizationContext } from "@/hooks/organization-context-provider/use-organizational-context";

export default function PrivateHome(props: {
  params: Promise<{ lng: string }>;
}) {
  const { lng } = use(props.params);
  const router = useRouter();
  const { organization } = useOrganizationContext();

  const profile = api.useGetUserInfoQuery();
  const projectQuery = api.useGetRoutingProjectsQuery();
  const projects = projectQuery.data;
  const ready = profile.isSuccess && projectQuery.isSuccess;

  useEffect(() => {
    if (!ready || !projects) return;

    if (projects.length > 1) {
      // Match whichever organization is active in the sidebar org switcher
      // (same source of truth as JNDrawer), falling back to the first
      // project's organization if none is set yet.
      const organizationId =
        organization?.organizationId ??
        projects.find((project) => project.organizationId)?.organizationId;
      if (organizationId) {
        router.replace(`/${lng}/organization/${organizationId}/project`);
        return;
      }
    }

    router.replace(`/${lng}/cities/`);
  }, [lng, router, ready, projects, organization]);

  return (
    <Box
      h="full"
      display="flex"
      flexDirection="column"
      bg="background.backgroundLight"
    >
      <NavigationBar showMenu lng={lng} />
      {profile.isError || projectQuery.isError ? (
        <QueryError
          lng={lng}
          messageKey={
            profile.isError ? "profile-load-failed" : "projects-load-failed"
          }
          retry={() => {
            if (profile.isError) void profile.refetch();
            if (projectQuery.isError) void projectQuery.refetch();
          }}
        />
      ) : (
        <ProgressLoader />
      )}
    </Box>
  );
}
