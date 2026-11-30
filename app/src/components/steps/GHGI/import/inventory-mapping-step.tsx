"use client";

import { TFunction } from "i18next";
import {
  Box,
  Card,
  Heading,
  Icon,
  NativeSelect,
  Spinner,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react";
import { MdError, MdWarning } from "react-icons/md";
import { api } from "@/services/api";
import type { ColumnInfo, RequiredMappingOption } from "@/util/types";
import ImportRowIssues from "./import-row-issues";
import NiccdiesInventoryFieldTable from "./niccdies-inventory-field-table";
import type { ImportRowDecision } from "./import-row-decisions";
import { formatNumber } from "@/util/helpers";

const MANDATORY_KEYS = new Set([
  "gpcRefNo",
  "sector",
  "subsector",
  "activityAmount",
]);

const EMISSION_FACTOR_KEYS = new Set([
  "emissionFactorCO2",
  "emissionFactorCH4",
  "emissionFactorN2O",
  "emissionFactorTotalCO2e",
]);

interface InventoryMappingStepProps {
  t: TFunction;
  lng: string;
  cityId: string;
  cityName?: string;
  inventoryId: string;
  importedFileId: string;
  mappingOverrides: Record<string, string>;
  /** Per-row decisions on rows held for review. */
  rowDecisions: Record<string, ImportRowDecision>;
  onRowDecision: (rowIndex: number, decision: ImportRowDecision | null) => void;
  onMappingChange: (columnName: string, mappedKey: string) => void;
  canContinue: boolean;
}

export default function InventoryMappingStep({
  t,
  lng,
  cityId,
  cityName,
  inventoryId,
  importedFileId,
  mappingOverrides,
  rowDecisions,
  onRowDecision,
  onMappingChange,
  canContinue,
}: InventoryMappingStepProps) {
  const { data: userInfo } = api.useGetUserInfoQuery();
  const numberFormat = userInfo?.numberFormat;
  const { data, isLoading } = api.useGetImportStatusQuery(
    { cityId, inventoryId, importedFileId },
    { skip: !cityId || !inventoryId || !importedFileId },
  );

  const columns: ColumnInfo[] = data?.columnMappings?.columns || [];
  const requiredMappings: RequiredMappingOption[] =
    data?.columnMappings?.requiredMappings || [];
  const isNiccdies = data?.isNICCDIES === true;
  const niccdiesRows = data?.niccdiesMappings ?? [];
  const niccdiesChoices = data?.niccdiesGpcChoices ?? [];

  const getKeyForLabel = (label: string | null): string => {
    if (!label) return "";
    return requiredMappings.find((r) => r.label === label)?.key ?? "";
  };

  const formatExampleValue = (col: ColumnInfo): string | null => {
    if (!col.exampleValue) return null;
    if (EMISSION_FACTOR_KEYS.has(getKeyForLabel(col.interpretedAs))) {
      const num = parseFloat(col.exampleValue);
      if (!isNaN(num)) {
        const tonnes = num / 1000;
        const formatted =
          tonnes < 0.0001
            ? tonnes.toExponential(2)
            : parseFloat(tonnes.toFixed(4)).toString();
        return `${formatted} mtCO₂e`;
      }
    }
    return col.exampleValue;
  };

  const getEffectiveKey = (col: ColumnInfo): string => {
    if (col.columnName in mappingOverrides)
      return mappingOverrides[col.columnName];
    return getKeyForLabel(col.interpretedAs);
  };

  const isMandatoryColumn = (col: ColumnInfo): boolean => {
    const autoKey = getKeyForLabel(col.interpretedAs);
    const overrideKey = mappingOverrides[col.columnName] ?? "";
    return MANDATORY_KEYS.has(autoKey) || MANDATORY_KEYS.has(overrideKey);
  };

  const hasUnmappedColumns = columns.some((col) => getEffectiveKey(col) === "");

  const sortedColumns = [...columns].sort((a, b) => {
    const aReq = isMandatoryColumn(a) ? 0 : 1;
    const bReq = isMandatoryColumn(b) ? 0 : 1;
    if (aReq !== bReq) return aReq - bReq;
    return (b.interpretedAs ? 1 : 0) - (a.interpretedAs ? 1 : 0);
  });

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
          <Text
            fontSize="display.sm"
            fontWeight="bold"
            color="content.tertiary"
          >
            {t("inventory-mapping-heading")}
          </Text>
          <Text fontSize="body.lg" color="content.tertiary">
            {t("inventory-mapping-description")}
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
              {t("loading-validation-results")}
            </Text>
          </VStack>
        </Card.Root>
      </Box>
    );
  }

  return (
    <Box w="full">
      <Box display="flex" flexDir="column" gap="24px" mb={6}>
        {cityName && (
          <Text fontSize="body.md" color="content.tertiary" fontWeight="medium">
            {cityName}
          </Text>
        )}
        <Text fontSize="display.sm" fontWeight="bold">
          {t("inventory-mapping-heading")}
        </Text>
        <Text fontSize="body.lg" color="content.tertiary">
          {t(
            isNiccdies
              ? "niccdies-mapping-description"
              : "inventory-mapping-description",
          )}
        </Text>
      </Box>

      {!canContinue && (
        <Box
          bg="sentiment.negativeOverlay"
          border="1px solid"
          borderColor="sentiment.negativeDefault"
          borderRadius="md"
          p={4}
          mb={6}
          display="flex"
          alignItems="flex-start"
          gap="12px"
        >
          <Icon
            as={MdError}
            boxSize={5}
            color="sentiment.negativeDefault"
            mt="2px"
            flexShrink={0}
          />
          <Box>
            <Text
              fontWeight="semibold"
              color="sentiment.negativeDefault"
              fontSize="body.md"
            >
              {t("required-fields-not-mapped")}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {t(
                isNiccdies
                  ? "niccdies-required-unmapped"
                  : "required-fields-not-mapped-description",
              )}
            </Text>
          </Box>
        </Box>
      )}

      {canContinue && hasUnmappedColumns && (
        <Box
          bg="sentiment.warningOverlay"
          border="1px solid"
          borderColor="sentiment.warningDefault"
          borderRadius="md"
          p={4}
          mb={6}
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
              {t("some-columns-need-mapping")}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {t("some-columns-need-mapping-description")}
            </Text>
          </Box>
        </Box>
      )}

      {canContinue && !isNiccdies && (
        <ImportRowIssues
          t={t}
          lng={lng}
          cityId={cityId}
          inventoryId={inventoryId}
          importedFileId={importedFileId}
          mappingOverrides={{ columnMappings: mappingOverrides, rowDecisions }}
          onRowDecision={onRowDecision}
        />
      )}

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
            {isNiccdies
              ? niccdiesRows.map((row) => {
                  const effectiveRef =
                    mappingOverrides[row.rowKey] ?? row.gpcRef ?? "";
                  const isMapped = effectiveRef.trim() !== "";
                  const choice = niccdiesChoices.find(
                    (item) => item.gpcRef === effectiveRef,
                  );
                  const scope = choice?.gpcScope ?? row.gpcScope;
                  return (
                    <Table.Row key={row.rowKey}>
                      <Table.Cell>
                        <Text fontWeight="medium">
                          {row.sourceLabel}
                          <Text
                            as="span"
                            color="sentiment.negativeDefault"
                            ml="2px"
                          >
                            {" *"}
                          </Text>
                        </Text>
                        {row.mappingId && (
                          <Text fontSize="body.sm" color="content.tertiary">
                            {t("niccdies-mapping-id")} {row.mappingId}
                            {scope != null ? ` · ${t("scope")} ${scope}` : ""}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <Text color="content.secondary">
                          {formatNumber(row.value, numberFormat)} tCO2e
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Box>
                          <NativeSelect.Root>
                            <NativeSelect.Field
                              value={effectiveRef}
                              onChange={(e) =>
                                onMappingChange(row.rowKey, e.target.value)
                              }
                              borderColor={
                                !isMapped
                                  ? "sentiment.negativeDefault"
                                  : undefined
                              }
                            >
                              <option value="">
                                {t("select-option-to-map")}
                              </option>
                              {niccdiesChoices.map((item) => (
                                <option key={item.gpcRef} value={item.gpcRef}>
                                  {item.gpcRef} ({t("scope")} {item.gpcScope})
                                </option>
                              ))}
                            </NativeSelect.Field>
                            <NativeSelect.Indicator />
                          </NativeSelect.Root>
                          {!isMapped && (
                            <Text
                              fontSize="body.sm"
                              color="sentiment.negativeDefault"
                              mt={1}
                            >
                              {t("needs-remapping")}
                            </Text>
                          )}
                        </Box>
                      </Table.Cell>
                    </Table.Row>
                  );
                })
              : sortedColumns.map((col, index) => {
              const effectiveKey = getEffectiveKey(col);
              const isMapped = effectiveKey !== "";
              const isMandatory = isMandatoryColumn(col);

              return (
                <Table.Row key={index}>
                  <Table.Cell>
                    <Text fontWeight="medium">
                      {col.columnName}
                      {isMandatory && (
                        <Text
                          as="span"
                          color="sentiment.negativeDefault"
                          ml="2px"
                        >
                          {" *"}
                        </Text>
                      )}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>
                    {(() => {
                      const displayValue = formatExampleValue(col);
                      return (
                        <Text
                          color={
                            displayValue
                              ? "content.secondary"
                              : "content.tertiary"
                          }
                        >
                          {displayValue || t("not-specified")}
                        </Text>
                      );
                    })()}
                  </Table.Cell>
                  <Table.Cell>
                    <Box>
                      <NativeSelect.Root>
                        <NativeSelect.Field
                          value={effectiveKey}
                          onChange={(e) =>
                            onMappingChange(col.columnName, e.target.value)
                          }
                          borderColor={
                            !isMapped && isMandatory
                              ? "sentiment.negativeDefault"
                              : !isMapped
                                ? "sentiment.warningDefault"
                                : undefined
                          }
                        >
                          <option value="">{t("select-option-to-map")}</option>
                          {requiredMappings.map((m) => (
                            <option key={m.key} value={m.key}>
                              {m.label}
                            </option>
                          ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                      {!isMapped && (
                        <Text
                          fontSize="body.sm"
                          color={
                            isMandatory
                              ? "sentiment.negativeDefault"
                              : "sentiment.warningDefault"
                          }
                          mt={1}
                        >
                          {t("needs-remapping")}
                        </Text>
                      )}
                    </Box>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Card.Root>
      {isNiccdies && (
        <NiccdiesInventoryFieldTable
          t={t}
          numberFormat={numberFormat}
          overrides={mappingOverrides}
          onMappingChange={onMappingChange}
          example={
            niccdiesRows[0]
              ? {
                  sourceLabel: niccdiesRows[0].sourceLabel,
                  value: niccdiesRows[0].value,
                  gpcRef:
                    mappingOverrides[niccdiesRows[0].rowKey] ??
                    niccdiesRows[0].gpcRef,
                  gpcScope: niccdiesRows[0].gpcScope,
                  mappingId: niccdiesRows[0].mappingId,
                  year:
                    niccdiesRows[0].year ?? data?.inferredYearFromFile ?? null,
                }
              : null
          }
        />
      )}
    </Box>
  );
}
