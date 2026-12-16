import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openPdf, renderPage } from "@/backend/visual-pdf/render";

describe("openPdf", () => {
  it("opens and renders a PDF on every platform", async () => {
    const bytes = readFileSync(
      join(process.cwd(), "tests/fixtures/path-c-sample-inventory.pdf"),
    );
    const loading = openPdf(bytes);
    try {
      const pdf = await loading.promise;
      expect(pdf.numPages).toBeGreaterThan(0);
      expect(await renderPage(pdf, 1)).toMatch(/^data:image\/png;base64,/);
    } finally {
      await loading.destroy();
    }
  });
});
