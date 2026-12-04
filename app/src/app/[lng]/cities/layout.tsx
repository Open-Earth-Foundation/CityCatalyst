"use client";

import { NavigationBar } from "@/components/navigation-bar";
import { Box } from "@chakra-ui/react";
import { useSelectedLayoutSegments } from "next/navigation";
import { useGetOrganizationQuery } from "@/services/api";
import ProgressLoader from "@/components/ProgressLoader";
import { use } from "react";
import { useTheme } from "next-themes";
import { useEffect } from "react";
import {
  useOrganizationContext,
  hasOrganizationChanged,
  normalizeOrganizationState,
} from "@/hooks/organization-context-provider/use-organizational-context";

export default function CitiesLayout(props: {
  children: React.ReactNode;
  params: Promise<{ lng: string }>;
}) {
  const { lng } = use(props.params);
  const { children } = props;
  const segments = useSelectedLayoutSegments();
  const isCityDashboard = segments.length === 2 && segments[1] === "dashboard";

  const { setOrganization, organization } = useOrganizationContext();
  const { setTheme } = useTheme();

  // Get organization data using organizationId from context
  const { data: orgData, isLoading: isOrgDataLoading } =
    useGetOrganizationQuery(organization?.organizationId ?? "", {
      skip: !organization?.organizationId,
    });

  useEffect(() => {
    if (!orgData) return;

    const newOrgState = normalizeOrganizationState(orgData);

    if (hasOrganizationChanged(organization, newOrgState)) {
      setOrganization(newOrgState);
    }
    if (orgData.theme?.themeKey) {
      setTheme(orgData.theme.themeKey);
    }
  }, [isOrgDataLoading, orgData, organization, setOrganization, setTheme]);

  // The dashboard loads its own branding before rendering. Keep it mounted
  // when its organization context starts a refresh here.
  if (isOrgDataLoading && !isCityDashboard) {
    return <ProgressLoader />;
  }

  return (
    <Box
      h="full"
      display="flex"
      flexDirection="column"
      bg="background.backgroundLight"
    >
      <NavigationBar showMenu lng={lng} />
      <Box w="full" h="full">
        {children}
      </Box>
    </Box>
  );
}
