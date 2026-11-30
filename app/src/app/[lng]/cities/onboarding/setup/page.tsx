"use client";

import { useTranslation } from "@/i18n/client";
import { api, useAddCityMutation } from "@/services/api";

import { OCCityAttributes } from "@/util/types";
import { GHGIFormInputs } from "@/util/GHGI/types";
import { MdArrowBack, MdArrowForward } from "react-icons/md";
import { Box, Icon, Text, useSteps } from "@chakra-ui/react";

import { useRouter, useSearchParams } from "next/navigation";
import { use, useRef, useState } from "react";
import type { SubmitHandler } from "react-hook-form";
import { useForm, useWatch } from "react-hook-form";
import SelectCityStep from "@/components/steps/select-city-steps";
import InviteCollaboratorsStep, {
  type InviteCollaboratorsStepRef,
} from "@/components/steps/GHGI/invite-collaborators-step";
import ProgressSteps from "@/components/steps/progress-steps";
import { Button } from "@/components/ui/button";
import { UseErrorToast } from "@/hooks/Toasts";
import ProgressLoader from "@/components/ProgressLoader";
import { hasFeatureFlag, FeatureFlags } from "@/util/feature-flags";
import { logger } from "@/services/logger";
import { isFetchBaseQueryError } from "@/util/helpers";
import ProjectLimitModal from "@/components/project-limit";

type Inputs = { city: string } & GHGIFormInputs;

/**
 * City onboarding (no city yet): select city → invite collaborators.
 * Population is collected later during GHGI inventory onboarding.
 */
