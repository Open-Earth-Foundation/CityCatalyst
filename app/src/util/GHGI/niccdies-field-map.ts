/** NICCDIES template fields the mapping UI binds to inventory columns. */

export const NICCDIES_FIELD_OVERRIDE_PREFIX = "niccdiesField:";

export function niccdiesFieldOverrideKey(fieldId: string): string {
  return `${NICCDIES_FIELD_OVERRIDE_PREFIX}${fieldId}`;
}

export type NiccdiesStructureFieldId =
  | "summaryLabel"
  | "summaryValue"
  | "gpcRef"
  | "scope"
  | "mappingId"
  | "year";

export type NiccdiesInventoryTargetKey =
  | "gpcRefNo"
  | "scope"
  | "year"
  | "totalCO2e"
  | "activityType"
  | "activityAmount"
  | "activityUnit"
  | "methodology"
  | "activityDataSource"
  | "sector"
  | "subsector"
  | "co2"
  | "ch4"
  | "n2o"
  | "notationKey";

export const NICCDIES_STRUCTURE_FIELDS: Array<{
  id: NiccdiesStructureFieldId;
  labelKey: string;
  defaultMap: NiccdiesInventoryTargetKey | "";
  required: boolean;
  exampleKind: NiccdiesStructureFieldId;
}> = [
  {
    id: "summaryLabel",
    labelKey: "niccdies-field-summary-label",
    defaultMap: "activityDataSource",
    required: true,
    exampleKind: "summaryLabel",
  },
  {
    id: "summaryValue",
    labelKey: "niccdies-field-summary-value",
    defaultMap: "totalCO2e",
    required: true,
    exampleKind: "summaryValue",
  },
  {
    id: "gpcRef",
    labelKey: "niccdies-field-gpc-ref",
    defaultMap: "gpcRefNo",
    required: true,
    exampleKind: "gpcRef",
  },
  {
    id: "scope",
    labelKey: "niccdies-field-scope",
    defaultMap: "scope",
    required: true,
    exampleKind: "scope",
  },
  {
    id: "mappingId",
    labelKey: "niccdies-field-mapping-id",
    defaultMap: "activityType",
    required: true,
    exampleKind: "mappingId",
  },
  {
    id: "year",
    labelKey: "niccdies-field-year",
    defaultMap: "year",
    required: true,
    exampleKind: "year",
  },
];

export const NICCDIES_INVENTORY_TARGETS: Array<{
  key: NiccdiesInventoryTargetKey;
  labelKey: string;
}> = [
  { key: "gpcRefNo", labelKey: "niccdies-maps-to-gpc-ref" },
  { key: "scope", labelKey: "scope" },
  { key: "year", labelKey: "year" },
  { key: "totalCO2e", labelKey: "niccdies-maps-to-total-co2e" },
  { key: "activityType", labelKey: "niccdies-maps-to-activity-type" },
  { key: "activityAmount", labelKey: "niccdies-maps-to-activity-amount" },
  { key: "activityUnit", labelKey: "niccdies-maps-to-activity-unit" },
  { key: "methodology", labelKey: "niccdies-maps-to-methodology" },
  { key: "activityDataSource", labelKey: "niccdies-maps-to-source" },
  { key: "sector", labelKey: "sector" },
  { key: "subsector", labelKey: "subsector" },
  { key: "co2", labelKey: "niccdies-maps-to-co2" },
  { key: "ch4", labelKey: "niccdies-maps-to-ch4" },
  { key: "n2o", labelKey: "niccdies-maps-to-n2o" },
  { key: "notationKey", labelKey: "niccdies-maps-to-notation" },
];

export function niccdiesEffectiveFieldMap(
  overrides?: Record<string, string> | null,
): Record<NiccdiesStructureFieldId, string> {
  const out = {} as Record<NiccdiesStructureFieldId, string>;
  for (const field of NICCDIES_STRUCTURE_FIELDS) {
    const override = overrides?.[niccdiesFieldOverrideKey(field.id)]?.trim();
    out[field.id] = override ?? field.defaultMap;
  }
  return out;
}

export function niccdiesStructureFieldsMapped(
  overrides?: Record<string, string> | null,
): boolean {
  const effective = niccdiesEffectiveFieldMap(overrides);
  return NICCDIES_STRUCTURE_FIELDS.every(
    (field) => !field.required || Boolean(effective[field.id]),
  );
}
