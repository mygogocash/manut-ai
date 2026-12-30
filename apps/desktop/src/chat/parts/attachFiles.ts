// Files the person attaches in the composer: which Hermes attach call each one takes, the limits, upfront modality
// and content validation, long-paste auto-collapse rules, and the text that goes with them. Pure, so it is tested
// without a DOM.
import type { AttachKind, AttachResult } from "../../lib/protocol";
import type { RuntimeKind } from "../../runtime/adapter";
import { locale, t } from "../../i18n";
import { isHeicFile } from "./heic";
import { fileChars, lengthOf } from "./length";
import { extOf } from "./mediaLines";

export const MAX_FILES = 20;
export const MAX_BYTES = 100 * 1024 * 1024;
/** Connected runtime limits (matching apps/api/src/chat-files.ts and apps/desktop/src/runtime/http/chat.ts). */
export const CONNECTED_MAX_FILES = 1;
export const CONNECTED_MAX_BYTES = 3 * 1024 * 1024;
export const CONNECTED_MAX_IMAGE_EDGE_PX = 8_000;
export const CONNECTED_MAX_PDF_PAGES = 10;
export const CONNECTED_MAX_TEXT_CHARS = 20_000;
/** From this many chips on, the row is one chip that says how many files and how big, and opens to them (the flow's "Many files: Ten
 *  or more collapse into one chip"). Under it each file keeps its own chip, so a person is never made to open a list to remove one. */
export const COLLAPSE_AT = 10;

/** Named thresholds for collapsing long text pastes automatically into numbered file chips. */
export const AUTO_PASTE_COLLAPSE_CHARS = 4_000;
export const AUTO_PASTE_COLLAPSE_LINES = 80;
/** Minimum pasted size when overflowing `maxChars` so tiny 2-word edits at the cap stay inline instead of becoming a file chip. */
export const AUTO_PASTE_OVERFLOW_MIN_CHARS = 50;
/** Bound on rich HTML clipboard input before stripping tags so malformed multi-megabyte HTML pastes never stall the box. */
export const MAX_HTML_PASTE_CHARS = 2_000_000;
/** Maximum bytes read from a HEIC/HEIF file header during upfront inspection so large photos are not loaded whole into RAM. */
export const HEIC_HEADER_BYTES = 64;
/** Bounded timeout for upfront attachment byte reads so stalled or remote files never lock Send indefinitely. */
export const READ_FILE_TIMEOUT_MS = 15_000;

const fmtNum = (n: number): string => n.toLocaleString(locale());

/** Hermes' own image extensions (`cli._IMAGE_EXTENSIONS`); anything else that is not a PDF goes as a file. */
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "tif", "svg", "ico"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "m4v"]);

/** Extensions Connected never accepts upfront (unsupported image formats, video, audio, office docs, archives, binaries). */
const CONNECTED_UNSUPPORTED_EXTS = new Set([
  "svg",
  "gif",
  "bmp",
  "tif",
  "tiff",
  "ico",
  "mp4",
  "mov",
  "webm",
  "m4v",
  "mp3",
  "wav",
  "m4a",
  "ogg",
  "docx",
  "xlsx",
  "pptx",
  "doc",
  "xls",
  "ppt",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "dmg",
  "exe",
  "app",
  "bin",
  "wasm",
]);

/** Names that denote media or PDF files rather than plain text (matching runtime/http/chat.ts `NOT_TEXT_NAME`). */
const CONNECTED_NOT_TEXT_NAME = /\.(png|jpe?g|gif|webp|bmp|tiff?|svg|ico|heic|heif|pdf)$/i;

/** A plain-language reason an attachment cannot go, paired with the full banner sentence and whether it failed disk read. */
export interface AttachmentIssue {
  reason: string;
  detail: string;
  broken?: true;
}

export function attachKind(name: string, mime = ""): AttachKind {
  const ext = extOf(name);
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  // a HEIC is a picture too: the box turns it into a JPEG as it is read (item 238j4)
  if (IMAGE_EXTS.has(ext) || isHeicFile(name, mime)) return "image";
  return "file";
}

/** How the chip and the sent bubble show the file. */
export function previewKind(name: string, mime = ""): "image" | "video" | "file" {
  const ext = extOf(name);
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext) || mime.startsWith("video/")) return "video";
  return "file";
}

/** Why a file cannot go, or null. `index` is its place among the chips (0-based). */
export function limitReason(size: number, index: number): string | null {
  if (index >= MAX_FILES) return t("att.tooMany", { n: MAX_FILES });
  if (size > MAX_BYTES) return t("att.tooBig");
  return null;
}

/** The active attachment count and size limits for `kind`. */
export function attachmentLimits(kind: RuntimeKind): { maxFiles: number; maxBytes: number } {
  return kind === "http"
    ? { maxFiles: CONNECTED_MAX_FILES, maxBytes: CONNECTED_MAX_BYTES }
    : { maxFiles: MAX_FILES, maxBytes: MAX_BYTES };
}

/** Whether `kind` requires upfront content inspection (magic bytes, image dimensions, PDF pages, UTF-8 text length). */
export function needsUpfrontInspection(kind: RuntimeKind): boolean {
  return kind === "http";
}

function isConnectedUnsupportedMime(mime: string): boolean {
  const low = mime.trim().toLowerCase();
  if (!low) return false;
  if (low === "image/svg+xml" || low === "image/gif" || low === "image/bmp" || low === "image/tiff" || low === "image/x-icon" || low === "image/vnd.microsoft.icon") {
    return true;
  }
  return low.startsWith("video/") || low.startsWith("audio/");
}

