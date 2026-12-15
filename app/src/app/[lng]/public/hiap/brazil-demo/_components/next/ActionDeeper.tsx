"use client";
import React from "react";
import { Box, HStack, Link, VStack } from "@chakra-ui/react";
import type { TFunction } from "i18next";
import { BodyMedium, BodySmall } from "@/components/package/Texts/Body";
import { Overline } from "@/components/package/Texts/Overline";
import { TitleMedium } from "@/components/package/Texts/Title";
import { FOCUS_RING } from "@/app/[lng]/cities/[cityId]/MEED/focusRing";
import type { AdaptationAction, CityFixture } from "../../_lib/types";
import {
  AUTHORITY_LABEL,
  COMPETENCE_LABEL,
  GRADE_LABEL,
  legalGrade,
  LEVEL_LABEL,
} from "../../_lib/legal";
import {
  formatBrl,
  fundingResult,
  GAP_LABEL,
  GAP_MEANING,
  PATHWAY_BY_KEY,
} from "../../_lib/finance";
import { pick } from "../../_lib/localized";
import { MATCH_TONE } from "./planoClima";
import { Level } from "./Level";
import { TextLink } from "./TextLink";
import { GAP_TONE, legalTone, POLICY_TONE, policyGrade } from "./rows";

export type DeeperView = "legal" | "finance" | "policy";
export const DEEPER_VIEWS: DeeperView[] = ["legal", "finance", "policy"];

function Block({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <VStack alignItems="stretch" gap="s">
      <Overline color="content.tertiary">{title}</Overline>
      {children}
    </VStack>
  );
}

/**
 * The second level of the action drawer (review round 3): the legal detail,
 * the financing options or the policy evidence of one action, read in place
 * instead of on another page. The full lists stay on their pages, one link
 * away.
 */
export function ActionDeeper({
  view,
  action,
  city,
  pageHref,
  lng,
  t,
}: {
  view: DeeperView;
  action: AdaptationAction;
  city: CityFixture;
  /** The page with every action's detail for this view. */
  pageHref: string;
  lng: string;
  t: TFunction;
}) {
  const grade = legalGrade(action.legal.score);
  const funding = fundingResult(action, city);
  const policy = policyGrade(action.policy.score);

  return (
    <VStack
      alignItems="stretch"
      gap="xl"
      py="xl"
      data-testid={`deeper-${view}`}
    >
      {view === "legal" && (
        <>
          <VStack alignItems="flex-start" gap="xs">
            <Level tone={legalTone(grade)} size="lg">
              {pick(GRADE_LABEL[grade], lng)}
            </Level>
            <BodySmall color="content.secondary">
              {t("next-fact-legal-line", {
                level: pick(LEVEL_LABEL[action.legal.responsibleLevel], lng),
                count: action.legal.norms.length,
              })}
            </BodySmall>
          </VStack>
          <Block title={t("next-deeper-norms")}>
            {action.legal.norms.map((n) => (
              <VStack
                key={n.code}
                alignItems="stretch"
                gap="xs"
                py="s"
                borderTopWidth="1px"
                borderColor="border.overlay"
              >
                {n.url ? (
                  <Link
                    href={n.url}
                    target="_blank"
                    rel="noreferrer"
                    color="content.link"
                    fontWeight="semibold"
                    _focusVisible={FOCUS_RING}
                  >
                    {n.name}
                  </Link>
                ) : (
                  <BodyMedium color="content.primary" fontWeight="semibold">
                    {n.name}
                  </BodyMedium>
                )}
                <BodySmall color="content.secondary">
                  {pick(AUTHORITY_LABEL[n.authority], lng)} ·{" "}
                  {pick(COMPETENCE_LABEL[n.competence], lng)}
                </BodySmall>
              </VStack>
            ))}
          </Block>
        </>
      )}

      {view === "finance" && (
        <>
          <VStack alignItems="flex-start" gap="xs">
            <Level tone={GAP_TONE[funding.gap]} size="lg">
              {pick(GAP_LABEL[funding.gap], lng)}
            </Level>
            <BodyMedium color="content.secondary">
              {pick(GAP_MEANING[funding.gap], lng)}
            </BodyMedium>
          </VStack>
          <Block title={t("next-finance-pathways")}>
            {action.pathways.map((k) => (
              <BodyMedium key={k} color="content.primary">
                {pick(PATHWAY_BY_KEY[k].label, lng)}
              </BodyMedium>
            ))}
          </Block>
          <Block title={t("finance-projects-title")}>
            {action.comparableProjects.length === 0 ? (
              <BodySmall color="content.secondary">
                {t("next-finance-no-projects")}
              </BodySmall>
            ) : (
              action.comparableProjects.map((p, i) => (
                <VStack key={`${p.name}-${i}`} alignItems="stretch" gap="xs">
                  <BodyMedium color="content.primary" fontWeight="semibold">
                    {p.name}
                  </BodyMedium>
                  <BodySmall color="content.secondary">
                    {p.city} · {pick(p.instrument, lng)} ·{" "}
                    {formatBrl(p.amountBrl, lng)}
                  </BodySmall>
                </VStack>
              ))
            )}
          </Block>
        </>
      )}

      {view === "policy" && (
        <>
          <Level tone={POLICY_TONE[policy]} size="lg">
            {t(`next-policy-${policy}`)}
          </Level>
          <Block title={t("next-policy-evidence")}>
            {action.policy.evidence.length === 0 ? (
              <BodySmall color="content.secondary">
                {t("next-deeper-no-evidence")}
              </BodySmall>
            ) : (
              action.policy.evidence.map((e, i) => (
                <VStack
                  key={i}
                  alignItems="stretch"
                  gap="xs"
                  py="s"
                  borderTopWidth="1px"
                  borderColor="border.overlay"
                >
                  <HStack
                    justifyContent="space-between"
                    gap="m"
                    flexWrap="wrap"
                  >
                    <TitleMedium as="span" color="content.primary">
                      {e.document}
                    </TitleMedium>
                    <Level tone={MATCH_TONE[e.match]}>
                      {t(`next-match-${e.match}`)}
                    </Level>
                  </HStack>
                  <Box
                    as="blockquote"
                    lang="pt-BR"
                    pl="m"
                    borderLeftWidth="2px"
                    borderColor="border.neutral"
                  >
                    <BodySmall color="content.primary">“{e.pt}”</BodySmall>
                  </Box>
                </VStack>
              ))
            )}
          </Block>
        </>
      )}

      <TextLink href={pageHref}>{t(`next-deeper-all-${view}`)}</TextLink>
    </VStack>
  );
}
