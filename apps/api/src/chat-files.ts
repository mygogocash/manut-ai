import { type AttachmentMeasure, MAX_IMAGE_EDGE_PX, MAX_PDF_PAGES } from "./model-price";
import { countPdfPages } from "./chat-pdf";

/// Measuring a picture or a PDF a person attached for Buddy (row 238j1,
/// `docs/buddy-files.md`, "What is taken"). Everything here reads bytes a
/// stranger chose, so every walk moves forward through the file by at least one
/// byte a step, every length is checked against what is left before it is used,
/// and nothing is decoded: a picture's size comes from its header, and its
/// pixels are copied as they are. The kind is decided by the first bytes, never
/// by a name or by the type the desktop named, and a file whose declared type is
/// not what its bytes are is refused as unsupported.

/// The largest file taken. Anthropic refuses a picture over 5 MB and does not say
/// whether that is the file or its base64, so 3 MiB (4 MiB of base64) is under it
/// either way, and the same limit for a PDF keeps the route's one limit.
export const MAX_CHAT_FILE_BYTES = 3 * 1024 * 1024;

export const CHAT_FILE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf"] as const;
export type ChatFileMediaType = (typeof CHAT_FILE_MEDIA_TYPES)[number];

/// Why a file was refused, as the route will answer it (400, `docs/buddy-files.md`,
/// "The API"). A refusal names a code and a limit, never anything from the file.
export type ChatFileRefusal =
  | { error: "unsupported_file" }
  | { error: "file_too_big"; maxBytes: number }
  | { error: "image_too_large"; maxEdgePx: number }
  | { error: "pdf_too_long"; maxPages: number }
  | { error: "unreadable_pdf" };

/// A file that may be sent: its kind, its measure for the hold, and the bytes to
/// send, which for a picture are the file with its metadata taken out.
export type MeasuredChatFile = {
  mediaType: ChatFileMediaType;
  measure: AttachmentMeasure;
  bytes: Uint8Array;
};

export type ChatFileResult = ({ ok: true } & MeasuredChatFile) | ({ ok: false } & ChatFileRefusal);

const unsupported: ChatFileResult = { ok: false, error: "unsupported_file" };

/// Measures one file. `declared` is the media type the caller named; it must be
/// one of the four and must be what the first bytes say.
export async function measureChatFile(bytes: Uint8Array, declared: string): Promise<ChatFileResult> {
  if (!(CHAT_FILE_MEDIA_TYPES as readonly string[]).includes(declared)) return unsupported;
  // The size limit is checked before a single byte is read, so a large file costs
  // nothing but its length.
  if (bytes.byteLength > MAX_CHAT_FILE_BYTES) return { ok: false, error: "file_too_big", maxBytes: MAX_CHAT_FILE_BYTES };
  const sniffed = sniffChatFile(bytes);
  if (sniffed === null || sniffed !== declared) return unsupported;
  if (sniffed === "application/pdf") {
    const pages = await countPdfPages(bytes, { maxPages: MAX_PDF_PAGES });
    if (pages.ok === false) {
      return pages.tooLong
        ? { ok: false, error: "pdf_too_long", maxPages: MAX_PDF_PAGES }
        : { ok: false, error: "unreadable_pdf" };
    }
    if (pages.pages > MAX_PDF_PAGES) return { ok: false, error: "pdf_too_long", maxPages: MAX_PDF_PAGES };
    return { ok: true, mediaType: sniffed, measure: { kind: "pdf", pages: pages.pages }, bytes };
  }
  const image = sniffed === "image/png" ? readPng(bytes) : sniffed === "image/jpeg" ? readJpeg(bytes) : readWebp(bytes);
  if (image === null) return unsupported;
  // A zero edge is a size that cannot be read; a large one is a picture the
  // provider would refuse, and is answered with the limit so the person can shrink it.
  if (image.widthPx < 1 || image.heightPx < 1) return unsupported;
  if (image.widthPx > MAX_IMAGE_EDGE_PX || image.heightPx > MAX_IMAGE_EDGE_PX) {
    return { ok: false, error: "image_too_large", maxEdgePx: MAX_IMAGE_EDGE_PX };
  }
  return {
    ok: true,
    mediaType: sniffed,
    measure: { kind: "image", widthPx: image.widthPx, heightPx: image.heightPx },
    bytes: image.stripped,
  };
}

