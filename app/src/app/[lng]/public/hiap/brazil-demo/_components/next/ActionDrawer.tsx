"use client";
import React, { useState } from "react";
import {
  Box,
  chakra,
  Collapsible,
  Drawer,
  HStack,
  Icon,
  Portal,
  SimpleGrid,
  VStack,
} from "@chakra-ui/react";
import type { IconType } from "react-icons";
import {
  LuArrowLeft,
  LuChevronDown,
  LuChevronRight,
  LuChevronUp,
  LuCoins,
  LuHandCoins,
  LuInfo,
  LuLandmark,
  LuScale,
} from "react-icons/lu";
import type { TFunction } from "i18next";
import { CloseButton } from "@/components/ui/close-button";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";
import { Overline } from "@/components/package/Texts/Overline";
import { TitleLarge, TitleMedium } from "@/components/package/Texts/Title";
import { SelectActionCheckbox } from "@/app/[lng]/cities/[cityId]/MEED/[inventory]/results/components/SelectActionCheckbox";
import { FOCUS_RING } from "@/app/[lng]/cities/[cityId]/MEED/focusRing";
import { MeedScoreComposition } from "@/app/[lng]/cities/[cityId]/MEED/components/MeedScoreComposition";
import type { AdaptationAction } from "../../_lib/types";
import type { NotRankedReason } from "../../_lib/ranking";
import { componentScore } from "../../_lib/ranking";
import type { TrackData } from "../../_lib/useTrack";
import type { useLabels } from "../../_lib/useLabels";
import { GRADE_LABEL, legalGrade, LEVEL_LABEL } from "../../_lib/legal";
import { fundingResult, GAP_LABEL, GAP_MEANING } from "../../_lib/finance";
import { coBenefitCells } from "../../_lib/coBenefits";
import { RELATED_ROLES, relatedActions } from "../../_lib/relationships";
import {
  RISK_CELL_BY_KEY,
  SECTOR_LABEL,
  UNCOVERED_HAZARD_LABEL,
} from "../../_lib/riskCells";
import { trackHref } from "../../_lib/hrefs";
import { METHODOLOGY_DOC_URL } from "../../_lib/links";
import { listName, pick } from "../../_lib/localized";
import { planoClimaPlans, MATCH_TONE } from "./planoClima";
import { indexTone } from "../RiskCellGrid";
import { ActionDeeper, DEEPER_VIEWS, type DeeperView } from "./ActionDeeper";
import { Level } from "./Level";
import { SectorGlyph, SectorLabel } from "./SectorIcon";
import { TextLink } from "./TextLink";
import type { MeedTone } from "@/app/[lng]/cities/[cityId]/MEED/components/MeedStatusTag";
import {
  COST_TONE,
  GAP_TONE,
  legalTone,
  POLICY_TONE,
  policyGrade,
  type RankedRow,
} from "./rows";

function Section({
  title,
  trailing,
  children,
}: {
  title: string;
  trailing?: React.ReactNode;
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
      <HStack justifyContent="space-between" alignItems="center" gap="s">
        <Overline color="content.tertiary">{title}</Overline>
        {trailing}
      </HStack>
      {children}
    </VStack>
  );
}

/**
 * One Plano Clima plan that cites the action: name and match on the
 * surface (no page numbers, review round 3); the cited passage, in Portuguese as published, one click away,
 * with a link to the full policy evidence (review round 2, BR-N6).
 */
