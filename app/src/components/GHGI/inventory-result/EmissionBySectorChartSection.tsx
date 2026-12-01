"use client";

import { Box } from "@chakra-ui/react";
import { TooltipProvider } from "@nivo/tooltip";
import { useRef, type ComponentProps } from "react";
import EmissionBySectorChart from "./EmissionBySectorChart";

export default function EmissionBySectorChartSection(
  props: ComponentProps<typeof EmissionBySectorChart>,
) {
  const containerRef = useRef<HTMLDivElement>(null!);

  return (
    <TooltipProvider container={containerRef}>
      <Box minH="600px" ref={containerRef}>
        <EmissionBySectorChart {...props} />
      </Box>
    </TooltipProvider>
  );
}
