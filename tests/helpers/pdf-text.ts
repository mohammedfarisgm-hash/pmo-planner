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

/** One visual line of a PDF page, read both ways. */
export interface LineReading {
  page: number;
  /** The line as it would be read if it was written left to right (an English name with an Arabic tag after it). */
  ltr: string;
  /** The line as it would be read if it was written right to left (an Arabic sentence with a number or a name in it). */
  rtl: string;
}

/**
 * The lines of a PDF in READING order.
 *
 * A PDF's text layer is in display order: the pieces of a line are written from the left edge to the right edge, one piece
 * per font. A line that mixes Arabic and Latin (an Arabic phrase with a number in it, an English activity name with an
 * Arabic tag) therefore does not come out in the order it is read, and a tool that reads the pieces as they come sees
 * "أخرى 3 و" for "و3 أخرى". Nothing is missing; the order has to be put back with the direction the line was written in,
 * which the file does not record. So each line is given in both readings: tests ask for the exact sentence in either.
 *
 * Pieces are grouped into lines by their baseline. Read right to left, the pieces are taken from the right edge, and a
 * stretch of left-to-right pieces (a number, a name) keeps its own order inside the line; read left to right it is the other
 * way round. Each Arabic piece is already in reading order (pdf.js does that), NFKC puts Presentation Forms back to letters.
 */
export async function lineReadings(bytes: Uint8Array | Buffer): Promise<LineReading[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const out: LineReading[] = [];
  interface Piece {
    x: number;
    w: number;
    y: number;
    str: string;
    rtl: boolean;
  }
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const pieces: Piece[] = [];
    for (const it of content.items) {
      if (!("str" in it) || it.str === "") continue;
      pieces.push({
        x: it.transform[4],
        w: it.width,
        y: it.transform[5],
        // without the left-to-right and right-to-left marks (U+200E, U+200F)
        str: [...it.str.normalize("NFKC")]
          .filter((ch) => ch.codePointAt(0) !== 0x200e && ch.codePointAt(0) !== 0x200f)
          .join(""),
        rtl: it.dir === "rtl",
      });
    }
    // lines: pieces whose baselines are within a point of each other
    pieces.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Piece[][] = [];
    for (const piece of pieces) {
      const last = lines.at(-1);
      if (last && Math.abs(last[0].y - piece.y) < 1) last.push(piece);
      else lines.push([piece]);
    }
    for (const raw of lines) {
      raw.sort((a, b) => a.x - b.x);
      // pieces that stand apart (the cells of a table row) are separated by a space
      const line: Piece[] = [];
      for (const piece of raw) {
        const prev = line.at(-1);
        if (prev && piece.x - (prev.x + prev.w) > 1.5)
          line.push({ x: prev.x + prev.w, w: 0, y: piece.y, str: " ", rtl: false });
        line.push(piece);
      }
      // stretches of one direction; a piece of only spaces or punctuation goes with what is on both its sides
      const strong = (q: Piece) => /[\p{L}\p{N}]/u.test(q.str);
      const dirOf = (i: number): boolean | null => (strong(line[i]) ? line[i].rtl : null);
      const read = (base: "ltr" | "rtl") => {
        const runs: { rtl: boolean; items: Piece[] }[] = [];
        line.forEach((piece, i) => {
          let d = dirOf(i);
          if (d === null) {
            let before: boolean | null = null;
            for (let k = i - 1; k >= 0 && before === null; k--) before = dirOf(k);
            let after: boolean | null = null;
            for (let k = i + 1; k < line.length && after === null; k++) after = dirOf(k);
            d = before !== null && before === after ? before : base === "rtl";
          }
          const run = runs.at(-1);
          if (run && run.rtl === d) run.items.push(piece);
          else runs.push({ rtl: d, items: [piece] });
        });
        const ordered = base === "rtl" ? [...runs].reverse() : runs;
        return ordered
          .map((r) => (r.rtl ? [...r.items].reverse() : r.items).map((q) => q.str).join(""))
          .join("")
          .replace(/\s+/g, " ")
          .trim();
      };
      out.push({ page: p, ltr: read("ltr"), rtl: read("rtl") });
    }
  }
  return out;
}
