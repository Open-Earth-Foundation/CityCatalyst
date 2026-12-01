"use client";

import type { ReactNode } from "react";
import { TFunction } from "i18next";
import { Badge, Box, Card, HStack, NativeSelect, Text } from "@chakra-ui/react";
import { MdWarning } from "react-icons/md";
import { Button } from "@/components/ui/button";
import type { ImportRowReview } from "@/util/types";
import type { ImportRowDecision } from "./import-row-decisions";
import { scopeFromLabel } from "@/util/GHGI/gpc-ref-resolver";

interface ImportReviewRowsProps {
  t: TFunction;
  /** UI language, used to format numbers. */
  lng: string;
  fileId: string;
  rows: ImportRowReview[];
  onDecide: (rowIndex: number, decision: ImportRowDecision | null) => void;
}

/** Extraction could not confirm the row on its page: keep or skip only. */
const isUnconfirmed = (row: ImportRowReview) =>
  row.issue === "value-unconfirmed" ||
  row.issue === "unit-unconfirmed" ||
  row.issue === "year-unconfirmed";

/** A value in tonnes CO2e, formatted in the UI language. */
function formatTonnes(lng: string, value: number): string {
  return `${value.toLocaleString(lng)} tCO2e`;
}

/** What the user decided on, so the server can tell a stale decision. */
const seen = (row: ImportRowReview, fileId: string) => ({
  decisionFileId: fileId,
  decisionToken: row.decisionToken ?? "",
  decisionRef: row.suggestedRefNo,
  decisionScope: row.scope,
  decisionValue: row.value,
});

function ContextLine({ label, value }: { label: string; value: string }) {
  return (
    <Text fontSize="body.sm" color="content.secondary">
      <Text as="span" fontWeight="medium">
        {label}:
      </Text>{" "}
      {value}
    </Text>
  );
}

function Cell({
  caption,
  children,
}: {
  caption?: string;
  children: ReactNode;
}) {
  return (
    <Box minW={0}>
      {caption && (
        <Text fontSize="body.sm" color="content.tertiary">
          {caption}
        </Text>
      )}
      <Text fontSize="body.md">{children}</Text>
    </Box>
  );
}

/** The row's content: page, text, sector, value, reference and scope. */
function RowContent({
  t,
  lng,
  row,
}: {
  t: TFunction;
  lng: string;
  row: ImportRowReview;
}) {
  const sector = [row.sector, row.subsector].filter(Boolean).join(" > ");
  const shownScope =
    row.scopeOrigin === "reference" ? row.finalScope : row.scope;
  const scopeNumber = scopeFromLabel(shownScope);
  // A row with no scope shows only why; the stated text adds nothing.
  const scopeText =
    row.scopeOrigin === "not-applicable"
      ? null
      : scopeNumber != null
        ? t("import-review-scope", { scope: scopeNumber })
        : shownScope?.trim() || null;
  return (
    <Box
      display="grid"
      gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))"
      gap="8px 16px"
    >
      <Cell caption={t("import-review-col-page")}>{row.page ?? "—"}</Cell>
      <Cell caption={t("import-review-col-text")}>
        {row.category || row.activityType || "—"}
      </Cell>
      <Cell caption={t("import-review-col-sector")}>{sector || "—"}</Cell>
      <Cell caption={t("import-review-col-value")}>
        {row.value != null
          ? formatTonnes(lng, row.value)
          : (row.notationKey ?? "—")}
      </Cell>
      <Cell caption={t("import-review-col-reference")}>
        <Text as="span" fontWeight="medium">
          {row.suggestedRefNo}
        </Text>
      </Cell>
      <Cell caption={t("import-review-col-scope")}>
        {[scopeText, t(`import-scope-origin-${row.scopeOrigin}`)]
          .filter(Boolean)
          .join(" · ")}
      </Cell>
    </Box>
  );
}

function SourceContext({ t, row }: { t: TFunction; row: ImportRowReview }) {
  if (!row.quote && !row.source) {
    return (
      <Text fontSize="body.sm" color="content.tertiary">
        {t("import-review-no-context")}
      </Text>
    );
  }
  return (
    <>
      {row.quote && (
        <HStack gap="8px" alignItems="flex-start">
          <Text fontSize="body.sm" color="content.secondary">
            &ldquo;{row.quote}&rdquo;
          </Text>
          {/* Whether the text exists, never whether it justifies the reference. */}
          <Badge colorPalette="gray" flexShrink={0}>
            {t(
              row.quoteFound === null
                ? "import-review-quote-unchecked"
                : row.quoteFound
                  ? "import-review-quote-found"
                  : "import-review-quote-not-found",
            )}
          </Badge>
        </HStack>
      )}
      {row.source && (
        <ContextLine label={t("import-review-table")} value={row.source} />
      )}
    </>
  );
}

/**
 * Rows the import cannot complete without a user decision. Nothing here
 * suggests an answer: the user keeps the reference, chooses another, or skips.
 */
