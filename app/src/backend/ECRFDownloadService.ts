import Excel, { Worksheet } from "exceljs";
import type { TFunction } from "i18next";
import createHttpError from "http-errors";
import {
  InventoryValueWithActivityValues,
  InventoryWithInventoryValuesAndActivityValues,
} from "@/util/types";
import { findMethodology } from "@/util/form-schema";
import i18next from "@/i18n/server";
import { toDecimal } from "@/util/helpers";
import Decimal from "decimal.js";
import { bigIntToDecimal } from "@/util/big_int";
import PopulationService from "@/backend/PopulationService";
import CityBoundaryService, {
  CityBoundary,
} from "@/backend/CityBoundaryService";
import { logger } from "@/modules/shared";
import { toShort } from "@/util/notation-keys";
import { isUnsplitSubsectorRef } from "@/util/GHGI/reported-totals";
import { taxonomyScope } from "@/util/GHGI/gpc-ref-resolver";
import { hasSignedNumericValue } from "@/util/parse-numeric-cell";
import { db } from "@/models";
import { ImportStatusEnum } from "@/util/enums";
import type { CirisInventorySourceMetadata } from "@/backend/ciris-workbook";
import fs from "fs";
import path from "path";

interface Template2Entry {
  "notation-key"?: string;
  explanation?: string;
  total?: bigint;
  [key: string]: bigint | string | undefined;
}

