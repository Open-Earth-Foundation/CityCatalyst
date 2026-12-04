import { describe, expect, it } from "@jest/globals";
import {
  coarseKindsFromExtensions,
  detectCoarseFileKind,
} from "@/backend/ingest/coarse-kind";
import { cases } from "../helpers/cases";

describe("detectCoarseFileKind (CC-959)", () => {
  it("maps file names to a kind by extension", () =>
    cases([
      ...(
        [
          ["report.pdf", "pdf"],
          ["inventory.xlsx", "xlsx"],
          ["legacy.xls", "xlsx"],
          ["rows.csv", "csv"],
          ["notes.md", "md"],
          ["README.markdown", "md"],
          ["bundle.zip", "zip"],
          ["notes.txt", "unknown"],
          ["scan.exe", "unknown"],
          ["no-extension", "unknown"],
        ] as const
      ).map(
        ([name, kind]) =>
          [
            `maps ${name} to ${kind}`,
            () => {
              expect(detectCoarseFileKind(name)).toBe(kind);
            },
          ] as const,
      ),
    ]));

  it("sniffs magic bytes only when the extension says nothing", () =>
    cases({
      "sniffs PDF magic when the name has no useful extension": () => {
        expect(detectCoarseFileKind("blob", Buffer.from("%PDF-1.4"))).toBe(
          "pdf",
        );
      },
      "sniffs ZIP magic when the name has no useful extension": () => {
        expect(
          detectCoarseFileKind("blob", Buffer.from("PK\u0003\u0004")),
        ).toBe("zip");
      },
      "prefers the extension over ZIP magic so xlsx stays xlsx": () => {
        expect(
          detectCoarseFileKind("sheet.xlsx", Buffer.from("PK\u0003\u0004")),
        ).toBe("xlsx");
      },
    }));

  it("maps plugin allowedExtensions to coarse kinds", () => {
    expect(coarseKindsFromExtensions(["csv", "txt", "xlsx"])).toEqual([
      "csv",
      "xlsx",
    ]);
  });
});
