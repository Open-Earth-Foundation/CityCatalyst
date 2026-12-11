import React from "react";
import ClientRootLayout from "./index";
import { canMountBeforeAccessCheck } from "./access-gate";
import { getSessionRole } from "./session-role";

export async function SessionAwareClientRootLayout({
  lng,
  children,
}: {
  lng: string;
  children: React.ReactNode;
}) {
  const sessionRole = await getSessionRole();

  return (
    <ClientRootLayout
      lng={lng}
      mountChildrenEarly={canMountBeforeAccessCheck(sessionRole)}
    >
      {children}
    </ClientRootLayout>
  );
}

export default SessionAwareClientRootLayout;
