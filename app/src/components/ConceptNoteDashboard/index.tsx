"use client";

import { useEffect, useRef, useState } from "react";

import {
  Box,
  Flex,
  Grid,
  Heading,
  HStack,
  Icon,
  Skeleton,
  Text,
  VStack,
} from "@chakra-ui/react";
import { motion, useReducedMotion } from "framer-motion";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  LuArrowUpRight,
  LuBuilding2,
  LuCheck,
  LuDatabase,
  LuFileText,
  LuFolderOpen,
  LuLandmark,
  LuListChecks,
} from "react-icons/lu";

import { ReviewButton as Button } from "../ConceptNoteWorkspace/review-button";
import { toaster } from "@/components/ui/toaster";
import { useTranslation } from "@/i18n/client";
import { api } from "@/services/api";
import { isFetchBaseQueryError } from "@/util/helpers";
import type { ConceptNoteRun } from "@/util/types";

import { ExportDialog } from "../ConceptNoteWorkspace/export-dialog";
import { ContextTile } from "./context-tile";
import { getRunClimateActionPlanState } from "./climate-action-plan-status";
import {
  contextSourceHelpKey,
  contextSourceStatusKey,
  contextSourceTone,
  getCitySourceState,
  inventorySourceAction,
  isSourceLookupFailure,
  type ContextSourceState,
} from "./context-source-status";
import {
  ConceptNoteLifecycleDialog,
  type ConceptNoteLifecycleAction,
} from "./lifecycle-dialog";
import { NewConceptNoteDialog } from "./new-concept-note-dialog";
import { RunCard } from "./run-card";
import { RunCardSkeleton } from "./run-card-skeleton";
import {
  conceptNoteResumeHref,
  formatRelativeTime,
  getConceptNoteBundleProgress,
  getWorkflowStepTranslationKey,
  hasPrioritizedHiapActions,
  normalizePopulationData,
} from "./utils";

import { NEW_CONCEPT_NOTE_PARAM } from "@/util/clima-screens";

interface ConceptNoteDashboardProps {
  cityId: string;
  lng: string;
}

const runGridColumns = "minmax(0, 1fr)";

