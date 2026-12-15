import { Box, Table, Text } from "@chakra-ui/react";
import type { TFunction } from "i18next";
import type { ExtractedRowDisplay } from "@/util/types";
import type { ExtractionSummary } from "@/util/GHGI/extraction-summary";

type Props = {
  t: TFunction;
  notes: NonNullable<ExtractionSummary["visual"]>;
  rows: ExtractedRowDisplay[];
};

/** Source evidence is read-only. The existing row review owns any decisions. */
export default function PdfSourceNotes({ t, notes, rows }: Props) {
  const total = notes.reportedTotal;
  return (
    <Box mb={6} overflowWrap="anywhere">
      <details>
        <summary style={{ cursor: "pointer" }}>{t("pdf-source-notes")}</summary>
        <Text my={2} fontSize="body.sm">
          {t("pdf-source-original")}
        </Text>
        {notes.uncertainties.map((note, i) => (
          <Text key={i}>{note}</Text>
        ))}
        {notes.pageUncertainties.map(({ page, reason }, i) => (
          <Text key={i}>
            {t("import-review-col-page")} {page} · {reason}
          </Text>
        ))}
        <Table.ScrollArea maxH="24rem" mt={3}>
          <Table.Root size="sm" stickyHeader>
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>
                  {t("import-review-col-page")}
                </Table.ColumnHeader>
                <Table.ColumnHeader>
                  {t("import-review-col-text")}
                </Table.ColumnHeader>
                <Table.ColumnHeader>{t("pdf-source-value")}</Table.ColumnHeader>
                <Table.ColumnHeader>
                  {t("import-review-col-value")}
                </Table.ColumnHeader>
                <Table.ColumnHeader>
                  {t("import-review-col-reference")}
                </Table.ColumnHeader>
                <Table.ColumnHeader>{t("scope")}</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {total && (
                <Table.Row fontWeight="semibold">
                  <Table.Cell>{total.page ?? "—"}</Table.Cell>
                  <Table.Cell>
                    {t("pdf-reported-total")} · {total.label}
                    {total.uncertainty && <Text>{total.uncertainty}</Text>}
                  </Table.Cell>
                  <Table.Cell>
                    {total.printedValue ?? "—"} {total.unit}
                  </Table.Cell>
                  <Table.Cell>{total.valueT ?? "—"}</Table.Cell>
                  <Table.Cell colSpan={2} />
                </Table.Row>
              )}
              {rows.map((row, i) => (
                <Table.Row key={i}>
                  <Table.Cell>{row.page ?? "—"}</Table.Cell>
                  <Table.Cell>
                    {row.category}
                    {row.uncertainty && (
                      <Text color="sentiment.warningDefault">
                        {row.uncertainty}
                      </Text>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    {row.printedValue ?? "—"} {row.unit}
                  </Table.Cell>
                  <Table.Cell>
                    {row.totalCO2e ?? row.notationKey ?? "—"}
                  </Table.Cell>
                  <Table.Cell>{row.gpcRefNo ?? "—"}</Table.Cell>
                  <Table.Cell>{row.scope ?? "—"}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      </details>
    </Box>
  );
}