interface DataSection {
  notation_key?: string;
  activityValues: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export default class ECRFDownloadService {
  public static async downloadECRF(
    output: InventoryWithInventoryValuesAndActivityValues,
  ) {
    return await this.writeToECRFFILE(output);
  }

  private static async writeToECRFFILE(
    output: InventoryWithInventoryValuesAndActivityValues,
  ) {
    // eCRF is an English GPC template. Always write English labels into cells
    // even when the user is viewing the app in another language (CC-1153).
    const t = i18next.getFixedT("en", "data");
    const workbook = new Excel.Workbook();
    try {
      // Load the workbook
      const templatePath = path.resolve(
        process.cwd(),
        "templates",
        "ecrf_template.xlsx",
      );

      if (!fs.existsSync(templatePath)) {
        logger.error(
          { err: `File not found at path: ${templatePath}` },
          "Error reading or writing Excel file",
        );
        throw new Error(`File not found at path: ${templatePath}`);
      }

      await workbook.xlsx.readFile(templatePath);
      await this.writeToSheet1(workbook, output, t);
      await this.writeToSheet2(workbook, output, t);
      await this.writeToSheet3(workbook, output, t);
      // Save the modified workbook
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
      logger.info("Workbook has been generated successfully");
      return buffer;
    } catch (error) {
      logger.error({ err: error }, "Error reading or writing Excel file");
      throw createHttpError.InternalServerError(
        "Error reading or writing Excel file",
      );
    }
  }

  private static async writeToSheet1(
    workbook: Excel.Workbook,
    output: InventoryWithInventoryValuesAndActivityValues,
    t: TFunction,
  ) {
    // fetch population data

    const city = output.city;
    const year = output.year;

    let cityPopulationData = null;
    let cityBoundaryData: CityBoundary | null = null;
    try {
      cityPopulationData = await PopulationService.getPopulationDataForCityYear(
        city.cityId,
        year as number,
      );
      cityBoundaryData = await CityBoundaryService.getCityBoundary(
        city.locode as string,
      );
    } catch {
      logger.warn("Failed to fetch city boundary or population");
    }

    // File city context + eCRF_1 inventory metadata from the latest completed
    // CIRIS import. Prefer file population / land area on eCRF_1 so re-exports
    // match the source workbook; fall back to city master when absent.
    const importExtras = await this.loadImportFileExtras(output.inventoryId);
    const fileCityContext = importExtras?.cityContext;
    const sourceMeta = importExtras?.inventorySourceMetadata;

    // prepare the data for sheet 1
    const sheetData: Record<string, unknown> = {
      inventory_type: t?.(output.inventoryType ?? ""),
      city_country: city.country,
      city_name: city.name,
      city_region: city.region,
      inventory_year: year,
      city_population:
        fileCityContext?.population ?? cityPopulationData?.population,
      city_area:
        fileCityContext?.landAreaKm2 ??
        cityBoundaryData?.area ??
        city.area,
      city_boundary: fileCityContext?.boundaryType ?? "",
    };

    const worksheet = workbook.getWorksheet(1); // Get the worksheet by index (1st sheet)

    worksheet?.eachRow((row) => {
      const placeholderCell = row.getCell(3);
      if (placeholderCell.value && typeof placeholderCell.value === "string") {
        const cellValue = placeholderCell.value as string;
        const placeholderMatch = cellValue.match(/{{(.*?)}}/);
        if (placeholderMatch) {
          const fieldName = placeholderMatch[1] as string;
          const replacementValue = sheetData[fieldName];
          placeholderCell.value = (replacementValue ??
            "N/A") as Excel.CellValue;
        }
      }
    });

    // Inventory metadata rows have no {{placeholders}} in the stock template —
    // fill column 3 by matching the English label in column 2.
    if (worksheet && sourceMeta) {
      this.writeEcrf1LabelValue(
        worksheet,
        "Inventory tool used",
        sourceMeta.inventoryTool,
      );
      this.writeEcrf1LabelValue(
        worksheet,
        "Greenhouse gases included in inventory",
        sourceMeta.gasesIncluded,
      );
      this.writeEcrf1LabelValue(
        worksheet,
        "Global Warming Potential",
        sourceMeta.gwp,
      );
      this.writeEcrf1LabelValue(
        worksheet,
        "Description of overall methodology and tools used",
        sourceMeta.methodology,
      );
      this.writeEcrf1LabelValue(
        worksheet,
        "Compiler name",
        sourceMeta.compiler,
      );
      this.writeEcrf1LabelValue(worksheet, "Webpage", sourceMeta.webpage);
    }
  }

  private static async writeToSheet2(
    workbook: Excel.Workbook,
    output: InventoryWithInventoryValuesAndActivityValues,
    t: TFunction,
  ) {
    const sectorNameMapping: Record<string, string> = {
      I: `stationary`,
      II: `transport`,
      III: `waste`,
      IV: `ippu`,
      V: `afolu`,
    };

    const totals: Record<string, bigint> = {
      stationary1: 0n,
      stationary2: 0n,
      stationary3: 0n,
      transport1: 0n,
      transport2: 0n,
      transport3: 0n,
      waste1: 0n,
      waste2: 0n,
      waste3: 0n,
      afolu1: 0n,
      afolu2: 0n,
      afolu3: 0n,
      ippu1: 0n,
      ippu2: 0n,
    };

    // prepare the data for sheet 2
    const dataDictionary = this.transformDataForTemplate2(output);

    // A subsector value with no scope split has no cell of its own: its
    // subcategories show IE and the subsector note says where the value is.
    // It stays out of the scope totals (GPC Table 2.1, p. 71; CC-1311).
    const unsplitNotes = new Map<string, string>();
    for (const value of output.inventoryValues) {
      const ref = value.gpcReferenceNumber;
      const entry = ref ? dataDictionary[ref] : undefined;
      if (!isUnsplitSubsectorRef(ref) || !entry || entry.total == null)
        continue;
      unsplitNotes.set(
        ref!,
        t("ecrf-included-elsewhere-unsplit", {
          ref,
          tonnes: (Number(entry.total) / 1000).toLocaleString("en-US"),
        }),
      );
    }
    const unsplitParent = (ref: string) =>
      unsplitNotes.has(ref.split(".").slice(0, 2).join(".")) &&
      ref.split(".").length === 3;

    const fugitive_emissions_data = this.groupFugitiveEmissionData(
      dataDictionary,
      unsplitNotes,
    );
    totals.stationary1 = fugitive_emissions_data.total;

    const updatedDataDictionary: Record<string, Template2Entry> = {
      ...dataDictionary,
      fugitive: fugitive_emissions_data,
    };

    // now loop over the rows and columns.
    const worksheet = workbook.getWorksheet(2);

    worksheet?.eachRow((row) => {
      let justificationString = "";
      // loop over each cell and then check if it's a placeholder.
      row.eachCell((cell) => {
        const cellValue = cell.value as string;
        const placeholderMatch = cellValue.match(/{{(.*?)}}/);
        if (placeholderMatch) {
          let replacementValue = null; // split the placeholders
          const fieldName = placeholderMatch[1];

          if (fieldName === "explanation-institutional-missing") {
            cell.value = t("explanation-institutional-missing");
            return;
          }

          const referenceNoIdentifier = fieldName.split("_")[0];
          const targetIdentifier = fieldName.split("_")[1];

          if (targetIdentifier === "full-total") {
            // if sector total placeholder read from totals
            replacementValue = totals[referenceNoIdentifier];
          } else if (
            targetIdentifier === "explanation" &&
            unsplitNotes.has(referenceNoIdentifier)
          ) {
            replacementValue = [
              justificationString,
              unsplitNotes.get(referenceNoIdentifier),
            ]
              .filter(Boolean)
              .join(", ");
          } else if (referenceNoIdentifier in updatedDataDictionary) {
            replacementValue =
              updatedDataDictionary[referenceNoIdentifier]?.[targetIdentifier]; // eg dataDictionary.I.total or dataDictionary.I.notation-key

            // build up the justification string for each row
            if (targetIdentifier === "notation-key") {
              const explanation =
                updatedDataDictionary[referenceNoIdentifier]?.["explanation"];
              if (explanation) {
                justificationString +=
                  (justificationString ? `, ` : "") + explanation;
              }
            }
            // build up the totals for each sector scope combo
            if (
              targetIdentifier === "total" &&
              !(referenceNoIdentifier === "fugitive")
            ) {
              const refSplit = referenceNoIdentifier.split(".");
              const sectorNo = refSplit[0];
              const sectorName = sectorNameMapping[sectorNo];
              // Scope comes from the GPC taxonomy, never the trailing digit
              // (III.1.2 is scope 3, not 2 — CC-1421).
              const scopeNo =
                taxonomyScope(referenceNoIdentifier) ??
                Number(refSplit[refSplit.length - 1]);
              if (
                sectorName &&
                (scopeNo === 1 || scopeNo === 2 || scopeNo === 3)
              ) {
                totals[`${sectorName}${scopeNo}`] += replacementValue
                  ? BigInt(replacementValue)
                  : 0n;
              }
            }
          } else if (targetIdentifier === "notation-key") {
            // Leave blank. Filling NE here invents a claim the city did not make.
            replacementValue = unsplitParent(referenceNoIdentifier) ? "IE" : "";
          } else if (targetIdentifier === "explanation") {
            replacementValue = justificationString;
          }
          const entry = updatedDataDictionary[referenceNoIdentifier];
          const hasNotationKey = Boolean(entry?.["notation-key"]);
          // A GPC row is either a notation key or a value, never both.
          if (targetIdentifier === "total" && hasNotationKey) {
            cell.value = "";
            return;
          }
          if (
            targetIdentifier === "notation-key" &&
            entry &&
            !hasNotationKey &&
            entry.total != null
          ) {
            cell.value = "";
            return;
          }
          // Inventory co2eq is stored in kg; eCRF_2 expects tCO2e.
          if (
            (targetIdentifier === "total" ||
              targetIdentifier === "full-total") &&
            replacementValue != null &&
            replacementValue !== ""
          ) {
            const kg = this.toNullableBigInt(replacementValue) ?? 0n;
            cell.value = Number(kg) / 1000;
          } else {
            cell.value = replacementValue?.toString() ?? "";
          }
        }
      });
    });

    // create a new object
  }

  private static async writeToSheet3(
    workbook: Excel.Workbook,
    output: InventoryWithInventoryValuesAndActivityValues,
    t: TFunction,
  ) {
    const worksheet = workbook.getWorksheet(3); // Get the worksheet by index (3rd sheet)
    // Fetch data from the database
    const inventoryValues = output.inventoryValues;

    // Transform data into a dictionary for easy access
    const dataDictionary = this.transformDataForTemplate3(
      inventoryValues as InventoryValueWithActivityValues[],
      output.year as number,
      t,
    );

    const visitedScopes = {};

    if (worksheet) {
      // CIRIS I.7.3 (and similar .3 refs) are stored but not on the stock
      // template. Clone the in-boundary sibling so the download round-trips.
      this.insertMissingGpcTemplateRows(worksheet, dataDictionary);

      // Walk bottom → top so inserting extra activity rows does not shift
      // unprocessed template GPC refs (which left III.4.x etc. as NE).
      for (let rowNumber = worksheet.rowCount; rowNumber >= 2; rowNumber--) {
        const row = worksheet.getRow(rowNumber);
        row.eachCell((cell) => {
          cell.style = { ...cell.style };
        });

        const referenceNumberCell = row.getCell(2);
        const referenceNumberValue = referenceNumberCell.value;

        if (referenceNumberCell && typeof referenceNumberValue === "string") {
          const dataSection = dataDictionary[referenceNumberValue];
          if (dataSection) {
            this.replacePlaceholdersInRow(
              row,
              dataSection,
              rowNumber,
              visitedScopes,
              worksheet,
            );
          } else {
            this.clearLeftoverPlaceholders(row, {
              inventoryYear: output.year as number,
            });
          }
        } else {
          this.clearLeftoverPlaceholders(row, {
            inventoryYear: output.year as number,
          });
        }
      }

      // Clear leftover {{…}} without turning value rows into NE.
      for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
        this.clearLeftoverPlaceholders(worksheet.getRow(rowNumber), {
          inventoryYear: output.year as number,
        });
      }
    }
  }

