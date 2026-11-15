/**
 * Reads a PDF back with a real PDF parser (pdf.js) so tests can check what a person would see on each page.
 */
export interface ParsedPdf {
  pages: string[];
  text: string;
  info: Record<string, unknown>;
  pageSizes: { width: number; height: number }[];
}

export async function parsePdf(bytes: Uint8Array | Buffer): Promise<ParsedPdf> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const pages: string[] = [];
  const pageSizes: ParsedPdf["pageSizes"] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const view = page.getViewport({ scale: 1 });
    pageSizes.push({ width: Math.round(view.width), height: Math.round(view.height) });
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((it) => ("str" in it ? it.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    );
  }
  const meta = await doc.getMetadata();
  return {
    pages,
    text: pages.join("\n"),
    info: (meta.info ?? {}) as Record<string, unknown>,
    pageSizes,
  };
}

/**
 * Glyphs the PDF draws that its font does not have. pdf.js marks each glyph it shows with `isInFont`; Helvetica's own space is
 * character code 32 and IS in the font, so a code-32 glyph that is not in the font is a character that was mapped onto the
 * space code because there was no glyph for it: the "(cid:14)" before every date in the first Arabic PDF was one (a
 * left-to-right mark set in Helvetica). The Arabic font's own space is another code and is not counted.
 */
export async function missingGlyphCount(bytes: Uint8Array | Buffer): Promise<number> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  let missing = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const ops = await (await doc.getPage(i)).getOperatorList();
    for (let k = 0; k < ops.fnArray.length; k++) {
      if (ops.fnArray[k] !== pdfjs.OPS.showText) continue;
      for (const g of ops.argsArray[k][0] as (
        { isInFont?: boolean; fontChar?: string } | number | null
      )[]) {
        if (g === null || typeof g === "number") continue;
        if (g.isInFont === false && (g.fontChar ?? "").charCodeAt(0) === 32) missing++;
      }
    }
  }
  return missing;
}
