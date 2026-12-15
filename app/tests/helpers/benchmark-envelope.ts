import type {
  EnvelopeRow,
  ReadEnvelope,
} from "@/backend/ingestion-benchmark/pipelines/rows-dir";

export const envelopeRow = (over: Partial<EnvelopeRow> = {}): EnvelopeRow => ({
  source_label: "Synthetic label",
  gpc_ref: "I.1.1",
  scope: 1,
  emissions_tco2e: 10,
  notation_key: null,
  row_role: "emission",
  total_inclusion: "included",
  scope_basis: "explicit",
  ...over,
});

export const readEnvelope = (
  rows: EnvelopeRow[],
  over: Partial<ReadEnvelope> = {},
  data: Partial<ReadEnvelope["data"]> = {},
): ReadEnvelope => ({
  data: {
    reporting_year: 2020,
    reported_total_tco2e: 100,
    total_basis: "basis",
    reported_gross_total_tco2e: 110,
    reported_net_total_tco2e: 90,
    reported_removals_tco2e: 20,
    total_kind: "gross",
    reconciliation_tolerance_tco2e: null,
    rows,
    ...data,
  },
  usage: {},
  executionStatus: "completed",
  info: {
    id: "precomputed",
    study: null,
    stage: null,
    mode: null,
    version: null,
  },
  costUsd: null,
  sourcePdfSha256: null,
  ...over,
});
