// fontkit ships no types; the export tests only ask a font whether it has a glyph for a code point.
declare module "fontkit" {
  export function create(data: Uint8Array | Buffer): {
    hasGlyphForCodePoint(codePoint: number): boolean;
  };
}
