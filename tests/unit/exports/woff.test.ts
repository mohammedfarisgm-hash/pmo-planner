import fs from "node:fs";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Font } from "@react-pdf/renderer";
import { woffToSfnt } from "@/lib/exports/pdf/fonts";

/**
 * The Arabic font is bundled as WOFF (compressed tables). The PDF library unpacked those tables again for every document
 * with a slow decompressor: more than half the time of an Arabic PDF. `woffToSfnt` unpacks the file once and the library is
 * given the plain font. These tests check the unpacked font against what the WOFF file itself declares (its size and the
 * checksum of every table), so they do not depend on the code they test.
 */
const FILES = ["arabic-400.woff", "arabic-700.woff"].map(
  (name) => `assets/fonts/noto-sans-arabic/${name}`
);

interface Table {
  tag: string;
  checksum: number;
  offset: number;
  length: number;
}
const sfntTables = (font: Buffer): Table[] =>
  Array.from({ length: font.readUInt16BE(4) }, (_, i) => {
    const at = 12 + i * 16;
    return {
      tag: font.toString("latin1", at, at + 4),
      checksum: font.readUInt32BE(at + 4),
      offset: font.readUInt32BE(at + 8),
      length: font.readUInt32BE(at + 12),
    };
  });
/** The checksum the font format defines: the table as big-endian 32-bit words, padded with zeros, added up. */
function checksum(font: Buffer, t: Table): number {
  const padded = Buffer.alloc((t.length + 3) & ~3);
  font.copy(padded, 0, t.offset, t.offset + t.length);
  // The font's own checksum field (in "head") counts as zero when the table is summed.
  if (t.tag === "head") padded.writeUInt32BE(0, 8);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
}

describe("woffToSfnt: the bundled Arabic font, unpacked once", () => {
  for (const file of FILES) {
    it(`${file}: the size the WOFF file declares, and every table has the checksum it declares`, () => {
      const woff = fs.readFileSync(file);
      expect(woff.toString("latin1", 0, 4)).toBe("wOFF");
      const font = woffToSfnt(woff);
      // "totalSfntSize" of the WOFF header: the size of the font before it was packed.
      expect(font.length).toBe(woff.readUInt32BE(16));
      expect(font.readUInt32BE(0)).toBe(0x00010000); // a TrueType font, no longer "wOFF"
      const tables = sfntTables(font);
      expect(tables.length).toBe(woff.readUInt16BE(12));
      expect(tables.length).toBeGreaterThan(10);
      for (const t of tables) {
        expect(t.offset % 4, t.tag).toBe(0);
        expect(t.offset + t.length, t.tag).toBeLessThanOrEqual(font.length);
        expect(checksum(font, t), t.tag).toBe(t.checksum);
      }
      // sorted by tag, as the format requires, and with the tables a font needs to draw and be embedded
      const tags = tables.map((t) => t.tag);
      expect(tags).toEqual([...tags].sort());
      for (const need of ["cmap", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "GSUB"])
        expect(tags, need).toContain(need);
    });
  }

  it("a table that was stored without compression is copied as it is", () => {
    // A two-table WOFF made here: one table stored, one compressed.
    const stored = Buffer.from("ABCDEFGH"); // 8 bytes: compression would not make it smaller
    const plain = Buffer.alloc(400, "x");
    const packed = zlib.deflateSync(plain);
    const header = Buffer.alloc(44);
    header.write("wOFF", 0, "latin1");
    header.writeUInt32BE(0x00010000, 4);
    header.writeUInt16BE(2, 12);
    const dir = Buffer.alloc(40);
    const dataAt = 44 + 40;
    dir.write("aaaa", 0, "latin1");
    dir.writeUInt32BE(dataAt, 4);
    dir.writeUInt32BE(stored.length, 8);
    dir.writeUInt32BE(stored.length, 12);
    dir.write("bbbb", 20, "latin1");
    dir.writeUInt32BE(dataAt + stored.length, 24);
    dir.writeUInt32BE(packed.length, 28);
    dir.writeUInt32BE(plain.length, 32);
    const font = woffToSfnt(Buffer.concat([header, dir, stored, packed]));
    const [a, b] = sfntTables(font);
    expect([a.tag, b.tag]).toEqual(["aaaa", "bbbb"]);
    expect(font.subarray(a.offset, a.offset + a.length).equals(stored)).toBe(true);
    expect(font.subarray(b.offset, b.offset + b.length).equals(plain)).toBe(true);
    expect(font.length).toBe(12 + 32 + 8 + 400);
    // two tables: search range 32, entry selector 1, range shift 0
    expect([font.readUInt16BE(6), font.readUInt16BE(8), font.readUInt16BE(10)]).toEqual([32, 1, 0]);
  });

  it("refuses what is not a well-formed WOFF 1.0 file", () => {
    const woff = fs.readFileSync(FILES[0]);
    expect(() => woffToSfnt(Buffer.from("not a font"))).toThrow(/Not a WOFF/);
    expect(() => woffToSfnt(Buffer.concat([Buffer.from("wOF2"), woff.subarray(4)]))).toThrow(
      /Not a WOFF/
    );
    // the directory is cut short
    expect(() => woffToSfnt(woff.subarray(0, 60))).toThrow(/cut short/);
    // the file ends before its last table does
    expect(() => woffToSfnt(woff.subarray(0, woff.length - 100))).toThrow(/past the end/);
    // a table that declares a longer length than it unpacks to
    const wrong = Buffer.from(woff);
    wrong.writeUInt32BE(wrong.readUInt32BE(44 + 12) + 4, 44 + 12);
    expect(() => woffToSfnt(wrong)).toThrow(/declared length|incorrect|invalid|unexpected/i);
  });
});

describe("the PDF library is given the plain font, not the packed file", () => {
  afterEach(() => vi.restoreAllMocks());

  it("registers both weights as plain TrueType data", async () => {
    vi.resetModules();
    const register = vi.spyOn(Font, "register").mockImplementation(() => undefined);
    const fresh = await import("@/lib/exports/pdf/fonts");
    fresh.registerArabicFonts();
    fresh.registerArabicFonts(); // once per process
    expect(register).toHaveBeenCalledTimes(1);
    const arg = register.mock.calls[0][0] as {
      family: string;
      fonts: { src: string; fontWeight?: number }[];
    };
    expect(arg.family).toBe(fresh.ARABIC_FONT);
    expect(arg.fonts.map((f) => f.fontWeight)).toEqual([undefined, 700]);
    arg.fonts.forEach((f, i) => {
      expect(f.src.startsWith("data:font/ttf;base64,")).toBe(true);
      const bytes = Buffer.from(f.src.slice(f.src.indexOf(",") + 1), "base64");
      expect(bytes.readUInt32BE(0)).toBe(0x00010000);
      expect(bytes.equals(woffToSfnt(fs.readFileSync(FILES[i])))).toBe(true);
    });
  });
});
