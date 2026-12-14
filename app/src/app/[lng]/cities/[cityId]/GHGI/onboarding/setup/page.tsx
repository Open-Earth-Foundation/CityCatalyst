"use client";

import { useTranslation } from "@/i18n/client";
import type { GHGIFormInputs, GHGIOnboardingData } from "@/util/GHGI/types";
import {
  api,
  useAddCityPopulationMutation,
  useAddInventoryMutation,
  useConnectAllInventoryDataSourcesMutation,
  useSetUserInfoMutation,
} from "@/services/api";

import { OCCityAttributes } from "@/util/types";
import { MdArrowBack, MdArrowForward } from "react-icons/md";
import { Box, Icon, Text, useSteps } from "@chakra-ui/react";

import { useRouter, useSearchParams } from "next/navigation";
import React, { use, useEffect, useMemo, useRef, useState } from "react";
import type { SubmitHandler } from "react-hook-form";
import { useForm } from "react-hook-form";
import SetInventoryDetailsStep from "@/components/steps/GHGI/set-inventory-details-step";
import SetPopulationDataStep from "@/components/steps/GHGI/set-population-data-step";
import ProgressSteps from "@/components/steps/progress-steps";
import { Button } from "@/components/ui/button";
import { UseErrorToast } from "@/hooks/Toasts";
import ProgressLoader from "@/components/ProgressLoader";
import { hasFeatureFlag, FeatureFlags, logger } from "@/modules/shared";
import ProjectLimitModal from "@/components/project-limit";
import { useGetCityQuery } from "@/services/api";
import { isFetchBaseQueryError } from "@/util/helpers";
import ThirdPartyInventoryDataStep, {
  THIRD_PARTY_DATA_FILL_YES,
} from "@/components/steps/GHGI/set-third-party-step";
import GhgiImportWizard from "@/components/steps/GHGI/import/ghgi-import-wizard";

type Inputs = GHGIFormInputs;
type OnboardingData = GHGIOnboardingData;