export function ConceptNoteDashboard({
  cityId,
  lng,
}: ConceptNoteDashboardProps) {
  const { t } = useTranslation(lng, "concept-notes");
  const router = useRouter();
  const reducedMotion = useReducedMotion() ?? false;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedNewNote = searchParams?.get(NEW_CONCEPT_NOTE_PARAM) === "1";
  const [createDialogOpen, setCreateDialogOpen] = useState(requestedNewNote);
  // Clima's "new concept note" link opens the dialog once, also when the list
  // is already open, then drops the flag so a reload or Back does not reopen it.
  const [openedFromLink, setOpenedFromLink] = useState(requestedNewNote);
  if (requestedNewNote !== openedFromLink) {
    setOpenedFromLink(requestedNewNote);
    if (requestedNewNote) setCreateDialogOpen(true);
  }
  useEffect(() => {
    if (!requestedNewNote) return;
    const params = new URLSearchParams(searchParams?.toString());
    params.delete(NEW_CONCEPT_NOTE_PARAM);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }, [pathname, requestedNewNote, router, searchParams]);
  const [retryRun, setRetryRun] = useState<ConceptNoteRun | null>(null);
  const [uploadingRunId, setUploadingRunId] = useState<string | null>(null);
  const [lifecycleDialog, setLifecycleDialog] = useState<{
    action: ConceptNoteLifecycleAction;
    run: ConceptNoteRun;
  } | null>(null);
  const [exportRun, setExportRun] = useState<ConceptNoteRun | null>(null);
  const [duplicatingRunId, setDuplicatingRunId] = useState<string | null>(null);
  const duplicateKeysRef = useRef(new Map<string, string>());
  const [duplicateConceptNote] = api.useDuplicateConceptNoteRunMutation();
  // Reading cached state lets polling stop as soon as every plan is settled.
  const { data: cachedRunList } =
    api.endpoints.getConceptNoteRuns.useQueryState(cityId);
  const pollPlans = (cachedRunList?.runs ?? []).some(
    (run) => getRunClimateActionPlanState(run) === "processing",
  );
  const {
    data: runList,
    isError: runsFailed,
    isLoading: runsLoading,
  } = api.useGetConceptNoteRunsQuery(cityId, {
    refetchOnMountOrArgChange: true,
    pollingInterval: pollPlans ? 5_000 : 0,
    skipPollingIfUnfocused: true,
  });
  const { data: city, isLoading: cityLoading } = api.useGetCityQuery(cityId);
  const {
    data: population,
    isLoading: populationLoading,
    isError: populationFailed,
  } = api.useGetMostRecentCityPopulationQuery({ cityId });
  const {
    data: inventory,
    isLoading: inventoryLoading,
    error: inventoryError,
  } = api.useGetInventoryByCityIdQuery(cityId);
  const inventoryFailed = isSourceLookupFailure(inventoryError);
  const {
    data: files,
    isLoading: filesLoading,
    isError: filesFailed,
  } = api.useGetUserFilesQuery(cityId);
  const {
    data: cityDashboard,
    isLoading: modulesLoading,
    isError: modulesFailed,
  } = api.useGetCityDashboardQuery({ cityId, lng });
  const {
    currentData: exportDraft,
    isError: exportDraftFailed,
    isLoading: exportDraftLoading,
    refetch: refetchExportDraft,
  } = api.useGetConceptNoteDraftQuery(exportRun?.run_id ?? "", {
    skip: !exportRun,
  });
  const {
    currentData: exportApplicationContext,
    isLoading: exportApplicationContextLoading,
  } = api.useGetConceptNoteApplicationContextQuery(exportRun?.run_id ?? "", {
    skip: !exportRun,
  });

  const runs = runList?.runs ?? [];
  const cityFiles = files ?? [];
  const cityName = city?.name || t("selected-city");
  const cityLocation = city?.country
    ? t("city-location", { city: cityName, country: city.country })
    : cityName;
  const populationData = normalizePopulationData(population);
  const populationLabel = populationData
    ? t("population", {
        population: new Intl.NumberFormat(lng).format(
          populationData.population,
        ),
        year: populationData.year,
      })
    : t("population-unavailable");
  const inventoryLabel = inventory?.year
    ? t("inventory-year", { year: inventory.year })
    : t("no-inventory");
  const fileName = cityFiles[0]?.fileName ?? t("no-city-files");
  const hiapAvailable = hasPrioritizedHiapActions(cityDashboard?.widgets.hiap);
  const populationState = getCitySourceState(
    Boolean(populationData),
    populationFailed,
  );
  // A city without an inventory answers 404; an inventory with no values is empty.
  const inventoryState = getCitySourceState(
    Boolean(inventory),
    inventoryFailed,
    inventory?.totalEmissions == null,
  );
  // Tiles link to GHGI to create or fill an inventory; choosing one is per note.
  const inventoryNext = inventoryLoading
    ? undefined
    : inventorySourceAction(inventoryState, {
        lng,
        cityId,
        inventoryId: inventory?.inventoryId ?? null,
      });
  const inventoryAction = inventoryNext?.href
    ? { label: t(inventoryNext.labelKey), href: inventoryNext.href }
    : undefined;
  const actionPlanState = getCitySourceState(hiapAvailable, modulesFailed);
  const filesState = getCitySourceState(cityFiles.length > 0, filesFailed);
  // Status badge, tone, and help text shared by every city source tile.
  const sourceTile = (state: ContextSourceState, loading: boolean) => ({
    help: loading ? undefined : t(contextSourceHelpKey(state, "city")),
    status: t(contextSourceStatusKey(state, loading)),
    statusTone: contextSourceTone(state),
  });
  const exportBundle = exportRun
    ? getConceptNoteBundleProgress(exportRun.progress_summary)
    : null;

  async function duplicateRun(run: ConceptNoteRun): Promise<void> {
    const idempotencyKey =
      duplicateKeysRef.current.get(run.run_id) ?? crypto.randomUUID();
    duplicateKeysRef.current.set(run.run_id, idempotencyKey);
    setDuplicatingRunId(run.run_id);
    try {
      await duplicateConceptNote({
        cityId,
        idempotencyKey,
        runId: run.run_id,
      }).unwrap();
      duplicateKeysRef.current.delete(run.run_id);
      toaster.create({
        title: t("duplicate-success"),
        description: t("duplicate-success-description"),
        type: "success",
        meta: { closable: true },
      });
    } catch (error) {
      toaster.create({
        title:
          isFetchBaseQueryError(error) && error.status === 409
            ? t("duplicate-conflict")
            : t("duplicate-error"),
        description: t("lifecycle-retry-description"),
        type: "error",
        meta: { closable: true },
      });
    } finally {
      setDuplicatingRunId(null);
    }
  }

  return (
    <Box minH="calc(100dvh - 80px)" bg="background.alternativeLight">
      <motion.main
        initial={reducedMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
      >
        <VStack
          align="stretch"
          gap={5}
          maxW="1480px"
          mx="auto"
          px={{ base: 4, md: 10 }}
          pt={7}
          pb={12}
        >
          <Flex
            align={{ base: "stretch", md: "center" }}
            direction={{ base: "column", md: "row" }}
            gap={4}
          >
            <Box>
              <Heading
                as="h1"
                fontFamily="heading"
                fontSize="title.lg"
                fontWeight="semibold"
                lineHeight="28"
                color="content.primary"
              >
                {t("title")}
              </Heading>
              <Text
                mt={0.5}
                fontFamily="body"
                fontSize="body.sm"
                lineHeight="16"
                color="content.tertiary"
              >
                {t("description")}
              </Text>
            </Box>
            <Flex flex={1} />
            <Button
              size="sm"
              variant="solid"
              onClick={() => setCreateDialogOpen(true)}
            >
              {t("new-concept-note")}
            </Button>
          </Flex>

          <VStack
            align="stretch"
            gap={4}
            border="1px solid"
            borderColor="border.neutral"
            borderRadius="rounded"
            bg="background.alternativeLight"
            px={5}
            py={4}
          >
            <Flex
              align={{ base: "start", md: "center" }}
              direction={{ base: "column", md: "row" }}
              gap={3}
            >
              <Flex align="center" gap={3} flex={1}>
                <Flex
                  boxSize="32px"
                  align="center"
                  justify="center"
                  borderRadius="rounded"
                  bg="content.alternative"
                  color="base.light"
                >
                  <Icon as={LuDatabase} boxSize={3.5} />
                </Flex>
                <Box>
                  <Text
                    fontFamily="heading"
                    fontSize="body.sm"
                    fontWeight="semibold"
                    color="content.primary"
                  >
                    {t("context-title", { city: cityName })}
                  </Text>
                  <Text
                    fontFamily="body"
                    fontSize="label.sm"
                    color="content.tertiary"
                  >
                    {t("context-description")}
                  </Text>
                </Box>
              </Flex>
              <Button asChild size="sm" variant="outline">
                <NextLink href={`/${lng}/cities/${cityId}/dashboard`}>
                  {t("open-city-dashboard")}
                </NextLink>
              </Button>
            </Flex>

            <Box as="details">
              <Text
                as="summary"
                cursor="pointer"
                fontSize="body.sm"
                color="content.link"
              >
                {t("workspace-city-context-details")}
              </Text>
              <Grid
                gap={4}
                gridTemplateColumns={{
                  base: "1fr",
                  sm: "repeat(2, minmax(0, 1fr))",
                  lg: "repeat(4, minmax(0, 1fr))",
                }}
              >
                <ContextTile
                  icon={LuBuilding2}
                  label={t("city-context")}
                  {...sourceTile(populationState, populationLoading)}
                  value={cityLoading ? <Skeleton h="20px" /> : cityLocation}
                  detail={
                    populationLoading ? <Skeleton h="16px" /> : populationLabel
                  }
                />
                <ContextTile
                  icon={LuLandmark}
                  label={t("ghg-inventory")}
                  action={inventoryAction}
                  {...sourceTile(inventoryState, inventoryLoading)}
                  value={
                    inventoryLoading ? <Skeleton h="20px" /> : inventoryLabel
                  }
                  detail={inventory ? t("inventory-detail") : ""}
                />
                <ContextTile
                  icon={LuListChecks}
                  label={t("hiap-context")}
                  {...sourceTile(actionPlanState, modulesLoading)}
                  value={
                    modulesLoading ? (
                      <Skeleton h="20px" />
                    ) : hiapAvailable ? (
                      t("context-ready")
                    ) : (
                      t("hiap-no-actions")
                    )
                  }
                  detail={
                    modulesLoading
                      ? ""
                      : t(
                          hiapAvailable
                            ? "hiap-detail"
                            : "hiap-impact-missing-summary",
                        )
                  }
                />
                <ContextTile
                  icon={LuFolderOpen}
                  label={t("city-files")}
                  {...sourceTile(filesState, filesLoading)}
                  value={filesLoading ? <Skeleton h="20px" /> : fileName}
                  detail={t("file-count", { count: cityFiles.length })}
                />
              </Grid>
            </Box>
          </VStack>

          {runsFailed ? null : runsLoading ? (
            <Grid
              gap={0}
              border="1px solid"
              borderColor="border.neutral"
              borderRadius="rounded"
              gridTemplateColumns={runGridColumns}
            >
              <RunCardSkeleton />
              <RunCardSkeleton />
              <RunCardSkeleton />
            </Grid>
          ) : runs.length ? (
            <Grid
              gap={0}
              border="1px solid"
              borderColor="border.neutral"
              borderRadius="rounded"
              gridTemplateColumns={runGridColumns}
            >
              {runs.map((run) => {
                const workflowLabel = t(
                  getWorkflowStepTranslationKey(run.workflow_step),
                );
                const updatedLabel =
                  formatRelativeTime(run.updated_at, lng) ||
                  t("updated-recently");
                const runFundingLabel = run.funder_id
                  ? t("funding-linked-short")
                  : t("funding-not-selected-short");

                return (
                  <RunCard
                    key={run.run_id}
                    run={run}
                    t={t}
                    reducedMotion={reducedMotion}
                    scopeLabel={t("run-scope", {
                      city: cityName,
                      funding: runFundingLabel,
                    })}
                    activityLabel={t("run-updated", {
                      workflow: workflowLabel,
                      time: updatedLabel,
                    })}
                    resumeHref={conceptNoteResumeHref(lng, cityId, run.run_id)}
                    duplicateLoading={duplicatingRunId === run.run_id}
                    lifecycleDisabled={Boolean(duplicatingRunId)}
                    uploading={uploadingRunId === run.run_id}
                    onRetryUpload={() => setRetryRun(run)}
                    onRename={() =>
                      setLifecycleDialog({ action: "rename", run })
                    }
                    onDuplicate={() => void duplicateRun(run)}
                    onExport={() => setExportRun(run)}
                    onDelete={() =>
                      setLifecycleDialog({ action: "delete", run })
                    }
                  />
                );
              })}
            </Grid>
          ) : (
            <Flex
              align={{ base: "start", sm: "center" }}
              direction={{ base: "column", sm: "row" }}
              gap={4}
              minH="170px"
              border="1px dashed"
              borderColor="border.neutral"
              borderRadius="rounded"
              bg="base.light"
              p={6}
            >
              <Flex
                boxSize="44px"
                align="center"
                justify="center"
                borderRadius="rounded"
                bg="background.neutral"
                color="content.link"
              >
                <Icon as={LuFileText} boxSize={5} />
              </Flex>
              <Box flex={1}>
                <Heading
                  as="h2"
                  fontFamily="heading"
                  fontSize="title.sm"
                  color="content.primary"
                >
                  {t("empty-title")}
                </Heading>
                <Text mt={1} fontSize="body.sm" color="content.tertiary">
                  {t("empty-description")}
                </Text>
              </Box>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCreateDialogOpen(true)}
              >
                {t("create-first-note")}
                <Icon as={LuArrowUpRight} />
              </Button>
            </Flex>
          )}

          {!runsLoading && !runsFailed && runs.length > 0 && (
            <HStack gap={2} color="content.tertiary">
              <Icon as={LuCheck} boxSize={3.5} />
              <Text fontSize="label.sm">{t("ordered-by-recent-activity")}</Text>
            </HStack>
          )}
        </VStack>
      </motion.main>
      <NewConceptNoteDialog
        cityId={cityId}
        cityName={cityName}
        lng={lng}
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onUploadingRunChange={setUploadingRunId}
        projectId={city?.projectId ?? null}
        projectName={city?.project?.name ?? null}
      />
      {retryRun && (
        <NewConceptNoteDialog
          key={retryRun.run_id}
          retryRun={retryRun}
          cityId={cityId}
          cityName={cityName}
          lng={lng}
          open
          onOpenChange={(open) => {
            if (!open) setRetryRun(null);
          }}
          onUploadingRunChange={setUploadingRunId}
        />
      )}
      {lifecycleDialog && (
        <ConceptNoteLifecycleDialog
          key={`${lifecycleDialog.action}-${lifecycleDialog.run.run_id}`}
          action={lifecycleDialog.action}
          cityId={cityId}
          lng={lng}
          run={lifecycleDialog.run}
          onClose={() => setLifecycleDialog(null)}
        />
      )}
      {exportRun && !exportApplicationContextLoading && !exportDraftLoading && (
        <ExportDialog
          draft={exportDraft ?? null}
          draftError={exportDraftFailed && exportDraft === undefined}
          hasApplicationTemplate={Boolean(exportApplicationContext?.template)}
          hasUploadedEvidence={
            exportBundle?.availableContext.uploadedDocuments ?? false
          }
          lng={lng}
          noteName={exportRun.name}
          open
          runId={exportRun.run_id}
          onAddInformation={(chapterId, findingKey) => {
            const runId = exportRun.run_id;
            setExportRun(null);
            router.push(
              conceptNoteResumeHref(lng, cityId, runId, {
                chapterId,
                findingKey,
              }),
            );
          }}
          onReviewSetup={() => {
            const runId = exportRun.run_id;
            setExportRun(null);
            router.push(conceptNoteResumeHref(lng, cityId, runId));
          }}
          onOpenChange={(open) => !open && setExportRun(null)}
          onRetryDraft={() => refetchExportDraft()}
          onReviewComplete={() => refetchExportDraft()}
        />
      )}
    </Box>
  );
}