/** Immediate synchronous check when a file is added, returning a clear plain-language issue or null if it may proceed to inspection. */
export function upfrontFileIssue(file: Pick<File, "name" | "size" | "type">, index: number, kind: RuntimeKind): AttachmentIssue | null {
  const name = file.name || "pasted";
  if (kind !== "http") {
    if (file.size > MAX_BYTES) {
      const reason = t("att.tooBig");
      return { reason, detail: t("att.blocked", { name, reason }) };
    }
    if (index >= MAX_FILES) {
      const reason = t("att.tooMany", { n: MAX_FILES });
      return { reason, detail: t("att.blocked", { name, reason }) };
    }
    return null;
  }
  const ext = extOf(name);
  const heic = isHeicFile(name, file.type);
  if (!heic && (CONNECTED_UNSUPPORTED_EXTS.has(ext) || isConnectedUnsupportedMime(file.type))) {
    return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name }) };
  }
  if (file.size === 0) {
    const reason = t("att.empty");
    return { reason, detail: t("att.blocked", { name, reason }) };
  }
  if (heic) {
    if (file.size > MAX_BYTES) {
      const reason = t("att.tooBig");
      return { reason, detail: t("att.blocked", { name, reason }) };
    }
  } else if (file.size > CONNECTED_MAX_BYTES) {
    const reason = t("att.tooBigMb", { max: CONNECTED_MAX_BYTES / 1024 / 1024 });
    return { reason, detail: t("att.blocked", { name, reason }) };
  }
  if (index >= CONNECTED_MAX_FILES) {
    const reason = t("att.oneFile");
    return { reason, detail: t("att.blocked", { name, reason }) };
  }
  return null;
}

/** Reads `blob` into bytes without touching `Blob.prototype.slice`, bounded by `timeoutMs` so stalled files fail cleanly. */
export async function readFileBytes(blob: Blob, timeoutMs: number = READ_FILE_TIMEOUT_MS): Promise<Uint8Array<ArrayBuffer>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onTimeout: (() => void) | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(t("att.readFailed")));
    }, timeoutMs);
  });
  let reading: Promise<Uint8Array<ArrayBuffer>>;
  if (typeof blob.arrayBuffer === "function") {
    reading = blob.arrayBuffer().then((buf) => new Uint8Array(buf));
  } else if (typeof FileReader !== "undefined") {
    reading = new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      const reader = new FileReader();
      onTimeout = () => {
        try {
          reader.abort();
        } catch {
          // ignore abort errors if the reader has already finished
        }
      };
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
        else reject(new Error(t("att.readFailed")));
      };
      reader.onerror = () => reject(reader.error ?? new Error(t("att.readFailed")));
      reader.onabort = () => reject(new Error(t("att.readFailed")));
      reader.readAsArrayBuffer(blob);
    });
  } else {
    reading = new Response(blob).arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  // Avoid an unhandled rejection if the underlying read fails after the timeout has already rejected.
  void reading.catch(() => undefined);
  try {
    return await Promise.race([reading, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Bounded binary header and PDF page inspection for Connected upfront checks
// (mirrors apps/api/src/chat-files.ts and apps/api/src/chat-pdf.ts without
// importing server code into the desktop bundle).
// ---------------------------------------------------------------------------

type ConnectedMediaType = "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[], at = 0): boolean {
  if (bytes.byteLength < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[at + i] !== prefix[i]) return false;
  }
  return true;
}

function asciiBytes(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}

function u16be(bytes: Uint8Array, at: number): number {
  return (bytes[at] << 8) | bytes[at + 1];
}

function u32be(bytes: Uint8Array, at: number): number {
  return bytes[at] * 0x1000000 + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]);
}

function u32le(bytes: Uint8Array, at: number): number {
  return bytes[at + 3] * 0x1000000 + ((bytes[at + 2] << 16) | (bytes[at + 1] << 8) | bytes[at]);
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function sniffConnectedMedia(bytes: Uint8Array): ConnectedMediaType | null {
  if (startsWithBytes(bytes, PNG_SIGNATURE)) return "image/png";
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWithBytes(bytes, asciiBytes("RIFF")) && startsWithBytes(bytes, asciiBytes("WEBP"), 8)) return "image/webp";
  if (startsWithBytes(bytes, asciiBytes("%PDF-1.")) || startsWithBytes(bytes, asciiBytes("%PDF-2."))) return "application/pdf";
  return null;
}

function isHeicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12 || !startsWithBytes(bytes, asciiBytes("ftyp"), 4)) return false;
  for (const brand of ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]) {
    if (startsWithBytes(bytes, asciiBytes(brand), 8)) return true;
  }
  return false;
}

type ImageSize = { widthPx: number; heightPx: number };

function readPngSize(bytes: Uint8Array): ImageSize | null {
  let at = PNG_SIGNATURE.length;
  let size: ImageSize | null = null;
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
    at = end;
    if (type === "IEND") return size;
  }
  return null;
}

function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function readJpegSize(bytes: Uint8Array): ImageSize | null {
  let at = 2;
  let size: ImageSize | null = null;
  while (at < bytes.byteLength) {
    if (bytes[at] !== 0xff) return null;
    while (at < bytes.byteLength && bytes[at] === 0xff) at += 1;
    if (at >= bytes.byteLength) return null;
    const marker = bytes[at];
    at += 1;
    if (marker === 0xd9) return size;
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return null;
    if (at + 2 > bytes.byteLength) return null;
    const length = u16be(bytes, at);
    const end = at + length;
    if (length < 2 || end > bytes.byteLength) return null;
    if (isStartOfFrame(marker)) {
      if (size !== null || length - 2 < 5) return null;
      size = { heightPx: u16be(bytes, at + 3), widthPx: u16be(bytes, at + 5) };
    }
    at = end;
    if (marker === 0xda) {
      if (size === null) return null;
      while (at + 1 < bytes.byteLength) {
        if (bytes[at] === 0xff) {
          const next = bytes[at + 1];
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7) && next !== 0xff) break;
          at += next === 0xff ? 1 : 2;
        } else {
          at += 1;
        }
      }
      if (at + 1 >= bytes.byteLength) return null;
    }
  }
  return null;
}

