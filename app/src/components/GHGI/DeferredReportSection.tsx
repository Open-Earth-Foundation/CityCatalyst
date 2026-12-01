"use client";

import { Box } from "@chakra-ui/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Defer auxiliary dashboard content until the reader approaches it. */
export default function DeferredReportSection({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const marker = useRef<HTMLDivElement>(null);
  const [hasApproached, setHasApproached] = useState(false);

  useEffect(() => {
    const node = marker.current;
    if (!enabled || hasApproached || !node) return;

    if (typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => setHasApproached(true));
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasApproached(true);
          observer.disconnect();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, hasApproached]);

  if (!enabled || hasApproached) return children;

  return <Box ref={marker} minH="1px" aria-hidden />;
}
