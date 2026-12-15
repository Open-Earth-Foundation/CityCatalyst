"use client";
import React, { useState } from "react";
import { Box, Drawer, HStack, Icon, Portal, VStack } from "@chakra-ui/react";
import type { IconType } from "react-icons";
import {
  LuBus,
  LuBuilding2,
  LuCalendarClock,
  LuFactory,
  LuLandmark,
  LuTrash2,
  LuTrees,
  LuTrendingDown,
  LuZap,
} from "react-icons/lu";
import type { TFunction } from "i18next";
import type { MeedTone } from "@/app/[lng]/cities/[cityId]/MEED/components/MeedStatusTag";
import { CloseButton } from "@/components/ui/close-button";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";
import { Overline } from "@/components/package/Texts/Overline";
import { TitleLarge, TitleMedium } from "@/components/package/Texts/Title";
import { pick } from "../../_lib/localized";
import type {
  BankIntervention,
  InterventionCost,
  InterventionLegal,
  ShiftSector,
} from "../../_lib/mitigationBank";
import {
  benefitsByStrength,
  type ReductionLevel,
  type ShiftRow,
} from "../../_lib/mitigationNext";
import type { GpcSector } from "../../_lib/mitigationNext";
import { Level } from "./Level";
import { TextLink } from "./TextLink";

export const GPC_ICON: Record<GpcSector, IconType> = {
  "stationary-energy": LuBuilding2,
  transportation: LuBus,
  waste: LuTrash2,
  ippu: LuFactory,
  afolu: LuTrees,
};

export const SECTOR_ICON: Record<ShiftSector, IconType> = {
  transport: LuBus,
  waste: LuTrash2,
  buildings: LuBuilding2,
  energy: LuZap,
  industry: LuFactory,
  land: LuTrees,
};

/** Green is favourable: a high reduction potential is the good end. */
export const REDUCTION_TONE: Record<ReductionLevel, MeedTone> = {
  high: "positive",
  medium: "warning",
  low: "neutral",
};

/** I Care's five cost classes, per intervention. */
export const INTERVENTION_COST_TONE: Record<InterventionCost, MeedTone> = {
  very_low: "positive",
  low: "positive",
  medium: "warning",
  high: "negative",
  very_high: "negative",
};

/** The five legal grades, the same as adaptation, per intervention. */
export const INTERVENTION_LEGAL_TONE: Record<InterventionLegal, MeedTone> = {
  highly_feasible: "positive",
  feasible_with_institutional_limitations: "warning",
  feasible_with_institutional_dependencies: "warning",
  hardly_feasible: "negative",
  not_feasible: "negative",
};

export const formatTonnes = (n: number, lng: string) =>
  new Intl.NumberFormat(lng === "pt" ? "pt-BR" : "en-US").format(n);

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <VStack
      alignItems="stretch"
      gap="m"
      pt="xl"
      borderTopWidth="1px"
      borderColor="border.overlay"
    >
      <Overline color="content.tertiary">{title}</Overline>
      {children}
    </VStack>
  );
}

function Fact({
  icon,
  label,
  info,
  tone,
  children,
}: {
  icon: IconType;
  label: string;
  info?: string;
  tone: MeedTone;
  children: React.ReactNode;
}) {
  return (
    <HStack gap="m" alignItems="center" data-testid="glance-fact">
      <Box
        display="flex"
        alignItems="center"
        justifyContent="center"
        boxSize="40px"
        borderRadius="rounded"
        bg="background.neutral"
        flexShrink={0}
      >
        <Icon as={icon} boxSize="20px" color="content.secondary" />
      </Box>
      <Level label={label} info={info} tone={tone}>
        {children}
      </Level>
    </HStack>
  );
}

const FIRST_INTERVENTIONS = 4;

