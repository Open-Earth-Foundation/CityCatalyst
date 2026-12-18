/**
 * CC-1287 mapping encoded as constants (M01–M32, keyword rules, NE defaults).
 * A Summary-Overall label maps a row only when it matches exactly (R01).
 * Labels shared by several mapping ids (mobile, Elec-Other, wastewater) are
 * split from the calc tab, not by substring.
 */

export type NiccdiesFlow = "emission" | "removal";

export interface NiccdiesMappingRow {
  id: string;
  category: string;
  summaryLabel: string | null;
  gpcRef: string;
  gpcScope: number;
  flow: NiccdiesFlow;
  excludedFromTotals: boolean;
}

export interface NiccdiesKeywordRule {
  id: string;
  order: number;
  pattern: RegExp | null;
  mappingId: string;
  gpcRef: string;
  gpcScope: number;
  reviewFlag?: string;
}

function n(value: string): string {
  return value.toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim();
}

export function niccdiesNormalizeLabel(value: string): string {
  return n(value);
}

/**
 * Summary rows whose label belongs to one GPC ref, plus the split ids that
 * share a label and are applied from a calc tab (summaryLabel null).
 */
export const NICCDIES_MAPPINGS: NiccdiesMappingRow[] = [
  {
    id: "M01",
    category: "Residential stationary fuel use",
    summaryLabel:
      "GHG Emissions from Community-Level Residential Stationary Fuel Use",
    gpcRef: "I.1.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M02",
    category: "Commercial stationary fuel use",
    summaryLabel:
      "GHG Emissions from Community-Level Commercial Stationary Fuel Use",
    gpcRef: "I.2.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M04",
    category: "Mobile combustion, fuel-based (fuel sales)",
    summaryLabel: "GHG Emissions from Community Mobile Combustion",
    gpcRef: "II.1.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M08",
    category: "Purchased electricity, residential",
    summaryLabel:
      "GHG Emissions from Purchased Electricity at Community-Level Residential Sites",
    gpcRef: "I.1.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M09",
    category: "Purchased electricity, commercial",
    summaryLabel:
      "GHG Emissions from Purchased Electricity at Community-Level Commercial Sites",
    gpcRef: "I.2.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M12",
    category: "Purchased electricity, all other",
    summaryLabel:
      "GHG Emissions from Purchased Electricity at Community-Level for All Other Sources",
    gpcRef: "I.6.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M15",
    category: "Crops",
    summaryLabel: "GHG Emissions from Community-Level Agriculture (Crops)",
    gpcRef: "V.3",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M17",
    category: "Livestock",
    summaryLabel: "GHG Emissions from Community-Level Agriculture (Livestock)",
    gpcRef: "V.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M18",
    category: "Solid waste disposal, IPCC FOD",
    summaryLabel: "GHG Emissions from Solid Waste Disposal - IPCC FOD Method",
    gpcRef: "III.1.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M19",
    category: "Solid waste disposal, ICLEI landfill, inside",
    summaryLabel:
      "GHG Emissions from Solid Waste Disposal - Inside LGU Geopolitical Boundaries (ICLEI)",
    gpcRef: "III.1.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M20",
    category: "Solid waste disposal, ICLEI landfill, outside",
    summaryLabel:
      "GHG Emissions from Solid Waste Disposal - Outside LGU Geopolitical Boundaries (ICLEI)",
    gpcRef: "III.1.2",
    gpcScope: 3,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M21",
    category: "Biological treatment",
    summaryLabel: "GHG Emissions from Other Solid Waste Treatment (ICLEI)",
    gpcRef: "III.2.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M23",
    category: "Open burning of solid waste",
    summaryLabel: "GHG Emissions from Solid Waste Open Burning (ICLEI)",
    gpcRef: "III.3.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M24",
    category: "Wastewater, own LGU",
    summaryLabel: "GHG Emissions from Wastewater Treatment and Discharge",
    gpcRef: "III.4.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M27",
    category: "Industrial processes",
    summaryLabel: "GHG Emissions from Industrial Processes and Product Use",
    gpcRef: "IV.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M28",
    category: "Forestry emissions",
    summaryLabel: "GHG Emissions from Forestry and Land Use",
    gpcRef: "V.3",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M31",
    category: "Forestry removals",
    summaryLabel: "GHG Removal from Sink",
    gpcRef: "V.2",
    gpcScope: 1,
    flow: "removal",
    excludedFromTotals: false,
  },
  {
    id: "M05",
    category: "Mobile combustion, aviation fuel",
    summaryLabel: null,
    gpcRef: "II.4.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M06",
    category: "Mobile combustion, marine fuel",
    summaryLabel: null,
    gpcRef: "II.3.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M07",
    category: "Agricultural machinery",
    summaryLabel: null,
    gpcRef: "I.5.1",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M10",
    category: "Purchased electricity, industrial",
    summaryLabel: null,
    gpcRef: "I.3.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M11",
    category: "Purchased electricity, street lights and public buildings",
    summaryLabel: null,
    gpcRef: "I.2.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M13",
    category: "Purchased electricity, rail",
    summaryLabel: null,
    gpcRef: "II.2.2",
    gpcScope: 2,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M14",
    category: "Purchased electricity, system losses",
    summaryLabel: null,
    gpcRef: "I.6.3",
    gpcScope: 3,
    flow: "emission",
    excludedFromTotals: false,
  },
  {
    id: "M25",
    category: "Wastewater, received from other LGUs",
    summaryLabel: null,
    gpcRef: "III.4.3",
    gpcScope: 1,
    flow: "emission",
    excludedFromTotals: true,
  },
  {
    id: "M26",
    category: "Wastewater, treated outside the LGU",
    summaryLabel: null,
    gpcRef: "III.4.2",
    gpcScope: 3,
    flow: "emission",
    excludedFromTotals: false,
  },
];

