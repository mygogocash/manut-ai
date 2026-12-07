// Verifies the bundled terminal fonts and the Symbols Nerd Font subset: parses the WOFF2 binary and its OpenType cmap
// and name tables directly with Node's built-in Brotli decoder (no extra dependencies), asserting that every required
// terminal/prompt codepoint is mapped, dropped Material Design bulk stays absent, embedded licence metadata survives,
// fonts.css unicode-range matches the manifest, JetBrains Mono keeps box/block glyphs, and the subset stays within its
// byte budget.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/** Named size ceiling for the subset Symbols Nerd Font Mono WOFF2 binary (down from 1,229,388 bytes). */
const MAX_NERD_FONT_BYTES = 480 * 1024;

/** Maximum glyphs expected in the subset so an accidental re-import of the 10,624-glyph full font fails immediately. */
const MAX_NERD_FONT_GLYPHS = 3200;

/** Known table tags indexed 0..62 by the WOFF2 specification (section 5.1). */
const WOFF2_KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep",
  "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE",
  "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt",
  "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar",
  "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
] as const;

const FONTS_DIR = fileURLToPath(new URL("../../assets/fonts", import.meta.url));
const FONTS_CSS_PATH = fileURLToPath(new URL("./fonts.css", import.meta.url));
const SUBSET_SCRIPT_PATH = fileURLToPath(new URL("../../../scripts/subset-nerd-font.py", import.meta.url));

interface SubsetManifest {
  file: string;
  glyphCount: number;
  fileBytes: number;
  fileSHA256: string;
  ranges: Record<string, string[]>;
}

interface Woff2Tables {
  cmap: Set<number>;
  nameStrings: string[];
}

/** Parses a WOFF2 binary and extracts its mapped Unicode codepoints (cmap format 4 and 12) and OpenType name strings. */
function parseWoff2Font(bytes: Buffer): Woff2Tables {
  if (bytes.length < 48) throw new Error("buffer too short for a WOFF2 header");
  const magic = bytes.subarray(0, 4).toString("ascii");
  if (magic !== "wOF2") throw new Error(`expected wOF2 signature, found ${JSON.stringify(magic)}`);

  const numTables = bytes.readUInt16BE(12);
  const totalCompressedSize = bytes.readUInt32BE(20);
  if (numTables === 0) throw new Error("WOFF2 declares zero tables");

  let pos = 48;
  const readUIntBase128 = (): number => {
    let accum = 0;
    for (let i = 0; i < 5; i++) {
      if (pos >= bytes.length) throw new Error("truncated UIntBase128 in WOFF2 table directory");
      const b = bytes[pos++];
      if (i === 0 && b === 0x80) throw new Error("non-canonical leading zero in UIntBase128");
      if ((accum & 0xfe000000) !== 0) throw new Error("UIntBase128 overflow");
      accum = (accum << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) return accum;
    }
    throw new Error("UIntBase128 exceeds 5 bytes");
  };

  const tables: { tag: string; transformLength: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    if (pos >= bytes.length) throw new Error("truncated WOFF2 table directory");
    const flags = bytes[pos++];
    const tagIndex = flags & 0x3f;
    let tag: string;
    if (tagIndex === 63) {
      if (pos + 4 > bytes.length) throw new Error("truncated custom table tag in WOFF2");
      tag = bytes.subarray(pos, pos + 4).toString("ascii");
      pos += 4;
    } else {
      tag = WOFF2_KNOWN_TAGS[tagIndex];
    }
    const transformVersion = (flags >> 6) & 3;
    const origLength = readUIntBase128();
    const hasTransform = tag === "glyf" || tag === "loca" ? transformVersion !== 3 : transformVersion !== 0;
    const transformLength = hasTransform ? readUIntBase128() : origLength;
    tables.push({ tag, transformLength });
  }

  if (pos + totalCompressedSize > bytes.length) {
    throw new Error("WOFF2 compressed stream extends past end of file");
  }
  const stream = brotliDecompressSync(bytes.subarray(pos, pos + totalCompressedSize));

  let offset = 0;
  let cmapBuf: Buffer | null = null;
  let nameBuf: Buffer | null = null;
  for (const table of tables) {
    if (offset + table.transformLength > stream.length) {
      throw new Error(`table ${table.tag} extends past decompressed WOFF2 stream`);
    }
    const slice = stream.subarray(offset, offset + table.transformLength);
    if (table.tag === "cmap") cmapBuf = slice;
    if (table.tag === "name") nameBuf = slice;
    offset += table.transformLength;
  }

  if (!cmapBuf) throw new Error("WOFF2 font has no cmap table");
  return {
    cmap: parseOpenTypeCmap(cmapBuf),
    nameStrings: nameBuf ? parseOpenTypeName(nameBuf) : [],
  };
}

