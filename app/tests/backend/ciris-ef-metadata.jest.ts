/**
 * CC-1329: CIRIS eCRF_3 EF source, description, and year use dashed headers.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { db } from "@/models";
import FileParserService from "@/backend/FileParserService";
import FileValidatorService from "@/backend/FileValidatorService";
import ECRFImportService from "@/backend/ECRFImportService";

describe("CIRIS emission-factor metadata (CC-1329)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("reads Boston I.1.1 EF source, description, year, and unit", async () => {
    jest.spyOn(db.models.Scope, "findAll").mockResolvedValue([] as never);
    jest.spyOn(ECRFImportService, "lookupGPCReference").mockResolvedValue({
      sectorId: "sector",
      subsectorId: "subsector",
      subcategoryId: "subcategory",
      scopeId: "scope",
    } as Awaited<ReturnType<typeof ECRFImportService.lookupGPCReference>>);

    const buffer = readFileSync(
      path.join(
        process.cwd(),
        "tests/fixtures/A3-04_Boston_2023_CIRIS_slim.xlsx",
      ),
    );
    const file = new File([new Uint8Array(buffer)], "boston-ciris.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const validation = await FileValidatorService.validateFileStructure(file);
    const parsed = await FileParserService.parseXLSX(buffer);
    const result = await ECRFImportService.processECRFFile(
      parsed,
      validation.detectedColumns ?? {},
    );
    const row = result.rows.find(
      (item) => item.gpcRefNo === "I.1.1" && !item.errors?.length,
    );
    expect(row).toMatchObject({
      emissionFactorSource: "EPA_EF",
      emissionFactorDescription: "US EPA Emissions Factor",
      emissionFactorYear: 2023,
      emissionFactorUnit: "tCO2e/Therm",
      emissionFactorCO2: 0.005306,
    });
    expect(validation.detectedColumns?.emissionFactorTotalCO2e).toBeDefined();
    expect(validation.detectedColumns?.emissionFactorQuality).toBeDefined();
  }, 60000);
});