function vp8Size(data: Uint8Array): ImageSize | null {
  if (data.byteLength < 10 || !startsWithBytes(data, [0x9d, 0x01, 0x2a], 3)) return null;
  return { widthPx: (data[6] | (data[7] << 8)) & 0x3fff, heightPx: (data[8] | (data[9] << 8)) & 0x3fff };
}

function vp8lSize(data: Uint8Array): ImageSize | null {
  if (data.byteLength < 5 || data[0] !== 0x2f) return null;
  const bits = u32le(data, 1);
  return { widthPx: (bits & 0x3fff) + 1, heightPx: ((bits >>> 14) & 0x3fff) + 1 };
}

function readWebpSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.byteLength < 12) return null;
  const riffEnd = 8 + u32le(bytes, 4);
  if (riffEnd > bytes.byteLength || riffEnd < 12) return null;
  let canvas: ImageSize | null = null;
  let frame: ImageSize | null = null;
  let at = 12;
  while (at + 8 <= riffEnd) {
    const type = fourcc(bytes, at);
    const length = u32le(bytes, at + 4);
    const dataEnd = at + 8 + length;
    const end = dataEnd + (length % 2);
    if (length > riffEnd || end > riffEnd) return null;
    const data = bytes.subarray(at + 8, dataEnd);
    if (at === 12) {
      if (type === "VP8X") {
        if (data.byteLength < 10 || (data[0] & 0x02) !== 0) return null;
        canvas = { widthPx: (data[4] | (data[5] << 8) | (data[6] << 16)) + 1, heightPx: (data[7] | (data[8] << 8) | (data[9] << 16)) + 1 };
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
    at = end;
  }
  if (at !== riffEnd || frame === null) return null;
  if (canvas !== null && (canvas.widthPx !== frame.widthPx || canvas.heightPx !== frame.heightPx)) return null;
  return frame;
}

// Bounded PDF page-count and encryption check (ported from apps/api/src/chat-pdf.ts).
const PDF_INFLATE_BUDGET_BYTES = 8 * 1024 * 1024;
const PDF_INFLATE_WRITE_BYTES = 1024;
const PDF_MAX_OBJECTS = 100_000;
const PDF_MAX_OBJECT_STREAMS = 256;
const PDF_MAX_VALUE_DEPTH = 32;
const PDF_MAX_TREE_NODES = 1_024;
const PDF_MAX_TREE_DEPTH = 32;
const PDF_MAX_REF_HOPS = 8;

type PdfName = { name: string };
type PdfRef = { ref: string };
type PdfDict = { dict: Map<string, PdfValue> };
type PdfValue = number | boolean | null | PdfName | PdfRef | PdfDict | { str: true } | PdfValue[];
type PdfPageResult = { ok: true; pages: number } | { ok: false; tooLong: boolean };

class PdfUnreadable extends Error {}

function pdfFail(): never {
  throw new PdfUnreadable();
}

function isPdfDict(value: PdfValue | undefined): value is PdfDict {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "dict" in value;
}

function isPdfName(value: PdfValue | undefined, name: string): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "name" in value && value.name === name;
}

function isPdfRef(value: PdfValue | undefined): value is PdfRef {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "ref" in value;
}

function pdfWhole(value: PdfValue | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function bytesAsLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let at = 0; at < bytes.byteLength; at += 8192) {
    out += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return out;
}

function isPdfWhite(code: number): boolean {
  return code === 0x00 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d || code === 0x20;
}

function isPdfDelimiter(code: number): boolean {
  return (
    code === 0x28 ||
    code === 0x29 ||
    code === 0x3c ||
    code === 0x3e ||
    code === 0x5b ||
    code === 0x5d ||
    code === 0x7b ||
    code === 0x7d ||
    code === 0x2f ||
    code === 0x25
  );
}

const PDF_NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)/y;
const PDF_REF_TAIL = /\s+(\d{1,5})\s+R(?![^\s()<>[\]{}/%])/y;
const PDF_OBJ_OR_TRAILER = /(\d{1,10})[\0\t\n\f\r ]+(\d{1,5})[\0\t\n\f\r ]+obj(?![^\s()<>[\]{}/%])|trailer(?![^\s()<>[\]{}/%])/g;

class PdfLexer {
  constructor(
    readonly text: string,
    public at: number,
  ) {}