  /**
   * The template has one fugitive row for I.7.1 and I.8.1. An unsplit I.7 or
   * I.8 value (CC-1311) gives IE to its part without a value of its own and a
   * note in the explanation; it stays out of the total. A value of either
   * part wins over the notation keys, as on any other row.
   */
  private static groupFugitiveEmissionData(
    subcategoryDataGroup: Record<string, Template2Entry>,
    unsplitNotes: Map<string, string>,
  ): Template2Entry & { total: bigint } {
    const parts = ["I.7", "I.8"].map((ref) => {
      const entry = subcategoryDataGroup[`${ref}.1`];
      return {
        total: entry?.total,
        key:
          entry?.["notation-key"] ||
          (!entry && unsplitNotes.has(ref) ? "IE" : ""),
        explanations: [entry?.explanation, unsplitNotes.get(ref)],
      };
    });
    const hasValue = parts.some((part) => part.total != null);
    const notationKey = hasValue
      ? ""
      : parts
          .map((part) => part.key)
          .filter(Boolean)
          .join(" / ");

    return {
      total: parts.reduce((sum, part) => sum + (part.total ?? 0n), 0n),
      "notation-key": notationKey,
      // The template's placeholder for this row is `fugitive_notation`.
      notation: notationKey,
      explanation: parts
        .flatMap((part) => part.explanations)
        .filter(Boolean)
        .join(", "),
    };
  }