function PlanoClimaPlan({
  plan,
  onEvidence,
  t,
}: {
  plan: ReturnType<typeof planoClimaPlans>[number];
  /** Opens the policy evidence inside the drawer. */
  onEvidence: () => void;
  t: TFunction;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      data-testid="plano-clima-plan"
    >
      <HStack
        justifyContent="space-between"
        alignItems="flex-start"
        gap="m"
        flexWrap="wrap"
      >
        <BodyMedium
          color="content.primary"
          fontWeight="semibold"
          minW="200px"
          flex="1"
        >
          {plan.document}
        </BodyMedium>
        <Level tone={MATCH_TONE[plan.match]}>
          {t(`next-match-${plan.match}`)}
        </Level>
      </HStack>
      <Collapsible.Trigger asChild>
        <chakra.button
          type="button"
          mt="xs"
          color="content.link"
          fontFamily="heading"
          fontSize="label.md"
          fontWeight="semibold"
          _hover={{ textDecoration: "underline" }}
          _focusVisible={FOCUS_RING}
        >
          <HStack as="span" gap="xs">
            <span>
              {open ? t("next-plan-passage-hide") : t("next-plan-passage-show")}
            </span>
            <Icon as={open ? LuChevronUp : LuChevronDown} boxSize="14px" />
          </HStack>
        </chakra.button>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <VStack alignItems="stretch" gap="s" pt="s">
          {plan.passages.map((p, i) => (
            <Box
              key={i}
              as="blockquote"
              lang="pt-BR"
              pl="m"
              borderLeftWidth="2px"
              borderColor="border.neutral"
            >
              <BodySmall color="content.primary">“{p.pt}”</BodySmall>
              <BodySmall color="content.tertiary">
                {t("next-plan-passage-note")}
              </BodySmall>
            </Box>
          ))}
          <TextLink onClick={onEvidence}>{t("next-plan-policy-link")}</TextLink>
        </VStack>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** One fact of "At a glance": an icon, what it is, its level; the rest on hover. */
function Fact({
  icon,
  label,
  info,
  tone,
  children,
}: {
  icon: IconType;
  label: string;
  info: string;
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

const DEEPER_ICON: Record<DeeperView, IconType> = {
  legal: LuScale,
  finance: LuHandCoins,
  policy: LuLandmark,
};

/**
 * BR-N6 — the action drawer in reading order (review round 3): the short
 * name, with the official title under it; four facts at a glance, as icons
 * with the explanation on hover; co-benefits; related actions by name; one
 * sentence on Plano Clima; a framed "go deeper" box whose three details
 * open inside the drawer; and, collapsed, how the order is calculated.
 * Levels are dots and words, as everywhere else on the proposal screens.
 */
export function ActionDrawer({
  action,
  row,
  reason,
  data,
  lng,
  t,
  tResults,
  labels,
  onClose,
  onOpenAction,
  isSelected,
  onToggleSelect,
}: {
  action: AdaptationAction;
  row: RankedRow | null;
  reason: NotRankedReason | null;
  data: TrackData;
  lng: string;
  t: TFunction;
  tResults: TFunction;
  labels: ReturnType<typeof useLabels>;
  onClose: () => void;
  onOpenAction: (id: string) => void;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const { city, weights } = data;
  const [methodOpen, setMethodOpen] = useState(false);
  // The second level (legal, financing, policy) belongs to one action.
  const [deeperState, setDeeper] = useState<{
    id: string;
    view: DeeperView;
  } | null>(null);
  const deeper = deeperState?.id === action.id ? deeperState.view : null;
  const openDeeper = (view: DeeperView) => setDeeper({ id: action.id, view });
  const name = listName(action, lng);
  const officialName = pick(action.name, lng);
  const grade = legalGrade(action.legal.score);
  const funding = fundingResult(action, city);
  const policy = policyGrade(action.policy.score);
  const cells = coBenefitCells(action);
  const related = relatedActions(action);
  const plans = planoClimaPlans(action);
  const directLinks = action.links.filter((l) => l.directness === "direct");
  const hazardKey = row?.hazard ?? directLinks[0]?.cell ?? null;
  const hazardLabel = action.uncoveredHazard
    ? pick(UNCOVERED_HAZARD_LABEL[action.uncoveredHazard], lng)
    : hazardKey
      ? pick(RISK_CELL_BY_KEY[hazardKey].label, lng)
      : "—";
  const riskTone = hazardKey
    ? indexTone(city.risk[hazardKey]?.index ?? 0)
    : "neutral";
  const href = (segment: string) =>
    trackHref(lng, city.slug, "adaptation", segment);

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
          <Drawer.Content bg="base.light">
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
                <SectorLabel sector={action.sector}>
                  {pick(SECTOR_LABEL[action.sector], lng)}
                </SectorLabel>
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
              {officialName !== name && (
                <BodySmall
                  color="content.tertiary"
                  data-testid="official-title"
                >
                  {t("next-official-title", { name: officialName })}
                </BodySmall>
              )}
              <BodyMedium color="content.primary">
                {pick(action.description, lng)}
              </BodyMedium>
              {!row && reason && (
                <BodySmall color="content.secondary">
                  {t(`next-group-why-${reason}`, {
                    hazard: action.uncoveredHazard
                      ? pick(
                          UNCOVERED_HAZARD_LABEL[action.uncoveredHazard],
                          lng,
                        )
                      : "",
                  })}
                </BodySmall>
              )}
              <HStack gap="l" flexWrap="wrap">
                {hazardKey || action.uncoveredHazard ? (
                  // The colour belongs to the hazard, not to the action:
                  // "Acts on [icon] Food availability · ● High risk".
                  <HStack
                    gap="s"
                    alignItems="center"
                    flexWrap="wrap"
                    data-testid="drawer-acts-on"
                  >
                    <BodySmall color="content.secondary">
                      {t("next-acts-on-label")}
                    </BodySmall>
                    <HStack gap="xs" alignItems="center">
                      {hazardKey && !action.uncoveredHazard && (
                        <SectorGlyph
                          sector={RISK_CELL_BY_KEY[hazardKey].sector}
                        />
                      )}
                      <BodySmall color="content.primary" fontWeight="semibold">
                        {hazardLabel}
                      </BodySmall>
                    </HStack>
                    {hazardKey && (
                      // The separator travels with the level when it wraps.
                      <HStack gap="s" alignItems="center">
                        <BodySmall color="content.tertiary">·</BodySmall>
                        <Level tone={riskTone}>
                          {t(`next-risk-level-${riskTone}`)}
                        </Level>
                      </HStack>
                    )}
                  </HStack>
                ) : null}
                <BodySmall color="content.secondary">
                  {labels.timeline(action.timeline)}
                </BodySmall>
              </HStack>
            </Drawer.Header>

            {/* Keyed by action: opening a related action starts at the top. */}
            <Drawer.Body key={action.id} px="xl" py="0">
              {deeper ? (
                <VStack alignItems="stretch" gap="0" pt="l">
                  <chakra.button
                    type="button"
                    display="inline-flex"
                    alignItems="center"
                    gap="xs"
                    alignSelf="flex-start"
                    color="content.link"
                    fontFamily="heading"
                    fontSize="label.md"
                    fontWeight="semibold"
                    onClick={() => setDeeper(null)}
                    _hover={{ textDecoration: "underline" }}
                    _focusVisible={FOCUS_RING}
                    data-testid="deeper-back"
                  >
                    <Icon as={LuArrowLeft} boxSize="14px" />
                    {t("next-deeper-back")}
                  </chakra.button>
                  <TitleMedium as="h3" color="content.primary" pt="l">
                    {t(`next-further-${deeper}`)}
                  </TitleMedium>
                  <ActionDeeper
                    view={deeper}
                    action={action}
                    city={city}
                    pageHref={`${href(deeper)}#${action.id}`}
                    lng={lng}
                    t={t}
                  />
                </VStack>
              ) : (
                <VStack alignItems="stretch" gap="xl" pb="xl">
                  <VStack alignItems="stretch" gap="m" pt="xl">
                    <Overline color="content.tertiary">
                      {t("next-drawer-glance")}
                    </Overline>
                    <SimpleGrid columns={{ base: 1, sm: 2 }} gap="l">
                      <Fact
                        icon={LuCoins}
                        label={t("next-fact-cost")}
                        info={t("next-info-cost")}
                        tone={COST_TONE[action.costBand]}
                      >
                        {t(`next-cost-${action.costBand}`)}
                      </Fact>
                      <Fact
                        icon={LuScale}
                        label={t("next-fact-legal")}
                        info={`${t("next-info-legal")} ${t(
                          "next-fact-legal-line",
                          {
                            level: pick(
                              LEVEL_LABEL[action.legal.responsibleLevel],
                              lng,
                            ),
                            count: action.legal.norms.length,
                          },
                        )}.`}
                        tone={legalTone(grade)}
                      >
                        {pick(GRADE_LABEL[grade], lng)}
                      </Fact>
                      <Fact
                        icon={LuHandCoins}
                        label={t("next-fact-funding")}
                        info={`${t("next-info-funding")} ${pick(GAP_MEANING[funding.gap], lng)} ${
                          city.capag === "nd"
                            ? t("next-fact-capag-nd")
                            : t("next-fact-capag", { grade: city.capag })
                        }.`}
                        tone={GAP_TONE[funding.gap]}
                      >
                        {pick(GAP_LABEL[funding.gap], lng)}
                      </Fact>
                      <Fact
                        icon={LuLandmark}
                        label={t("next-fact-policy")}
                        info={t("next-info-policy")}
                        tone={POLICY_TONE[policy]}
                      >
                        {t(`next-policy-${policy}`)}
                      </Fact>
                    </SimpleGrid>
                  </VStack>

                  <Section title={t("next-drawer-cobenefits")}>
                    {cells.length === 0 ? (
                      <BodyMedium color="content.secondary">
                        {t("next-drawer-no-cobenefits")}
                      </BodyMedium>
                    ) : (
                      <SimpleGrid columns={{ base: 1, sm: 2 }} gap="m">
                        {cells.map((c) =>
                          c.kind === "in_impact" ? (
                            // A benefit already counted in the impact is still a
                            // benefit: same green as the others.
                            <Level key={c.key} tone="positive">
                              {labels.coBenefit(c.key)} ·{" "}
                              {t("matrix-scale-benefit")}
                            </Level>
                          ) : (
                            <Level
                              key={c.key}
                              tone={c.value < 0 ? "negative" : "positive"}
                            >
                              {labels.coBenefit(c.key)} ·{" "}
                              {t(
                                `matrix-scale-${c.value < 0 ? "adverse" : c.value > 1 ? "strong" : "benefit"}`,
                              )}
                            </Level>
                          ),
                        )}
                      </SimpleGrid>
                    )}
                  </Section>

                  {related.length > 0 && (
                    <Section title={t("next-drawer-plan-with")}>
                      <VStack alignItems="stretch" gap="s">
                        {RELATED_ROLES.flatMap((role) =>
                          related
                            .filter((r) => r.role === role)
                            .map(({ action: other }) => (
                              <HStack
                                key={`${role}-${other.id}`}
                                data-testid="related-action"
                                gap="s"
                                rowGap="xs"
                                flexWrap="wrap"
                                alignItems="baseline"
                              >
                                <BodySmall color="content.secondary">
                                  {t(`next-role-${role}`)}
                                </BodySmall>
                                <TextLink
                                  arrow={false}
                                  onClick={() => onOpenAction(other.id)}
                                >
                                  {listName(other, lng)}
                                </TextLink>
                              </HStack>
                            )),
                        )}
                      </VStack>
                    </Section>
                  )}

                  <Section title={t("next-drawer-plans")}>
                    {plans.length === 0 ? (
                      <BodyMedium color="content.secondary">
                        {t("next-drawer-no-plans")}
                      </BodyMedium>
                    ) : (
                      <VStack alignItems="stretch" gap="m">
                        <BodyMedium color="content.primary">
                          {t("next-drawer-plans-match")}
                        </BodyMedium>
                        {plans.map((plan) => (
                          <PlanoClimaPlan
                            key={plan.document}
                            plan={plan}
                            onEvidence={() => openDeeper("policy")}
                            t={t}
                          />
                        ))}
                      </VStack>
                    )}
                  </Section>

                  {row && (
                    <Collapsible.Root
                      open={methodOpen}
                      onOpenChange={(d) => setMethodOpen(d.open)}
                    >
                      <Section
                        title={t("next-drawer-method")}
                        trailing={
                          <TextLink
                            arrow={false}
                            onClick={() => setMethodOpen((v) => !v)}
                          >
                            {methodOpen
                              ? t("next-drawer-method-hide")
                              : t("next-drawer-method-show")}
                          </TextLink>
                        }
                      >
                        <Collapsible.Content>
                          <VStack alignItems="stretch" gap="xl">
                            <MeedScoreComposition
                              action={row.result}
                              weights={weights}
                              variant="detailed"
                              t={tResults}
                            />
                            <VStack alignItems="stretch" gap="m">
                              <Overline color="content.tertiary">
                                {t("next-drawer-hazards")}
                              </Overline>
                              {directLinks.map((link, i) => (
                                <BodySmall key={i} color="content.secondary">
                                  {pick(RISK_CELL_BY_KEY[link.cell].label, lng)}{" "}
                                  · {t(`component-${link.component}`)} ·{" "}
                                  {t("next-calc-effectiveness", {
                                    level: t(
                                      `effectiveness-${link.effectiveness}`,
                                    ),
                                  })}{" "}
                                  · {t(`confidence-${link.confidence}`)} ·{" "}
                                  {t("drawer-component-score", {
                                    score: componentScore(link, action).toFixed(
                                      2,
                                    ),
                                  })}
                                </BodySmall>
                              ))}
                              {row.scored.cells[0] && (
                                <BodySmall color="content.tertiary">
                                  {t("drawer-impact-formula", {
                                    cell: pick(
                                      RISK_CELL_BY_KEY[row.scored.cells[0].cell]
                                        .label,
                                      lng,
                                    ),
                                    raw: row.scored.cells[0].raw.toFixed(2),
                                    impact: row.scored.impact.toFixed(2),
                                  })}
                                </BodySmall>
                              )}
                            </VStack>
                            <VStack alignItems="stretch" gap="s">
                              {row.scored.fallbacks.map((key) => (
                                <HStack
                                  key={key}
                                  gap="s"
                                  alignItems="flex-start"
                                >
                                  <Icon
                                    as={LuInfo}
                                    boxSize="14px"
                                    color="content.link"
                                    mt="3px"
                                  />
                                  <BodySmall color="content.secondary">
                                    {t(`fallback-${key}`)}
                                  </BodySmall>
                                </HStack>
                              ))}
                              <BodySmall color="content.tertiary">
                                {t("drawer-source-line", {
                                  source: action.source.toUpperCase(),
                                  id: action.id,
                                })}
                              </BodySmall>
                              <TextLink href={METHODOLOGY_DOC_URL} external>
                                {t("next-methodology-link")}
                              </TextLink>
                            </VStack>
                          </VStack>
                        </Collapsible.Content>
                      </Section>
                    </Collapsible.Root>
                  )}

                  <VStack
                    alignItems="stretch"
                    gap="s"
                    p="l"
                    borderWidth="1px"
                    borderColor="border.neutral"
                    borderRadius="rounded"
                    bg="background.backgroundLight"
                    data-testid="go-deeper"
                  >
                    <TitleMedium as="h3" color="content.primary">
                      {t("next-drawer-further")}
                    </TitleMedium>
                    {DEEPER_VIEWS.map((view) => (
                      <chakra.button
                        key={view}
                        type="button"
                        display="flex"
                        alignItems="center"
                        gap="m"
                        w="full"
                        px="m"
                        py="s"
                        bg="base.light"
                        borderWidth="1px"
                        borderColor="border.neutral"
                        borderRadius="rounded"
                        textAlign="start"
                        onClick={() => openDeeper(view)}
                        _hover={{ borderColor: "content.link" }}
                        _focusVisible={FOCUS_RING}
                      >
                        <Icon
                          as={DEEPER_ICON[view]}
                          boxSize="20px"
                          color="content.link"
                        />
                        <BodyMedium color="content.primary" flex="1">
                          {t(`next-further-${view}`)}
                        </BodyMedium>
                        <Icon
                          as={LuChevronRight}
                          boxSize="16px"
                          color="content.tertiary"
                        />
                      </chakra.button>
                    ))}
                  </VStack>
                </VStack>
              )}
            </Drawer.Body>

            {row && (
              <Drawer.Footer
                px="xl"
                bg="base.light"
                borderTopWidth="1px"
                borderColor="border.overlay"
                justifyContent="flex-start"
              >
                <HStack gap="s" alignItems="center">
                  <SelectActionCheckbox
                    checked={isSelected}
                    onToggle={() => onToggleSelect(action.id)}
                    ariaLabel={tResults("select-action", { name })}
                  />
                  {/* The words toggle too, not only the box. */}
                  <chakra.button
                    type="button"
                    onClick={() => onToggleSelect(action.id)}
                    textAlign="start"
                    _focusVisible={FOCUS_RING}
                  >
                    <BodyMedium color="content.primary">
                      {tResults("detail-include-in-report")}
                    </BodyMedium>
                  </chakra.button>
                </HStack>
              </Drawer.Footer>
            )}
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}