  skipWhite(): void {
    const text = this.text;
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      if (isPdfWhite(code)) {
        this.at += 1;
      } else if (code === 0x25) {
        while (this.at < text.length && text.charCodeAt(this.at) !== 0x0a && text.charCodeAt(this.at) !== 0x0d) this.at += 1;
      } else {
        return;
      }
    }
  }

  value(depth = 0): PdfValue {
    if (depth > PDF_MAX_VALUE_DEPTH) pdfFail();
    this.skipWhite();
    const text = this.text;
    if (this.at >= text.length) pdfFail();
    const code = text.charCodeAt(this.at);
    if (code === 0x2f) return { name: this.name() };
    if (text.startsWith("<<", this.at)) return this.dict(depth);
    if (code === 0x3c) {
      const end = text.indexOf(">", this.at);
      if (end < 0) pdfFail();
      this.at = end + 1;
      return { str: true };
    }
    if (code === 0x28) {
      this.literal();
      return { str: true };
    }
    if (code === 0x5b) {
      this.at += 1;
      const items: PdfValue[] = [];
      for (;;) {
        this.skipWhite();
        if (this.at >= text.length) pdfFail();
        if (text.charCodeAt(this.at) === 0x5d) {
          this.at += 1;
          return items;
        }
        items.push(this.value(depth + 1));
      }
    }
    for (const [word, result] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (text.startsWith(word, this.at)) {
        this.at += word.length;
        return result;
      }
    }
    PDF_NUMBER.lastIndex = this.at;
    const match = PDF_NUMBER.exec(text);
    if (match === null) pdfFail();
    this.at = PDF_NUMBER.lastIndex;
    const parsed = Number(match[0]);
    if (/^\d+$/.test(match[0])) {
      PDF_REF_TAIL.lastIndex = this.at;
      const tail = PDF_REF_TAIL.exec(text);
      if (tail !== null) {
        this.at = PDF_REF_TAIL.lastIndex;
        return { ref: `${parsed} ${Number(tail[1])}` };
      }
    }
    return parsed;
  }

  integer(): number {
    const whole = pdfWhole(this.value());
    if (whole === null) pdfFail();
    return whole;
  }

  private name(): string {
    const text = this.text;
    this.at += 1;
    let out = "";
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      if (isPdfWhite(code) || isPdfDelimiter(code)) break;
      if (code === 0x23 && /^[0-9a-fA-F]{2}$/.test(text.slice(this.at + 1, this.at + 3))) {
        out += String.fromCharCode(Number.parseInt(text.slice(this.at + 1, this.at + 3), 16));
        this.at += 3;
      } else {
        out += text[this.at];
        this.at += 1;
      }
    }
    return out;
  }

  private dict(depth: number): PdfDict {
    const text = this.text;
    this.at += 2;
    const dict = new Map<string, PdfValue>();
    for (;;) {
      this.skipWhite();
      if (this.at >= text.length) pdfFail();
      if (text.startsWith(">>", this.at)) {
        this.at += 2;
        return { dict };
      }
      if (text.charCodeAt(this.at) !== 0x2f) pdfFail();
      const key = this.name();
      dict.set(key, this.value(depth + 1));
    }
  }

  private literal(): void {
    const text = this.text;
    let open = 0;
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      this.at += code === 0x5c ? 2 : 1;
      if (code === 0x28) open += 1;
      if (code === 0x29) {
        open -= 1;
        if (open === 0) return;
      }
    }
    pdfFail();
  }
}

type PdfFound = { value: PdfValue; at: number };

function pdfStreamEnd(text: string, start: number, dict: PdfDict): { dataEnd: number; after: number } {
  const length = pdfWhole(dict.dict.get("Length"));
  if (length !== null && start + length <= text.length) {
    const lexer = new PdfLexer(text, start + length);
    lexer.skipWhite();
    if (text.startsWith("endstream", lexer.at)) return { dataEnd: start + length, after: lexer.at + "endstream".length };
  }
  const found = text.indexOf("endstream", start);
  if (found < 0) pdfFail();
  let dataEnd = found;
  if (text[dataEnd - 1] === "\n") dataEnd -= 1;
  if (text[dataEnd - 1] === "\r") dataEnd -= 1;
  return { dataEnd: Math.max(start, dataEnd), after: found + "endstream".length };
}

async function inflatePdfBounded(data: Uint8Array, budget: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") pdfFail();
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let stopped = false;
  const feeding = (async () => {
    for (let at = 0; at < data.byteLength && !stopped; at += PDF_INFLATE_WRITE_BYTES) {
      await writer.write(new Uint8Array(data.subarray(at, at + PDF_INFLATE_WRITE_BYTES)));
    }
    if (!stopped) await writer.close();
  })().catch(() => undefined);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > budget) {
        stopped = true;
        await reader.cancel().catch(() => undefined);
        await writer.abort().catch(() => undefined);
        pdfFail();
      }
      chunks.push(value);
    }
  } catch (error) {
    stopped = true;
    await reader.cancel().catch(() => undefined);
    await writer.abort().catch(() => undefined);
    if (error instanceof PdfUnreadable) throw error;
    pdfFail();
  }
  await feeding;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

function resolvePdfValue(objects: Map<string, PdfFound>, value: PdfValue | undefined): PdfValue {
  let current = value;
  for (let hop = 0; isPdfRef(current); hop += 1) {
    if (hop >= PDF_MAX_REF_HOPS) pdfFail();
    const found = objects.get(current.ref);
    if (found === undefined) pdfFail();
    current = found.value;
  }
  if (current === undefined) pdfFail();
  return current;
}

