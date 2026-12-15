/**
 * What the mitigation home (BR-M1) shows for each shift.
 *
 * From the bank (real, 14 Dec 2026): the shift, its sector, kind of change,
 * groups, implementation time and federal reference; the interventions with
 * their cost class, legal grade and co-benefits.
 *
 * Illustrative, because the method has not produced it yet: the reduction
 * potential (level and range) and therefore the order. The method orders
 * shifts by impact, feasibility and alignment; the weights, the impact
 * score and how cost and legal feasibility reach the shift are still open,
 * so the demo orders by reduction potential alone and says so.
 */
import type { CityFixture } from "./types";
import {
  INTERVENTION_BANK,
  SHIFT_BANK,
  type BankIntervention,
  type BankShift,
  type MitigationCoBenefit,
  type ShiftKind,
  type ShiftSector,
} from "./mitigationBank";

export type GpcSector =
  "stationary-energy" | "transportation" | "waste" | "ippu" | "afolu";
export const GPC_SECTORS: GpcSector[] = [
  "stationary-energy",
  "transportation",
  "waste",
  "ippu",
  "afolu",
];

/** The six sectors of the shift bank, in the order the method reviews them. */
export const SHIFT_SECTORS: ShiftSector[] = [
  "transport",
  "waste",
  "buildings",
  "energy",
  "industry",
  "land",
];
export const SHIFT_KINDS: ShiftKind[] = [
  "fuel-switch",
  "supply-mix",
  "mode-shift",
  "efficiency",
  "activity",
  "emission-factor",
];
export const MITIGATION_CO_BENEFITS: MitigationCoBenefit[] = [
  "air_quality",
  "public_health",
  "mobility_and_access_to_opportunities_and_services",
  "local_economic_development",
  "social_equity_and_community_capacity",
  "affordable_and_adequate_housing",
  "cross_cutting_with_adaptation",
];

/** Which inventory line a bank sector draws on, and how much of it. */
const SECTOR_SOURCE: Record<ShiftSector, { gpc: GpcSector; part: number }> = {
  transport: { gpc: "transportation", part: 1 },
  waste: { gpc: "waste", part: 1 },
  buildings: { gpc: "stationary-energy", part: 0.6 },
  energy: { gpc: "stationary-energy", part: 0.4 },
  industry: { gpc: "ippu", part: 1 },
  land: { gpc: "afolu", part: 1 },
};

/** Illustrative: the share of a sector one kind of change could avoid. */
const KIND_FACTOR: Record<ShiftKind, number> = {
  "supply-mix": 0.26,
  "fuel-switch": 0.22,
  "mode-shift": 0.15,
  "emission-factor": 0.12,
  efficiency: 0.1,
  activity: 0.08,
};

export type ReductionLevel = "high" | "medium" | "low";

export interface ShiftRow {
  shift: BankShift;
  sector: ShiftSector;
  gpc: GpcSector;
  /** The inventory line's share of the city's emissions, 0–1. */
  sectorShare: number;
  /** Illustrative. */
  reduction: ReductionLevel;
  /** Illustrative: t CO2e a year at full adoption, low and high. */
  reductionRange: [number, number];
  /** Place in the illustrative order. */
  rank: number;
  interventions: BankIntervention[];
  /** Present when any intervention delivers it; 2 = strong on at least one. */
  coBenefits: Partial<Record<MitigationCoBenefit, 1 | 2>>;
}

export function sectorShares(city: CityFixture): Record<GpcSector, number> {
  const by = city.inventory.bySector as Record<string, number>;
  const total = GPC_SECTORS.reduce((s, k) => s + (by[k] ?? 0), 0) || 1;
  return Object.fromEntries(
    GPC_SECTORS.map((k) => [k, (by[k] ?? 0) / total]),
  ) as Record<GpcSector, number>;
}

/**
 * Illustrative: how much of its kind's potential a shift carries, so the
 * demo's order reads plausibly (vehicles before vessels, the grid before
 * capture). Replaced by the method's impact score when it exists.
 */
const SHIFT_WEIGHT: Record<string, number> = {
  "tr-electrify": 1.3,
  "tr-mode": 1.5,
  "tr-eff": 1.2,
  "tr-fuel-switch": 0.1,
  "be-eff-electric": 1.6,
  "be-electrify": 1.1,
  "be-demand": 1.4,
  "be-solar": 0.5,
  "be-generator": 0.15,
  "be-district-cooling": 0.1,
  "be-district-heating": 0.1,
  "en-gridmix": 1.2,
  "en-localgen": 1.1,
  "en-heatmix": 0.1,
  "en-ccs": 0.2,
  "wa-site": 1.6,
  "wa-divert": 1.5,
  "ww-site": 0.8,
  "in-improve-fuel-efficiency": 1.4,
  "in-switch-heat": 1.1,
  "in-shift-steel-route": 0.3,
  "la-avoid-conversion": 1.5,
  "la-shift-vegetation": 1.2,
};

/** A stable 0.8–1.2 spread from the id, so shifts of a kind do not tie. */
function spread(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 997;
  return (0.8 + (h / 996) * 0.4) * (SHIFT_WEIGHT[id] ?? 0.8);
}

/** Two significant figures: a range is not a measurement. */
function round2(n: number): number {
  if (n <= 0) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / p) * p;
}

/** Every shift of the bank for the city, in the illustrative order. */
export function shiftRows(city: CityFixture): ShiftRow[] {
  const by = city.inventory.bySector as Record<string, number>;
  const total = GPC_SECTORS.reduce((s, k) => s + (by[k] ?? 0), 0) || 1;
  const shares = sectorShares(city);
  return SHIFT_BANK.map((shift) => {
    const source = SECTOR_SOURCE[shift.sector];
    const high =
      (by[source.gpc] ?? 0) *
      source.part *
      KIND_FACTOR[shift.kind] *
      spread(shift.id);
    const share = high / total;
    const interventions = shift.interventionIds.flatMap((id) =>
      INTERVENTION_BANK[id] ? [INTERVENTION_BANK[id]] : [],
    );
    const coBenefits: ShiftRow["coBenefits"] = {};
    for (const i of interventions)
      for (const [k, v] of Object.entries(i.coBenefits) as [
        MitigationCoBenefit,
        1 | 2,
      ][])
        if ((coBenefits[k] ?? 0) < v) coBenefits[k] = v;
    return {
      shift,
      sector: shift.sector,
      gpc: source.gpc,
      sectorShare: shares[source.gpc] ?? 0,
      reduction: (share >= 0.035
        ? "high"
        : share >= 0.012
          ? "medium"
          : "low") as ReductionLevel,
      reductionRange: [round2(high * 0.6), round2(high)] as [number, number],
      rank: 0,
      interventions,
      coBenefits,
    };
  })
    .sort((a, b) => b.reductionRange[1] - a.reductionRange[1])
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Strong benefits first, as C40 asked (30 Nov): order, not only a label. */
export function benefitsByStrength(
  coBenefits: Partial<Record<MitigationCoBenefit, 1 | 2>>,
): [MitigationCoBenefit, 1 | 2][] {
  return MITIGATION_CO_BENEFITS.flatMap((k) =>
    coBenefits[k] ? [[k, coBenefits[k]] as [MitigationCoBenefit, 1 | 2]] : [],
  ).sort((a, b) => b[1] - a[1]);
}