function Intervention({ i, t }: { i: BankIntervention; t: TFunction }) {
  return (
    <VStack
      alignItems="stretch"
      gap="s"
      p="l"
      borderWidth="1px"
      borderColor="border.neutral"
      borderRadius="rounded"
      data-testid="shift-intervention"
    >
      <Overline color="content.tertiary">
        {t(`m-instrument-${i.instrument}`)}
      </Overline>
      <TitleMedium as="h3" color="content.primary" lang="en">
        {i.name}
      </TitleMedium>
      <HStack gap="l" rowGap="xs" flexWrap="wrap">
        {i.cost ? (
          <Level tone={INTERVENTION_COST_TONE[i.cost]}>
            {t(`m-cost-${i.cost}`)}
          </Level>
        ) : (
          <BodySmall color="content.tertiary">
            {t("m-next-not-assessed-cost")}
          </BodySmall>
        )}
        {i.legal ? (
          <Level tone={INTERVENTION_LEGAL_TONE[i.legal]}>
            {t(`m-legal-${i.legal}`)}
          </Level>
        ) : (
          <BodySmall color="content.tertiary">
            {t("m-next-not-assessed-legal")}
          </BodySmall>
        )}
      </HStack>
      {/* Strong benefits first: the order carries the strength too. */}
      <HStack
        gap="s"
        rowGap="xs"
        flexWrap="wrap"
        data-testid="intervention-benefits"
      >
        {benefitsByStrength(i.coBenefits).map(([k, v]) => (
          <Box
            key={k}
            px="s"
            py="2px"
            borderRadius="pill"
            borderWidth="1px"
            borderColor={v === 2 ? "content.link" : "border.neutral"}
            bg={v === 2 ? "background.neutral" : "transparent"}
          >
            <BodySmall
              color="content.primary"
              fontWeight={v === 2 ? "semibold" : "normal"}
            >
              {t(`m-cb-${k}`)} ·{" "}
              {t(`matrix-scale-${v === 2 ? "strong" : "benefit"}`)}
            </BodySmall>
          </Box>
        ))}
      </HStack>
    </VStack>
  );
}

/**
 * The detail of one mitigation shift. The shift is what the order ranks;
 * interventions are the instruments that deliver it, listed and not ranked.
 * What the method reads per intervention (cost, legal feasibility,
 * co-benefits) is shown per intervention, because how it reaches the shift
 * is still open. Only the reduction potential is illustrative.
 */
