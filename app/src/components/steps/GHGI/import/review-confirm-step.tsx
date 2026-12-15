"use client";

import { TFunction } from "i18next";
import {
  Box,
  Card,
  Heading,
  Spinner,
  Table,
  Text,
  VStack,
  HStack,
  Icon,
} from "@chakra-ui/react";
import { api } from "@/services/api";
import { Trans } from "react-i18next";
import { Button } from "@/components/ui/button";
import { MdOutlineMap, MdWarning } from "react-icons/md";
import { ConfirmDocumentIcon, EditIconOutlineSquare } from "@/components/icons";
import { LuChartColumn, LuRows4 } from "react-icons/lu";
import PdfSourceNotes from "./pdf-source-notes";
import ReportingLevelWarning from "./reporting-level-warning";
import NiccdiesInventoryFieldTable from "./niccdies-inventory-field-table";
import { extractionReviewNotes } from "@/util/GHGI/extraction-summary";
import {
  rowImportWarnings,
  translateReviewImportWarning,
} from "@/util/translate-review-import-warning";
import { formatNumber } from "@/util/helpers";

interface ReviewConfirmStepProps {
  t: TFunction;
  lng?: string;
  cityId: string;
  cityName?: string;
  inventoryId: string;
  importedFileId: string;
  mappingOverrides?: Record<string, unknown>;
  onEditMapping?: () => void;
  onMappingChange?: (columnName: string, mappedKey: string) => void;
}