  private static transformDataForTemplate2(
    output: InventoryWithInventoryValuesAndActivityValues,
  ): Record<string, Template2Entry> {
    const dataDictionary: Record<string, Template2Entry> = {};

    output.inventoryValues.map((inventoryValue) => {
      const notationKey =
        toShort(inventoryValue.unavailableReason) ?? undefined;
      dataDictionary[inventoryValue.gpcReferenceNumber as string] = {
        "notation-key": notationKey,
        explanation: inventoryValue.unavailableExplanation ?? undefined,
        total: notationKey
          ? undefined
          : (this.toNullableBigInt(inventoryValue.co2eq) ?? 0n),
      };
    });

    return dataDictionary;
  }

  private static transformDataForTemplate3(
    inventoryValues: InventoryValueWithActivityValues[],
    inventoryYear: number,
    t: TFunction,
  ): Record<string, DataSection> {
    // Get the translation

    const dataDictionary: Record<string, DataSection> = {};
    inventoryValues.forEach((inventoryValue) => {
      if (!this.shouldExportInventoryValue(inventoryValue)) return;
      const gpcRefNo = inventoryValue.gpcReferenceNumber;
      const activityValues = inventoryValue.activityValues || [];

      // if there is a source, this is third party data
      if (inventoryValue.dataSource) {
        dataDictionary[gpcRefNo as string] = {
          inventory_year: inventoryYear,
          gpc_reference_number: inventoryValue.gpcReferenceNumber,
          notation_key: toShort(inventoryValue.unavailableReason) ?? undefined,
          explanation: inventoryValue.unavailableExplanation ?? undefined,
          activityValues: [
            {
              activity_type: null,
              emission_factor_unit: null,
              emission_factor_source: null,
              emission_factor_year: null,
              emission_co2: null,
              emission_ch4: null,
              emission_n2o: null,
              activity_amount: null,
              activity_unit: null,
              activity_data_quality: inventoryValue.dataSource?.dataQuality,
              activity_data_source: inventoryValue.dataSource?.datasourceName,
              total_co2e: toDecimal(inventoryValue.co2eq as bigint)
                ?.div(new Decimal("1e3"))
                .toNumber(),
            },
          ],
        };
      } else {
        const methodologyDescription = inventoryValue.inputMethodology;
        const methodology = findMethodology(
          inventoryValue.inputMethodology as string,
          gpcRefNo,
        );
        const activityKey = methodology?.activityTypeField as string;

        const mappedActivities = activityValues.map((activityValue) => {
          const activityTitleKey =
            activityValue.metadata?.activityTitle?.toString() ?? "";
          const dataQuality = activityValue.metadata?.dataQuality;
          const dataSource =
            activityValue.activityData?.["data-source"] ??
            activityValue.metadata?.sourceExplanation;
          const activityAmount = activityValue.activityData?.[activityTitleKey];
          const activityUnit = t(
            String(
              activityValue.activityData?.[`${activityTitleKey}-unit`] ?? "",
            ),
          );
          // eCRF imports often have empty gasValues on the ActivityValue
          // (gases live on InventoryValue / activityData). Treat missing
          // gases and missing emissions factors as null — never BigInt(undefined).
          const gasValues = activityValue.gasValues ?? [];
          const co2_gas = gasValues.find((g) => g.gas === "CO2");
          const ch4_gas = gasValues.find((g) => g.gas === "CH4");
          const n2o_gas = gasValues.find((g) => g.gas === "N2O");

          const emission_co2 =
            co2_gas?.emissionsFactor?.emissionsPerActivity ?? null;
          const emission_ch4 =
            ch4_gas?.emissionsFactor?.emissionsPerActivity ?? null;
          const emission_n2o =
            n2o_gas?.emissionsFactor?.emissionsPerActivity ?? null;

          const activityData = activityValue.activityData ?? {};
          const metadata = activityValue.metadata ?? {};

          // Template columns are "GHGs (metric tonnes CO2e)". Native
          // GasValue.gasAmount is kg of gas (apply AR5 GWP). CIRIS/eCRF
          // tonnes live on activityData when there is no GasValue.
          const ghg_co2 = this.ghgColumnTonnesCO2e({
            activityTonnes: activityData.co2_amount,
            gasAmountKg: this.toNullableBigInt(co2_gas?.gasAmount),
            gwp: 1n,
          });
          const ghg_ch4 = this.ghgColumnTonnesCO2e({
            activityTonnes: activityData.ch4_amount,
            gasAmountKg: this.toNullableBigInt(ch4_gas?.gasAmount),
            gwp: 28n,
          });
          const ghg_n2o = this.ghgColumnTonnesCO2e({
            activityTonnes: activityData.n2o_amount,
            gasAmountKg: this.toNullableBigInt(n2o_gas?.gasAmount),
            gwp: 265n,
          });

          const fileActivityType =
            typeof metadata.ecrfActivityType === "string"
              ? metadata.ecrfActivityType
              : "";
          const fileMethodology =
            typeof metadata.ecrfMethodology === "string"
              ? metadata.ecrfMethodology
              : "";
          const fileActivityUnit =
            typeof metadata.ecrfActivityUnit === "string"
              ? metadata.ecrfActivityUnit
              : "";

          const exactTotal = this.metaNumber(metadata.ecrfTotalCO2e);
          return {
            ghg_co2: this.metaNumber(metadata.ecrfCo2) ?? ghg_co2,
            ghg_ch4: this.metaNumber(metadata.ecrfCh4) ?? ghg_ch4,
            ghg_n2o: this.metaNumber(metadata.ecrfN2o) ?? ghg_n2o,
            activity_type:
              fileActivityType || t(String(activityData[activityKey] ?? "")),
            emission_factor_unit: metadata.emissionFactorUnit ?? null,
            emission_co2:
              this.metaNumber(metadata.emissionFactorCO2) ?? emission_co2,
            emission_ch4:
              this.metaNumber(metadata.emissionFactorCH4) ?? emission_ch4,
            emission_n2o:
              this.metaNumber(metadata.emissionFactorN2O) ?? emission_n2o,
            emission_factor_total_co2e: this.metaNumber(
              metadata.emissionFactorTotalCO2e,
            ),
            emission_factor_quality:
              typeof metadata.emissionFactorQuality === "string"
                ? metadata.emissionFactorQuality
                : null,
            activity_amount: activityAmount,
            emission_factor_source: activityValue.metadata?.emissionFactorName,
            emission_factor_description:
              activityValue.metadata?.emissionFactorTypeReference,
            emission_factor_year: this.metaNumber(metadata.emissionFactorYear),
            activity_unit: fileActivityUnit || activityUnit,
            methodology: fileMethodology || t(methodologyDescription ?? ""),
            activity_data_quality: dataQuality,
            activity_data_source: dataSource,
            total_co2e:
              exactTotal ??
              toDecimal(activityValue.co2eq as bigint)
                ?.div(new Decimal("1e3"))
                .toNumber(),
          };
        });

        // No activity rows: still emit inventory total so sheet 3 is not NE-only.
        const activityRows =
          mappedActivities.length > 0
            ? mappedActivities
            : [
                {
                  activity_type: null,
                  emission_factor_unit: null,
                  emission_co2: null,
                  emission_ch4: null,
                  emission_n2o: null,
                  activity_amount: null,
                  activity_unit: null,
                  activity_data_quality: null,
                  activity_data_source: null,
                  methodology: t(methodologyDescription ?? ""),
                  total_co2e: toDecimal(inventoryValue.co2eq as bigint)
                    ?.div(new Decimal("1e3"))
                    .toNumber(),
                },
              ];

        dataDictionary[gpcRefNo as string] = {
          inventory_year: inventoryYear,
          gpc_reference_number: inventoryValue.gpcReferenceNumber,
          notation_key: toShort(inventoryValue.unavailableReason) ?? undefined,
          explanation: inventoryValue.unavailableExplanation ?? undefined,
          input_methodology: t(inventoryValue.inputMethodology ?? ""),
          activityValues: activityRows,
        };
      }
    });
    return dataDictionary;
  }