export function ShiftDrawer({
  row,
  sectorLabel,
  lng,
  t,
  onClose,
}: {
  row: ShiftRow;
  sectorLabel: string;
  lng: string;
  t: TFunction;
  onClose: () => void;
}) {
  const { shift } = row;
  const [all, setAll] = useState(false);
  const name = pick(shift.name, lng);
  const shown = all
    ? row.interventions
    : row.interventions.slice(0, FIRST_INTERVENTIONS);
  return (
    <Drawer.Root
      open
      onOpenChange={(e) => {
        if (!e.open) onClose();
      }}
      placement="end"
      size={{ base: "full", md: "lg" }}
    >
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content bg="base.light" data-testid="shift-drawer">
            <Drawer.Header
              display="flex"
              flexDirection="column"
              alignItems="stretch"
              gap="m"
              px="xl"
              pt="xl"
              pb="l"
              borderBottomWidth="1px"
              borderColor="border.overlay"
            >
              <HStack
                justifyContent="space-between"
                alignItems="center"
                gap="s"
              >
                <HStack gap="xs" alignItems="center">
                  <Icon
                    as={SECTOR_ICON[row.sector]}
                    boxSize="16px"
                    color="content.secondary"
                  />
                  <Overline color="content.tertiary">
                    {sectorLabel} · {t(`m-kind-${shift.kind}`)}
                  </Overline>
                </HStack>
                <Drawer.CloseTrigger asChild>
                  <CloseButton
                    size="sm"
                    color="content.secondary"
                    aria-label={t("next-drawer-close")}
                  />
                </Drawer.CloseTrigger>
              </HStack>
              <Drawer.Title asChild>
                <TitleLarge color="content.primary">{name}</TitleLarge>
              </Drawer.Title>
              <BodyMedium color="content.primary">
                {pick(shift.definition, lng)}
              </BodyMedium>
              {shift.groups.length > 0 && (
                <BodySmall color="content.secondary" data-testid="shift-covers">
                  {t("m-next-covers")}:{" "}
                  {shift.groups.map((g) => pick(g, lng)).join(" · ")}
                </BodySmall>
              )}
            </Drawer.Header>

            <Drawer.Body px="xl" py="0">
              <VStack alignItems="stretch" gap="xl" pb="xl">
                <VStack alignItems="stretch" gap="m" pt="xl">
                  <Overline color="content.tertiary">
                    {t("next-drawer-glance")}
                  </Overline>
                  <Box
                    display="grid"
                    gridTemplateColumns={{ base: "1fr", sm: "1fr 1fr" }}
                    gap="l"
                  >
                    <Fact
                      icon={LuTrendingDown}
                      label={t("m-next-fact-reduction")}
                      info={t("m-next-info-reduction")}
                      tone={REDUCTION_TONE[row.reduction]}
                    >
                      {t(`m-next-reduction-${row.reduction}`)}
                    </Fact>
                    <PlainFact
                      icon={LuCalendarClock}
                      label={t("m-next-fact-timeline")}
                    >
                      {t(`m-next-timeline-${shift.timeline ?? "none"}`)}
                    </PlainFact>
                    <PlainFact
                      icon={LuLandmark}
                      label={t("m-next-fact-reference")}
                    >
                      {shift.policyDocuments.length > 0
                        ? t("m-next-ref-yes")
                        : t("m-next-ref-no")}
                    </PlainFact>
                    <PlainFact
                      icon={LuTrendingDown}
                      label={t("m-next-fact-range")}
                    >
                      {t("m-next-range", {
                        min: formatTonnes(row.reductionRange[0], lng),
                        max: formatTonnes(row.reductionRange[1], lng),
                      })}
                    </PlainFact>
                  </Box>
                  <BodySmall
                    color="content.secondary"
                    data-testid="shift-open-note"
                  >
                    {t("m-next-not-shift-level")}
                  </BodySmall>
                </VStack>

                <Section
                  title={t("m-next-interventions", {
                    count: row.interventions.length,
                  })}
                >
                  <BodySmall color="content.secondary">
                    {row.interventions.length > 0
                      ? t("m-next-interventions-note")
                      : t("m-next-interventions-none")}
                  </BodySmall>
                  {shown.map((i) => (
                    <Intervention key={i.id} i={i} t={t} />
                  ))}
                  {row.interventions.length > FIRST_INTERVENTIONS && (
                    <Box>
                      <TextLink arrow={false} onClick={() => setAll(!all)}>
                        {all
                          ? t("m-next-show-fewer")
                          : t("m-next-show-all", {
                              count: row.interventions.length,
                            })}
                      </TextLink>
                    </Box>
                  )}
                </Section>

                <Section title={t("m-next-fact-reference")}>
                  <BodySmall color="content.secondary">
                    {shift.policyDocuments.length > 0
                      ? t("m-next-policy-note")
                      : t("m-next-reference-none")}
                  </BodySmall>
                  {shift.policyDocuments.map((d) => (
                    <BodyMedium key={d} color="content.primary">
                      {d}
                    </BodyMedium>
                  ))}
                  {shift.policyProvision && (
                    <BodySmall color="content.secondary">
                      {t("m-next-reference-provision", {
                        provision: shift.policyProvision,
                      })}
                    </BodySmall>
                  )}
                </Section>

                <Section title={t("m-next-funding-title")}>
                  <BodySmall color="content.secondary">
                    {t("m-next-funding-note")}
                  </BodySmall>
                </Section>

                <BodySmall color="content.tertiary">
                  {t("m-next-illustrative")}
                </BodySmall>
              </VStack>
            </Drawer.Body>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}

/** A fact that is not a level: no dot, so no grey circle. */
function PlainFact({
  icon,
  label,
  children,
}: {
  icon: IconType;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <HStack gap="m" alignItems="center" data-testid="glance-fact">
      <Box
        display="flex"
        alignItems="center"
        justifyContent="center"
        boxSize="40px"
        borderRadius="rounded"
        bg="background.neutral"
        flexShrink={0}
      >
        <Icon as={icon} boxSize="20px" color="content.secondary" />
      </Box>
      <Box>
        <Overline color="content.tertiary" mb="xs">
          {label}
        </Overline>
        <BodySmall color="content.primary" fontWeight="semibold">
          {children}
        </BodySmall>
      </Box>
    </HStack>
  );
}