/// The longest base64 a file of MAX_CHAT_FILE_BYTES comes to: four characters for every three bytes, the last group padded.
export const MAX_CHAT_FILE_BASE64_CHARS = Math.ceil(MAX_CHAT_FILE_BYTES / 3) * 4;

const STANDARD_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/// A file's bytes from standard base64 with its padding (row 238j2; the route's `data`, row 238j3), or null for an empty
/// string, one past the size limit, or anything that is not exactly that alphabet in whole groups of four. The length is
/// checked before a character is read, so a long string costs nothing but its length.
export function chatFileBytes(data: string): Uint8Array | null {
  if (data.length === 0 || data.length > MAX_CHAT_FILE_BASE64_CHARS || !STANDARD_BASE64.test(data)) return null;
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (bytes.byteLength < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) if (bytes[at + i] !== prefix[i]) return false;
  return true;
}

function ascii(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}

/// The kind the first bytes say, or null for anything else: SVG, GIF, HEIC, HTML
/// and every other file fall here, since none of them starts with these bytes.
export function sniffChatFile(bytes: Uint8Array): ChatFileMediaType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  if (startsWith(bytes, ascii("%PDF-1.")) || startsWith(bytes, ascii("%PDF-2."))) return "application/pdf";
  return null;
}

type ReadImage = { widthPx: number; heightPx: number; stripped: Uint8Array };

function u16be(bytes: Uint8Array, at: number): number {
  return (bytes[at]! << 8) | bytes[at + 1]!;
}

