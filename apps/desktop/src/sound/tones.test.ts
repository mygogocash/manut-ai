// Verifies the bundled notification tone assets: every URL in TONE_URL resolves to a real non-empty AAC (.m4a) file
// with a valid ISO BMFF container (ftyp header, moov/stsd/mp4a codec atom, and mdat payload), matches its recorded
// SHA-256 manifest entry, leaves no obsolete WAV files behind, and stays within the asset size budget.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TONE_URL } from "./tones";

/** Named size ceilings for the bundled AAC tones so regressions fail loudly in unit tests. */
const MAX_TONE_FILE_BYTES = 64 * 1024;
const MAX_TONES_TOTAL_BYTES = 160 * 1024;

/** ISO BMFF major brands accepted for Apple/MPEG-4 AAC audio containers. */
const ALLOWED_BRANDS = new Set(["M4A ", "mp42", "isom"]);

/** Box types whose payloads hold child ISO BMFF boxes directly after their 8-byte header. */
const CONTAINER_BOXES = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

const SOUNDS_DIR = fileURLToPath(new URL("../assets/sounds", import.meta.url));

interface SoundManifestEntry {
  name: string;
  file: string;
  fileSHA256: string;
}

interface SoundManifest {
  sounds: SoundManifestEntry[];
}

interface IsoBmffSummary {
  brand: string;
  topBoxes: string[];
  hasMp4a: boolean;
}

/** Parses an ISO BMFF buffer by walking its box structure rather than matching raw bytes with a regex. */
function parseIsoBmffAac(bytes: Buffer): IsoBmffSummary {
  if (bytes.length < 16) throw new Error("buffer too short for an ISO BMFF ftyp box");

  const firstSize = bytes.readUInt32BE(0);
  const firstType = bytes.subarray(4, 8).toString("ascii");
  if (firstType !== "ftyp") throw new Error(`expected leading ftyp box, found ${JSON.stringify(firstType)}`);
  if (firstSize < 16 || firstSize > bytes.length) throw new Error(`invalid ftyp box size ${firstSize}`);

  const brand = bytes.subarray(8, 12).toString("ascii");
  const topBoxes: string[] = [];
  let hasMp4a = false;

  const walk = (start: number, end: number, depth: number): void => {
    let pos = start;
    while (pos + 8 <= end) {
      let size = bytes.readUInt32BE(pos);
      const type = bytes.subarray(pos + 4, pos + 8).toString("ascii");
      let headerSize = 8;
      if (size === 1) {
        if (pos + 16 > end) throw new Error(`truncated 64-bit box header for ${type}`);
        const wideSize = bytes.readBigUInt64BE(pos + 8);
        if (wideSize > BigInt(end - pos)) throw new Error(`invalid 64-bit box ${type} size ${wideSize} at offset ${pos}`);
        size = Number(wideSize);
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerSize || pos + size > end) {
        throw new Error(`invalid box ${type} size ${size} at offset ${pos}`);
      }
      if (depth === 0) topBoxes.push(type);
      if (type === "mp4a") hasMp4a = true;
      if (CONTAINER_BOXES.has(type)) {
        walk(pos + headerSize, pos + size, depth + 1);
      } else if (type === "stsd") {
        // Sample Description (stsd) is a FullBox (4-byte version/flags) followed by a 4-byte entry count.
        if (pos + headerSize + 8 > pos + size) throw new Error("truncated stsd box");
        walk(pos + headerSize + 8, pos + size, depth + 1);
      }
      pos += size;
    }
    if (pos !== end) throw new Error(`unparsed trailing bytes between ${pos} and ${end}`);
  };

  walk(0, bytes.length, 0);
  return { brand, topBoxes, hasMp4a };
}

