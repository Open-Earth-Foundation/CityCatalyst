"use client";

import { TFunction } from "i18next";
import { Box, Card, NativeSelect, Table, Text } from "@chakra-ui/react";
import {
  NICCDIES_INVENTORY_TARGETS,
  NICCDIES_STRUCTURE_FIELDS,
  niccdiesEffectiveFieldMap,
  niccdiesFieldOverrideKey,
  type NiccdiesStructureFieldId,
} from "@/util/GHGI/niccdies-field-map";
import { formatNumber } from "@/util/helpers";

export type NiccdiesFieldExample = {
  sourceLabel?: string | null;
  value?: number | null;
  gpcRef?: string | null;
  gpcScope?: number | null;
  mappingId?: string | null;
  year?: number | null;
};

function exampleForField(
  id: NiccdiesStructureFieldId,
  example: NiccdiesFieldExample | null | undefined,
  t: TFunction,
  numberFormat?: string,
): string {
  if (id === "summaryLabel")
    return example?.sourceLabel?.trim() || t("not-specified");
  if (id === "summaryValue")
    return example?.value != null
      ? `${formatNumber(example.value, numberFormat)} tCO2e`
      : t("not-specified");
  if (id === "gpcRef") return example?.gpcRef?.trim() || t("not-specified");
  if (id === "scope")
    return example?.gpcScope != null
      ? String(example.gpcScope)
      : t("not-specified");
  if (id === "mappingId")
    return example?.mappingId?.trim() || t("not-specified");
  if (id === "year")
    return example?.year != null ? String(example.year) : t("not-specified");
  return t("not-specified");
}

export default function NiccdiesInventoryFieldTable({
  t,
  example,
  overrides,
  onMappingChange,
  numberFormat,
}: {
  t: TFunction;
  example?: NiccdiesFieldExample | null;
  overrides?: Record<string, string>;
  numberFormat?: string;
  onMappingChange?: (fieldId: string, inventoryKey: string) => void;
}) {
  const effective = niccdiesEffectiveFieldMap(overrides);
  const editable = typeof onMappingChange === "function";

  return (
    <Box mt={8}>
      <Text fontSize="headline.sm" fontWeight="bold" mb={2}>
        {t("niccdies-inventory-fields-heading")}
      </Text>
      <Text fontSize="body.md" color="content.tertiary" mb={4}>
        {t("niccdies-inventory-fields-description")}
      </Text>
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
              <Table.ColumnHeader>{t("field-name")}</Table.ColumnHeader>
              <Table.ColumnHeader>{t("example-value")}</Table.ColumnHeader>
              <Table.ColumnHeader>{t("map-to")}</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {NICCDIES_STRUCTURE_FIELDS.map((field) => {
              const mapped = effective[field.id];
              const isMapped = mapped !== "";
              return (
                <Table.Row key={field.id} h="72px">
                  <Table.Cell>
                    <Text fontWeight="medium">
                      {t(field.labelKey)}
                      {field.required && (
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
                    <Text color="content.secondary">
                      {exampleForField(field.id, example, t, numberFormat)}
                    </Text>
                  </Table.Cell>
                  <Table.Cell>
                    {editable ? (
                      <Box>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            value={mapped}
                            onChange={(event) =>
                              onMappingChange(
                                niccdiesFieldOverrideKey(field.id),
                                event.target.value,
                              )
                            }
                            borderColor={
                              !isMapped && field.required
                                ? "sentiment.negativeDefault"
                                : undefined
                            }
                          >
                            <option value="">
                              {t("select-option-to-map")}
                            </option>
                            {NICCDIES_INVENTORY_TARGETS.map((target) => (
                              <option key={target.key} value={target.key}>
                                {t(target.labelKey)}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                        {!isMapped && field.required && (
                          <Text
                            fontSize="body.sm"
                            color="sentiment.negativeDefault"
                            mt={1}
                          >
                            {t("needs-remapping")}
                          </Text>
                        )}
                      </Box>
                    ) : (
                      <Text color="content.secondary">
                        {mapped
                          ? t(
                              NICCDIES_INVENTORY_TARGETS.find(
                                (target) => target.key === mapped,
                              )?.labelKey ?? mapped,
                            )
                          : t("not-specified")}
                      </Text>
                    )}
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      </Card.Root>
    </Box>
  );
}