function u32be(bytes: Uint8Array, at: number): number {
  // Multiplying the top byte keeps the result a positive integer where a shift
  // would make a length of 2^31 or more negative.
  return bytes[at]! * 0x1000000 + ((bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!);
}

function u32le(bytes: Uint8Array, at: number): number {
  return bytes[at + 3]! * 0x1000000 + ((bytes[at + 2]! << 16) | (bytes[at + 1]! << 8) | bytes[at]!);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.byteLength;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
}

/// The PNG chunks that carry words, a camera's details or a time, and nothing a
/// viewer needs to draw the picture.
const PNG_METADATA_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

/// Reads a PNG's size from IHDR, which must be its first chunk, and copies every
/// chunk but the metadata ones up to IEND. Anything after IEND is dropped, since a
/// viewer never draws it and it can carry anything. A moving PNG (`acTL`) is
/// refused as a GIF is: each frame is a picture of its own.
function readPng(bytes: Uint8Array): ReadImage | null {
  let at = PNG_SIGNATURE.length;
  const kept: Uint8Array[] = [bytes.subarray(0, at)];
  let size: { widthPx: number; heightPx: number } | null = null;
  // Each chunk is at least 12 bytes, so the walk ends within length / 12 steps.
  while (at + 12 <= bytes.byteLength) {
    const length = u32be(bytes, at);
    const type = fourcc(bytes, at + 4);
    const end = at + 12 + length;
    if (length > bytes.byteLength || end > bytes.byteLength) return null;
    if (size === null) {
      if (type !== "IHDR" || length !== 13) return null;
      size = { widthPx: u32be(bytes, at + 8), heightPx: u32be(bytes, at + 12) };
    }
    if (type === "acTL") return null;
    if (!PNG_METADATA_CHUNKS.has(type)) kept.push(bytes.subarray(at, end));
    at = end;
    if (type === "IEND") return { ...size, stripped: concat(kept) };
  }
  return null;
}

/// A JPEG frame header's markers: SOF0 to SOF15 but DHT (C4), JPG (C8) and DAC (CC),
/// which share the range and are not frames.
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/// Walks a JPEG's segments to EOI. APP1 to APP15 and COM are dropped (EXIF with its
/// place and time, XMP, a maker's notes, an ICC profile's names), except two: an
/// Adobe APP14, which says how the colours are coded and carries nothing else,
/// and the picture's turn, which EXIF carries and without which a phone photo is
/// read on its side, so it is written back as an EXIF of that one value. Scans are
/// copied byte for byte. Anything after EOI is dropped.
function readJpeg(bytes: Uint8Array): ReadImage | null {
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  let size: { widthPx: number; heightPx: number } | null = null;
  let orientation: number | null = null;
  // Every step moves `at` forward by at least two bytes, so the walk ends.
  while (at < bytes.byteLength) {
    if (bytes[at] !== 0xff) return null;
    // Fill bytes: any number of FF before a marker.
    while (at < bytes.byteLength && bytes[at] === 0xff) at += 1;
    if (at >= bytes.byteLength) return null;
    const marker = bytes[at]!;
    const markerStart = at - 1;
    at += 1;
    if (marker === 0xd9) {
      if (size === null) return null;
      kept.push(bytes.subarray(markerStart, at));
      if (orientation !== null) {
        // After JFIF's APP0 when there is one, which that format wants first.
        const afterApp0 = kept[1] !== undefined && kept[1][1] === 0xe0 ? 2 : 1;
        kept.splice(afterApp0, 0, orientationApp1(orientation));
      }
      return { ...size, stripped: concat(kept) };
    }
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return null;
    if (at + 2 > bytes.byteLength) return null;
    const length = u16be(bytes, at);
    const end = at + length;
    if (length < 2 || end > bytes.byteLength) return null;
    const data = bytes.subarray(at + 2, end);
    if (isStartOfFrame(marker)) {
      // A second frame is a hierarchical JPEG, whose size is not one frame's.
      if (size !== null || data.byteLength < 5) return null;
      size = { heightPx: u16be(data, 1), widthPx: u16be(data, 3) };
    }
    const isApp = marker >= 0xe1 && marker <= 0xef;
    if (marker === 0xe1 && orientation === null) orientation = exifOrientation(data);
    const keep = (!isApp && marker !== 0xfe) || (marker === 0xee && isAdobeApp14(data));
    if (keep) kept.push(bytes.subarray(markerStart, end));
    at = end;
    if (marker === 0xda) {
      if (size === null) return null;
      // The scan's coded bytes run to the next marker that is not a stuffed FF00
      // or a restart marker; they are copied as they are.
      const scanStart = at;
      while (at + 1 < bytes.byteLength) {
        if (bytes[at] === 0xff) {
          const next = bytes[at + 1]!;
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7) && next !== 0xff) break;
          // A run of FF fill bytes before a marker: step one, so the marker is seen.
          at += next === 0xff ? 1 : 2;
        } else {
          at += 1;
        }
      }
      if (at + 1 >= bytes.byteLength) return null;
      kept.push(bytes.subarray(scanStart, at));
    }
  }
  return null;
}

function isAdobeApp14(data: Uint8Array): boolean {
  // "Adobe", a version, two flag words and the colour transform: 12 bytes.
  return data.byteLength === 12 && startsWith(data, ascii("Adobe"));
}

/// The EXIF Orientation tag (0x0112) of IFD0, read from an APP1's data, or null.
/// Only values 2 to 8 mean a turn; 1 and anything else is no turn to keep. The
/// read is bounded: at most IFD0's entries, each inside the segment.
function exifOrientation(data: Uint8Array): number | null {
  if (!startsWith(data, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00])) return null;
  const tiff = data.subarray(6);
  if (tiff.byteLength < 8) return null;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!little && !big) return null;
  const u16 = (at: number) => (little ? tiff[at]! | (tiff[at + 1]! << 8) : u16be(tiff, at));
  const u32 = (at: number) => (little ? u32le(tiff, at) : u32be(tiff, at));
  const ifd = u32(4);
  if (ifd + 2 > tiff.byteLength) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.byteLength) return null;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 2 && value <= 8 ? value : null;
    }
  }
  return null;
}

/// An APP1 that holds only the Orientation tag, big-endian: "Exif\0\0", a TIFF
/// header, one IFD of one SHORT entry, and no next IFD.
function orientationApp1(orientation: number): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // header, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, orientation >> 8, orientation & 0xff, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const data = [...ascii("Exif"), 0x00, 0x00, ...tiff];
  const length = data.length + 2;
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...data]);
}