export default function OnboardingSetup(props: {
  params: Promise<{ lng: string }>;
}) {
  const { lng } = use(props.params);
  const { t } = useTranslation(lng, "onboarding");
  const router = useRouter();

  const {
    handleSubmit,
    register,
    setValue,
    watch,
    control,
    formState: { errors },
  } = useForm<Inputs>();

  const cityName = useWatch({ control, name: "city" });
  const params = useSearchParams();
  const projectId = params.get("project");

  const EnterpriseMode = hasFeatureFlag(FeatureFlags.ENTERPRISE_MODE);

  const { data: projectsList, isLoading } = api.useGetUserProjectsQuery(
    {},
    { skip: !EnterpriseMode },
  );

  const [projectChoice, setProjectChoice] = useState<string[]>();
  const selectedProjectId =
    projectChoice?.[0] ?? projectId ?? projectsList?.[0]?.projectId;
  const project = projectsList?.find(
    (item) => item.projectId === selectedProjectId,
  );

  const steps = [
    { title: t("setup-step") },
    { title: t("invite-collaborators-step") },
  ];

  const inviteCollaboratorsStepIndex = 1;

  const {
    value: activeStep,
    setStep,
    goToPrevStep,
  } = useSteps({
    defaultStep: 0,
    count: steps.length,
  });

  const [addCity] = useAddCityMutation();

  const [ocCityData, setOcCityData] = useState<OCCityAttributes>();
  const [isProjectLimitModalOpen, setIsProjectLimitModalOpen] = useState(false);
  const [savedCity, setSavedCity] = useState<{
    cityId: string;
    projectId: string;
  }>();
  const submitting = useRef(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [canSubmitInvite, setCanSubmitInvite] = useState(false);

  const inviteStepRef = useRef<InviteCollaboratorsStepRef>(null);

  const makeErrorToast = (title: string, description?: string) => {
    const { showErrorToast } = UseErrorToast({ description, title });
    showErrorToast();
  };

  const { currentData: cityArea } = api.useGetCityBoundaryQuery(
    ocCityData?.actor_id ?? "",
    { skip: !ocCityData?.actor_id },
  );

  const onSubmit: SubmitHandler<Inputs> = () => {
    if (!ocCityData) return;
    if (
      project &&
      project.cities.length >= Number(project.cityCountLimit) &&
      !project.cities.some((city) => city.locode === ocCityData.actor_id)
    ) {
      setIsProjectLimitModalOpen(true);
      return;
    }
    if (selectedProjectId) setProjectChoice([selectedProjectId]);
    setStep(inviteCollaboratorsStepIndex);
  };

  const finishOnboarding = async (withInvites: boolean) => {
    if (submitting.current || !ocCityData) return;
    submitting.current = true;
    setIsFinishing(true);
    let target = savedCity;
    try {
      if (!target) {
        const area = cityArea?.area ?? ocCityData.area;
        const region = ocCityData.root_path_geo.find(
          (item) => item.type === "adm1",
        );
        const country = ocCityData.root_path_geo.find(
          (item) => item.type === "country",
        );
        const city = await addCity({
          name: ocCityData.name,
          locode: ocCityData.actor_id,
          area: area ? Math.round(area) : undefined,
          region: region?.name,
          country: country?.name,
          regionLocode: region?.actor_id,
          countryLocode: country?.actor_id,
          projectId: selectedProjectId,
        }).unwrap();
        if (!city.projectId)
          throw new Error("Saved city is missing its project");
        target = { cityId: city.cityId, projectId: city.projectId };
        setSavedCity(target);
      }
      if (withInvites) await inviteStepRef.current!.sendInvites(target);
      const doneParams = new URLSearchParams({
        cityId: target.cityId,
        project: target.projectId,
      });
      router.push(`/${lng}/cities/onboarding/done?${doneParams}`);
    } catch (err) {
      logger.error({ err }, "Failed to finish city onboarding");
      const detail = isFetchBaseQueryError(err)
        ? (err.data as { error?: { message?: string } })?.error?.message
        : undefined;
      makeErrorToast(
        t(target ? "invite-failed" : "failed-to-add-city"),
        detail ? t(detail) : undefined,
      );
      submitting.current = false;
      setIsFinishing(false);
    }
  };

  if (isLoading) {
    return <ProgressLoader />;
  }

  const contentWidth =
    activeStep === inviteCollaboratorsStepIndex ? "4xl" : "1090px";

  return (
    <>
      <Box pt={16} pb={16} maxW="full" mx="auto" w={contentWidth}>
        <Button
          variant="ghost"
          disabled={isFinishing || !!savedCity}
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
          w={contentWidth}
          mx="auto"
        >
          {activeStep === 0 && (
            <SelectCityStep
              errors={errors}
              setValue={setValue}
              register={register}
              watch={watch}
              ocCityData={ocCityData}
              setOcCityData={setOcCityData}
              control={control}
              projectsList={projectsList}
              selectedProject={selectedProjectId ? [selectedProjectId] : []}
              setSelectedProject={setProjectChoice}
              t={t}
            />
          )}
          {activeStep === inviteCollaboratorsStepIndex && (
            <InviteCollaboratorsStep
              ref={inviteStepRef}
              lng={lng}
              onValidityChange={setCanSubmitInvite}
              onboardingCity={{
                name: ocCityData!.name,
                projectName:
                  project?.name === "cc_project_default"
                    ? t("citycatalyst-demo")
                    : project?.name,
                saved: !!savedCity,
              }}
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
              <ProgressSteps steps={steps} currentStep={activeStep} />
            </Box>
            <Box w="full" display="flex" justifyContent="end" px="135px">
              {activeStep === 0 && (
                <Button
                  w="auto"
                  gap="8px"
                  py="16px"
                  px="24px"
                  onClick={handleSubmit(onSubmit)}
                  h="64px"
                  type="submit"
                  disabled={!ocCityData || cityName !== ocCityData.name}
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
              {activeStep === inviteCollaboratorsStepIndex && (
                <Box display="flex" gap="16px">
                  <Button
                    w="auto"
                    gap="8px"
                    py="16px"
                    px="24px"
                    h="64px"
                    variant="ghost"
                    color="content.link"
                    loading={isFinishing}
                    onClick={() => finishOnboarding(false)}
                  >
                    <Text
                      fontFamily="button.md"
                      fontWeight="600"
                      letterSpacing="wider"
                    >
                      {t("skip-this-step")}
                    </Text>
                  </Button>
                  <Button
                    w="auto"
                    gap="8px"
                    py="16px"
                    px="24px"
                    h="64px"
                    loading={isFinishing}
                    disabled={!canSubmitInvite || isFinishing}
                    onClick={() => finishOnboarding(true)}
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
                </Box>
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
