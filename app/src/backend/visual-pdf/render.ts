import { createCanvas } from "@napi-rs/canvas";
import {
  getDocument,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const pdfjs = dirname(
  createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
);

// PDF.js wants factory URLs that end in "/", also on Windows.
const assetDir = (name: string) =>
  `${join(pdfjs, name).replaceAll("\\", "/")}/`;

export function openPdf(bytes: Buffer) {
  return getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0, // Keep PDF.js warnings out of CLI JSON output.
    standardFontDataUrl: assetDir("standard_fonts"),
    cMapUrl: assetDir("cmaps"),
    cMapPacked: true,
    wasmUrl: assetDir("wasm"),
  });
}

export async function renderPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  const page = await pdf.getPage(pageNumber);
  try {
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: 2400 / Math.max(width, height),
    });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    await page.render({
      canvas: null,
      canvasContext: canvas.getContext(
        "2d",
      ) as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    page.cleanup();
  }
}
