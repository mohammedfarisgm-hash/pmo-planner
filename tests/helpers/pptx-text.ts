import JSZip from "jszip";

/**
 * Reads a .pptx back with a zip parser: the text of each slide and of its speaker notes, the chart parts and
 * the document properties, so tests check what a person opening the file would see.
 */
export interface ParsedPptx {
  slides: string[];
  notes: string[];
  charts: string[];
  media: string[];
  coreXml: string;
  files: string[];
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

function textOf(xml: string): string {
  const out: string[] = [];
  // Paragraph by paragraph, so bullets stay separate.
  for (const para of xml.split(/<\/a:p>/)) {
    const runs = [...para.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)].map((m) => decode(m[1]));
    if (runs.length) out.push(runs.join(""));
  }
  return out.join("\n");
}

const byNumber = (a: string, b: string) =>
  Number(a.match(/(\d+)\.xml$/)?.[1]) - Number(b.match(/(\d+)\.xml$/)?.[1]);

export async function parsePptx(bytes: Uint8Array | Buffer): Promise<ParsedPptx> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files);
  const read = (n: string) => zip.file(n)!.async("string");
  const slideFiles = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
  const noteFiles = names
    .filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n))
    .sort(byNumber);
  const chartFiles = names.filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)).sort(byNumber);
  return {
    slides: await Promise.all(slideFiles.map(async (n) => textOf(await read(n)))),
    notes: await Promise.all(noteFiles.map(async (n) => textOf(await read(n)))),
    charts: await Promise.all(chartFiles.map(read)),
    media: names.filter((n) => /^ppt\/media\/.+\..+$/.test(n)),
    coreXml: await read("docProps/core.xml"),
    files: names,
  };
}