/** Parses OpenType cmap format 4 (BMP) and format 12 (full Unicode), skipping unmapped glyphId 0 entries. */
function parseOpenTypeCmap(cmap: Buffer): Set<number> {
  if (cmap.length < 4) throw new Error("truncated cmap header");
  const numSubtables = cmap.readUInt16BE(2);
  const mapped = new Set<number>();

  for (let i = 0; i < numSubtables; i++) {
    const recOffset = 4 + i * 8;
    if (recOffset + 8 > cmap.length) throw new Error("truncated cmap encoding record");
    const subOffset = cmap.readUInt32BE(recOffset + 4);
    if (subOffset + 2 > cmap.length) throw new Error("cmap subtable offset out of bounds");
    const format = cmap.readUInt16BE(subOffset);

    if (format === 4) {
      if (subOffset + 14 > cmap.length) throw new Error("truncated cmap format 4 header");
      const segCount = cmap.readUInt16BE(subOffset + 6) / 2;
      const endCodesOffset = subOffset + 14;
      const startCodesOffset = endCodesOffset + segCount * 2 + 2;
      const idDeltasOffset = startCodesOffset + segCount * 2;
      const idRangeOffsetsOffset = idDeltasOffset + segCount * 2;
      if (idRangeOffsetsOffset + segCount * 2 > cmap.length) throw new Error("truncated cmap format 4 segments");
      for (let s = 0; s < segCount; s++) {
        const start = cmap.readUInt16BE(startCodesOffset + s * 2);
        const end = cmap.readUInt16BE(endCodesOffset + s * 2);
        if (start === 0xffff && end === 0xffff) continue;
        const idDelta = cmap.readInt16BE(idDeltasOffset + s * 2);
        const idRangeOffsetPos = idRangeOffsetsOffset + s * 2;
        const idRangeOffset = cmap.readUInt16BE(idRangeOffsetPos);
        for (let cp = start; cp <= end; cp++) {
          let glyphId: number;
          if (idRangeOffset === 0) {
            glyphId = (cp + idDelta) & 0xffff;
          } else {
            const glyphPos = idRangeOffsetPos + idRangeOffset + (cp - start) * 2;
            if (glyphPos + 2 > cmap.length) throw new Error("cmap format 4 glyphIdArray out of bounds");
            const rawId = cmap.readUInt16BE(glyphPos);
            glyphId = rawId === 0 ? 0 : (rawId + idDelta) & 0xffff;
          }
          if (glyphId !== 0) mapped.add(cp);
        }
      }
    } else if (format === 12) {
      if (subOffset + 16 > cmap.length) throw new Error("truncated cmap format 12 header");
      const numGroups = cmap.readUInt32BE(subOffset + 12);
      if (subOffset + 16 + numGroups * 12 > cmap.length) throw new Error("truncated cmap format 12 groups");
      for (let g = 0; g < numGroups; g++) {
        const groupOffset = subOffset + 16 + g * 12;
        const start = cmap.readUInt32BE(groupOffset);
        const end = cmap.readUInt32BE(groupOffset + 4);
        const startGlyph = cmap.readUInt32BE(groupOffset + 8);
        for (let cp = start; cp <= end; cp++) {
          if (startGlyph + (cp - start) !== 0) mapped.add(cp);
        }
      }
    }
  }
  return mapped;
}

/** Reads UTF-16BE (Windows/Unicode) and ASCII (Macintosh) strings from an OpenType name table. */
function parseOpenTypeName(nameTable: Buffer): string[] {
  if (nameTable.length < 6) return [];
  const count = nameTable.readUInt16BE(2);
  const stringOffset = nameTable.readUInt16BE(4);
  const values: string[] = [];
  for (let i = 0; i < count; i++) {
    const rec = 6 + i * 12;
    if (rec + 12 > nameTable.length) break;
    const platformId = nameTable.readUInt16BE(rec);
    const length = nameTable.readUInt16BE(rec + 8);
    const offset = stringOffset + nameTable.readUInt16BE(rec + 10);
    if (offset + length > nameTable.length) continue;
    const raw = nameTable.subarray(offset, offset + length);
    if (platformId === 0 || platformId === 3) {
      // OpenType platform 0/3 stores name strings in UTF-16BE; swap pairs to decode with Node's utf16le decoder.
      const swapped = Buffer.from(raw);
      swapped.swap16();
      values.push(swapped.toString("utf16le"));
    } else if (platformId === 1) {
      values.push(raw.toString("latin1"));
    }
  }
  return values;
}