export default function ImportReviewRows({
  t,
  lng,
  fileId,
  rows,
  onDecide,
}: ImportReviewRowsProps) {
  if (rows.length === 0) return null;
  const pendingCount = rows.filter((row) => !row.decision).length;

  return (
    <Card.Root
      mb={6}
      shadow="none"
      borderWidth="1px"
      borderColor={
        pendingCount > 0 ? "sentiment.warningDefault" : "border.default"
      }
      borderRadius="lg"
      data-testid="import-review-rows"
    >
      <Box p={4}>
        <HStack gap="12px" alignItems="flex-start">
          <MdWarning size={20} />
          <Box>
            <Text fontWeight="semibold" fontSize="body.md">
              {t("import-review-title", { count: pendingCount })}
            </Text>
            <Text fontSize="body.sm" color="content.secondary" mt={1}>
              {t("import-review-description")}
            </Text>
          </Box>
        </HStack>
      </Box>
      {rows.map((row) => (
        <Box
          key={row.rowIndex}
          p={4}
          borderTopWidth="1px"
          borderColor="border.default"
          data-testid="import-review-row"
        >
          <RowContent t={t} lng={lng} row={row} />
          {row.expectedScope != null && (
            <Text fontSize="body.sm" color="sentiment.negativeDefault">
              {t("import-review-conflict", {
                reference: row.suggestedRefNo,
                expected: row.expectedScope,
                stated: row.scope,
              })}
            </Text>
          )}
          {isUnconfirmed(row) && (
            <Text fontSize="body.sm" color="sentiment.warningDefault">
              {row.page != null
                ? t(`import-row-issue-${row.issue}`, { page: row.page })
                : t(`import-row-issue-${row.issue}-no-page`)}
            </Text>
          )}
          {row.issue === "gpc-subsector-scope-combined" && (
            <Text fontSize="body.sm" color="sentiment.warningDefault">
              {row.scopeText
                ? t("import-row-issue-gpc-subsector-scope-combined", {
                    scopeText: row.scopeText,
                  })
                : t("import-row-issue-gpc-subsector-total-unstated")}
            </Text>
          )}
          {row.issue === "merge-total-inclusion-mixed" && (
            <Text fontSize="body.sm" color="sentiment.warningDefault">
              {t("import-row-issue-merge-total-inclusion-mixed", {
                reference: row.suggestedRefNo,
              })}
            </Text>
          )}
          <SourceContext t={t} row={row} />
          <HStack gap="8px" mt={3} flexWrap="wrap">
            {row.issue === "merge-total-inclusion-mixed" ? (
              // One stored value has one total flag: the rows must agree.
              (["keep", "omit"] as const).map((choice) => (
                <Button
                  key={choice}
                  size="sm"
                  variant={row.decision === choice ? "solid" : "outline"}
                  onClick={() =>
                    onDecide(row.rowIndex, {
                      ...seen(row, fileId),
                      reviewDecision: choice,
                    })
                  }
                >
                  {t(`import-review-merge-${choice}`)}
                </Button>
              ))
            ) : row.issue === "gpc-subsector-scope-combined" ? (
              // GPC Box 4.1: does all of the value belong in the totals?
              (["keep", "omit", "unsure"] as const).map((choice) => (
                <Button
                  key={choice}
                  size="sm"
                  variant={row.decision === choice ? "solid" : "outline"}
                  onClick={() =>
                    onDecide(row.rowIndex, {
                      ...seen(row, fileId),
                      reviewDecision: choice,
                    })
                  }
                >
                  {t(`import-review-total-${choice}`)}
                </Button>
              ))
            ) : (
              <>
                <Button
                  size="sm"
                  variant={row.decision === "keep" ? "solid" : "outline"}
                  disabled={row.issue === "reference-conflict"}
                  onClick={() =>
                    onDecide(row.rowIndex, {
                      ...seen(row, fileId),
                      reviewDecision: "keep",
                    })
                  }
                >
                  {t("import-review-keep")}
                </Button>
                {!isUnconfirmed(row) && (
                  <NativeSelect.Root size="sm" w="auto">
                    <NativeSelect.Field
                      aria-label={t("import-review-reclassify")}
                      value={
                        row.decision === "reclassify" ? row.chosenRefNo : ""
                      }
                      onChange={(event) =>
                        onDecide(
                          row.rowIndex,
                          event.target.value
                            ? {
                                ...seen(row, fileId),
                                reviewDecision: "reclassify",
                                gpcRefNo: event.target.value,
                              }
                            : null,
                        )
                      }
                    >
                      <option value="">{t("import-review-reclassify")}</option>
                      {row.referenceOptions
                        .filter((reference) => reference !== row.suggestedRefNo)
                        .map((reference) => (
                          <option key={reference} value={reference}>
                            {reference}
                          </option>
                        ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                )}
                {row.issue === "reference-conflict" && (
                  <NativeSelect.Root size="sm" w="auto">
                    <NativeSelect.Field
                      aria-label={t("import-review-change-scope")}
                      value={
                        row.decision === "correct-scope"
                          ? (row.finalScope ?? "")
                          : ""
                      }
                      onChange={(event) =>
                        onDecide(
                          row.rowIndex,
                          event.target.value
                            ? {
                                ...seen(row, fileId),
                                reviewDecision: "correct-scope",
                                scope: event.target.value,
                              }
                            : null,
                        )
                      }
                    >
                      <option value="">
                        {t("import-review-change-scope")}
                      </option>
                      {["1", "2", "3"].map((scope) => (
                        <option key={scope} value={scope}>
                          {scope}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                )}
              </>
            )}
            <Button
              size="sm"
              variant={row.decision === "skip" ? "solid" : "outline"}
              onClick={() =>
                onDecide(row.rowIndex, {
                  ...seen(row, fileId),
                  reviewDecision: "skip",
                })
              }
            >
              {t("import-review-skip")}
            </Button>
          </HStack>
        </Box>
      ))}
    </Card.Root>
  );
}
