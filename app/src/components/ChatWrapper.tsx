"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { isDashboardRoute, isPreAuthRoute } from "@/util/iframe-routes";

// Load the launcher only on routes that show it. The popover loads the
// conversation UI separately when opened.
const ChatPopover = dynamic(() => import("@/components/ChatBot/chat-popover"), {
  ssr: false,
});

// Routes where Clima (the chat launcher) is either not relevant (pre-auth
// flows, public iframe dashboards) or would compete with an embedded/primary
// chat workflow.
function isChatExcludedRoute(pathname: string) {
  return (
    isDashboardRoute(pathname) ||
    isPreAuthRoute(pathname) ||
    pathname.includes("/draft/stationary-energy") ||
    /^\/[^/]+\/cities\/onboarding(\/|$)/.test(pathname) ||
    /(^|\/)concept-notes(?:\/|$)/.test(pathname)
  );
}

interface ChatWrapperProps {
  lng: string;
}

export default function ChatWrapper({ lng }: ChatWrapperProps) {
  const pathname = usePathname();

  if (isChatExcludedRoute(pathname)) {
    return null;
  }

  return <ChatPopover lng={lng} />;
}