/** Expands CSS unicode-range tokens like "U+E0A0-E0D7" or "U+2665" into [start, end] pairs. */
function parseUnicodeRangeTokens(tokens: string[]): [number, number][] {
  return tokens.map((token) => {
    const match = /^U\+([0-9A-Fa-f]{4,6})(?:-([0-9A-Fa-f]{4,6}))?$/.exec(token.trim());
    if (!match) throw new Error(`invalid unicode-range token: ${token}`);
    const start = Number.parseInt(match[1], 16);
    const end = match[2] ? Number.parseInt(match[2], 16) : start;
    return [start, end];
  });
}

function inRanges(cp: number, ranges: [number, number][]): boolean {
  return ranges.some(([start, end]) => cp >= start && cp <= end);
}

describe("bundled terminal fonts", () => {
  it("subsets SymbolsNerdFontMono-Regular.woff2 cleanly while keeping every required prompt and TUI glyph", () => {
    const manifest = JSON.parse(readFileSync(join(FONTS_DIR, "SymbolsNerdFontSubset.json"), "utf8")) as SubsetManifest;
    const fontBytes = readFileSync(join(FONTS_DIR, manifest.file));

    expect(fontBytes.length).toBeGreaterThan(0);
    expect(fontBytes.length).toBeLessThanOrEqual(MAX_NERD_FONT_BYTES);
    expect(fontBytes.length).toBe(manifest.fileBytes);

    const sha256 = createHash("sha256").update(fontBytes).digest("hex");
    expect(sha256).toBe(manifest.fileSHA256);

    const { cmap, nameStrings } = parseWoff2Font(fontBytes);
    expect(cmap.size).toBe(manifest.glyphCount);
    expect(cmap.size).toBeLessThanOrEqual(MAX_NERD_FONT_GLYPHS);

    // Every single Powerline, devicon, codicon, octicon, Font Awesome, Seti, Weather, Font Logo, and curated MD glyph
    // that terminal prompts (Starship, Powerlevel10k, Oh-My-Zsh, eza, lsd, Claude Code, Codex) rely on must be mapped.
    const requiredCodepoints: [string, number][] = [
      ["IEC power symbol", 0x23fb],
      ["Heart", 0x2665],
      ["High voltage", 0x26a1],
      ["Pomicon clean code", 0xe000],
      ["Powerline git branch", 0xe0a0],
      ["Powerline line number", 0xe0a1],
      ["Powerline lock", 0xe0a2],
      ["Powerline right solid triangle", 0xe0b0],
      ["Powerline left solid triangle", 0xe0b2],
      ["Powerline right half-circle thick", 0xe0b4],
      ["Powerline left half-circle thick", 0xe0b6],
      ["Powerline flame", 0xe0c0],
      ["Powerline pixelation", 0xe0c4],
      ["Powerline honeycomb", 0xe0cc],
      ["Powerline Lego separator", 0xe0d1],
      ["Powerline right trapezoid", 0xe0d2],
      ["Powerline upper-left triangle", 0xe0d7],
      ["FA-Ext Python", 0xe235],
      ["Weather day sunny", 0xe30d],
      ["Seti config", 0xe615],
      ["Seti Rust", 0xe68b],
      ["Seti TypeScript", 0xe628],
      ["Devicon git", 0xe702],
      ["Devicon node", 0xe718],
      ["Devicon python", 0xe73c],
      ["Devicon rust", 0xe7a8],
      ["Modern Devicon TypeScript", 0xe8ca],
      ["Modern Devicon pnpm", 0xe865],
      ["Modern Devicon Vite", 0xe8d6],
      ["Modern Devicon Vitest", 0xe8d9],
      ["Modern Devicon Neovim", 0xe83a],
      ["Modern Devicon zsh", 0xe957],
      ["Codicon repo", 0xea62],
      ["Codicon git pull request", 0xea64],
      ["Codicon OpenAI", 0xec81],
      ["Codicon Claude", 0xec82],
      ["FA search", 0xf002],
      ["FA clock", 0xf017],
      ["FA lock", 0xf023],
      ["FA folder open", 0xf07c],
      ["FA terminal", 0xf120],
      ["FA code fork", 0xf126],
      ["FA Apple", 0xf179],
      ["Font Logos Apple", 0xf302],
      ["Font Logos Docker", 0xf308],
      ["Font Logos Ubuntu", 0xf31b],
      ["Octicon git branch", 0xf418],
      ["Octicon check", 0xf42e],
      ["Octicon repo", 0xf401],
      ["MD folder (Starship)", 0xf024b],
      ["MD git (Starship)", 0xf02a2],
      ["MD memory (Starship)", 0xf035b],
      ["MD nodejs (Starship)", 0xf0399],
      ["MD docker (Starship)", 0xf0868],
      ["MD kubernetes (Starship)", 0xf10fe],
      ["MD language_rust (Starship)", 0xf1617],
    ];
    for (const [label, cp] of requiredCodepoints) {
      expect(cmap.has(cp), `missing ${label} (U+${cp.toString(16).toUpperCase()})`).toBe(true);
    }

    // Verify all 40 Powerline glyphs defined in Nerd Fonts v3.5.1 survive intact.
    let powerlineCount = 0;
    for (let cp = 0xe0a0; cp <= 0xe0d7; cp++) {
      if (cmap.has(cp)) powerlineCount += 1;
    }
    expect(powerlineCount).toBe(40);

    // Every manifest single-codepoint entry must exist in cmap, and every manifest range must contribute glyphs.
    const allTokens = Object.values(manifest.ranges).flat();
    const manifestRanges = parseUnicodeRangeTokens(allTokens);
    for (const [start, end] of manifestRanges) {
      if (start === end) {
        expect(cmap.has(start), `manifest codepoint U+${start.toString(16).toUpperCase()} missing from cmap`).toBe(true);
      } else {
        let found = 0;
        for (let cp = start; cp <= end; cp++) if (cmap.has(cp)) found += 1;
        expect(found, `manifest range U+${start.toString(16)}-U+${end.toString(16)} yielded zero glyphs`).toBeGreaterThan(0);
      }
    }
    // No mapped glyph may fall outside the manifest ranges, and uncurated Material Design bulk must be dropped.
    for (const cp of cmap) {
      expect(inRanges(cp, manifestRanges), `unexpected glyph U+${cp.toString(16).toUpperCase()} outside manifest`).toBe(true);
    }
    expect(cmap.has(0xf0001)).toBe(false);
    expect(cmap.has(0xf1af0)).toBe(false);

    // Embedded OpenType name metadata must stay intact for licence attribution.
    expect(nameStrings.some((s) => s.includes("Symbols Nerd Font Mono"))).toBe(true);
    expect(nameStrings.some((s) => s.includes("MIT") || s.includes("Copyright"))).toBe(true);
  });

  it("keeps fonts.css unicode-range synchronized with the subset manifest and script output", () => {
    const css = readFileSync(FONTS_CSS_PATH, "utf8");
    const faceMatch = /@font-face\s*\{[^}]*Symbols Nerd Font Mono[^}]*unicode-range:\s*([^;]+);/s.exec(css);
    expect(faceMatch, "fonts.css must declare unicode-range for Symbols Nerd Font Mono").not.toBeNull();
    const cssRange = faceMatch![1].replace(/\s+/g, " ").trim();
    const scriptRange = execFileSync("python3", [SUBSET_SCRIPT_PATH, "--print-css-unicode-range"], { encoding: "utf8" }).trim();
    expect(cssRange).toBe(scriptRange);
  });

  it("keeps full Box Drawing and Block Elements coverage in JetBrainsMono-Regular.woff2", () => {
    const { cmap } = parseWoff2Font(readFileSync(join(FONTS_DIR, "JetBrainsMono-Regular.woff2")));
    for (let cp = 0x2500; cp <= 0x257f; cp++) {
      expect(cmap.has(cp), `JetBrains Mono missing box drawing U+${cp.toString(16).toUpperCase()}`).toBe(true);
    }
    for (let cp = 0x2580; cp <= 0x259f; cp++) {
      expect(cmap.has(cp), `JetBrains Mono missing block element U+${cp.toString(16).toUpperCase()}`).toBe(true);
    }
  });

  it("rejects malformed WOFF2 buffers in the parser and refuses symlinks in subset-nerd-font.py", () => {
    expect(() => parseWoff2Font(Buffer.alloc(12))).toThrow(/too short/);
    const badMagic = Buffer.alloc(48);
    badMagic.write("wOFF", 0, "ascii");
    expect(() => parseWoff2Font(badMagic)).toThrow(/expected wOF2/);
    const zeroTables = Buffer.alloc(48);
    zeroTables.write("wOF2", 0, "ascii");
    expect(() => parseWoff2Font(zeroTables)).toThrow(/zero tables/);

    const dir = mkdtempSync(join(tmpdir(), "manut-font-test-"));
    try {
      const linkPath = join(dir, "manifest-link.json");
      symlinkSync(join(FONTS_DIR, "SymbolsNerdFontSubset.json"), linkPath);
      expect(() =>
        execFileSync("python3", [SUBSET_SCRIPT_PATH, "--manifest", linkPath, "--print-css-unicode-range"], { stdio: "pipe" }),
      ).toThrow();
      // Generating a subset without an explicit --input full font must fail closed so added glyphs are never silently dropped.
      expect(() => execFileSync("python3", [SUBSET_SCRIPT_PATH], { stdio: "pipe" })).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
