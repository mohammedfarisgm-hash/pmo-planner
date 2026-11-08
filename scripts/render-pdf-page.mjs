// Renders one page of a PDF to a PNG so a person (or a session) can LOOK at it: node scripts/render-pdf-page.mjs file.pdf <page> out.png <scale>
// Text extraction does not show a drawing bug (Arabic letters once lost their first glyph); a rendered page does.
import fs from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const [file, pageNo, out, scale] = process.argv.slice(2);
const doc = await pdfjs.getDocument({
  data: new Uint8Array(fs.readFileSync(file)),
  useSystemFonts: false,
  verbosity: 0,
}).promise;
const page = await doc.getPage(Number(pageNo));
const vp = page.getViewport({ scale: Number(scale) });
const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp, canvas }).promise;
fs.writeFileSync(out, canvas.toBuffer("image/png"));
console.log("ok", vp.width, vp.height);
