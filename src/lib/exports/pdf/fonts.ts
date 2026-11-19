import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Font } from "@react-pdf/renderer";

/**
 * The font of an Arabic PDF: Noto Sans Arabic (SIL Open Font License, bundled in `assets/fonts/noto-sans-arabic`) for Arabic
 * letters, and the PDF's built-in Helvetica for everything else (digits, English names, punctuation): the Arabic file has no
 * Latin letters or digits, and a Latin Noto file was tried and made the export about thirty times slower (its kerning tables
 * are slow in the layout library). A piece of text is split into runs (`splitRuns`) and each run is set in its font. The
 * English PDF never touches any of this.
 */
export const ARABIC_FONT = "NotoArabic";
export const LATIN_FONT = "Helvetica";
export const LATIN_FONT_BOLD = "Helvetica-Bold";

let registered = false;

/**
 * The bundled files are WOFF: each table of the font is compressed. Given a WOFF file the PDF library decompresses the
 * tables again for every document, with a slow decompressor written in JavaScript: that was more than half the time of an
 * Arabic PDF. So the file is unpacked ONCE, here, with Node's own zlib, and the library is given the plain font
 * (`woffToSfnt`), which it reads with no decompression at all.
 */
export function registerArabicFonts(): void {
  if (registered) return;
  const dir = path.join(process.cwd(), "assets", "fonts", "noto-sans-arabic");
  const plain = (name: string) =>
    `data:font/ttf;base64,${woffToSfnt(fs.readFileSync(path.join(dir, name))).toString("base64")}`;
  Font.register({
    family: ARABIC_FONT,
    fonts: [{ src: plain("arabic-400.woff") }, { src: plain("arabic-700.woff"), fontWeight: 700 }],
  });
  registered = true;
}

const WOFF_SIGNATURE = 0x774f4646; // "wOFF"
const WOFF_HEADER = 44;
const WOFF_ENTRY = 20;
const SFNT_HEADER = 12;
const SFNT_ENTRY = 16;

/**
 * A WOFF 1.0 file as the plain font it wraps (an "sfnt": TrueType or OpenType). WOFF is the same tables, each one
 * compressed with zlib or stored as it is, behind a different directory; nothing in a table changes. Throws on anything
 * that is not a well-formed WOFF 1.0 file (a table that runs past the end, or does not unpack to the length it declares).
 */
export function woffToSfnt(woff: Buffer): Buffer {
  if (woff.length < WOFF_HEADER || woff.readUInt32BE(0) !== WOFF_SIGNATURE)
    throw new Error("Not a WOFF 1.0 font file");
  const flavor = woff.readUInt32BE(4);
  const numTables = woff.readUInt16BE(12);
  if (numTables === 0 || WOFF_HEADER + numTables * WOFF_ENTRY > woff.length)
    throw new Error("WOFF font file: the table directory is cut short");
  const tables = Array.from({ length: numTables }, (_, i) => {
    const at = WOFF_HEADER + i * WOFF_ENTRY;
    const offset = woff.readUInt32BE(at + 4);
    const compLength = woff.readUInt32BE(at + 8);
    const origLength = woff.readUInt32BE(at + 12);
    if (offset + compLength > woff.length || compLength > origLength)
      throw new Error("WOFF font file: a table runs past the end of the file");
    const stored = woff.subarray(offset, offset + compLength);
    // A table is compressed only when that made it smaller; otherwise it is stored as it is.
    const data = compLength < origLength ? zlib.inflateSync(stored) : stored;
    if (data.length !== origLength)
      throw new Error("WOFF font file: a table does not unpack to its declared length");
    return { tag: woff.subarray(at, at + 4), checksum: woff.readUInt32BE(at + 16), data };
  });

  // The plain font: a 12-byte header, one 16-byte record per table (in the same order: WOFF keeps them sorted by tag, as
  // the plain font requires), then the tables, each starting on a 4-byte boundary.
  const pad = (n: number) => (n + 3) & ~3;
  const size =
    SFNT_HEADER + numTables * SFNT_ENTRY + tables.reduce((n, t) => n + pad(t.data.length), 0);
  const out = Buffer.alloc(size);
  const entrySelector = Math.floor(Math.log2(numTables));
  const searchRange = 2 ** entrySelector * SFNT_ENTRY;
  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(numTables * SFNT_ENTRY - searchRange, 10);
  let offset = SFNT_HEADER + numTables * SFNT_ENTRY;
  tables.forEach((t, i) => {
    const at = SFNT_HEADER + i * SFNT_ENTRY;
    t.tag.copy(out, at);
    out.writeUInt32BE(t.checksum, at + 4);
    out.writeUInt32BE(offset, at + 8);
    out.writeUInt32BE(t.data.length, at + 12);
    t.data.copy(out, offset);
    offset += pad(t.data.length);
  });
  return out;
}

/** The Arabic letters, marks and presentation forms (the Arabic file has them, and the space). */
const ARABIC_CHAR = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;

export interface Run {
  text: string;
  arabic: boolean;
}

