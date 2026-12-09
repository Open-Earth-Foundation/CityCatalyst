"use client";
import {
  Box,
  CheckboxCard,
  Field,
  Icon,
  Input,
  Separator,
  Tabs,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { TFunction } from "i18next";
import React, {
  FC,
  ReactNode,
  createRef,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { StationaryEnergyIcon } from "@/components/icons";

import { MdInfoOutline } from "react-icons/md";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dropdown, type DropdownOption } from "@/components/ui/dropdown";
import { api } from "@/services/api";
import { toaster } from "@/components/ui/toaster";
import RouteChangeDialog from "./RouteChangeDialog";
import { usePathname, useRouter } from "next/navigation";
import ProgressLoader from "@/components/ProgressLoader";
import type { SubCategoryAttributes } from "@/models/SubCategory";
import type { InventoryValueAttributes } from "@/models/InventoryValue";
import type { SubSectorAttributes } from "@/models/SubSector";
import { logger } from "@/services/logger";
import { getApiErrorMessage, isFetchBaseQueryError } from "@/util/helpers";

interface SubcategoryItem {
  subSectorId: string;
  subSectorName: string;
  subCategoryId: string;
  subCategoryName: string;
  subCategoryReferenceNumber: string;
}

type SectorReference = "I" | "II" | "III" | "IV" | "V";

interface SectorGroup {
  sectorRef: SectorReference;
  // Include the full sector data (extracted from the first item)
  sector: {
    sectorId: string;
    referenceNumber?: string;
  };
  items: SubcategoryItem[];
}

const groupScopesBySector = (
  data: Record<string, ScopeData[]>,
): SectorGroup[] => {
  return Object.entries(data).map(([sectorRef, items]) => {
    const sector = items[0]?.subSector; // assume all items in this group share the same sector
    return {
      sectorRef: sectorRef as SectorReference,
      sector: {
        sectorId: sector?.sectorId ?? "",
        referenceNumber: sector?.referenceNumber,
      },
      items: items.map((item) => ({
        subSectorId: item.subSector?.subsectorId ?? "",
        subSectorName: item.subSector?.subsectorName ?? "",
        subCategoryId: item.subCategory?.subcategoryId ?? "",
        subCategoryName: item.subCategory?.subcategoryName ?? "",
        subCategoryReferenceNumber: item.subCategory?.referenceNumber ?? "",
      })),
    };
  });
};

// Action bar that sticks to the bottom of the card. It slides in once the user
// scrolls down (or right away when the whole list already fits on screen).
// `contentRef` points at the element whose children the bar belongs to; without
// it the bar is always visible.
const StickyActionBar: FC<{
  children: ReactNode;
  contentRef?: RefObject<HTMLElement | null>;
}> = ({ children, contentRef }) => {
  const [visible, setVisible] = useState(!contentRef);

  useEffect(() => {
    if (!contentRef) {
      setVisible(true);
      return;
    }
    let measured = false;
    const update = () => {
      const content = contentRef.current;
      // The page can mount hidden (display:none) while the root access check
      // runs. Its boxes are empty then, so wait until it is shown.
      if (content && content.getClientRects().length === 0) return;
      measured = true;
      const items = content ? Array.from(content.children) : [];
      if (items.length === 0) return;
      const lastBottom = items[items.length - 1].getBoundingClientRect().bottom;
      setVisible(window.scrollY > 0 || lastBottom <= window.innerHeight);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    // Showing the page fires neither scroll nor resize, so take the first
    // measurement when the content gets a size.
    const observer =
      !measured && contentRef.current && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (!measured) update();
            if (measured) observer?.disconnect();
          })
        : null;
    if (observer && contentRef.current) observer.observe(contentRef.current);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [contentRef]);

  return (
    <Box
      position="sticky"
      bottom={0}
      zIndex={1}
      display="flex"
      flexDirection="column"
      justifyContent="center"
      alignItems="flex-end"
      alignSelf="stretch"
      gap="10px"
      p="xl"
      borderBottomRadius="rounded"
      bg="background.default"
      boxShadow="shadow-lg-top"
      transition="transform 400ms ease-out"
      transform={visible ? "translateY(0)" : "translateY(calc(100% + 16px))"}
      pointerEvents={visible ? "auto" : "none"}
    >
      {children}
    </Box>
  );
};

// convert sector reference number (roman numeral) to GPC sector name
const getGPCSectorName = (sectorRef: SectorReference, t: TFunction): string => {
  const mapping: Record<string, string> = {
    I: t("stationary-energy"),
    II: t("transport"),
    III: t("waste"),
    IV: t("industrial-processes-and-product-uses"),
    V: t("agriculture-forestry-and-other-land-use"),
  };
  return mapping[sectorRef] || sectorRef;
};

interface SectorTabsProps {
  t: TFunction;
  inventoryId: string | undefined;
}

interface QuickActionInputs {
  notationKey: string;
  explanation: string;
}

interface CardInputs {
  notationKey: string;
  explanation: string;
}

interface ScopeData {
  subCategory?: SubCategoryAttributes;
  inventoryValue?: InventoryValueAttributes;
  subSector?: SubSectorAttributes;
}

const SectorTabs: FC<SectorTabsProps> = ({ t, inventoryId }) => {
  const router = useRouter();

  // State to track selected subsector IDs per sector (keyed by sector ID)
  const [selectedCardsBySector, setSelectedCardsBySector] = useState<
    Record<string, string[]>
  >({});
  const [originalCardInputs, setOriginalCardInputs] = useState<
    Record<string, CardInputs>
  >({});

  // Quick action input values per sector
  const [quickActionValues, setQuickActionValues] = useState<
    Record<string, QuickActionInputs>
  >({});
  // Card-specific inputs keyed by subSectorId
  const [cardInputs, setCardInputs] = useState<Record<string, CardInputs>>({});
  // State for unsaved changes detection dialog
  const [isDirty, setIsDirty] = useState(false);
  // Fields flagged as missing after a save attempt, keyed by subCategoryId
  const [cardErrors, setCardErrors] = useState<
    Record<string, { notationKey?: boolean; explanation?: boolean }>
  >({});
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(
    null,
  );
  const pathname = usePathname();
  const [prevPathname, setPrevPathname] = useState(pathname);
  const [selectedSector, setSelectedSector] = useState<SectorReference>("I");

  const {
    data: sectorData,
    isLoading: isSectorDataLoading,
    error,
  } = api.useGetNotationKeyScopesQuery(
    { inventoryId: inventoryId! },
    // The save mutation doesn't invalidate this query, so refetch on mount
    // to avoid showing stale values after saving and coming back
    { skip: !inventoryId, refetchOnMountOrArgChange: true },
  );

  useEffect(() => {
    if (!isSectorDataLoading && !error && sectorData?.result) {
      const result = Object.entries(
        sectorData.result as Record<string, ScopeData[]>,
      ).flatMap(([, scopes]: [string, ScopeData[]]) => {
        return scopes.map((scope: ScopeData) => [
          scope.subCategory?.subcategoryId,
          {
            notationKey: scope.inventoryValue?.unavailableReason ?? "",
            explanation: scope.inventoryValue?.unavailableExplanation ?? "",
          },
        ]);
      });
      const newInputs = Object.fromEntries(result);
      setOriginalCardInputs(newInputs); // Store original values
      setCardInputs((prev) => {
        const updatedInputs: Record<string, CardInputs> = { ...prev };
        Object.assign(updatedInputs, newInputs);
        return updatedInputs;
      });
    }
  }, [error, isSectorDataLoading, sectorData]);

  // Check if any inputs have changed from their original values
  useEffect(() => {
    const hasChanges = Object.entries(cardInputs).some(([id, currentValue]) => {
      const originalValue = originalCardInputs[id];
      return (
        currentValue.notationKey !== originalValue?.notationKey ||
        currentValue.explanation !== originalValue?.explanation
      );
    });
    setIsDirty(hasChanges);
  }, [cardInputs, originalCardInputs]);

  // Number of cards with unsaved edits, shown on the save button
  const pendingChangesCount = useMemo(
    () =>
      Object.entries(cardInputs).filter(([id, currentValue]) => {
        const originalValue = originalCardInputs[id];
        return (
          currentValue.notationKey !== originalValue?.notationKey ||
          currentValue.explanation !== originalValue?.explanation
        );
      }).length,
    [cardInputs, originalCardInputs],
  );

  // Set right before an intentional navigation so the guards let it through
  const allowNavigationRef = useRef(false);

  // One stable ref per sector tab, pointing at its cards grid
  const gridRefs = useRef<Record<string, RefObject<HTMLDivElement | null>>>({});
  const getGridRef = (sectorId: string) =>
    (gridRefs.current[sectorId] ??= createRef<HTMLDivElement>());

  // In-app links: intercept clicks and ask before leaving with unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const handleClick = (e: MouseEvent) => {
      if (
        allowNavigationRef.current ||
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as Element | null)?.closest?.("a[href]");
      if (!anchor || anchor.hasAttribute("download")) return;
      const target = anchor.getAttribute("target");
      if (target && target !== "_self") return;
      const url = new URL(
        (anchor as HTMLAnchorElement).href,
        window.location.href,
      );
      if (url.origin !== window.location.origin) return;
      if (url.pathname === pathname && url.search === window.location.search) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setPendingNavigation(url.pathname + url.search + url.hash);
    };
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [isDirty, pathname]);

  // Fallback for navigation that isn't a link click (e.g. browser back)
  useEffect(() => {
    if (pathname === prevPathname) return;
    if (isDirty && !allowNavigationRef.current) {
      setPendingNavigation(pathname);
      // Prevent navigation by pushing back to previous path
      router.replace(prevPathname);
    } else {
      setPrevPathname(pathname);
    }
  }, [pathname, prevPathname, isDirty, router]);

  // Refresh/close: browsers only allow their own native confirmation here
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty && !allowNavigationRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  // update notation keys for subsectors from api service
  const [createNotationKeys, { isLoading, isError }] =
    api.useUpdateOrCreateNotationKeysMutation();
  const handleUpdateNotationKeys = async (
    subCategoryId?: string,
  ): Promise<boolean> => {
    // Valid enum values for unavailableReason
    const validReasons = [
      "no-occurrance",
      "not-estimated",
      "confidential-information",
      "included-elsewhere",
    ];

    let incompleteCount = 0;
    let notationKeys: {
      subCategoryId: string;
      unavailableReason: string;
      unavailableExplanation: string;
    }[] = [];
    if (subCategoryId) {
      // Update a single card
      const cardData = cardInputs[subCategoryId];
      if (!cardData) return false;

      // Validate that both fields are filled
      if (
        !cardData.notationKey ||
        !validReasons.includes(cardData.notationKey) ||
        !cardData.explanation ||
        cardData.explanation.trim().length === 0
      ) {
        toaster.error({
          title: t("error"),
          description: t("error-updating-notation-keys"),
        });
        return false;
      }

      notationKeys = [
        {
          subCategoryId,
          unavailableReason: cardData.notationKey,
          unavailableExplanation: cardData.explanation.trim(),
        },
      ];
    } else {
      // Bulk update cards across all sector tabs
      const allSubCategoryIds = new Set(
        Object.values(sectorData?.result ?? {})
          .flat()
          .map((scope) => (scope as ScopeData).subCategory?.subcategoryId),
      );

      const errors: typeof cardErrors = {};
      Object.entries(cardInputs).forEach(([id, value]) => {
        // Include cards from every sector tab
        if (!allSubCategoryIds.has(id) || !value) return;
        const original = originalCardInputs[id];
        const isEdited =
          value.notationKey !== original?.notationKey ||
          value.explanation !== original?.explanation;
        if (!isEdited) return;

        const hasKey = validReasons.includes(value.notationKey);
        const hasExplanation = value.explanation?.trim().length > 0;
        if (hasKey && hasExplanation) {
          notationKeys.push({
            subCategoryId: id,
            unavailableReason: value.notationKey,
            unavailableExplanation: value.explanation.trim(),
          });
        } else {
          // Partially filled cards can't be saved; flag what's missing
          errors[id] = { notationKey: !hasKey, explanation: !hasExplanation };
        }
      });
      setCardErrors(errors);
      incompleteCount = Object.keys(errors).length;
    }

    // Check if we have any valid notation keys to update
    if (notationKeys.length === 0) {
      if (incompleteCount > 0) {
        toaster.create({
          title: t("warning"),
          description: t("notation-keys-partially-saved"),
          type: "warning",
          duration: 7000,
        });
        return false;
      }
      toaster.error({
        title: t("error"),
        description: t("error-updating-notation-keys"),
      });
      return false;
    }

    try {
      await createNotationKeys({
        inventoryId: inventoryId!,
        notationKeys: notationKeys,
      }).unwrap();
      // Saved values become the new baseline, so clearing unsaved changes
      // later restores what was just saved (the scopes query isn't refetched)
      const savedInputs = Object.fromEntries(
        notationKeys.map((key) => [
          key.subCategoryId,
          {
            notationKey: key.unavailableReason,
            explanation: key.unavailableExplanation,
          },
        ]),
      );
      setOriginalCardInputs((prev) => ({ ...prev, ...savedInputs }));
      setCardInputs((prev) => ({ ...prev, ...savedInputs }));
      // clear dirty state on success
      setIsDirty(false);
      if (incompleteCount > 0) {
        // Some cards were saved, the incomplete ones stay flagged
        toaster.create({
          title: t("warning"),
          description: t("notation-keys-partially-saved"),
          type: "warning",
          duration: 7000,
        });
        return false;
      }
      // show success toast
      if (!isLoading && !isError) {
        toaster.success({
          title: t("success"),
          description: t("notation-keys-updated"),
          duration: 5000,
        });
      }
      return true;
    } catch (error: unknown) {
      // Check if error is about emissions data
      type NotationKeyErrorData = {
        message?: string;
        data?: { translationKey?: string; itemName?: string };
      };
      const errorData: NotationKeyErrorData =
        (isFetchBaseQueryError(error) &&
          (error.data as { error?: NotationKeyErrorData })?.error) ||
        {};
      const translationKey = errorData.data?.translationKey;
      const itemName = errorData.data?.itemName;
      const errorMessage = errorData.message || getApiErrorMessage(error);
      const hasEmissionsData =
        translationKey === "error-cannot-set-notation-key-emissions-data" ||
        errorMessage.includes("already has emissions data");

      if (hasEmissionsData) {
        // Show warning for emissions data conflict
        // Use translation key with interpolation if available, otherwise use error message
        const description =
          translationKey && itemName
            ? t(translationKey, { itemName })
            : errorMessage;
        toaster.create({
          title: t("warning") || "Warning",
          description,
          type: "warning",
          duration: 7000,
        });
      } else {
        // Show generic error for other failures
        toaster.error({
          title: t("error"),
          description: errorMessage || t("error-updating-notation-keys"),
        });
      }
      logger.error({ err: error }, "Failed to update notation keys");
      return false;
    }
  };

  const clearCardError = (
    subCategoryId: string,
    field: "notationKey" | "explanation",
  ) => {
    setCardErrors((prev) =>
      prev[subCategoryId]?.[field]
        ? {
            ...prev,
            [subCategoryId]: { ...prev[subCategoryId], [field]: false },
          }
        : prev,
    );
  };

  const leaveTo = (href: string) => {
    allowNavigationRef.current = true;
    setPendingNavigation(null);
    router.push(href);
  };

  const handleSaveAndLeave = async () => {
    if (!pendingNavigation) return;
    if (await handleUpdateNotationKeys()) {
      leaveTo(pendingNavigation);
    } else {
      // Stay on the page so the flagged fields are visible
      setPendingNavigation(null);
    }
  };

  const handleDiscardAndLeave = () => {
    if (!pendingNavigation) return;
    const href = pendingNavigation;
    resetFormData();
    leaveTo(href);
  };

  const resetFormData = (): void => {
    // Reset all form data to original values
    setCardInputs(originalCardInputs);
    setCardErrors({});
    setIsDirty(false);
    setQuickActionValues({});
    setSelectedCardsBySector({});

    // Force a re-render of the form by resetting the selected sector
    setSelectedSector(selectedSector);
  };

  // --- Grouping the new API structure ---
  // Our API response now contains a `result` object keyed by sector ref.
  const groupedSectors: SectorGroup[] = useMemo(() => {
    if (sectorData?.result) {
      return groupScopesBySector(
        sectorData.result as Record<string, ScopeData[]>,
      );
    }
    return [];
  }, [sectorData?.result]);

  if (isSectorDataLoading) {
    return <ProgressLoader />;
  }

  const renderSectorTabList = () => {
    return groupedSectors.map((group) => {
      return (
        <Tabs.Trigger
          key={group.sectorRef}
          value={group.sectorRef}
          maxW="1/4"
          height="auto"
          alignItems="flex-end"
          pb="s"
          color="content.secondary"
          fontSize="body.lg"
          lineHeight="24"
          letterSpacing="wide"
          fontWeight="regular"
          fontFamily="body"
          textAlign="center"
          _selected={{
            color: "content.link",
            fontWeight: "bold",
            fontFamily: "heading",
          }}
        >
          <Text lineClamp="2">{getGPCSectorName(group.sectorRef, t)}</Text>
        </Tabs.Trigger>
      );
    });
  };

  // notation key dropdown options
  const notationKeyOptions: DropdownOption[] = [
    {
      label: t("notation-key-short-ne"),
      value: "not-estimated",
      description: t("reason-NE"),
    },
    {
      label: t("notation-key-short-no"),
      value: "no-occurrance",
      description: t("reason-NO"),
    },
    {
      label: t("notation-key-short-c"),
      value: "confidential-information",
      description: t("reason-C"),
    },
    {
      label: t("notation-key-short-ie"),
      value: "included-elsewhere",
      description: t("reason-IE"),
    },
  ];
  // handle undo changes
  const handleUndoChanges = () => {
    resetFormData();
    toaster.create({
      title: t("success"),
      description: t("changes-undone"),
      type: "success",
    });
  };
  // sector tab content - subsectors
  const renderSectorTabContent = () =>
    groupedSectors.map((group) => {
      // The API already excludes subsectors that have real emissions data,
      // so every item returned here is a valid notation-key candidate.
      const unfinishedItems = group.items;
      const selectedForThisSector =
        selectedCardsBySector[group.sector.sectorId] || [];
      const quickValues = quickActionValues[group.sector.sectorId] || {
        notationKey: "",
        explanation: "",
      };

      const handleToggleCard = (cardId: string) => {
        setSelectedCardsBySector((prev) => ({
          ...prev,
          [group.sector.sectorId]: prev[group.sector.sectorId]?.includes(cardId)
            ? prev[group.sector.sectorId].filter((id) => id !== cardId)
            : [...(prev[group.sector.sectorId] || []), cardId],
        }));
      };

      const handleSelectAll = () => {
        if (selectedForThisSector.length === unfinishedItems.length) {
          setSelectedCardsBySector((prev) => ({
            ...prev,
            [group.sector.sectorId]: [],
          }));
        } else {
          setSelectedCardsBySector((prev) => ({
            ...prev,
            [group.sector.sectorId]: unfinishedItems.map(
              (item) => item.subCategoryId,
            ),
          }));
        }
      };

      const handleApplyToAll = () => {
        setCardInputs((prev) => {
          const newInputs = { ...prev };
          // If there are selected cards, update only those; otherwise update all items.
          const itemsToUpdate =
            selectedForThisSector.length > 0
              ? selectedForThisSector
              : unfinishedItems.map((item) => item.subCategoryId);
          itemsToUpdate.forEach((cardId) => {
            newInputs[cardId] = {
              notationKey: quickValues.notationKey,
              explanation: quickValues.explanation,
            };
          });
          return newInputs;
        });
        toaster.create({
          title: t("success"),
          description: t("quick-action-applied"),
          type: "success",
        });
      };

      return (
        <Tabs.Content
          key={group.sectorRef}
          value={group.sectorRef}
          pt="70px"
          _open={{
            animationName: "fade-in, scale-in",
            animationDuration: "300ms",
          }}
          _closed={{
            animationName: "fade-out, scale-out",
            animationDuration: "120ms",
          }}
          inset="0"
        >
          {/* Card wrapping heading, quick actions and sub-sector cards */}
          <Box
            bg="base.light"
            borderRadius="rounded"
            boxShadow="1dp"
            display="flex"
            flexDirection="column"
          >
            {/* Main content */}
            <Box as="section" p="l">
              {/* Heading */}
              <Box mb="48px" display="flex" flexDirection="column" gap="16px">
                <Box display="flex" alignItems="center" gap="16px">
                  <Icon as={StationaryEnergyIcon} color="interactive.control" />
                  <Text
                    fontSize="title.lg"
                    fontFamily="heading"
                    fontWeight="bold"
                  >
                    {getGPCSectorName(group.sectorRef, t)}
                  </Text>
                </Box>
                <Text
                  fontSize="body.lg"
                  fontFamily="body"
                  color="content.tertiary"
                >
                  {t("content-description")}
                </Text>
              </Box>
              {/* Quick Action Form */}
              <Box
                mb="48px"
                display="flex"
                flexDirection="column"
                gap="16px"
                bg="background.alternativeLight"
                borderWidth="1px"
                borderColor="border.neutral"
                borderRadius="rounded"
                p="16px"
              >
                <Box display="flex" alignItems="center" gap="8px">
                  <Checkbox
                    css={{
                      "& [data-part=control]:not([data-state=checked]):not([data-state=indeterminate])":
                        { bg: "background.default" },
                    }}
                    checked={
                      unfinishedItems.length > 0 &&
                      selectedForThisSector.length === unfinishedItems.length
                    }
                    onCheckedChange={handleSelectAll}
                  >
                    <Text
                      color="content.primary"
                      fontFamily="body"
                      fontSize="body.md"
                      fontWeight="medium"
                      lineHeight="20"
                    >
                      {t("select-all-subsectors")}
                    </Text>
                  </Checkbox>
                </Box>
                <Separator borderColor="border.neutral" />
                <Box display="flex" gap="16px" alignItems="end">
                  <Dropdown
                    maxW="340px"
                    label={t("notation-key")}
                    labelIcon={MdInfoOutline}
                    labelIconTooltip={t("notation-key-tooltip")}
                    placeholder={t("notation-key-input-placeholder")}
                    options={notationKeyOptions}
                    value={quickValues.notationKey}
                    onValueChange={(newValue) =>
                      setQuickActionValues((prev) => ({
                        ...prev,
                        [group.sector.sectorId]: {
                          ...prev[group.sector.sectorId],
                          notationKey: newValue,
                          explanation:
                            prev[group.sector.sectorId]?.explanation || "",
                        },
                      }))
                    }
                  />
                  <Field.Root orientation="vertical" flex="1">
                    <Field.Label>
                      <Text
                        fontFamily="heading"
                        color="content.secondary"
                        fontSize="label.lg"
                        fontWeight="medium"
                        lineHeight="20"
                        letterSpacing="wide"
                      >
                        {t("justification")}
                      </Text>
                    </Field.Label>
                    <Input
                      placeholder={t("explanation-input-placeholder")}
                      borderWidth="1px"
                      borderColor="border.neutral"
                      borderRadius="minimal"
                      bg="background.default"
                      overflow="hidden"
                      textOverflow="ellipsis"
                      color="content.tertiary"
                      fontFamily="body"
                      fontSize="body.lg"
                      fontWeight="regular"
                      lineHeight="24"
                      letterSpacing="wide"
                      value={quickValues.explanation}
                      onChange={(e) =>
                        setQuickActionValues((prev) => ({
                          ...prev,
                          [group.sector.sectorId]: {
                            ...prev[group.sector.sectorId],
                            explanation: e.target.value,
                            notationKey:
                              prev[group.sector.sectorId]?.notationKey || "",
                          },
                        }))
                      }
                    />
                    <Field.ErrorText></Field.ErrorText>
                  </Field.Root>
                  <Button variant="outline" onClick={handleApplyToAll}>
                    {t("apply-to-all")}
                  </Button>
                </Box>
              </Box>
              {/* Checkbox Cards for each item */}
              {unfinishedItems.length > 0 ? (
                <Box
                  display="grid"
                  ref={getGridRef(group.sector.sectorId)}
                  gridTemplateColumns="repeat(auto-fill, minmax(450px, 1fr))"
                  gap="l"
                >
                  {unfinishedItems.map((item) => {
                    // Use the subCategoryId as the unique key for each card
                    const cardValue = cardInputs[item.subCategoryId] || {
                      notationKey: "",
                      explanation: "",
                    };
                    return (
                      <CheckboxCard.Root
                        width="full"
                        key={item.subCategoryId}
                        minHeight="344px"
                        p={0}
                        borderCollapse="border.neutral"
                        boxShadow="1dp"
                        checked={selectedForThisSector.includes(
                          item.subCategoryId,
                        )}
                        onCheckedChange={() =>
                          handleToggleCard(item.subCategoryId)
                        }
                      >
                        <CheckboxCard.HiddenInput />
                        <CheckboxCard.Control>
                          <CheckboxCard.Content>
                            <CheckboxCard.Label my="24px">
                              <Box display="flex" alignItems="center" gap="s">
                                <Box
                                  flexShrink={0}
                                  px="s"
                                  py="xs"
                                  bg="background.graySubtle"
                                  borderRadius="rounded"
                                >
                                  <Text
                                    color="content.primary"
                                    fontFamily="heading"
                                    fontSize="overline"
                                    fontWeight="semibold"
                                    lineHeight="16"
                                    letterSpacing="widest"
                                    textTransform="uppercase"
                                  >
                                    {t(item.subCategoryReferenceNumber!)}
                                  </Text>
                                </Box>
                                <Text
                                  overflow="hidden"
                                  textOverflow="ellipsis"
                                  color="content.primary"
                                  fontFamily="heading"
                                  fontSize="overline"
                                  fontWeight="semibold"
                                  lineHeight="16"
                                  letterSpacing="widest"
                                  textTransform="uppercase"
                                  lineClamp={2}
                                >
                                  {t(item.subSectorName)} –{" "}
                                  {t(item.subCategoryName)}
                                </Text>
                              </Box>
                            </CheckboxCard.Label>
                            <CheckboxCard.Description
                              w="full"
                              color="content.secondary"
                              opacity="1"
                            >
                              <Box
                                mb="48px"
                                display="flex"
                                flexDirection="column"
                                gap="32px"
                                w="full"
                              >
                                <Box
                                  display="flex"
                                  flexDir="column"
                                  gap="16px"
                                  w="full"
                                >
                                  <Dropdown
                                    width="full"
                                    label={t("notation-key")}
                                    required
                                    placeholder={t(
                                      "notation-key-input-placeholder",
                                    )}
                                    options={notationKeyOptions}
                                    value={cardValue.notationKey}
                                    invalid={
                                      !!cardErrors[item.subCategoryId]
                                        ?.notationKey
                                    }
                                    errorText={t("select-an-option")}
                                    onValueChange={(value) => {
                                      clearCardError(
                                        item.subCategoryId,
                                        "notationKey",
                                      );
                                      setCardInputs((prev) => ({
                                        ...prev,
                                        [item.subCategoryId]: {
                                          ...prev[item.subCategoryId],
                                          notationKey: value,
                                          explanation:
                                            prev[item.subCategoryId]
                                              ?.explanation || "",
                                        },
                                      }));
                                    }}
                                  />
                                  <Field.Root
                                    orientation="vertical"
                                    required
                                    invalid={
                                      !!cardErrors[item.subCategoryId]
                                        ?.explanation
                                    }
                                  >
                                    <Field.Label>
                                      <Text
                                        fontFamily="heading"
                                        color="content.secondary"
                                      >
                                        {t("justification")}
                                      </Text>
                                      <Field.RequiredIndicator />
                                    </Field.Label>
                                    <Textarea
                                      placeholder={t(
                                        "explanation-input-placeholder",
                                      )}
                                      borderWidth="1px"
                                      borderColor={
                                        cardErrors[item.subCategoryId]
                                          ?.explanation
                                          ? "sentiment.negativeDefault"
                                          : "border.neutral"
                                      }
                                      borderRadius="md"
                                      shadow="1dp"
                                      height="96px"
                                      resize="none"
                                      value={cardValue.explanation}
                                      onChange={(e) => {
                                        clearCardError(
                                          item.subCategoryId,
                                          "explanation",
                                        );
                                        setCardInputs((prev) => ({
                                          ...prev,
                                          [item.subCategoryId]: {
                                            ...prev[item.subCategoryId],
                                            explanation: e.target.value,
                                            notationKey:
                                              prev[item.subCategoryId]
                                                ?.notationKey || "",
                                          },
                                        }));
                                      }}
                                    />
                                    <Field.ErrorText>
                                      {t("type-in-a-justification")}
                                    </Field.ErrorText>
                                  </Field.Root>
                                </Box>
                              </Box>
                            </CheckboxCard.Description>
                          </CheckboxCard.Content>
                          <CheckboxCard.Indicator />
                        </CheckboxCard.Control>
                      </CheckboxCard.Root>
                    );
                  })}
                </Box>
              ) : (
                <Text>{t("no-unfinished-subsectors")}</Text>
              )}
            </Box>
            {unfinishedItems.length > 0 && (
              <StickyActionBar contentRef={getGridRef(group.sector.sectorId)}>
                <Box display="flex" gap="16px">
                  <Button
                    height="xxl-2"
                    minWidth="150px"
                    width="fit-content"
                    px="l"
                    whiteSpace="nowrap"
                    variant="outline"
                    onClick={() => isDirty && handleUndoChanges()}
                  >
                    {t("discard-unsaved-changes")}
                  </Button>
                  <Button
                    height="xxl-2"
                    minWidth="150px"
                    width="fit-content"
                    px="l"
                    whiteSpace="nowrap"
                    variant="solid"
                    onClick={() => handleUpdateNotationKeys()}
                    loading={isLoading}
                    disabled={!isDirty}
                    _disabled={{
                      borderRadius: "full",
                      bg: "gray.medium",
                      color: "base.light",
                      _hover: { bg: "gray.medium" },
                    }}
                  >
                    {t("save-all-changes")}
                    {isDirty && pendingChangesCount > 0
                      ? ` (${pendingChangesCount})`
                      : ""}
                  </Button>
                </Box>
              </StickyActionBar>
            )}
          </Box>
        </Tabs.Content>
      );
    });

  return (
    <>
      <Tabs.Root
        lazyMount
        unmountOnExit
        defaultValue={groupedSectors[0]?.sectorRef}
        value={selectedSector}
        onValueChange={(value) =>
          setSelectedSector(value.value as SectorReference)
        }
      >
        <Tabs.List>{renderSectorTabList()}</Tabs.List>
        {renderSectorTabContent()}
      </Tabs.Root>
      <RouteChangeDialog
        t={t}
        showDialog={pendingNavigation !== null}
        isSaving={isLoading}
        onSave={handleSaveAndLeave}
        onDiscard={handleDiscardAndLeave}
        onStay={() => setPendingNavigation(null)}
      />
    </>
  );
};

export default SectorTabs;