async function countConnectedPdfPages(bytes: Uint8Array, maxPages: number): Promise<PdfPageResult> {
  try {
    const text = bytesAsLatin1(bytes);
    const objects = new Map<string, PdfFound>();
    const trailers: PdfFound[] = [];
    const objectStreams: { dict: PdfDict; data: Uint8Array; at: number }[] = [];
    const pattern = new RegExp(PDF_OBJ_OR_TRAILER.source, "g");
    let count = 0;
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      count += 1;
      if (count > PDF_MAX_OBJECTS) pdfFail();
      const lexer = new PdfLexer(text, pattern.lastIndex);
      if (match[1] === undefined) {
        const trailer = lexer.value();
        if (!isPdfDict(trailer)) pdfFail();
        trailers.push({ value: trailer, at: match.index });
        pattern.lastIndex = lexer.at;
        continue;
      }
      const value = lexer.value();
      objects.set(`${Number(match[1])} ${Number(match[2])}`, { value, at: match.index });
      lexer.skipWhite();
      if (!text.startsWith("stream", lexer.at)) {
        pattern.lastIndex = lexer.at;
        continue;
      }
      if (!isPdfDict(value)) pdfFail();
      let start = lexer.at + "stream".length;
      if (text.startsWith("\r\n", start)) start += 2;
      else if (text[start] === "\n" || text[start] === "\r") start += 1;
      else pdfFail();
      const end = pdfStreamEnd(text, start, value);
      if (isPdfName(value.dict.get("Type"), "XRef")) trailers.push({ value, at: match.index });
      if (isPdfName(value.dict.get("Type"), "ObjStm")) {
        if (objectStreams.length >= PDF_MAX_OBJECT_STREAMS) pdfFail();
        objectStreams.push({ dict: value, data: bytes.subarray(start, end.dataEnd), at: match.index });
      }
      pattern.lastIndex = end.after;
    }
    for (const trailer of trailers) {
      if (isPdfDict(trailer.value) && trailer.value.dict.has("Encrypt")) pdfFail();
    }
    const budget = { left: PDF_INFLATE_BUDGET_BYTES };
    for (const stream of objectStreams) {
      const filter = stream.dict.dict.get("Filter");
      const flate = isPdfName(filter, "FlateDecode") || (Array.isArray(filter) && filter.length === 1 && isPdfName(filter[0], "FlateDecode"));
      if (!flate || stream.dict.dict.has("DecodeParms")) pdfFail();
      const n = pdfWhole(stream.dict.dict.get("N"));
      const first = pdfWhole(stream.dict.dict.get("First"));
      if (n === null || first === null || n > PDF_MAX_OBJECTS || objects.size + n > PDF_MAX_OBJECTS) pdfFail();
      const inflated = await inflatePdfBounded(stream.data, budget.left);
      budget.left -= inflated.byteLength;
      const stmText = bytesAsLatin1(inflated);
      const header = new PdfLexer(stmText, 0);
      const entries: [number, number][] = [];
      for (let i = 0; i < n; i += 1) entries.push([header.integer(), header.integer()]);
      for (const [objNum, offset] of entries) {
        if (first + offset >= stmText.length) pdfFail();
        const objVal = new PdfLexer(stmText, first + offset).value();
        const key = `${objNum} 0`;
        const existing = objects.get(key);
        if (existing === undefined || existing.at < stream.at) objects.set(key, { value: objVal, at: stream.at });
      }
    }
    let newest: PdfFound | null = null;
    for (const trailer of trailers) {
      if (isPdfDict(trailer.value) && trailer.value.dict.has("Root") && (newest === null || trailer.at > newest.at)) newest = trailer;
    }
    if (newest === null || !isPdfDict(newest.value)) pdfFail();
    const catalog = resolvePdfValue(objects, newest.value.dict.get("Root"));
    if (!isPdfDict(catalog)) pdfFail();
    const rootRef = catalog.dict.get("Pages");
    if (!isPdfRef(rootRef)) pdfFail();
    const root = resolvePdfValue(objects, rootRef);
    if (!isPdfDict(root) || !isPdfName(root.dict.get("Type"), "Pages")) pdfFail();
    const declaredCount = pdfWhole(resolvePdfValue(objects, root.dict.get("Count")));
    if (declaredCount === null) pdfFail();
    const seen = new Set<string>();
    const stack: { ref: PdfRef; depth: number }[] = [{ ref: rootRef, depth: 0 }];
    let leaves = 0;
    let nodes = 0;
    while (stack.length > 0) {
      const next = stack.pop();
      if (!next) break;
      nodes += 1;
      if (nodes > PDF_MAX_TREE_NODES || next.depth > PDF_MAX_TREE_DEPTH || seen.has(next.ref.ref)) pdfFail();
      seen.add(next.ref.ref);
      const node = resolvePdfValue(objects, next.ref);
      if (!isPdfDict(node)) pdfFail();
      const nodeType = node.dict.get("Type");
      if (isPdfName(nodeType, "Page")) {
        leaves += 1;
        if (leaves > maxPages) return { ok: false, tooLong: true };
        continue;
      }
      if (!isPdfName(nodeType, "Pages")) pdfFail();
      const kids = resolvePdfValue(objects, node.dict.get("Kids"));
      if (!Array.isArray(kids)) pdfFail();
      for (const kid of kids) {
        if (!isPdfRef(kid)) pdfFail();
        stack.push({ ref: kid, depth: next.depth + 1 });
      }
    }
    if (leaves === 0 || leaves !== declaredCount) pdfFail();
    return { ok: true, pages: leaves };
  } catch {
    return { ok: false, tooLong: false };
  }
}

/** Inspects `bytes` against Connected's exact attachment rules (still PNG/JPEG/WebP <= 8,000 px, unencrypted PDF 1..10 pages,
 *  or non-empty UTF-8 text <= 20,000 characters), returning a plain-language issue or null when valid. */