  private static replacePlaceholdersInRow(
    row: Excel.Row,
    dataSection: DataSection,
    rowNumber: number,
    visitedScopes: Record<string, boolean>,
    worksheet: Worksheet,
  ) {
    const referenceCell = row.getCell(2);
    const referenceValue = referenceCell.value;

    const inventoryYear =
      typeof dataSection.inventory_year === "number"
        ? dataSection.inventory_year
        : undefined;
    this.writeInventoryYear(row, inventoryYear);

    if (typeof referenceValue == "string" && referenceValue in visitedScopes) {
      // Extra template slots for the same GPC (e.g. I.4.4 CHP/heat) are unused
      // leftovers, not "not estimated".
      this.clearLeftoverPlaceholders(row, { inventoryYear });
      return;
    }

    if (dataSection.notation_key) {
      const notationActivity = dataSection.activityValues?.[0] as
        | Record<string, unknown>
        | undefined;
      this.markRowAsNotEstimated(row, {
        notation: dataSection.notation_key,
        inventoryYear,
        explanation:
          typeof dataSection.explanation === "string"
            ? dataSection.explanation
            : undefined,
      });
      // CC-1406: notation rows still keep AD source/quality when present.
      this.writeHeaderCell(
        row,
        worksheet,
        "activity data - source",
        typeof notationActivity?.activity_data_source === "string"
          ? notationActivity.activity_data_source
          : null,
      );
      this.writeHeaderCell(
        row,
        worksheet,
        "activity data - data quality",
        typeof notationActivity?.activity_data_quality === "string"
          ? notationActivity.activity_data_quality
          : null,
      );
      return;
    }

    const targetRows = [row];

    if (dataSection.activityValues.length > 1) {
      const rowCount = dataSection.activityValues.length - 1;
      for (let i = 0; i < rowCount; i++) {
        const newRow = this.cloneRowAndInsertInWorkSheet(
          rowNumber + 1 + i,
          row,
          worksheet,
        );
        targetRows.push(newRow);
      }
    }

    targetRows.forEach((targetRow, index) => {
      dataSection = {
        ...dataSection,
        ...dataSection.activityValues[index],
      };
      targetRow.eachCell((cell, colNumber) => {
        // dealing with Notation keys
        if (cell.value && typeof cell.value === "string") {
          const cellValue = cell.value as string;
          const placeholderMatch = cellValue.match(/{{(.*?)}}/);
          if (placeholderMatch) {
            const fieldName = placeholderMatch[1];
            const replacementValue = dataSection[fieldName];

            if (fieldName === "no_key" && dataSection["notation_key"]) {
              cell.value = dataSection["notation_key"];
              return;
            } else if (replacementValue !== undefined) {
              cell.value = replacementValue as Excel.CellValue;
            } else {
              logger.warn(
                `No data found for field '${fieldName}' at row ${rowNumber}, column ${colNumber}`,
              );
              cell.value = ""; // remove the placeholder when done
            }
          }
        }
      });
      this.writeEmissionFactorYear(
        targetRow,
        worksheet,
        this.metaNumber(dataSection.emission_factor_year),
      );
      this.writeHeaderCell(
        targetRow,
        worksheet,
        "emission factor - total co2e",
        this.metaNumber(dataSection.emission_factor_total_co2e),
      );
      this.writeHeaderCell(
        targetRow,
        worksheet,
        "emission factor - data quality",
        typeof dataSection.emission_factor_quality === "string"
          ? dataSection.emission_factor_quality
          : null,
      );
    });

    visitedScopes[referenceValue as string] = true;
  }