/** Coerce form/OpenClimate values to a finite number, or null if unusable. */
function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export default function OnboardingSetup(props: {
  params: Promise<{ lng: string; cityId: string }>;
}) {
  const { lng, cityId } = use(props.params);
  const { t } = useTranslation(lng, "onboarding");
  const { t: tDrawer } = useTranslation(lng, "data");
  const router = useRouter();

  const {
    handleSubmit,
    register,
    getValues,
    setValue,
    watch,
    control,
    formState: { errors },
  } = useForm<Inputs>({
    defaultValues: {
      inventoryGoal: "gpc_basic",
      globalWarmingPotential: "ar6",
    },
  });

  const params = useSearchParams();

  const projectId = params.get("project");
  const isUploadMode = params.get("mode") === "upload";

  const EnterpriseMode = hasFeatureFlag(FeatureFlags.ENTERPRISE_MODE);

  const { data: projectsList, isLoading: isProjectsLoading } =
    api.useGetUserProjectsQuery(
      {},
      {
        skip: !EnterpriseMode,
      },
    );

  // Fetch city data using the cityId from URL
  const { data: cityData, isLoading: isCityLoading } = api.useGetCityQuery(
    cityId,
    {
      skip: !cityId,
    },
  );

  useEffect(() => {
    if (projectsList && projectsList.length > 0) {
      setSelectedProject([projectsList[0].projectId]);
    }
  }, [projectsList]);

  // Populate data state with city information when city data is loaded
  useEffect(() => {
    if (cityData) {
      setData((prevData) => ({
        ...prevData,
        name: cityData.name || "",
        locode: cityData.locode || "",
      }));
    }
  }, [cityData]);

  // Create: details → population → third-party (3).
  // Upload: details → population → upload → mapping → review (5, no third-party).
  const steps = useMemo(
    () =>
      isUploadMode
        ? [
            { title: t("set-inventory-details-step") },
            { title: t("set-population-step") },
            { title: t("upload-file-step") },
            { title: t("inventory-mapping-step") },
            { title: t("review-confirm-step") },
          ]
        : [
            { title: t("set-inventory-details-step") },
            { title: t("set-population-step") },
            { title: t("set-third-party-data-step") },
          ],
    [isUploadMode, t],
  );

  const {
    value: activeStep,
    goToNextStep,
    goToPrevStep,
    setStep,
  } = useSteps({
    defaultStep: 0,
    count: steps.length,
  });

  // Inventory created mid-flow in upload mode; import steps reuse this id.
  const [createdInventoryId, setCreatedInventoryId] = useState<string | null>(
    null,
  );

  // Keep the viewport at the top when the stepper advances (CC-617).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [activeStep]);

  const [addCityPopulation] = useAddCityPopulationMutation();
  const [addInventory] = useAddInventoryMutation();
  const [connectAllInventoryDataSources] =
    useConnectAllInventoryDataSourcesMutation();
  const [setUserInfo] = useSetUserInfoMutation();

  const [data, setData] = useState<OnboardingData>({
    name: "",
    locode: "",
    year: -1,
    inventoryGoal: "",
    globalWarmingPotential: "",
  });
  const [ocCityData, setOcCityData] = useState<OCCityAttributes>();
  const [isConfirming, setConfirming] = useState(false);
  const [isProjectLimitModalOpen, setIsProjectLimitModalOpen] = useState(false);

  const { data: CCCityData } = useGetCityQuery(cityId, {
    skip: !cityId,
  });
  const { data: userInfo } = api.useGetUserInfoQuery();

  // Fetch existing inventories for this city to check for duplicate years
  const { data: existingInventories } = api.useGetInventoriesQuery(
    { cityId },
    { skip: !cityId },
  );

  useEffect(() => {
    if (CCCityData) {
      setOcCityData({
        actor_id: CCCityData.locode?.split("-").join(" ") as string,
        name: CCCityData.name as string,
        is_part_of: CCCityData.regionLocode as string,
        root_path_geo: [],
        area: 0,
      });
    }
  }, [CCCityData, setValue, setOcCityData]);

  // Inventory details step state
  const [selectedYearArray, setSelectedYearArray] = useState<string[]>([]);
  const [selectedInventoryGoalValue, setSelectedInventoryGoalValue] =
    useState("");
  const [
    selectedGlobalWarmingPotentialValue,
    setSelectedGlobalWarmingPotentialValue,
  ] = useState("");

  // An existing inventory for this year is reused. Without upload, a year that
  // already has data is blocked; in upload mode the import replaces that data
  // after the user confirms it in the wizard.
  const selectedYear =
    selectedYearArray.length > 0 ? parseInt(selectedYearArray[0], 10) : null;
  const existingInventoryForYear = useMemo(() => {
    if (!selectedYear || !existingInventories) return undefined;
    return existingInventories.find((inv) => inv.year === selectedYear);
  }, [selectedYear, existingInventories]);
  // `data` keeps the previous year's progress when this query is skipped or
  // its inventory changes; `currentData` belongs to the selected year only.
  const {
    currentData: existingInventoryProgress,
    isFetching: existingProgressLoading,
  } = api.useGetInventoryProgressQuery(
    existingInventoryForYear?.inventoryId ?? "",
    { skip: !existingInventoryForYear?.inventoryId },
  );
  const existingInventoryHasData = useMemo(() => {
    if (!existingInventoryProgress?.totalProgress) return false;
    const { thirdParty, uploaded, reasonNE, reasonNO } =
      existingInventoryProgress.totalProgress;
    return thirdParty + uploaded + reasonNE + reasonNO > 0;
  }, [existingInventoryProgress]);
  const isYearBlocked = !isUploadMode && existingInventoryHasData;
  const [thirdPartyDataChoice, setThirdPartyDataChoice] = useState<
    string | null
  >(null);

  const makeErrorToast = (title: string, description?: string) => {
    const { showErrorToast } = UseErrorToast({ description, title });
    showErrorToast();
  };

  // Population data

  const cityPopulation = watch("cityPopulation");
  const regionPopulation = watch("regionPopulation");
  const countryPopulation = watch("countryPopulation");
  const cityPopulationYear = watch("cityPopulationYear");
  const regionPopulationYear = watch("regionPopulationYear");
  const countryPopulationYear = watch("countryPopulationYear");

  // Autofill can lag behind the Continue click (CC-1154). Gate until all six
  // population fields are finite numbers.
  const populationReady = useMemo(() => {
    return (
      toFiniteNumber(cityPopulation) !== null &&
      toFiniteNumber(regionPopulation) !== null &&
      toFiniteNumber(countryPopulation) !== null &&
      toFiniteNumber(cityPopulationYear) !== null &&
      toFiniteNumber(regionPopulationYear) !== null &&
      toFiniteNumber(countryPopulationYear) !== null
    );
  }, [
    cityPopulation,
    regionPopulation,
    countryPopulation,
    cityPopulationYear,
    regionPopulationYear,
    countryPopulationYear,
  ]);

  // Inventory data
  const inventoryGoal = watch("inventoryGoal");
  const globalWarmingPotential = watch("globalWarmingPotential");

  const currentYear = new Date().getFullYear();
  const numberOfYearsDisplayed = 20;
  const years = Array.from(
    { length: numberOfYearsDisplayed },
    (_x, i) => currentYear - i,
  );

  // Sync lock: button loading state can lag one frame behind a double-click.
  const confirmInFlight = useRef(false);

  const populationErrorDescription = (err: unknown): string => {
    if (!isFetchBaseQueryError(err)) {
      return t("population-data-incomplete");
    }
    const errorData = err.data as {
      error?: { message?: string; issues?: { path?: (string | number)[] }[] };
    };
    const issues = errorData?.error?.issues;
    if (issues && issues.length > 0) {
      const fields = issues
        .map((issue) => issue.path?.join(".") ?? "")
        .filter(Boolean)
        .join(", ");
      return fields
        ? `${errorData?.error?.message ?? t("population-data-incomplete")} (${fields})`
        : (errorData?.error?.message ?? t("population-data-incomplete"));
    }
    const message = errorData?.error?.message;
    if (message && t(message) !== message) return t(message);
    return message ?? t("population-data-incomplete");
  };

  const onConfirm: SubmitHandler<Inputs> = async () => {
    if (confirmInFlight.current) return;
    confirmInFlight.current = true;
    setConfirming(true);

    const populationData = {
      cityId,
      cityPopulation: toFiniteNumber(cityPopulation),
      cityPopulationYear: toFiniteNumber(cityPopulationYear),
      regionPopulation: toFiniteNumber(regionPopulation),
      regionPopulationYear: toFiniteNumber(regionPopulationYear),
      countryPopulation: toFiniteNumber(countryPopulation),
      countryPopulationYear: toFiniteNumber(countryPopulationYear),
    };

    if (
      populationData.cityPopulation === null ||
      populationData.cityPopulationYear === null ||
      populationData.regionPopulation === null ||
      populationData.regionPopulationYear === null ||
      populationData.countryPopulation === null ||
      populationData.countryPopulationYear === null
    ) {
      makeErrorToast(
        t("failed-to-save-population"),
        t("population-data-incomplete"),
      );
      confirmInFlight.current = false;
      setConfirming(false);
      return;
    }

    try {
      logger.info({ populationData }, "Onboarding - Sending population data");
      await addCityPopulation({
        cityId: populationData.cityId,
        cityPopulation: populationData.cityPopulation,
        cityPopulationYear: populationData.cityPopulationYear,
        regionPopulation: populationData.regionPopulation,
        regionPopulationYear: populationData.regionPopulationYear,
        countryPopulation: populationData.countryPopulation,
        countryPopulationYear: populationData.countryPopulationYear,
      }).unwrap();
    } catch (err: unknown) {
      logger.error({ err }, "Onboarding - Failed to save population");
      makeErrorToast(
        t("failed-to-save-population"),
        populationErrorDescription(err),
      );
      confirmInFlight.current = false;
      setConfirming(false);
      return;
    }

    try {
      const inventory = await addInventory({
        cityId,
        year: typeof data.year === "string" ? parseInt(data.year) : data.year,
        inventoryName: `${data.name} - ${data.year}`,
        totalCountryEmissions: getValues("totalCountryEmissions"),
        inventoryType: data.inventoryGoal || inventoryGoal,
        globalWarmingPotentialType:
          data.globalWarmingPotential || globalWarmingPotential,
      }).unwrap();
      await setUserInfo({
        defaultInventoryId: inventory.inventoryId,
        defaultCityId: cityId,
      }).unwrap();

      if (thirdPartyDataChoice === THIRD_PARTY_DATA_FILL_YES) {
        const { errors } = await connectAllInventoryDataSources({
          inventoryId: inventory.inventoryId,
        }).unwrap();
        if (errors.length > 0) {
          logger.warn(
            { errors, inventoryId: inventory.inventoryId },
            "Some third-party sources failed to connect during onboarding",
          );
        }
      }

      setConfirming(false);
      confirmInFlight.current = false;

      if (isUploadMode) {
        // Stay on setup: jump to import steps with a continuous 5-step ProgressSteps.
        setCreatedInventoryId(inventory.inventoryId);
        setStep(2);
      } else {
        router.push(`/${lng}/cities/${cityId}/GHGI/${inventory.inventoryId}`);
      }
    } catch (err: unknown) {
      logger.error({ err: err }, "Failed to create new inventory!");
      const errorData = isFetchBaseQueryError(err)
        ? (err.data as { error?: { message?: string } })
        : undefined;
      makeErrorToast("failed-to-create-inventory", errorData?.error?.message);
      confirmInFlight.current = false;
      setConfirming(false);
    }
  };

  const onSubmit: SubmitHandler<Inputs> = async (formData) => {
    if (isYearBlocked) return;
    setData({
      ...data,
      ...formData,
      locode: cityData?.locode || "",
      name: cityData?.name || "",
    });
    goToNextStep();
  };

  // Reset third-party choice each time the user enters that step
  useEffect(() => {
    if (!isUploadMode && activeStep === 2) {
      setThirdPartyDataChoice(null);
    }
  }, [activeStep, isUploadMode]);

  // Tracked but never read/sent to addInventory yet — looks like unfinished
  // wiring rather than dead code, left as-is pending a follow-up ticket.
  const [_selectedProject, setSelectedProject] = useState<string[]>([]);
  useEffect(() => {
    if (projectId) {
      setSelectedProject([projectId!]);
    }
  }, [projectId]);

  if (isProjectsLoading || isCityLoading) {
    return <ProgressLoader />;
  }

  // Upload mode after inventory create: same wizard, continuous 5-step ProgressSteps.
  if (isUploadMode && createdInventoryId && activeStep >= 2) {
    return (
      <GhgiImportWizard
        lng={lng}
        cityId={cityId}
        inventoryId={createdInventoryId}
        progressSteps={steps}
        progressStepOffset={2}
        onExitFirstStep={() => setStep(1)}
        onComplete={(id) => {
          router.push(`/${lng}/cities/${cityId}/GHGI/${id}`);
        }}
      />
    );
  }

  return (
    <>
      <Box pt={16} pb={16} maxW="full" mx="auto" w="1090px">
        <Button
          variant="ghost"
          onClick={() => {
            if (activeStep === 0) {
              router.back();
            } else {
              goToPrevStep();
            }
          }}
          pl={0}
          color="content.link"
        >
          <Icon as={MdArrowBack} boxSize={6} />
          {t("go-back")}
        </Button>
        <Box
          display="flex"
          flexDirection={{ base: "column", md: "row" }}
          columnGap={{ md: "48px" }}
          rowGap={{ base: "48px", md: "0px" }}
          alignItems="flex-start"
          mt={{ base: 8, md: 16 }}
          mb={48}
          w={"1090px"}
          mx="auto"
        >
          {activeStep === 0 && (
            <SetInventoryDetailsStep
              t={t}
              register={register}
              errors={errors}
              control={control}
              setValue={setValue}
              years={years}
              selectedYearArray={selectedYearArray}
              setSelectedYearArray={setSelectedYearArray}
              selectedInventoryGoalValue={selectedInventoryGoalValue}
              selectedGlobalWarmingPotentialValue={
                selectedGlobalWarmingPotentialValue
              }
              setSelectedInventoryGoalValue={setSelectedInventoryGoalValue}
              setSelectedGlobalWarmingPotentialValue={
                setSelectedGlobalWarmingPotentialValue
              }
              yearAlreadyExists={existingInventoryHasData}
              replaceOnImport={isUploadMode}
              selectedYear={selectedYear}
            />
          )}
          {activeStep === 1 && (
            <SetPopulationDataStep
              t={t}
              control={control}
              errors={errors}
              years={years}
              numberOfYearsDisplayed={numberOfYearsDisplayed}
              setData={setData}
              setValue={setValue}
              watch={watch}
              ocCityData={ocCityData}
              numberFormat={userInfo?.numberFormat}
            />
          )}
          {!isUploadMode && activeStep === 2 && (
            <ThirdPartyInventoryDataStep
              t={t}
              tDrawer={tDrawer}
              cityId={cityId}
              year={
                typeof data.year === "string"
                  ? parseInt(data.year, 10)
                  : data.year
              }
              inventoryType={inventoryGoal}
              value={thirdPartyDataChoice}
              onValueChange={setThirdPartyDataChoice}
            />
          )}
        </Box>
        <Box
          bg="white"
          w="full"
          position="fixed"
          bottom={0}
          left={0}
          pb={8}
          px={1}
          transition="all"
          data-onboarding-bottom-bar
        >
          <Box w="full" display="flex" flexDir="column" gap="32px">
            <Box w="full">
              <Box w="full">
                <ProgressSteps steps={steps} currentStep={activeStep} />
              </Box>
            </Box>
            <Box w="full" display="flex" justifyContent="end" px="135px">
              {activeStep == 0 && (
                <Button
                  w="auto"
                  gap="8px"
                  py="16px"
                  px="24px"
                  onClick={handleSubmit(onSubmit)}
                  h="64px"
                  type="submit"
                  disabled={
                    isYearBlocked ||
                    (!!existingInventoryForYear && existingProgressLoading)
                  }
                >
                  <Text
                    fontFamily="button.md"
                    fontWeight="600"
                    letterSpacing="wider"
                  >
                    {t("continue")}
                  </Text>
                  <MdArrowForward height="24px" width="24px" />
                </Button>
              )}
              {activeStep == 1 && (
                <Button
                  w="auto"
                  gap="8px"
                  py="16px"
                  onClick={
                    isUploadMode
                      ? handleSubmit(onConfirm)
                      : handleSubmit(onSubmit)
                  }
                  px="24px"
                  h="64px"
                  loading={isUploadMode && isConfirming}
                  disabled={isUploadMode && (!populationReady || isConfirming)}
                >
                  <Text
                    fontFamily="button.md"
                    fontWeight="600"
                    letterSpacing="wider"
                  >
                    {t("continue")}
                  </Text>
                  <MdArrowForward height="24px" width="24px" />
                </Button>
              )}
              {!isUploadMode && activeStep == 2 && (
                <Button
                  w="auto"
                  gap="8px"
                  py="16px"
                  onClick={handleSubmit(onConfirm)}
                  px="24px"
                  h="64px"
                  disabled={
                    !thirdPartyDataChoice || !populationReady || isConfirming
                  }
                  loading={isConfirming}
                >
                  <Text
                    fontFamily="button.md"
                    fontWeight="600"
                    letterSpacing="wider"
                  >
                    {t("create-inventory")}
                  </Text>
                  <MdArrowForward height="24px" width="24px" />
                </Button>
              )}
            </Box>
          </Box>
        </Box>
      </Box>
      <ProjectLimitModal
        isOpen={isProjectLimitModalOpen}
        onClose={() => setIsProjectLimitModalOpen(false)}
        lng={lng}
        onOpenChange={setIsProjectLimitModalOpen}
      />
    </>
  );
}
