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