export const NICCDIES_KEYWORD_RULES: NiccdiesKeywordRule[] = [
  {
    id: "KW00",
    order: 1,
    pattern: /loss/i,
    mappingId: "M14",
    gpcRef: "I.6.3",
    gpcScope: 3,
  },
  {
    id: "KW01",
    order: 2,
    pattern: /\b(mrt|lrt|rail|train|tram)\b/i,
    mappingId: "M13",
    gpcRef: "II.2.2",
    gpcScope: 2,
  },
  {
    id: "KW02",
    order: 3,
    pattern: /public (building|facilit)/i,
    mappingId: "M11",
    gpcRef: "I.2.2",
    gpcScope: 2,
  },
  {
    id: "KW03",
    order: 4,
    pattern: /street ?light|public light|highway light/i,
    mappingId: "M11",
    gpcRef: "I.2.2",
    gpcScope: 2,
  },
  {
    id: "KW04",
    order: 5,
    pattern: /industr|factory|manufactur/i,
    mappingId: "M10",
    gpcRef: "I.3.2",
    gpcScope: 2,
  },
  {
    id: "KW05",
    order: 6,
    pattern: /water|pump|sewer|wastewater/i,
    mappingId: "M12",
    gpcRef: "I.6.2",
    gpcScope: 2,
  },
  {
    id: "KW99",
    order: 99,
    pattern: null,
    mappingId: "M12",
    gpcRef: "I.6.2",
    gpcScope: 2,
    reviewFlag: "unclassified_electricity",
  },
];

/** GPC refs the template cannot produce (R15). Never write NO. */
export const NICCDIES_NE_REFS: readonly string[] = [
  "I.1.3",
  "I.2.3",
  "I.3.1",
  "I.3.3",
  "I.4.1",
  "I.4.2",
  "I.4.3",
  "I.4.4",
  "I.5.2",
  "I.5.3",
  "I.6.1",
  "I.7.1",
  "I.8.1",
  "II.1.2",
  "II.1.3",
  "II.2.1",
  "II.2.3",
  "II.3.2",
  "II.3.3",
  "II.4.2",
  "II.4.3",
  "II.5.1",
  "II.5.2",
  "III.1.3",
  "III.2.2",
  "III.2.3",
  "III.3.2",
  "III.3.3",
  "IV.2",
  "VI.1",
];

const SKIP_SUMMARY =
  /total scope|total emissions|overall carbon|uncertainty|gwp used|global warming/i;

export function isNiccdiesTemplateTotalLabel(label: string): boolean {
  return SKIP_SUMMARY.test(n(label));
}

export function matchNiccdiesSummaryMapping(
  label: string,
): NiccdiesMappingRow | undefined {
  const needle = n(label);
  if (!needle || isNiccdiesTemplateTotalLabel(needle)) return undefined;
  return NICCDIES_MAPPINGS.find(
    (row) => row.summaryLabel != null && n(row.summaryLabel) === needle,
  );
}

/** Summary echo of Scope 3 wastewater. It is not an M24 label (R02). */
export function isNiccdiesWastewaterOtherSourcesLabel(label: string): boolean {
  const text = n(label);
  return (
    text.includes("wastewater treatment and discharge") &&
    text.includes("other source")
  );
}

export function niccdiesMappingById(
  id: string,
): NiccdiesMappingRow | undefined {
  return NICCDIES_MAPPINGS.find((row) => row.id === id);
}

/**
 * Mobile data row. Agricultural machinery (priority 1) beats fuel type,
 * and aviation / marine fuels (priority 2) beat the road-fuel default.
 */
export function classifyNiccdiesMobile(text: string): NiccdiesMappingRow {
  const hay = text.toLowerCase();
  if (/agricultural machinery|land preparation|post-?harvest/.test(hay)) {
    return niccdiesMappingById("M07")!;
  }
  if (/aviation gasoline|jet fuel/.test(hay)) {
    return niccdiesMappingById("M05")!;
  }
  if (/residual fuel oil/.test(hay)) {
    return niccdiesMappingById("M06")!;
  }
  return niccdiesMappingById("M04")!;
}

export function matchElecOtherKeyword(text: string): NiccdiesKeywordRule {
  const rules = [...NICCDIES_KEYWORD_RULES].sort((a, b) => a.order - b.order);
  for (const rule of rules) {
    if (rule.pattern && rule.pattern.test(text)) return rule;
  }
  return rules[rules.length - 1];
}

/** Distinct GPC refs the mapping table can assign (dropdown on the mapping step). */
export function niccdiesGpcChoices(): Array<{
  gpcRef: string;
  gpcScope: number;
}> {
  const seen = new Set<string>();
  const out: Array<{ gpcRef: string; gpcScope: number }> = [];
  for (const row of NICCDIES_MAPPINGS) {
    if (seen.has(row.gpcRef)) continue;
    seen.add(row.gpcRef);
    out.push({ gpcRef: row.gpcRef, gpcScope: row.gpcScope });
  }
  return out;
}

export function niccdiesScopeForRef(gpcRef: string): number | null {
  return (
    NICCDIES_MAPPINGS.find((row) => row.gpcRef === gpcRef)?.gpcScope ?? null
  );
}
