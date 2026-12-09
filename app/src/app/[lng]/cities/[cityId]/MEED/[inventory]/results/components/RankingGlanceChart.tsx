"use client";
import React, { useMemo } from "react";
import { TitleMedium } from "@/components/package/Texts/Title";
import { Box, HStack, useBreakpointValue, useToken } from "@chakra-ui/react";
import dynamic from "next/dynamic";
import type { TFunction } from "i18next";
import type { MeedRankedActionResult } from "@/util/types/meed";
import { SECTORS } from "@/util/constants";
import { BodySmall } from "@/components/package/Texts/Body";
import { actionName, sectorLabel, type MeedActionIndex } from "./actionCatalog";
import type { GlanceDatum } from "./RankingGlanceBars";

// nivo and d3 are most of this chart's weight and nothing else on the results
// page needs them, so they load on demand instead of with the page. The sized
// box below holds the chart's place until they arrive, so nothing moves.
const RankingGlanceBars = dynamic(() => import("./RankingGlanceBars"), {
  ssr: false,
});

const ROW_HEIGHT = 28;
const MOBILE_MAX_BARS = 10;
/** Characters of action name on the y-axis, and the margin that fits them. */
const LABEL_CHARS = { md: 34, lg: 52 } as const;
const LABEL_WIDTH = { md: 250, lg: 360 } as const;

/**
 * Hex for a catalog sector tag, matching the `sectors.*` theme tokens. Nivo
 * runs its colour modifiers through d3-color, which cannot parse a CSS
 * variable, so the raw value is used here rather than the token.
 */
function sectorHex(sectorTag: string | null | undefined, fallback: string) {
  if (!sectorTag) return fallback;
  const tag = sectorTag.toLowerCase().replace(/[_\s]+/g, "-");
  const sector = SECTORS.find(
    (s) => s.name === tag || tag.startsWith(s.name) || s.name.startsWith(tag),
  );
  return sector?.color ?? fallback;
}

/**
 * The whole ranking in one picture: a horizontal bar per action, rank 1 at
 * the top, length = final score, colour = sector. It answers "how far apart
 * are these actions really?" faster than a column of numbers can, and clicking
 * a bar opens the same drawer the table does.
 *
 * Nivo bars are not focusable, so the table beneath remains the keyboard path;
 * the caption says so rather than pretending otherwise.
 */
export function RankingGlanceChart({
  actions,
  index,
  t,
  onSelect,
  colorOf,
}: {
  actions: MeedRankedActionResult[];
  index: MeedActionIndex;
  t: TFunction;
  onSelect: (action: MeedRankedActionResult) => void;
  /**
   * Hex colour for a catalog sector tag. Defaults to the GPC sector palette;
   * catalogs on another sector scheme (AdaptaBrasil) supply their own.
   */
  colorOf?: (sectorTag: string | null | undefined) => string | undefined;
}) {
  const isMobile = useBreakpointValue({ base: true, md: false }) ?? false;
  const labelChars =
    useBreakpointValue({ base: 0, md: LABEL_CHARS.md, lg: LABEL_CHARS.lg }) ??
    LABEL_CHARS.lg;
  const labelWidth =
    useBreakpointValue({ base: 8, md: LABEL_WIDTH.md, lg: LABEL_WIDTH.lg }) ??
    LABEL_WIDTH.lg;
  const [textColor, labelColor, gridColor, fallbackColor] = useToken("colors", [
    "content.secondary",
    "content.primary",
    "border.overlay",
    "content.link",
  ]);

  const shown = isMobile ? actions.slice(0, MOBILE_MAX_BARS) : actions;

  const { data, byId } = useMemo(() => {
    const byId = new Map<string, MeedRankedActionResult>();
    const data: GlanceDatum[] = shown.map((action) => {
      byId.set(action.action_id, action);
      return {
        id: action.action_id,
        score: Number(action.final_score.toFixed(3)),
        color:
          colorOf?.(index.get(action.action_id)?.sectorTag) ??
          sectorHex(index.get(action.action_id)?.sectorTag, fallbackColor),
        name: actionName(index, action.action_id, t),
        sector: sectorLabel(index, action.action_id, t),
      };
    });
    // Nivo draws the first datum at the bottom; rank 1 belongs at the top.
    return { data: data.reverse(), byId };
  }, [shown, index, t, fallbackColor, colorOf]);

  const height = Math.max(240, shown.length * ROW_HEIGHT + 56);

  // One swatch per sector that actually appears, in ranking order of first
  // appearance — the tooltip names the sector too, but a legend reads faster.
  const legend = useMemo(() => {
    const seen = new Map<string, string>();
    for (const d of [...data].reverse()) {
      if (!seen.has(d.sector)) seen.set(d.sector, d.color);
    }
    return [...seen.entries()];
  }, [data]);

  return (
    <Box>
      <HStack
        justifyContent="space-between"
        alignItems="center"
        gap="m"
        flexWrap="wrap"
      >
        <TitleMedium as="h3" color="content.primary">
          {t("glance-title")}
        </TitleMedium>
        <HStack gap="m" flexWrap="wrap">
          {legend.map(([sector, color]) => (
            <HStack key={sector} gap="xs" alignItems="center">
              <Box
                boxSize="12px"
                borderRadius="full"
                bg={color}
                flexShrink={0}
              />
              <BodySmall color="content.secondary">{sector}</BodySmall>
            </HStack>
          ))}
        </HStack>
      </HStack>
      {/* What the chart is and how to browse it without a mouse: for
          assistive tech, not for the layout — the bars speak for themselves. */}
      <BodySmall srOnly>
        {t("glance-description", { count: shown.length })}{" "}
        {t("glance-keyboard-note")}
      </BodySmall>
      <Box h={`${height}px`} minH="240px" position="relative" mt="s">
        <RankingGlanceBars
          data={data}
          byId={byId}
          index={index}
          t={t}
          onSelect={onSelect}
          isMobile={isMobile}
          labelChars={labelChars}
          labelWidth={labelWidth}
          textColor={textColor}
          labelColor={labelColor}
          gridColor={gridColor}
        />
      </Box>
    </Box>
  );
}