export async function inspectConnectedBytes(bytes: Uint8Array<ArrayBuffer>, name: string, mime = ""): Promise<AttachmentIssue | null> {
  const shown = name || "pasted";
  if (bytes.byteLength === 0) {
    const reason = t("att.empty");
    return { reason, detail: t("att.blocked", { name: shown, reason }) };
  }
  if (isHeicFile(shown, mime)) {
    if (bytes.byteLength > MAX_BYTES) {
      const reason = t("att.tooBig");
      return { reason, detail: t("att.blocked", { name: shown, reason }) };
    }
    const media = sniffConnectedMedia(bytes);
    if (!isHeicBytes(bytes) && media !== "image/png" && media !== "image/jpeg" && media !== "image/webp") {
      return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
    }
    return null;
  }
  if (bytes.byteLength > CONNECTED_MAX_BYTES) {
    const reason = t("att.tooBigMb", { max: CONNECTED_MAX_BYTES / 1024 / 1024 });
    return { reason, detail: t("att.blocked", { name: shown, reason }) };
  }
  const sniffed = sniffConnectedMedia(bytes);
  if (sniffed === "application/pdf") {
    const pages = await countConnectedPdfPages(bytes, CONNECTED_MAX_PDF_PAGES);
    if (!pages.ok) {
      if (pages.tooLong) {
        return {
          reason: t("att.pdfTooLong", { max: CONNECTED_MAX_PDF_PAGES }),
          detail: t("att.pdfTooLongDetail", { name: shown, max: CONNECTED_MAX_PDF_PAGES }),
        };
      }
      return { reason: t("att.pdfUnreadable"), detail: t("att.pdfUnreadableDetail", { name: shown }) };
    }
    return null;
  }
  if (sniffed !== null) {
    const size = sniffed === "image/png" ? readPngSize(bytes) : sniffed === "image/jpeg" ? readJpegSize(bytes) : readWebpSize(bytes);
    if (!size || size.widthPx < 1 || size.heightPx < 1) {
      return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
    }
    if (size.widthPx > CONNECTED_MAX_IMAGE_EDGE_PX || size.heightPx > CONNECTED_MAX_IMAGE_EDGE_PX) {
      const max = fmtNum(CONNECTED_MAX_IMAGE_EDGE_PX);
      return {
        reason: t("att.imageTooLarge", { max }),
        detail: t("att.imageTooLargeDetail", { name: shown, max }),
      };
    }
    return null;
  }
  if (isHeicBytes(bytes)) {
    return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
  }
  const kind = attachKind(shown, mime);
  if (kind !== "file" || CONNECTED_NOT_TEXT_NAME.test(shown.trim())) {
    if (kind === "pdf") {
      return { reason: t("att.pdfUnreadable"), detail: t("att.pdfUnreadableDetail", { name: shown }) };
    }
    return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
  }
  if (bytes.includes(0)) {
    return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name: shown }) };
  }
  if (!text.trim()) {
    const reason = t("att.empty");
    return { reason, detail: t("att.blocked", { name: shown, reason }) };
  }
  if (fileChars(text) > CONNECTED_MAX_TEXT_CHARS) {
    const reason = t("att.textTooLong", { max: fmtNum(CONNECTED_MAX_TEXT_CHARS) });
    return { reason, detail: t("att.blocked", { name: shown, reason }) };
  }
  return null;
}

/** Reads `file` upfront and inspects its contents for `kind` (Connected checks bytes/PDF/image/UTF-8; HEIC reads only its header). */
export async function inspectAttachment(file: File, kind: RuntimeKind): Promise<AttachmentIssue | null> {
  if (kind !== "http") return null;
  const name = file.name || "pasted";
  if (isHeicFile(name, file.type)) {
    if (file.size === 0) {
      const reason = t("att.empty");
      return { reason, detail: t("att.blocked", { name, reason }) };
    }
    if (file.size > MAX_BYTES) {
      const reason = t("att.tooBig");
      return { reason, detail: t("att.blocked", { name, reason }) };
    }
    let head: Uint8Array<ArrayBuffer>;
    try {
      const headerBlob = typeof file.slice === "function" ? file.slice(0, HEIC_HEADER_BYTES) : file;
      head = await readFileBytes(headerBlob);
    } catch {
      return { reason: t("att.cantRead"), detail: t("att.stuck", { name }), broken: true };
    }
    const media = sniffConnectedMedia(head);
    if (!isHeicBytes(head) && media !== "image/png" && media !== "image/jpeg" && media !== "image/webp") {
      return { reason: t("att.unsupported"), detail: t("att.unsupportedDetail", { name }) };
    }
    return null;
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readFileBytes(file);
  } catch {
    return { reason: t("att.cantRead"), detail: t("att.stuck", { name }), broken: true };
  }
  return inspectConnectedBytes(bytes, name, file.type);
}

// ---------------------------------------------------------------------------
// Automatic long-paste collapse, numbered chip naming, and HTML stripping
// ---------------------------------------------------------------------------

/** Picks the next unused numbered pasted-text chip name (`pasted text`, `pasted text (2)`, ...) among `existingNames`. */
export function nextPastedChipName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames);
  const first = t("paste.chipName");
  if (!taken.has(first)) return first;
  for (let n = 2; ; n += 1) {
    const candidate = t("paste.chipNameN", { n });
    if (!taken.has(candidate)) return candidate;
  }
}

/** Picks the next unused filename for manual Attach as file (`message.txt`, `message (2).txt`, ...). */
export function nextManualTextFileName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames);
  if (!taken.has("message.txt")) return "message.txt";
  for (let n = 2; ; n += 1) {
    const candidate = `message (${n}).txt`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Whether pasting `pastedText` (which would make the composer hold `projectedText`) should auto-collapse into a file chip. */
export function shouldAutoCollapsePaste(pastedText: string, projectedText: string, maxChars?: number, precomputedChars?: number): boolean {
  if (!pastedText.trim()) return false;
  const chars = precomputedChars ?? fileChars(pastedText);
  if (chars >= AUTO_PASTE_COLLAPSE_CHARS) return true;
  if (pastedText.split(/\r\n|\r|\n/).length >= AUTO_PASTE_COLLAPSE_LINES) return true;
  if (maxChars !== undefined) {
    if (chars > maxChars) return true;
    if (chars >= AUTO_PASTE_OVERFLOW_MIN_CHARS && lengthOf(projectedText, maxChars).over) return true;
  }
  return false;
}

/** Why an automatic long-paste collapse cannot create another file chip on `kind`, or null when it fits cleanly. */
export function pasteCollapseRefusal(kind: RuntimeKind, f: { going: number; byteSize: number; chars: number }): string | null {
  if (kind === "http") {
    if (f.going >= CONNECTED_MAX_FILES) return t("cmp.asFileOne");
    if (f.chars > CONNECTED_MAX_TEXT_CHARS) return t("cmp.asFileLong", { max: fmtNum(CONNECTED_MAX_TEXT_CHARS) });
    if (f.byteSize > CONNECTED_MAX_BYTES) return t("att.tooBigMb", { max: CONNECTED_MAX_BYTES / 1024 / 1024 });
    return null;
  }
  if (f.going >= MAX_FILES) return t("cmp.asFileRoom", { n: MAX_FILES });
  if (f.byteSize > MAX_BYTES) return t("att.tooBig");
  return null;
}

const SKIP_HTML_TAGS = new Set(["script", "style", "noscript", "template"]);
const BLOCK_CLOSE_TAGS = new Set(["p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"]);
const HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  "#x27": "'",
  amp: "&",
};

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || (code >= 0x30 && code <= 0x39);
}

