import { describe, expect, it } from "@jest/globals";
import Excel from "exceljs";
import * as XLSX from "xlsx";
import FileParserService, {
  normalizeSpreadsheetCellValue,
} from "@/backend/FileParserService";

describe("FileParserService.parseXLSX", () => {
  it("keeps blank data rows so file row counts match the sheet", async () => {
    const workbook = new Excel.Workbook();
    const sheet = workbook.addWorksheet("eCRF_3");
    sheet.getCell("A1").value = "GPC ref. no.";
    sheet.getCell("B1").value = "Total CO2e";
    sheet.getCell("A2").value = "I.1.1";
    sheet.getCell("B2").value = 10;
    sheet.getCell("A4").value = "I.1.2";
    sheet.getCell("B4").value = 5;

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await FileParserService.parseXLSX(buffer);
    const primary = parsed.primarySheet;

    expect(primary?.rows).toHaveLength(3);
    expect(primary?.rowNumbers).toEqual([2, 3, 4]);
    expect(primary?.rows[1]).toEqual({
      "GPC ref. no.": null,
      "Total CO2e": null,
    });
  });

  it("does not throw when a cell is an invalid Excel Date (CIRIS 2.5)", async () => {
    const workbook = new Excel.Workbook();
    const sheet = workbook.addWorksheet("eCRF_3");
    sheet.getCell("A1").value = "GPC ref. no.";
    sheet.getCell("B1").value = "Date";
    sheet.getCell("A2").value = "I.1.1";
    sheet.getCell("B2").value = new Date(NaN);

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    await expect(FileParserService.parseXLSX(buffer)).resolves.toMatchObject({
      primarySheet: {
        rows: [{ "GPC ref. no.": "I.1.1", Date: null }],
      },
    });
  });

  it.each(["xlsb", "biff8"] as const)(
    "parses a %s workbook ExcelJS cannot load",
    async (bookType) => {
      const ws = XLSX.utils.aoa_to_sheet([
        ["GPC ref. no.", "Total CO2e"],
        ["I.1.1", 42],
      ]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "eCRF_3");
      const buffer = Buffer.from(
        XLSX.write(wb, { type: "buffer", bookType }) as Buffer,
      );
      const parsed = await FileParserService.parseXLSX(buffer);
      expect(parsed.primarySheet?.rows[0]).toMatchObject({
        "GPC ref. no.": "I.1.1",
        "Total CO2e": 42,
      });
    },
  );

  it("says so when the workbook is password-protected", async () => {
    // Excel stores an encrypted .xlsx in the same OLE container as an .xls.
    const cfb = XLSX.CFB.utils.cfb_new();
    XLSX.CFB.utils.cfb_add(cfb, "/EncryptionInfo", Buffer.alloc(8));
    XLSX.CFB.utils.cfb_add(cfb, "/EncryptedPackage", Buffer.alloc(8));
    const locked = Buffer.from(
      XLSX.CFB.write(cfb, { type: "buffer" }) as Buffer,
    );
    await expect(FileParserService.parseXLSX(locked)).rejects.toThrow(
      /password-protected|encrypt/i,
    );
  });
});

describe("normalizeSpreadsheetCellValue", () => {
  it("returns null for Invalid Date instead of throwing RangeError", () => {
    expect(normalizeSpreadsheetCellValue(new Date(NaN))).toBeNull();
    expect(normalizeSpreadsheetCellValue({ result: new Date(NaN) })).toBeNull();
  });

  it("serializes valid Dates", () => {
    expect(
      normalizeSpreadsheetCellValue(new Date("2026-01-15T00:00:00.000Z")),
    ).toBe("2026-01-15T00:00:00.000Z");
  });
});
