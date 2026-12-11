"use client";
import React from "react";
import { Box, Card, HStack } from "@chakra-ui/react";
import { ResponsiveBar, type BarDatum } from "@nivo/bar";
import type { TFunction } from "i18next";
import type { MeedRankedActionResult } from "@/util/types/meed";
import { BodySmall } from "@/components/package/Texts/Body";
import { actionName, type MeedActionIndex } from "./actionCatalog";

export interface GlanceDatum extends BarDatum {
  id: string;
  score: number;
  color: string;
  name: string;
  sector: string;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * The bars of `RankingGlanceChart`, in their own module so that nivo loads
 * with the chart rather than with every page that can show a ranking.
 */
export default function RankingGlanceBars({
  data,
  byId,
  index,
  t,
  onSelect,
  isMobile,
  labelChars,
  labelWidth,
  textColor,
  labelColor,
  gridColor,
}: {
  data: GlanceDatum[];
  byId: Map<string, MeedRankedActionResult>;
  index: MeedActionIndex;
  t: TFunction;
  onSelect: (action: MeedRankedActionResult) => void;
  isMobile: boolean;
  labelChars: number;
  labelWidth: number;
  textColor: string;
  labelColor: string;
  gridColor: string;
}) {
  return (
    <ResponsiveBar<GlanceDatum>
      data={data}
      keys={["score"]}
      indexBy="id"
      layout="horizontal"
      margin={{
        top: 8,
        right: 56,
        bottom: 32,
        left: labelWidth,
      }}
      padding={0.3}
      borderRadius={4}
      valueScale={{ type: "linear", min: 0, max: 1 }}
      indexScale={{ type: "band", round: true }}
      colors={(bar) => bar.data.color}
      enableGridX
      enableGridY={false}
      axisTop={null}
      axisRight={null}
      axisBottom={{
        tickValues: [0, 0.25, 0.5, 0.75, 1],
        tickSize: 0,
        tickPadding: 8,
        format: (value) => Number(value).toFixed(2),
      }}
      axisLeft={
        isMobile
          ? null
          : {
              tickSize: 0,
              tickPadding: 8,
              format: (id) =>
                truncate(
                  byId.get(String(id))
                    ? actionName(index, String(id), t)
                    : String(id),
                  labelChars,
                ),
            }
      }
      // Values sit just past the end of each bar, in dark text on the
      // card background, rather than inside bars whose sector colour may
      // not carry 12px text.
      enableLabel
      label={(bar) => Number(bar.value).toFixed(2)}
      labelPosition="end"
      labelOffset={8}
      labelSkipWidth={0}
      labelTextColor={labelColor}
      theme={{
        text: { fill: textColor, fontSize: 12 },
        axis: { ticks: { text: { fill: textColor, fontSize: 12 } } },
        grid: { line: { stroke: gridColor, strokeWidth: 1 } },
      }}
      tooltip={({ data: datum }) => (
        // Long action names: keep the type small and the box wide enough
        // that a name wraps to two lines at most.
        <Card.Root
          py="s"
          px="m"
          boxShadow="2dp"
          w="max-content"
          minW="260px"
          maxW="480px"
        >
          <HStack alignItems="flex-start" gap="s">
            <Box
              boxSize="10px"
              mt="xs"
              borderRadius="full"
              bg={datum.color}
              flexShrink={0}
            />
            <Box minW={0}>
              <BodySmall color="content.primary" whiteSpace="normal">
                {datum.name}
              </BodySmall>
              <BodySmall color="content.tertiary" mt="xs">
                {t("glance-tooltip-score", {
                  sector: datum.sector,
                  score: datum.score.toFixed(2),
                })}
              </BodySmall>
            </Box>
          </HStack>
        </Card.Root>
      )}
      onClick={(bar) => {
        const action = byId.get(String(bar.data.id));
        if (action) onSelect(action);
      }}
      onMouseEnter={(_datum, event) => {
        (event.currentTarget as SVGElement).style.cursor = "pointer";
      }}
      role="application"
      ariaLabel={t("glance-title")}
      barAriaLabel={(bar) =>
        `${bar.data.name}: ${Number(bar.value).toFixed(2)}`
      }
    />
  );
}