  private static writeInventoryYear(row: Excel.Row, inventoryYear?: number) {
    if (inventoryYear == null) return;
    // eCRF_3 column A is a year dropdown seeded with "Please select", not {{inventory_year}}.
    row.getCell(1).value = inventoryYear;
  }

  /** Column T has no {{placeholder}}; match the CIRIS/eCRF header. */
  private static writeEmissionFactorYear(
    row: Excel.Row,
    worksheet: Worksheet,
    emissionFactorYear: number | null,
  ) {
    this.writeHeaderCell(
      row,
      worksheet,
      "emission factor - year",
      emissionFactorYear,
    );
  }

  /** Write a value into the column whose header matches `needle` (no placeholder). */
  private static writeHeaderCell(
    row: Excel.Row,
    worksheet: Worksheet,
    needle: string,
    value: string | number | null | undefined,
  ) {
    if (value == null || value === "") return;
    const col = this.findHeaderColumn(worksheet, needle);
    if (col == null) return;
    row.getCell(col).value = value;
  }

  private static findHeaderColumn(
    worksheet: Worksheet,
    needle: string,
  ): number | undefined {
    const want = needle.toLowerCase();
    const last = Math.min(worksheet.rowCount, 40);
    for (let r = 1; r <= last; r++) {
      let found: number | undefined;
      worksheet.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
        if (found != null) return;
        const text = String(cell.value ?? "")
          .toLowerCase()
          .trim();
        if (text === want || text.includes(want)) found = col;
      });
      if (found != null) return found;
    }
    return undefined;
  }

  /**
   * Write `value` into column 3 of the eCRF_1 row whose column-2 label matches
   * `labelNeedle` (case-insensitive, trimmed). No-op when value is empty.
   */
  private static writeEcrf1LabelValue(
    worksheet: Worksheet,
    labelNeedle: string,
    value: string | null | undefined,
  ) {
    if (value == null || String(value).trim() === "") return;
    const want = labelNeedle.toLowerCase().trim();
    const normalizedValue = String(value).toLowerCase().replace(/\s+/g, " ").trim();
    // Refuse to write a stored label-echo (bad import metadata).
    if (normalizedValue === want || normalizedValue.startsWith(want)) return;
    const last = Math.min(worksheet.rowCount || 40, 40);
    for (let r = 1; r <= last; r++) {
      const row = worksheet.getRow(r);
      const label = String(row.getCell(2).value ?? "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (label === want || label.startsWith(want)) {
        row.getCell(3).value = value;
        return;
      }
    }
  }

  /** City context + inventory source metadata from the latest completed import. */
  private static async loadImportFileExtras(inventoryId: string): Promise<
    | {
        cityContext?: {
          boundaryType?: string;
          population?: number;
          landAreaKm2?: number;
        };
        inventorySourceMetadata?: CirisInventorySourceMetadata;
      }
    | undefined
  > {
    try {
      // Unit tests mock a partial inventory and may not initialize Sequelize models.
      if (!db.models?.ImportedInventoryFile) return undefined;
      const imported = await db.models.ImportedInventoryFile.findOne({
        where: {
          inventoryId,
          importStatus: ImportStatusEnum.COMPLETED,
        },
        order: [["completedAt", "DESC"]],
        attributes: ["mappingConfiguration"],
      });
      const mapping = imported?.mappingConfiguration as {
        cityContext?: {
          boundaryType?: string;
          population?: number;
          landAreaKm2?: number;
        };
        inventorySourceMetadata?: CirisInventorySourceMetadata;
      } | null;
      if (!mapping) return undefined;
      return {
        cityContext: mapping.cityContext,
        inventorySourceMetadata: mapping.inventorySourceMetadata,
      };
    } catch (err) {
      logger.warn({ err, inventoryId }, "Failed to load import file extras");
      return undefined;
    }
  }

  private static markRowAsNotEstimated(
    row: Excel.Row,
    options?: {
      notation?: string;
      inventoryYear?: number;
      explanation?: string;
    },
  ) {
    this.writeInventoryYear(row, options?.inventoryYear);
    row.eachCell((cell) => {
      if (cell.value && typeof cell.value === "string") {
        const cellValue = cell.value as string;
        const placeholderMatch = cellValue.match(/{{(.*?)}}/);
        if (placeholderMatch) {
          const fieldName = placeholderMatch[1];
          if (fieldName === "no_key") {
            cell.value = options?.notation || "NE";
          } else if (
            fieldName === "inventory_year" &&
            options?.inventoryYear != null
          ) {
            cell.value = options.inventoryYear;
          } else if (
            (fieldName === "methodology" || fieldName === "explanation") &&
            options?.explanation
          ) {
            // CIRIS NE/NO justification (e.g. II.5.3 "not required for BASIC").
            cell.value = options.explanation;
          } else {
            cell.value = "";
          }
        }
      }
    });
  }

  /** Strip leftover placeholders after fill. Never default leftover no_key to NE. */
  private static clearLeftoverPlaceholders(
    row: Excel.Row,
    options?: { inventoryYear?: number },
  ) {
    this.writeInventoryYear(row, options?.inventoryYear);
    row.eachCell((cell) => {
      if (cell.value && typeof cell.value === "string") {
        const cellValue = cell.value as string;
        const placeholderMatch = cellValue.match(/{{(.*?)}}/);
        if (placeholderMatch) {
          const fieldName = placeholderMatch[1];
          if (
            fieldName === "inventory_year" &&
            options?.inventoryYear != null
          ) {
            cell.value = options.inventoryYear;
          } else {
            cell.value = "";
          }
        }
      }
    });
  }

  /**
   * eCRF_3 GHG cells are metric tonnes CO2e. Prefer GasValue kg × GWP
   * (manual Direct Measure). Fall back to activityData tonnes (CIRIS/eCRF).
   */
  private static ghgColumnTonnesCO2e(input: {
    activityTonnes: unknown;
    gasAmountKg: bigint | null;
    gwp: bigint;
  }): number | null {
    if (input.gasAmountKg != null) {
      return bigIntToDecimal(input.gasAmountKg * input.gwp)
        .div(1000)
        .toNumber();
    }
    const tonnes = this.metaNumber(input.activityTonnes);
    if (hasSignedNumericValue(tonnes)) {
      return tonnes;
    }
    return null;
  }

  private static metaNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  /** Safe BigInt for optional gas amounts — never throw on null/undefined. */
  private static toNullableBigInt(value: unknown): bigint | null {
    if (value == null || value === "") return null;
    try {
      return BigInt(value as bigint | number | string);
    } catch {
      return null;
    }
  }

  /**
   * Empty progress / adapter rows (no amount, no notation) must not land on
   * eCRF_3. Re-import would treat them as extra GPC boxes (I.4.1 / I.4.3).
   */
  private static shouldExportInventoryValue(
    inventoryValue: InventoryValueWithActivityValues,
  ): boolean {
    if (toShort(inventoryValue.unavailableReason)) return true;
    const tonnes = Number(inventoryValue.co2eq ?? 0) / 1000;
    return hasSignedNumericValue(tonnes);
  }

  /** I.7.3 → I.7.1 (in-boundary sibling on the stock template). */
  private static donorTemplateGpc(gpc: string): string | null {
    const parts = gpc.split(".");
    if (parts.length < 3 || parts[2] !== "3") return null;
    return `${parts[0]}.${parts[1]}.1`;
  }

  private static insertMissingGpcTemplateRows(
    worksheet: Worksheet,
    dataDictionary: Record<string, DataSection>,
  ) {
    const rowByGpc = new Map<string, number>();
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber < 2) return;
      const gpc = row.getCell(2).value;
      if (typeof gpc === "string" && gpc.trim()) {
        rowByGpc.set(gpc.trim(), rowNumber);
      }
    });

    const inserts: { gpc: string; donorRow: number }[] = [];
    for (const gpc of Object.keys(dataDictionary)) {
      if (rowByGpc.has(gpc)) continue;
      const donorGpc = this.donorTemplateGpc(gpc);
      if (!donorGpc) continue;
      const donorRow = rowByGpc.get(donorGpc);
      if (donorRow == null) continue;
      inserts.push({ gpc, donorRow });
    }
    inserts.sort((a, b) => b.donorRow - a.donorRow);
    for (const { gpc, donorRow } of inserts) {
      const donor = worksheet.getRow(donorRow);
      const newRow = this.cloneRowAndInsertInWorkSheet(
        donorRow + 1,
        donor,
        worksheet,
      );
      newRow.getCell(2).value = gpc;
      if (String(newRow.getCell(5).value ?? "") === "Direct emissions") {
        newRow.getCell(5).value = "Outside city boundary";
      }
    }
  }

  private static cloneRowAndInsertInWorkSheet(
    currentRowNumber: number,
    templateRow: Excel.Row,
    worksheet: Worksheet,
  ) {
    worksheet.insertRow(currentRowNumber, []);

    const newRow = worksheet.getRow(currentRowNumber);

    // Copy the style and values from the template row to the new row
    this.copyRow(templateRow, newRow);
    return newRow;
  }

  private static copyRow(sourceRow: Excel.Row, targetRow: Excel.Row) {
    targetRow.height = sourceRow.height;

    sourceRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const targetCell = targetRow.getCell(colNumber);

      // Copy styles
      targetCell.style = { ...cell.style };

      // Copy value
      targetCell.value = cell.value;
    });
  }
}