function isTagBoundary(code: number): boolean {
  return code === 0x3e || code === 0x2f || code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0c;
}

/** Single-pass O(N) non-backtracking HTML-to-plain-text fallback when `DOMParser` is unavailable. */
function stripHtmlFallback(bounded: string): string {
  const len = bounded.length;
  const lower = bounded.toLowerCase();
  const parts: string[] = [];
  let nextGt = bounded.indexOf(">");
  let nextCommentEnd = bounded.indexOf("-->");
  let i = 0;
  let textStart = 0;

  while (i < len) {
    if (bounded.charCodeAt(i) !== 0x3c) {
      i += 1;
      continue;
    }
    const nextCode = i + 1 < len ? bounded.charCodeAt(i + 1) : 0;
    // HTML comment: <!-- ... --> (monotonic cursor keeps repeated unclosed comments strictly O(N))
    if (bounded.startsWith("<!--", i)) {
      if (i > textStart) parts.push(bounded.slice(textStart, i));
      if (nextCommentEnd !== -1 && nextCommentEnd < i + 4) {
        nextCommentEnd = bounded.indexOf("-->", i + 4);
      }
      i = nextCommentEnd === -1 ? len : nextCommentEnd + 3;
      textStart = i;
      continue;
    }
    const closing = nextCode === 0x2f;
    const nameStart = closing ? i + 2 : i + 1;
    const tagStartOk = nameStart < len && (isAsciiLetter(bounded.charCodeAt(nameStart)) || (!closing && (nextCode === 0x21 || nextCode === 0x3f)));
    if (!tagStartOk) {
      i += 1;
      continue;
    }
    if (nextGt !== -1 && nextGt < i) {
      nextGt = bounded.indexOf(">", i);
    }
    if (nextGt === -1) {
      // Unclosed tag at EOF: treat as plain text if not a raw-text tag, or drop trailing incomplete script/style block.
      if (!closing && isAsciiLetter(bounded.charCodeAt(nameStart))) {
        let nameEnd = nameStart;
        while (nameEnd < len && isTagNameChar(bounded.charCodeAt(nameEnd))) nameEnd += 1;
        const tag = lower.slice(nameStart, nameEnd);
        if (SKIP_HTML_TAGS.has(tag) && (nameEnd === len || isTagBoundary(bounded.charCodeAt(nameEnd)))) {
          if (i > textStart) parts.push(bounded.slice(textStart, i));
          i = len;
          textStart = len;
          break;
        }
      }
      i += 1;
      continue;
    }
    if (i > textStart) parts.push(bounded.slice(textStart, i));
    let nameEnd = nameStart;
    while (nameEnd < nextGt && isTagNameChar(bounded.charCodeAt(nameEnd))) nameEnd += 1;
    const tag = lower.slice(nameStart, nameEnd);
    const afterName = nameEnd < len ? bounded.charCodeAt(nameEnd) : 0x3e;
    if (!closing && SKIP_HTML_TAGS.has(tag) && isTagBoundary(afterName)) {
      // Advance strictly forward to the matching closing tag (or EOF if unclosed).
      const closeNeedle = `</${tag}`;
      let searchFrom = nextGt + 1;
      let resumeAt = len;
      while (searchFrom < len) {
        const closeAt = lower.indexOf(closeNeedle, searchFrom);
        if (closeAt === -1) break;
        const afterClose = closeAt + closeNeedle.length;
        const boundary = afterClose < len ? bounded.charCodeAt(afterClose) : 0x3e;
        if (isTagBoundary(boundary)) {
          const closeGt = bounded.indexOf(">", afterClose);
          resumeAt = closeGt === -1 ? len : closeGt + 1;
          break;
        }
        searchFrom = afterClose;
      }
      i = resumeAt;
      textStart = i;
      continue;
    }
    if (!closing && tag === "br" && isTagBoundary(afterName)) {
      parts.push("\n");
    } else if (closing && BLOCK_CLOSE_TAGS.has(tag) && isTagBoundary(afterName)) {
      parts.push("\n");
    }
    i = nextGt + 1;
    textStart = i;
  }

  if (textStart < len) parts.push(bounded.slice(textStart));
  const raw = parts
    .join("")
    .replace(/&(nbsp|lt|gt|quot|#39|#x27|amp);/gi, (m, key: string) => HTML_ENTITIES[key.toLowerCase()] ?? m)
    .replace(/\u00a0/g, " ");
  return raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Strips rich HTML from clipboard payloads into clean plain text without executing scripts or loading external assets. */
export function stripHtmlToPlainText(html: string): string {
  if (!html) return "";
  const bounded = html.length > MAX_HTML_PASTE_CHARS ? html.slice(0, MAX_HTML_PASTE_CHARS) : html;
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(bounded, "text/html");
    for (const el of [...doc.querySelectorAll("script, style, noscript, template")]) el.remove();
    for (const br of [...doc.querySelectorAll("br")]) br.replaceWith("\n");
    for (const block of [...doc.querySelectorAll("p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre")]) {
      if (block.nextSibling) block.after("\n");
    }
    const raw = (doc.body?.textContent ?? "").replace(/\u00a0/g, " ");
    return raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  return stripHtmlFallback(bounded);
}

/** Reads plain text from clipboard data, falling back to safely stripped `text/html` when `text/plain` is absent. */
export function extractPastePlainText(
  clipboardData: Pick<DataTransfer, "getData"> | null | undefined,
): { text: string; fromHtml: boolean; emptyHtml: boolean } {
  if (!clipboardData || typeof clipboardData.getData !== "function") {
    return { text: "", fromHtml: false, emptyHtml: false };
  }
  const plain = clipboardData.getData("text/plain");
  if (plain) return { text: plain, fromHtml: false, emptyHtml: false };
  const html = clipboardData.getData("text/html");
  if (!html) return { text: "", fromHtml: false, emptyHtml: false };
  const stripped = stripHtmlToPlainText(html);
  return { text: stripped, fromHtml: true, emptyHtml: stripped.trim().length === 0 };
}

/** The badge on a chip with no picture: PDF, or the extension (up to 4 letters). */
export const badgeFor = (name: string) => (extOf(name) || "file").slice(0, 4).toUpperCase();

/** What makes two files one file to the person: the name, the size and when it was last changed. The change time is in it so a
 *  file saved again after an edit (the newer one is wanted) and a pasted picture, which is made anew each time, are never taken
 *  for the one already in the box. */
export const fileSig = (f: Pick<File, "name" | "size" | "lastModified">): string => `${f.name}|${f.size}|${f.lastModified}`;

/** `files` without the ones already in the box (`have`: their signatures) or earlier in the same batch, and how many were left out.
 *  The flow's "The same file twice: the second is ignored", which the box then says in a toast ("Already attached"). */
export function withoutSame(files: readonly File[], have: Iterable<string>): { fresh: File[]; same: number } {
  const seen = new Set(have);
  const fresh: File[] = [];
  for (const f of files) {
    const sig = fileSig(f);
    if (seen.has(sig)) continue;
    seen.add(sig);
    fresh.push(f);
  }
  return { fresh, same: files.length - fresh.length };
}

/** Whether the box holds a picture or a PDF that will go, which on Connected is read by Manut as it is, so the line about what is not
 *  hidden (item 238j4) stands under the chips. A red chip is not going and does not count. */
export const holdsPictureOrPdf = (chips: readonly { attach: AttachKind; reason: string | null }[]): boolean =>
  chips.some((c) => !c.reason && (c.attach === "image" || c.attach === "pdf"));

/** What the box does with `files` chosen while it holds `chips` (item 324). A file already in the box as a chip that will go is left out,
 *  as `withoutSame` leaves it. A red chip is never what keeps a file out: a file turned away (a twenty-first, one too big, one that
 *  could not be read) is chosen again once there is room or once it has been put right. The new choice takes the place of a chip
 *  that was turned away for the count or the size (`stale`, the chips to take out), so the box never shows that file twice. A chip whose
 *  file could not be read when a send began (`broken`) stays where it is: it holds the message until the person takes it out, as the
 *  flow says, whatever else is added. */
export function takeFiles<C extends { id: string; sig: string; reason: string | null; broken?: true }>(
  chips: readonly C[],
  files: readonly File[],
): { fresh: File[]; same: number; stale: C[] } {
  const { fresh, same } = withoutSame(
    files,
    chips.filter((c) => !c.reason).map((c) => c.sig),
  );
  const again = new Set(fresh.map(fileSig));
  return { fresh, same, stale: chips.filter((c) => c.reason && !c.broken && again.has(c.sig)) };
}

/** The chips that stay once a send or a save (Cmd+S) has taken the files whose ids are in `took` (item 324). Only those leave. A red
 *  chip stays, as it was never taken. So does a file that was added while the work ran (a paste or a drop, or words made a file by
 *  Attach as file), since the box stays open then and that file is the next message's: taking it out with the rest would lose it. */
export function leftAfter<C extends { id: string; reason: string | null }>(chips: readonly C[], took: ReadonlySet<string>): C[] {
  return chips.filter((c) => c.reason || !took.has(c.id));
}

/** What a key does to the chip it is on (the flow's "Delete removes the focused chip"): Delete, and Backspace too, which is what a
 *  Mac's "delete" key sends; nothing with a modifier held, which belongs to the page's own shortcuts. `next` is the chip that takes
 *  the focus as this one goes, the one after it else the one before, and null when it was the only one. */
export function chipKey(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  ids: readonly string[],
  id: string,
): { next: string | null } | null {
  if ((e.key !== "Delete" && e.key !== "Backspace") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return { next: ids[at + 1] ?? ids[at - 1] ?? null };
}

/** `chat.send`'s `files` for what the attach calls answered: the ids of the files a runtime holds for this message (the Connected
 *  runtime's text files, item 238d), or nothing when none answered one, so every other runtime's send is as it was. */
export function heldFiles(results: AttachResult[]): { files?: string[] } {
  const ids = results.map((r) => r.id).filter((id): id is string => typeof id === "string" && id !== "");
  return ids.length ? { files: ids } : {};
}

/** The prompt text: `@file:` refs for staged files first (Hermes reads them from there), then what the person
 * typed. With nothing typed, the attach calls' own lines (`[User attached image: …]`) stand in. */
export function promptText(typed: string, results: AttachResult[]): string {
  const refs = results.map((r) => r.ref_text).filter(Boolean);
  const text = typed.trim();
  const body = text || results.map((r) => (r.ref_text ? "" : r.text)).filter(Boolean).join("\n");
  return [...refs, body].filter(Boolean).join("\n\n");
}