export default function ReviewConfirmStep({
  t,
  lng = "en",
  cityId,
  cityName,
  importedFileId,
  onEditMapping,
  inventoryId,
  mappingOverrides,
  onMappingChange,
}: ReviewConfirmStepProps) {
  const { data: userInfo } = api.useGetUserInfoQuery();
  const numberFormat = userInfo?.numberFormat;
  const { data, isLoading, refetch } = api.useGetImportStatusQuery(
    {
      cityId,
      inventoryId,
      importedFileId,
      mappingOverrides: mappingOverrides
        ? Object.fromEntries(
            Object.entries(mappingOverrides).filter(([, key]) => key !== ""),
          )
        : undefined,
    },
    {
      skip: !cityId || !inventoryId || !importedFileId,
    },
  );

  if (isLoading) {
    return (
      <Box w="full">
        <Box display="flex" flexDir="column" gap="24px" mb={6}>
          {cityName && (
            <Text
              fontSize="body.md"
              color="content.tertiary"
              fontWeight="medium"
            >
              {cityName}
            </Text>
          )}
          <Heading size="lg">{t("review-confirm-heading")}</Heading>
          <Text fontSize="body.lg" color="content.tertiary">
            <Trans
              i18nKey="review-confirm-description"
              t={t}
              components={[<Text as="span" fontWeight="bold" key="0" />]}
            />
          </Text>
        </Box>
        <Card.Root
          px={6}
          py={8}
          shadow="none"
          bg="white"
          w="full"
          borderRadius="lg"
          borderWidth="1px"
          borderColor="border.default"
        >
          <VStack
            gap="16px"
            py={12}
            alignItems="center"
            justifyContent="center"
          >
            <Spinner size="lg" color="interactive.primary" />
            <Text fontSize="body.md" color="content.secondary">
              {t("loading")}
            </Text>
          </VStack>
        </Card.Root>
      </Box>
    );
  }

  const reviewData = data?.reviewData;
  const fileInfo = data?.fileInfo;
  const validationResults = data?.validationResults;
  const isNiccdies = data?.isNICCDIES === true;
  const niccdiesRefOverrides = (() => {
    const raw = mappingOverrides?.columnMappings;
    if (!raw || typeof raw !== "object") return {} as Record<string, string>;
    return raw as Record<string, string>;
  })();
  const storedFileWarnings = (
    data as { validationResults_legacy?: { warnings?: unknown } } | undefined
  )?.validationResults_legacy?.warnings;
  const importWarnings = [
    ...rowImportWarnings(validationResults?.warnings),
    ...rowImportWarnings(storedFileWarnings),
  ].filter((warning, index, all) => all.indexOf(warning) === index);

  const extractionSummary = data?.mappingConfiguration?.extractionSummary;
  const cityContext = (
    data?.mappingConfiguration as
      | {
          cityContext?: { population?: number; landAreaKm2?: number };
        }
      | undefined
  )?.cityContext;
  const cityMasterData = data?.cityMasterData;
  const formatTonnes = (value: number) => Math.round(value).toLocaleString(lng);
  const formatCityMetric = (value?: number | null) =>
    value != null && Number.isFinite(value)
      ? value.toLocaleString(lng)
      : t("import-ciris-value-na");
  const hasFileCityContext =
    cityContext?.landAreaKm2 != null || cityContext?.population != null;
  const cityAndFileDiffer =
    hasFileCityContext &&
    ((cityContext?.landAreaKm2 != null &&
      cityMasterData?.areaKm2 != null &&
      cityContext.landAreaKm2 !== cityMasterData.areaKm2) ||
      (cityContext?.population != null &&
        cityMasterData?.population != null &&
        cityContext.population !== cityMasterData.population) ||
      (cityContext?.landAreaKm2 != null && cityMasterData?.areaKm2 == null) ||
      (cityContext?.population != null && cityMasterData?.population == null));
  const {
    reconciliation,
    reconciledPages,
    failedPages,
    droppedReasons,
    removalsWarning,
  } = extractionReviewNotes(extractionSummary ?? null);

  interface FieldMappingRow {
    sourceColumn: string;
    mappedField: string;
    sampleValue: string | null;
  }

  const niccdiesFieldMappings: FieldMappingRow[] = isNiccdies
    ? (data?.niccdiesMappings ?? []).map((row) => {
        const mapped =
          niccdiesRefOverrides[row.rowKey]?.trim() || row.gpcRef || "";
        return {
          sourceColumn: row.sourceLabel,
          mappedField: mapped,
          sampleValue: `${formatNumber(row.value, numberFormat)} tCO2e`,
        };
      })
    : [];

  // Use field mappings from reviewData, or fallback to validation results.
  // Example values all come from one source row (see exampleValuesFromSingleRow).
  const fieldMappings: FieldMappingRow[] = isNiccdies
    ? niccdiesFieldMappings
    : reviewData?.fieldMappings?.map((mapping) => ({
        ...mapping,
        sampleValue: mapping.sampleValue ?? null,
      })) ||
      validationResults?.columns
        ?.filter((col) => col.interpretedAs)
        .map((col) => ({
          sourceColumn: col.columnName,
          mappedField: col.interpretedAs ?? "",
          sampleValue: col.exampleValue || null,
        })) ||
      [];

  // Fallback to fileInfo and validationResults if reviewData is not available
  const niccdiesFileTotal =
    extractionSummary?.reportedTotals?.find(
      (total) => total.level === "total" && typeof total.value === "number",
    )?.value ??
    reviewData?.importSummary?.totalCO2e ??
    (isNiccdies
      ? (data?.niccdiesMappings ?? []).reduce((sum, row) => sum + row.value, 0)
      : null);

  const importSummary = isNiccdies
    ? {
        sourceFile: fileInfo?.originalFileName || null,
        formatDetected: "NICCDIES",
        rowsFound: niccdiesFieldMappings.length,
        fieldsMapped: niccdiesFieldMappings.filter((row) => row.mappedField)
          .length,
        totalCO2e: niccdiesFileTotal,
      }
    : reviewData?.importSummary || {
        sourceFile: fileInfo?.originalFileName || null,
        formatDetected: fileInfo?.fileType?.toUpperCase() || null,
        rowsFound: data?.rowCount || 0,
        fieldsMapped:
          reviewData?.fieldMappings?.length ||
          validationResults?.columns?.filter((col) => col.interpretedAs)
            .length ||
          0,
      };

  return (
    <Box w="full">
      <Box display="flex" flexDir="column" gap="24px" mb={6}>
        {cityName && (
          <Text fontSize="body.md" color="content.tertiary" fontWeight="medium">
            {cityName}
          </Text>
        )}
        <Heading size="lg" fontSize="display.sm">
          {t("review-confirm-heading")}
        </Heading>
        <Text fontSize="body.lg" color="content.tertiary" fontFamily="body">
          <Trans
            i18nKey="review-confirm-description"
            t={t}
            components={[<Text as="span" fontWeight="bold" key="0" />]}
          />
        </Text>
      </Box>
      <ReportingLevelWarning
        t={t}
        inventoryId={inventoryId}
        references={data?.rowsOutsideInventoryType ?? []}
        onSwitched={refetch}
      />
      <VStack gap="32px" shadow="sm" borderRadius="8px" p="24px" mb="32px">
        <HStack justifyContent="space-between" alignItems="flex-start" w="full">
          <Box display="flex" alignItems="flex-start" gap="4px">
            <Icon as={ConfirmDocumentIcon} w={8} h={8} />
            <VStack alignItems="flex-start" gap="4px">
              <Text fontSize="headline.sm" fontWeight="bold">
                {importSummary.sourceFile}
              </Text>
              <Text fontSize="body.sm" color="content.tertiary">
                {t("file-name")}
              </Text>
            </VStack>
          </Box>
          <Button p="24px" onClick={onEditMapping}>
            <Icon as={EditIconOutlineSquare} />
            {t("edit-mapping")}
          </Button>
        </HStack>
        <HStack w="full" alignItems="flex-start" gap="16px">
          <HStack w="174px" alignItems="flex-start">
            <Box display="flex" alignItems="flex-start" gap="4px">
              <Icon
                as={LuRows4}
                boxSize={6}
                color="content.tertiary"
                mt="2px"
              />
              <VStack alignItems="flex-start" gap="4px">
                <Text fontSize="headline.sm" fontWeight="bold">
                  {importSummary.rowsFound}
                </Text>
                <Text fontSize="body.sm" color="content.tertiary">
                  {t("rows-in-file")}
                </Text>
              </VStack>
            </Box>
          </HStack>
          <HStack w="174px" alignItems="flex-start">
            <Box display="flex" alignItems="flex-start" gap="4px">
              <Icon
                as={MdOutlineMap}
                boxSize={6}
                color="content.tertiary"
                mt="2px"
              />
              <VStack alignItems="flex-start" gap="4px">
                <Text fontSize="headline.sm" fontWeight="bold">
                  {importSummary.fieldsMapped}
                </Text>
                <Text fontSize="body.sm" color="content.tertiary">
                  {t(
                    isNiccdies
                      ? "niccdies-sources-mapped"
                      : "columns-mapped-in-file",
                  )}
                </Text>
              </VStack>
            </Box>
          </HStack>
          {isNiccdies && niccdiesFileTotal != null && (
            <HStack w="174px" alignItems="flex-start">
              <Box display="flex" alignItems="flex-start" gap="4px">
                <Icon
                  as={LuChartColumn}
                  boxSize={6}
                  color="content.tertiary"
                  mt="2px"
                />
                <VStack
                  alignItems="flex-start"
                  gap="4px"
                  justifyContent="center"
                >
                  <HStack alignItems="flex-start" gap="4px">
                    <Text fontSize="headline.sm" fontWeight="bold">
                      {formatNumber(
                        Math.round(niccdiesFileTotal),
                        numberFormat,
                      )}
                    </Text>
                    <Text fontSize="headline.sm" fontWeight="bold">
                      {t("import-review-col-value")}
                    </Text>
                  </HStack>
                  <Text fontSize="body.sm" color="content.tertiary">
                    {t("niccdies-inventory-total")}
                  </Text>
                </VStack>
              </Box>
            </HStack>
          )}
          {!isNiccdies && extractionSummary?.importedSum != null && (
            <HStack w="174px" alignItems="flex-start">
              <VStack alignItems="flex-start" gap="4px">
                <HStack alignItems="flex-start" gap="4px">
                  <Text fontSize="headline.sm" fontWeight="bold">
                    {formatTonnes(extractionSummary.importedSum)}
                  </Text>
                  <Text fontSize="headline.sm" fontWeight="bold">
                    {t("import-review-col-value")}
                  </Text>
                </HStack>
                <Text fontSize="body.sm" color="content.tertiary">
                  {extractionSummary.visual
                    ? t("pdf-extracted-sum")
                    : t("import-total-to-import")}
                </Text>
              </VStack>
            </HStack>
          )}
        </HStack>
      </VStack>
      {extractionSummary?.visual && (
        <PdfSourceNotes
          t={t}
          notes={extractionSummary.visual}
          rows={data?.mappingConfiguration?.rows ?? []}
        />
      )}
      {isNiccdies && reconciliation != null && !reconciliation.mismatch && (
        <Text fontSize="body.sm" color="content.secondary" mb={8}>
          {t("niccdies-totals-match", {
            value: formatNumber(
              Math.round(reconciliation.reportedTotal),
              numberFormat,
            ),
          })}
        </Text>
      )}
      {hasFileCityContext && cityAndFileDiffer && (
        <Text fontSize="body.sm" color="content.secondary" mb={4}>
          {/* escapeValue false: nested t("…-na") yields "N/A"; i18next would
              otherwise HTML-escape "/" to &#x2F; in the outer string. React
              still escapes when rendering Text children. */}
          {cityMasterData?.areaKm2 != null || cityMasterData?.population != null
            ? t("import-ciris-city-compare", {
                fileArea: formatCityMetric(cityContext?.landAreaKm2),
                filePopulation: formatCityMetric(cityContext?.population),
                cityArea: formatCityMetric(cityMasterData?.areaKm2),
                cityPopulation: formatCityMetric(cityMasterData?.population),
                interpolation: { escapeValue: false },
              })
            : t("import-ciris-city-compare-file-only", {
                fileArea: formatCityMetric(cityContext?.landAreaKm2),
                filePopulation: formatCityMetric(cityContext?.population),
                interpolation: { escapeValue: false },
              })}
        </Text>
      )}
      {hasFileCityContext &&
        !cityAndFileDiffer &&
        cityContext?.landAreaKm2 != null && (
          <Text fontSize="body.sm" color="content.secondary" mb={4}>
            {t("import-ciris-city-data", {
              area: cityContext.landAreaKm2.toLocaleString(lng),
            })}
          </Text>
        )}
      {reconciliation?.mismatch && (
        <Box
          bg="sentiment.warningOverlay"
          border="1px solid"
          borderColor="sentiment.warningDefault"
          borderRadius="md"
          p={4}
          mb={8}
          display="flex"
          alignItems="flex-start"
          gap="12px"
        >
          <Icon
            as={MdWarning}
            boxSize={5}
            color="sentiment.warningDefault"
            mt="2px"
            flexShrink={0}
          />
          <Box>
            <Text
              fontWeight="semibold"
              color="sentiment.warningDefault"
              fontSize="body.md"
            >
              {t("import-reconciliation-title")}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {extractionSummary?.source === "ciris"
                ? t("import-ciris-report-mismatch", {
                    imported: formatTonnes(reconciliation.importedSum),
                    reported: formatTonnes(reconciliation.reportedTotal),
                    sectorDetail: extractionSummary.differingSectors?.length
                      ? t("import-ciris-report-mismatch-sectors", {
                          sectors:
                            extractionSummary.differingSectors.join(", "),
                        })
                      : "",
                  })
                : t("import-reconciliation-detail", {
                    imported: formatTonnes(reconciliation.importedSum),
                    reported: formatTonnes(reconciliation.reportedTotal),
                    deviation: (reconciliation.deviation * 100).toFixed(1),
                  })}
            </Text>
          </Box>
        </Box>
      )}
      {removalsWarning && (
        <Box
          bg="sentiment.warningOverlay"
          border="1px solid"
          borderColor="sentiment.warningDefault"
          borderRadius="md"
          p={4}
          mb={8}
          display="flex"
          alignItems="flex-start"
          gap="12px"
        >
          <Icon
            as={MdWarning}
            boxSize={5}
            color="sentiment.warningDefault"
            mt="2px"
            flexShrink={0}
          />
          <Box>
            <Text
              fontWeight="semibold"
              color="sentiment.warningDefault"
              fontSize="body.md"
            >
              {t("import-removals-title")}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {removalsWarning.kind === "orphan"
                ? t("import-removals-orphan", {
                    removals: formatTonnes(Math.abs(removalsWarning.removals)),
                  })
                : t("import-removals-gross-only", {
                    net: formatTonnes(removalsWarning.net),
                  })}
            </Text>
          </Box>
        </Box>
      )}
      {(droppedReasons.length > 0 ||
        extractionSummary?.yearAssumed ||
        reconciledPages.length > 0 ||
        failedPages.length > 0) && (
        <Box
          bg="background.neutral"
          border="1px solid"
          borderColor="border.default"
          borderRadius="md"
          p={4}
          mb={8}
        >
          {droppedReasons.length > 0 && (
            <>
              <Text fontWeight="semibold" fontSize="body.md">
                {t("import-dropped-rows-title")}
              </Text>
              <VStack alignItems="flex-start" gap="4px" mt={2}>
                {droppedReasons.map((reason) => (
                  <Text
                    key={reason}
                    fontSize="body.sm"
                    color="content.secondary"
                  >
                    {t(`import-dropped-reason-${reason}`, {
                      count: extractionSummary?.droppedRows?.[reason] ?? 0,
                    })}
                  </Text>
                ))}
              </VStack>
            </>
          )}
          {reconciledPages.length > 0 && (
            <Text fontSize="body.sm" color="content.secondary" mt={2}>
              {t("import-pages-reconciled", {
                pages: reconciledPages.join(", "),
              })}
            </Text>
          )}
          {failedPages.length > 0 && (
            <Text fontSize="body.sm" color="content.secondary" mt={2}>
              {t("import-pages-failed", { pages: failedPages.join(", ") })}
            </Text>
          )}
          {extractionSummary?.yearAssumed && (
            <Text fontSize="body.sm" color="content.secondary" mt={2}>
              {t("import-year-assumed")}
            </Text>
          )}
        </Box>
      )}
      {importWarnings.length > 0 && (
        <Box
          bg="sentiment.warningOverlay"
          border="1px solid"
          borderColor="sentiment.warningDefault"
          borderRadius="md"
          p={4}
          mb={8}
          display="flex"
          alignItems="flex-start"
          gap="12px"
        >
          <Icon
            as={MdWarning}
            boxSize={5}
            color="sentiment.warningDefault"
            mt="2px"
            flexShrink={0}
          />
          <Box>
            <Text
              fontWeight="semibold"
              color="sentiment.warningDefault"
              fontSize="body.md"
            >
              {t("import-warnings-title")}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {t("import-warnings-detail")}
            </Text>
            <VStack
              alignItems="flex-start"
              gap="4px"
              mt={3}
              maxH="240px"
              overflowY="auto"
            >
              {importWarnings.map((warning, index) => (
                <Text key={index} fontSize="body.sm" color="content.secondary">
                  {translateReviewImportWarning(warning, t)}
                </Text>
              ))}
            </VStack>
          </Box>
        </Box>
      )}
      <Box
        w="full"
        borderWidth="1px"
        borderColor="border.default"
        borderRadius="lg"
        overflow="hidden"
        mb={8}
      >
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>
                {t(isNiccdies ? "niccdies-source" : "field-name")}
              </Table.ColumnHeader>
              <Table.ColumnHeader>{t("example-value")}</Table.ColumnHeader>
              <Table.ColumnHeader>
                {t(isNiccdies ? "niccdies-map-to-gpc" : "map-to")}
              </Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {fieldMappings && fieldMappings.length > 0 ? (
              fieldMappings.map((mapping, index: number) => (
                <Table.Row key={index} h="72px">
                  <Table.Cell>
                    <Text fontWeight="medium">{mapping.sourceColumn}</Text>
                  </Table.Cell>
                  <Table.Cell>
                    <Text
                      color={
                        mapping.sampleValue
                          ? "content.secondary"
                          : "content.tertiary"
                      }
                    >
                      {mapping.sampleValue || t("not-specified")}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>
                    <Text color="content.secondary">{mapping.mappedField}</Text>
                  </Table.Cell>
                </Table.Row>
              ))
            ) : (
              <Table.Row>
                <Table.Cell colSpan={3}>
                  <Text color="content.tertiary" fontSize="body.sm">
                    {t("no-field-mappings")}
                  </Text>
                </Table.Cell>
              </Table.Row>
            )}
          </Table.Body>
        </Table.Root>
      </Box>
      {isNiccdies && (
        <NiccdiesInventoryFieldTable
          t={t}
          numberFormat={numberFormat}
          overrides={niccdiesRefOverrides}
          onMappingChange={onMappingChange}
          example={
            data?.niccdiesMappings?.[0]
              ? {
                  sourceLabel: data.niccdiesMappings[0].sourceLabel,
                  value: data.niccdiesMappings[0].value,
                  gpcRef:
                    niccdiesRefOverrides[data.niccdiesMappings[0].rowKey] ??
                    data.niccdiesMappings[0].gpcRef,
                  gpcScope: data.niccdiesMappings[0].gpcScope,
                  mappingId: data.niccdiesMappings[0].mappingId,
                  year:
                    data.niccdiesMappings[0].year ??
                    data.inferredYearFromFile ??
                    null,
                }
              : null
          }
        />
      )}
    </Box>
  );
}
