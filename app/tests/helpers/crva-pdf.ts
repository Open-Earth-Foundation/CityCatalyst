import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";

export const MIB = 1024 * 1024;

// A JPEG of random bytes: pdf-lib embeds JPEG data as is, without decoding
// or compressing it, so the page is roughly `bytes` large and cheap to build.
function randomJpeg(bytes: number): Buffer {
  const startOfFrame = [0xff, 0xc0, 0x00, 0x11, 8, 0x01, 0x00, 0x02, 0x00, 3];
  const components = [1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0];
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, ...startOfFrame, ...components]),
    randomBytes(bytes),
    Buffer.from([0xff, 0xd9]),
  ]);
}

export async function buildPdf(pageBytes: number[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (const bytes of pageBytes) {
    const page = doc.addPage([200, 200]);
    const image = await doc.embedJpg(randomJpeg(bytes));
    page.drawImage(image, { x: 0, y: 0, width: 200, height: 200 });
  }
  return Buffer.from(await doc.save());
}
