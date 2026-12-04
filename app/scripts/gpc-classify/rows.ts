/**
 * Reads the rows of a saved agent envelope that came with no GPC reference,
 * together with every quote the agent saved for that row's fields (CC-1378).
 * The quotes are the only evidence the classifier may cite.
 */

export type Evidence = { pdfPage: number; quote: string };

export type NullRefRow = {
  rowIndex: number;
  sourceLabel: string;
  valueT: number | null;
  scope: 1 | 2 | 3 | null;
  notationKey: string | null;
  evidence: Evidence[];
};

type EnvelopeRow = {
  source_label: string;
  gpc_ref: string | null;
  scope: 1 | 2 | 3 | null;
  emissions_tco2e: number | null;
  notation_key: string | null;
};

type Field = {
  field_id: string;
  observations?: {
    evidence?: { pdf_page: number; quote: string | null }[];
  }[];
};

type Envelope = {
  result: { data: { rows: EnvelopeRow[] }; fields?: Field[] };
};

/** Every distinct non-empty quote saved for row `rowIndex`, in field order. */
function rowEvidence(fields: Field[], rowIndex: number): Evidence[] {
  const prefix = `/rows/${rowIndex}/`;
  const seen = new Set<string>();
  const evidence: Evidence[] = [];
  for (const field of fields) {
    if (!field.field_id.startsWith(prefix)) continue;
    for (const observation of field.observations ?? []) {
      for (const item of observation.evidence ?? []) {
        const quote = item.quote ?? "";
        if (quote.trim() === "") continue;
        const id = `${item.pdf_page}\u0000${quote}`;
        if (seen.has(id)) continue;
        seen.add(id);
        evidence.push({ pdfPage: item.pdf_page, quote });
      }
    }
  }
  return evidence;
}

export function nullRefRows(envelope: unknown): NullRefRow[] {
  const { data, fields = [] } = (envelope as Envelope).result;
  return data.rows.flatMap((row, rowIndex) =>
    row.gpc_ref === null
      ? [
          {
            rowIndex,
            sourceLabel: row.source_label,
            valueT: row.emissions_tco2e,
            scope: row.scope,
            notationKey: row.notation_key,
            evidence: rowEvidence(fields, rowIndex),
          },
        ]
      : [],
  );
}