describe("bundled tone assets", () => {
  it("resolves every TONE_URL entry to a valid, budgeted AAC .m4a file matching its manifest SHA-256", () => {
    const manifest = JSON.parse(readFileSync(join(SOUNDS_DIR, "AndroidSoundSources.json"), "utf8")) as SoundManifest;
    const manifestByFile = new Map(manifest.sounds.map((entry) => [entry.file, entry]));

    const referencedFiles: string[] = [];
    let totalBytes = 0;

    for (const [id, url] of Object.entries(TONE_URL)) {
      const filePath = fileURLToPath(url);
      const fileName = basename(filePath);
      expect(fileName, `${id} should use an .m4a extension`).toMatch(/^Tone-[A-Za-z]+\.m4a$/);
      referencedFiles.push(fileName);

      const bytes = readFileSync(filePath);
      expect(bytes.length, `${fileName} must be non-empty`).toBeGreaterThan(0);
      expect(bytes.length, `${fileName} exceeds per-file AAC budget`).toBeLessThanOrEqual(MAX_TONE_FILE_BYTES);
      totalBytes += bytes.length;

      const parsed = parseIsoBmffAac(bytes);
      expect(ALLOWED_BRANDS.has(parsed.brand), `${fileName} has unexpected brand ${parsed.brand}`).toBe(true);
      expect(parsed.topBoxes, `${fileName} must contain moov and mdat boxes`).toEqual(expect.arrayContaining(["ftyp", "moov", "mdat"]));
      expect(parsed.hasMp4a, `${fileName} must declare an mp4a AAC sample entry`).toBe(true);

      const entry = manifestByFile.get(fileName);
      expect(entry, `${fileName} must be recorded in AndroidSoundSources.json`).toBeDefined();
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      expect(sha256, `${fileName} SHA-256 must match AndroidSoundSources.json`).toBe(entry?.fileSHA256);
    }

    expect(totalBytes, "combined AAC tones exceed total budget").toBeLessThanOrEqual(MAX_TONES_TOTAL_BYTES);
    expect([...manifestByFile.keys()].sort()).toEqual([...referencedFiles].sort());

    const diskFiles = readdirSync(SOUNDS_DIR).filter((name) => name !== "AndroidSoundSources.json");
    expect(diskFiles.filter((name) => name.endsWith(".wav"))).toEqual([]);
    expect(diskFiles.sort()).toEqual([...referencedFiles].sort());
  });

  it("rejects non-ISO-BMFF, truncated, and non-AAC buffers in the container validator", () => {
    expect(() => parseIsoBmffAac(Buffer.alloc(8))).toThrow(/too short/);
    expect(() => parseIsoBmffAac(Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00", "binary"))).toThrow(/expected leading ftyp/);
    // A syntactically valid ftyp box alone without moov, mdat, or mp4a reports missing AAC metadata.
    const ftypOnly = Buffer.alloc(20);
    ftypOnly.writeUInt32BE(20, 0);
    ftypOnly.write("ftypM4A ", 4, "ascii");
    const parsed = parseIsoBmffAac(ftypOnly);
    expect(parsed.topBoxes).toEqual(["ftyp"]);
    expect(parsed.hasMp4a).toBe(false);
    // Trailing garbage bytes after a valid box must be rejected rather than silently ignored.
    const withTrailing = Buffer.concat([ftypOnly, Buffer.from([1, 2, 3])]);
    expect(() => parseIsoBmffAac(withTrailing)).toThrow(/unparsed trailing bytes/);
    // A truncated stsd container inside moov must fail closed.
    const badStsd = Buffer.alloc(12);
    badStsd.writeUInt32BE(12, 0);
    badStsd.write("stsd", 4, "ascii");
    const badMoov = Buffer.alloc(8 + badStsd.length);
    badMoov.writeUInt32BE(badMoov.length, 0);
    badMoov.write("moov", 4, "ascii");
    badStsd.copy(badMoov, 8);
    expect(() => parseIsoBmffAac(Buffer.concat([ftypOnly, badMoov]))).toThrow(/truncated stsd/);
  });
});