/// The WebP chunks that carry a camera's details, a place or a time.
const WEBP_METADATA_CHUNKS = new Set(["EXIF", "XMP "]);
const VP8X_ANIMATION = 0x02;
const VP8X_XMP = 0x04;
const VP8X_EXIF = 0x08;

/// Reads a WebP's size from its VP8, VP8L or VP8X chunk and copies every chunk but
/// EXIF and XMP, clearing VP8X's flags for them and writing the RIFF length again.
/// A moving WebP is refused, as a GIF is. In an extended WebP the frame's own size
/// must equal the canvas, as the format requires of a still picture, so the size
/// measured is the size drawn.
function readWebp(bytes: Uint8Array): ReadImage | null {
  if (bytes.byteLength < 12) return null;
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.byteLength || riffEnd < 12) return null;
  const kept: Uint8Array[] = [];
  let canvas: { widthPx: number; heightPx: number } | null = null;
  let frame: { widthPx: number; heightPx: number } | null = null;
  let vp8xIndex = -1;
  let at = 12;
  // Each chunk is at least 8 bytes, so the walk ends within length / 8 steps.
  while (at + 8 <= riffEnd) {
    const type = fourcc(bytes, at);
    const length = u32le(bytes, at + 4);
    const dataEnd = at + 8 + length;
    const end = dataEnd + (length % 2);
    if (length > riffEnd || end > riffEnd) return null;
    const data = bytes.subarray(at + 8, dataEnd);
    if (at === 12) {
      if (type === "VP8X") {
        if (data.byteLength < 10) return null;
        if ((data[0]! & VP8X_ANIMATION) !== 0) return null;
        canvas = { widthPx: (data[4]! | (data[5]! << 8) | (data[6]! << 16)) + 1, heightPx: (data[7]! | (data[8]! << 8) | (data[9]! << 16)) + 1 };
        vp8xIndex = kept.length;
      } else if (type !== "VP8 " && type !== "VP8L") {
        return null;
      }
    }
    if (type === "ANIM" || type === "ANMF") return null;
    if (type === "VP8 " || type === "VP8L") {
      if (frame !== null) return null;
      frame = type === "VP8 " ? vp8Size(data) : vp8lSize(data);
      if (frame === null) return null;
    }
    if (!WEBP_METADATA_CHUNKS.has(type)) kept.push(bytes.subarray(at, end));
    at = end;
  }
  if (at !== riffEnd || frame === null) return null;
  if (canvas !== null && (canvas.widthPx !== frame.widthPx || canvas.heightPx !== frame.heightPx)) return null;
  if (vp8xIndex >= 0) {
    const vp8x = kept[vp8xIndex]!.slice();
    vp8x[8] = vp8x[8]! & ~(VP8X_EXIF | VP8X_XMP);
    kept[vp8xIndex] = vp8x;
  }
  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 12));
  const riffLength = body.byteLength + 4;
  header[4] = riffLength & 0xff;
  header[5] = (riffLength >> 8) & 0xff;
  header[6] = (riffLength >> 16) & 0xff;
  header[7] = (riffLength >>> 24) & 0xff;
  return { ...frame, stripped: concat([header, body]) };
}

/// A lossy frame: a 3-byte frame tag, the start code 9D 01 2A, then the width and
/// height in 14 bits each (the top 2 bits are a scale the decoder ignores for size).
function vp8Size(data: Uint8Array): { widthPx: number; heightPx: number } | null {
  if (data.byteLength < 10 || !startsWith(data, [0x9d, 0x01, 0x2a], 3)) return null;
  return { widthPx: (data[6]! | (data[7]! << 8)) & 0x3fff, heightPx: (data[8]! | (data[9]! << 8)) & 0x3fff };
}

/// A lossless frame: the signature 0x2F, then the width less one and the height less
/// one in 14 bits each, least significant first.
function vp8lSize(data: Uint8Array): { widthPx: number; heightPx: number } | null {
  if (data.byteLength < 5 || data[0] !== 0x2f) return null;
  const bits = u32le(data, 1);
  return { widthPx: (bits & 0x3fff) + 1, heightPx: ((bits >>> 14) & 0x3fff) + 1 };
}