/** Splits text into runs by the font that has the letters; a space between two Arabic words stays in the Arabic run. */
export function splitRuns(text: string): Run[] {
  const runs: Run[] = [];
  const chars = [...text];
  chars.forEach((ch, i) => {
    let arabic = ARABIC_CHAR.test(ch);
    if (!arabic && /\s/.test(ch)) {
      const prev = runs.at(-1);
      const next = chars.slice(i + 1).find((c) => !/\s/.test(c));
      arabic = !!prev?.arabic && !!next && ARABIC_CHAR.test(next);
    }
    const last = runs.at(-1);
    if (last && last.arabic === arabic) last.text += ch;
    else runs.push({ text: ch, arabic });
  });
  return runs;
}

/**
 * Arabic letters joined into their connected shapes BEFORE they reach the PDF writer. The PDF library's own shaper puts the
 * dots of a letter in as separate marks, and in the PDF the body of the first letter of a word went missing (checked by
 * rendering a page). Presentation Forms-B are whole glyphs in the bundled font, so the text is turned into those here and
 * the library has no shaping left to get wrong. [isolated, final, initial, medial]; a letter that joins only to the one
 * before it has no initial or medial form.
 */
const FORMS: Record<number, [number, number | null, number | null, number | null]> = {
  0x0621: [0xfe80, null, null, null],
  0x0622: [0xfe81, 0xfe82, null, null],
  0x0623: [0xfe83, 0xfe84, null, null],
  0x0624: [0xfe85, 0xfe86, null, null],
  0x0625: [0xfe87, 0xfe88, null, null],
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c],
  0x0627: [0xfe8d, 0xfe8e, null, null],
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92],
  0x0629: [0xfe93, 0xfe94, null, null],
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98],
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c],
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4],
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8],
  0x062f: [0xfea9, 0xfeaa, null, null],
  0x0630: [0xfeab, 0xfeac, null, null],
  0x0631: [0xfead, 0xfeae, null, null],
  0x0632: [0xfeaf, 0xfeb0, null, null],
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4],
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc],
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0],
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8],
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc],
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0],
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4],
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8],
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0],
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4],
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec],
  0x0648: [0xfeed, 0xfeee, null, null],
  0x0649: [0xfeef, 0xfef0, null, null],
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4],
};

/** Lam followed by an alef: one ligature glyph [isolated, final]. */
const LAM_ALEF: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

const isMark = (cp: number) => cp >= 0x064b && cp <= 0x065f;
/** A letter that connects to the one after it (it has an initial form). */
const joinsNext = (cp: number) => !!FORMS[cp]?.[2];
const isLetter = (cp: number) => cp in FORMS;

/**
 * Joins the letters of Arabic text into Presentation Forms-B. A mark (short vowel, tanween, shadda) is transparent to the
 * joining of the letters around it and is kept right after its letter; the font places it (GPOS "mark" feature).
 */
export function reshapeArabic(text: string): string {
  const cps = [...text].map((c) => c.codePointAt(0)!);
  // the letters only, with the index of each in `cps`: marks do not break a connection
  const base = cps.map((cp, i) => (isMark(cp) ? -1 : i)).filter((i) => i >= 0);
  const out: number[] = [];
  let bi = 0; // position in `base` of the next non-mark character
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    if (isMark(cp)) {
      out.push(cp);
      continue;
    }
    const prev = bi > 0 ? cps[base[bi - 1]] : 0;
    const next = bi + 1 < base.length ? cps[base[bi + 1]] : 0;
    bi++;
    if (!isLetter(cp)) {
      out.push(cp);
      continue;
    }
    const joinPrev = joinsNext(prev);
    // lam + alef is one ligature glyph (a mark between them is moved after the ligature)
    if (cp === 0x0644 && next in LAM_ALEF) {
      const [iso, fin] = LAM_ALEF[next];
      out.push(joinPrev ? fin : iso);
      // the alef is consumed: skip it, keeping any marks that sit between the two letters
      bi++;
      let j = i + 1;
      while (j < cps.length && isMark(cps[j])) out.push(cps[j++]);
      i = j; // cps[j] is the alef
      continue;
    }
    const joinNext = joinsNext(cp) && isLetter(next);
    const [iso, fin, ini, med] = FORMS[cp];
    let form = iso;
    if (joinPrev && joinNext) form = med ?? fin ?? iso;
    else if (joinPrev) form = fin ?? iso;
    else if (joinNext) form = ini ?? iso;
    out.push(form);
  }
  return String.fromCodePoint(...out);
}

/**
 * The text is already in its final shapes, so the layout library's own shaping is switched off for Arabic runs. This matters:
 * its "ccmp" step splits the hamza-bearing presentation forms (أ إ ئ ...) into a bare letter plus a separate mark, and the PDF
 * ended up with the mark alone and the letter's glyph missing or wrong. Marks keep their positioning ("mark"/"mkmk").
 */
export const ARABIC_FEATURES: Record<string, boolean> = {
  ccmp: false,
  locl: false,
  isol: false,
  init: false,
  medi: false,
  fina: false,
  med2: false,
  fin2: false,
  fin3: false,
  rlig: false,
  liga: false,
  clig: false,
  dlig: false,
  calt: false,
  rclt: false,
  mset: false,
  curs: false,
};

/** U+200E: keeps a date's hyphens European after an Arabic word (it lives in the ARABIC run: Helvetica has no glyph for it). */
export const LRM = String.fromCharCode(0x200e);
