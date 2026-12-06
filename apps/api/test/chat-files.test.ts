import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { MAX_CHAT_FILE_BYTES, measureChatFile, sniffChatFile, type ChatFileResult } from "../src/chat-files";
import { inflateBounded, PDF_INFLATE_BUDGET_BYTES } from "../src/chat-pdf";
import { attachmentInputTokens, MAX_IMAGE_EDGE_PX, MAX_PDF_PAGES } from "../src/model-price";

// Every file below is built inside the test from its format's own layout, never a
// real person's file. The measures are worked out from the numbers written into
// each header, so a reader that slips by a byte shows up as a wrong size.

const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));
const bytesOf = (...parts: (number[] | Uint8Array)[]): Uint8Array => {
  const flat: number[] = [];
  for (const part of parts) for (const byte of part) flat.push(byte);
  return Uint8Array.from(flat);
};
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

/// Whether `needle` occurs in `hay`, to look for a marker string in output bytes.
function contains(hay: Uint8Array, needle: string): boolean {
  const target = ascii(needle);
  outer: for (let i = 0; i + target.length <= hay.byteLength; i += 1) {
    for (let j = 0; j < target.length; j += 1) if (hay[i + j] !== target[j]) continue outer;
    return true;
  }
  return false;
}

function expectOk(result: ChatFileResult): Extract<ChatFileResult, { ok: true }> {
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result;
}

// PNG -----------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data: number[]): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: number[]): number[] {
  const body = [...ascii(type), ...data];
  return [...be32(data.length), ...body, ...be32(crc32(body))];
}
const PIXELS = [0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01];
function png(width: number, height: number, extra: number[][] = []): Uint8Array {
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk("IHDR", [...be32(width), ...be32(height), 8, 2, 0, 0, 0]),
    ...extra,
    pngChunk("IDAT", PIXELS),
    pngChunk("IEND", []),
  );
}

// JPEG ----------------------------------------------------------------------

const segment = (marker: number, data: number[]) => [0xff, marker, ...be16(data.length + 2), ...data];
const JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]);
const DHT = segment(0xc4, [0x00, ...Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0)), 0]);
const sof = (marker: number, width: number, height: number) => segment(marker, [8, ...be16(height), ...be16(width), 1, 1, 0x11, 0]);
const SOS = segment(0xda, [1, 1, 0x00, 0, 63, 0]);
// Coded bytes with a stuffed FF00 and a restart marker, which must be copied as they are.
const SCAN = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78];
const EOI = [0xff, 0xd9];

/// An EXIF APP1, little-endian, with the Orientation tag and a GPS pointer whose
/// block holds a marker the stripped file must not carry.
function exifApp1(orientation: number, marker: string): number[] {
  const tiff = [
    ...ascii("II"), ...le16(42), ...le32(8),
    ...le16(2),
    ...le16(0x0112), ...le16(3), ...le32(1), ...le16(orientation), 0, 0,
    ...le16(0x8825), ...le16(4), ...le32(1), ...le32(38),
    ...le32(0),
    ...ascii(marker),
  ];
  return segment(0xe1, [...ascii("Exif"), 0, 0, ...tiff]);
}

function jpeg(width: number, height: number, options: { before?: number[][]; progressive?: boolean } = {}): Uint8Array {
  const scans = options.progressive === true ? [...SOS, ...SCAN, ...DHT, ...SOS, ...SCAN] : [...SOS, ...SCAN];
  return bytesOf([0xff, 0xd8], JFIF, ...(options.before ?? []), DQT, sof(options.progressive === true ? 0xc2 : 0xc0, width, height), DHT, scans, EOI);
}

// WebP ----------------------------------------------------------------------

function webpChunk(type: string, data: number[]): number[] {
  return [...ascii(type), ...le32(data.length), ...data, ...(data.length % 2 === 1 ? [0] : [])];
}
function riff(...chunks: number[][]): Uint8Array {
  const body = chunks.flat();
  return bytesOf(ascii("RIFF"), le32(body.length + 4), ascii("WEBP"), body);
}
const vp8 = (width: number, height: number) => webpChunk("VP8 ", [0x50, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height), 1, 2, 3]);
const vp8l = (width: number, height: number) => webpChunk("VP8L", [0x2f, ...le32((width - 1) | ((height - 1) << 14)), 9, 9]);
const vp8x = (width: number, height: number, flags: number) =>
  webpChunk("VP8X", [flags, 0, 0, 0, ...le32(width - 1).slice(0, 3), ...le32(height - 1).slice(0, 3)]);

// PDF -----------------------------------------------------------------------

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function pdfText(objects: string[], trailer: string): Uint8Array {
  let body = "%PDF-1.7\n%âãÏÓ\n";
  objects.forEach((object, index) => {
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  body += `${trailer}\nstartxref\n0\n%%EOF\n`;
  return Uint8Array.from(Array.from(body, (c) => c.charCodeAt(0)));
}

/// A plain PDF: catalog 1, pages 2, then each page and its drawing, which holds a
/// marker string so a test can see a PDF's bytes are passed through unchanged.
function plainPdf(pages: number, options: { count?: number; encrypt?: boolean } = {}): Uint8Array {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const kids: string[] = [];
  for (let i = 0; i < pages; i += 1) {
    const pageNumber = objects.length + 1;
    kids.push(`${pageNumber} 0 R`);
    const content = `BT /F1 12 Tf (PAGE-${i} MARKER) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageNumber + 1} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${options.count ?? pages} >>`;
  const encrypt = options.encrypt === true ? " /Encrypt << /Filter /Standard /V 2 /R 3 /O <00> /U <00> /P -4 >>" : "";
  return pdfText(objects, `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>`);
}

/// A PDF 1.5 file whose catalog, page tree and pages all sit in one compressed
/// object stream, found through a cross-reference stream as modern writers make them.
async function objectStreamPdf(pages: number, options: { inflated?: Uint8Array } = {}): Promise<Uint8Array> {
  const members: string[] = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`);
  members.push(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i += 1) members.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>");
  let offsets = "";
  let bodies = "";
  members.forEach((member, index) => {
    offsets += `${index + 1} ${bodies.length} `;
    bodies += `${member}\n`;
  });
  const inflated = options.inflated ?? Uint8Array.from(Array.from(offsets + bodies, (c) => c.charCodeAt(0)));
  const packed = await deflate(inflated);
  const head = `%PDF-1.5\n${members.length + 1} 0 obj\n<< /Type /ObjStm /N ${members.length} /First ${offsets.length} /Filter /FlateDecode /Length ${packed.byteLength} >>\nstream\n`;
  const tail = `\nendstream\nendobj\n${members.length + 2} 0 obj\n<< /Type /XRef /Size ${members.length + 3} /W [1 2 1] /Root 1 0 R /Length 0 >>\nstream\n\nendstream\nendobj\nstartxref\n0\n%%EOF\n`;
  return bytesOf(ascii(head), packed, ascii(tail));
}

// ---------------------------------------------------------------------------

describe("the kind is read from the first bytes", () => {
  it("names the four kinds and nothing else", () => {
    expect(sniffChatFile(png(1, 1))).toBe("image/png");
    expect(sniffChatFile(jpeg(1, 1))).toBe("image/jpeg");
    expect(sniffChatFile(riff(vp8(1, 1)))).toBe("image/webp");
    expect(sniffChatFile(plainPdf(1))).toBe("application/pdf");
    expect(sniffChatFile(bytesOf(ascii("GIF89a")))).toBeNull();
    expect(sniffChatFile(bytesOf(ascii("<svg xmlns=\"http://www.w3.org/2000/svg\"/>")))).toBeNull();
  });

  it("refuses an SVG, an SVG named a PNG, a GIF, HEIC, HTML named a PDF and a PNG sent as a JPEG", async () => {
    const svg = bytesOf(ascii("<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"));
    const gif = bytesOf(ascii("GIF89a"), [1, 0, 1, 0, 0, 0, 0, 0x3b]);
    const heic = bytesOf([0, 0, 0, 0x18], ascii("ftypheic"), [0, 0, 0, 0], ascii("mif1heic"));
    const html = bytesOf(ascii("<!doctype html><title>quote.pdf</title>"));
    const cases: [Uint8Array, string][] = [
      [svg, "image/svg+xml"],
      [svg, "image/png"],
      [gif, "image/gif"],
      [gif, "image/png"],
      [heic, "image/heic"],
      [heic, "image/jpeg"],
      [html, "application/pdf"],
      [png(10, 10), "image/jpeg"],
      [jpeg(10, 10), "image/png"],
      [plainPdf(1), "image/png"],
      [new Uint8Array(0), "image/png"],
    ];
    for (const [file, declared] of cases) {
      expect(await measureChatFile(file, declared), declared).toEqual({ ok: false, error: "unsupported_file" });
    }
  });

  it("refuses a file of 3 MiB and one byte before reading it, and takes one of 3 MiB", async () => {
    const big = new Uint8Array(MAX_CHAT_FILE_BYTES + 1);
    big.set(png(10, 10));
    expect(await measureChatFile(big, "image/png")).toEqual({ ok: false, error: "file_too_big", maxBytes: 3_145_728 });
    // A PDF padded to the limit with a comment is still read.
    const pdf = plainPdf(1);
    const padded = new Uint8Array(MAX_CHAT_FILE_BYTES).fill(0x20);
    padded.set(pdf);
    expect(expectOk(await measureChatFile(padded, "application/pdf")).measure).toEqual({ kind: "pdf", pages: 1 });
  });
});

describe("a picture is measured to the pixel", () => {
  it("reads a PNG's IHDR", async () => {
    expect(expectOk(await measureChatFile(png(1_024, 768), "image/png")).measure).toEqual({ kind: "image", widthPx: 1_024, heightPx: 768 });
  });

  it("reads a baseline and a progressive JPEG's frame", async () => {
    expect(expectOk(await measureChatFile(jpeg(4_032, 3_024), "image/jpeg")).measure).toEqual({ kind: "image", widthPx: 4_032, heightPx: 3_024 });
    expect(expectOk(await measureChatFile(jpeg(640, 480, { progressive: true }), "image/jpeg")).measure).toEqual({ kind: "image", widthPx: 640, heightPx: 480 });
  });

  it("finds a JPEG's frame after a large APP1", async () => {
    const large = segment(0xe1, [...ascii("http://ns.adobe.com/xap/1.0/\0"), ...new Array<number>(60_000).fill(0x41)]);
    expect(expectOk(await measureChatFile(jpeg(1_200, 1_600, { before: [large] }), "image/jpeg")).measure).toEqual({ kind: "image", widthPx: 1_200, heightPx: 1_600 });
  });

  it("reads a lossy, a lossless and an extended WebP", async () => {
    expect(expectOk(await measureChatFile(riff(vp8(800, 600)), "image/webp")).measure).toEqual({ kind: "image", widthPx: 800, heightPx: 600 });
    expect(expectOk(await measureChatFile(riff(vp8l(7_999, 3)), "image/webp")).measure).toEqual({ kind: "image", widthPx: 7_999, heightPx: 3 });
    expect(expectOk(await measureChatFile(riff(vp8x(300, 200, 0x10), vp8(300, 200)), "image/webp")).measure).toEqual({ kind: "image", widthPx: 300, heightPx: 200 });
  });

  it("takes 8,000 px on an edge and refuses 8,001 with the limit", async () => {
    expect(expectOk(await measureChatFile(png(8_000, 1), "image/png")).measure).toEqual({ kind: "image", widthPx: 8_000, heightPx: 1 });
    const refused = { ok: false, error: "image_too_large", maxEdgePx: MAX_IMAGE_EDGE_PX };
    expect(await measureChatFile(png(8_001, 10), "image/png")).toEqual(refused);
    expect(await measureChatFile(jpeg(10, 8_001), "image/jpeg")).toEqual(refused);
    expect(await measureChatFile(riff(vp8l(8_001, 1)), "image/webp")).toEqual(refused);
    // A PNG may name an edge of 2^31 or more; it is refused, never read as negative.
    expect(await measureChatFile(png(0x8000_0001, 1), "image/png")).toEqual(refused);
  });

  it("refuses a picture whose size cannot be read", async () => {
    const unsupported = { ok: false, error: "unsupported_file" };
    expect(await measureChatFile(png(0, 10), "image/png")).toEqual(unsupported);
    expect(await measureChatFile(jpeg(10, 0), "image/jpeg")).toEqual(unsupported);
    // IHDR not first, a chunk longer than the file, no IEND.
    const idatFirst = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], pngChunk("IDAT", PIXELS), pngChunk("IEND", []));
    expect(await measureChatFile(idatFirst, "image/png")).toEqual(unsupported);
    const full = png(10, 10);
    expect(await measureChatFile(full.subarray(0, full.byteLength - 12), "image/png")).toEqual(unsupported);
    const longChunk = png(10, 10);
    longChunk.set(be32(0xffff_fff0), 33);
    expect(await measureChatFile(longChunk, "image/png")).toEqual(unsupported);
    // A JPEG cut inside its scan, one with its scan before any frame, one with two frames.
    const cut = jpeg(10, 10);
    expect(await measureChatFile(cut.subarray(0, cut.byteLength - 4), "image/jpeg")).toEqual(unsupported);
    expect(await measureChatFile(bytesOf([0xff, 0xd8], SOS, SCAN, EOI), "image/jpeg")).toEqual(unsupported);
    expect(await measureChatFile(jpeg(10, 10, { before: [sof(0xc0, 9_000, 9_000)] }), "image/jpeg")).toEqual(unsupported);
    // A WebP whose RIFF length passes the file, and one whose canvas is not its frame.
    const long = riff(vp8(10, 10));
    long.set(le32(1_000), 4);
    expect(await measureChatFile(long, "image/webp")).toEqual(unsupported);
    expect(await measureChatFile(riff(vp8x(100, 100, 0), vp8(9_000, 9_000)), "image/webp")).toEqual(unsupported);
  });

  it("refuses a moving PNG and a moving WebP, as a GIF is", async () => {
    expect(await measureChatFile(png(10, 10, [pngChunk("acTL", [...be32(2), ...be32(0)])]), "image/png")).toEqual({ ok: false, error: "unsupported_file" });
    expect(await measureChatFile(riff(vp8x(10, 10, 0x02), webpChunk("ANIM", [0, 0, 0, 0, 0, 0]), vp8(10, 10)), "image/webp")).toEqual({ ok: false, error: "unsupported_file" });
  });

  it("holds every measured picture inside the price's own limits", async () => {
    const measured = expectOk(await measureChatFile(png(8_000, 8_000), "image/png")).measure;
    expect(attachmentInputTokens(measured)).toBe(5_016);
  });
});

describe("a picture's metadata is taken out and its pixels kept", () => {
  it("drops a JPEG's GPS APP1 and COM, keeps its turn, and copies its scan byte for byte", async () => {
    const comment = segment(0xfe, ascii("COMMENT-MARKER"));
    const icc = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, ...ascii("ICC-DEVICE-MARKER")]);
    const adobe = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]);
    const original = jpeg(640, 480, { before: [exifApp1(6, "GPS-52.37N-MARKER"), comment, icc, adobe] });
    const { bytes } = expectOk(await measureChatFile(original, "image/jpeg"));
    expect(contains(original, "GPS-52.37N-MARKER")).toBe(true);
    for (const marker of ["GPS-52.37N-MARKER", "COMMENT-MARKER", "ICC-DEVICE-MARKER"]) expect(contains(bytes, marker), marker).toBe(false);
    // SOI, JFIF, then an EXIF of the turn alone, then the rest as it was.
    const turn = [0xff, 0xe1, 0x00, 0x22, ...ascii("Exif"), 0, 0, ...ascii("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    expect([...bytes]).toEqual([0xff, 0xd8, ...JFIF, ...turn, ...adobe, ...DQT, ...sof(0xc0, 640, 480), ...DHT, ...SOS, ...SCAN, ...EOI]);
    // The stripped file measures the same and strips to itself.
    const again = expectOk(await measureChatFile(bytes, "image/jpeg"));
    expect(again.measure).toEqual({ kind: "image", widthPx: 640, heightPx: 480 });
    expect([...again.bytes]).toEqual([...bytes]);
  });

  it("writes no turn when EXIF says the picture is upright, and drops bytes after EOI", async () => {
    const original = bytesOf(jpeg(10, 10, { before: [exifApp1(1, "GPS-MARKER")] }), ascii("TRAILING-MARKER"));
    const { bytes } = expectOk(await measureChatFile(original, "image/jpeg"));
    expect([...bytes]).toEqual([...jpeg(10, 10)]);
  });

  it("drops a PNG's text, eXIf and tIME chunks and keeps the rest in order", async () => {
    const text = pngChunk("tEXt", [...ascii("Comment\0"), ...ascii("TEXT-MARKER")]);
    const ztxt = pngChunk("zTXt", [...ascii("Author\0"), 0, ...ascii("ZTXT-MARKER")]);
    const itxt = pngChunk("iTXt", [...ascii("XML:com.adobe.xmp\0"), 0, 0, 0, 0, ...ascii("ITXT-MARKER")]);
    const exif = pngChunk("eXIf", [...ascii("MM"), 0, 42, ...ascii("EXIF-MARKER")]);
    const time = pngChunk("tIME", [0x07, 0xea, 12, 6, 10, 0, 0]);
    const srgb = pngChunk("sRGB", [0]);
    const original = png(32, 16, [text, srgb, ztxt, itxt, exif, time]);
    const { bytes, measure } = expectOk(await measureChatFile(original, "image/png"));
    expect(measure).toEqual({ kind: "image", widthPx: 32, heightPx: 16 });
    expect([...bytes]).toEqual([...png(32, 16, [srgb])]);
    expect(contains(bytes, "IDAT")).toBe(true);
  });

  it("drops a WebP's EXIF and XMP chunks, clears their flags and writes the RIFF length again", async () => {
    const original = riff(vp8x(300, 200, 0x08 | 0x04 | 0x20), webpChunk("ICCP", [1, 2, 3, 4]), vp8(300, 200), webpChunk("EXIF", ascii("EXIF-MARKER")), webpChunk("XMP ", ascii("XMP-MARKER")));
    const { bytes, measure } = expectOk(await measureChatFile(original, "image/webp"));
    expect(measure).toEqual({ kind: "image", widthPx: 300, heightPx: 200 });
    expect([...bytes]).toEqual([...riff(vp8x(300, 200, 0x20), webpChunk("ICCP", [1, 2, 3, 4]), vp8(300, 200))]);
  });
});

describe("a PDF's pages are its page tree's leaves", () => {
  it("counts a plain PDF and passes its bytes through", async () => {
    const pdf = plainPdf(3);
    const measured = expectOk(await measureChatFile(pdf, "application/pdf"));
    expect(measured.measure).toEqual({ kind: "pdf", pages: 3 });
    expect(measured.bytes).toBe(pdf);
    expect(measured.mediaType).toBe("application/pdf");
  });

  it("counts pages that sit in a compressed object stream", async () => {
    const pdf = await objectStreamPdf(4);
    expect(expectOk(await measureChatFile(pdf, "application/pdf")).measure).toEqual({ kind: "pdf", pages: 4 });
  });

  it("counts a tree with an inner node and a name written with # escapes", async () => {
    const pdf = pdfText([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 3 >>",
      "<< /T#79pe /Pages /Parent 2 0 R /Kids [5 0 R 6 0 R] /Count 2 >>",
      "<< /Type /Page /Parent 2 0 R >>",
      "<< /Type /Page /Parent 3 0 R /Annots [(a \\) string with obj) <414243>] >>",
      "<< /Type /Page /Parent 3 0 R >>",
    ], "trailer\n<< /Root 1 0 R >>");
    expect(expectOk(await measureChatFile(pdf, "application/pdf")).measure).toEqual({ kind: "pdf", pages: 3 });
  });

  it("reads the newest revision of an incrementally updated PDF", async () => {
    const first = plainPdf(2);
    const update = "3 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 3 0 R >>\nendobj\n" +
      "5 0 obj\n<< /Type /Catalog /Pages 3 0 R >>\nendobj\ntrailer\n<< /Root 5 0 R /Prev 0 >>\n%%EOF\n";
    const pdf = bytesOf(first, ascii(update));
    expect(expectOk(await measureChatFile(pdf, "application/pdf")).measure).toEqual({ kind: "pdf", pages: 1 });
  });

  it("refuses an 11-page PDF with the limit, whatever its /Count says", async () => {
    const refused = { ok: false, error: "pdf_too_long", maxPages: MAX_PDF_PAGES };
    expect(await measureChatFile(plainPdf(10), "application/pdf")).toMatchObject({ ok: true, measure: { kind: "pdf", pages: 10 } });
    expect(await measureChatFile(plainPdf(11), "application/pdf")).toEqual(refused);
    expect(await measureChatFile(plainPdf(11, { count: 1 }), "application/pdf")).toEqual(refused);
    expect(await measureChatFile(await objectStreamPdf(11), "application/pdf")).toEqual(refused);
  });

  it("refuses a /Count that disagrees with the leaves", async () => {
    // Two leaves claiming three, and three claiming one: neither is guessed at.
    expect(await measureChatFile(plainPdf(2, { count: 3 }), "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
    expect(await measureChatFile(plainPdf(3, { count: 1 }), "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
  });

  it("refuses an encrypted PDF, a truncated one, and one with no root", async () => {
    const unreadable = { ok: false, error: "unreadable_pdf" };
    expect(await measureChatFile(plainPdf(1, { encrypt: true }), "application/pdf")).toEqual(unreadable);
    const whole = plainPdf(3);
    expect(await measureChatFile(whole.subarray(0, whole.byteLength / 2), "application/pdf")).toEqual(unreadable);
    const packed = await objectStreamPdf(3);
    expect(await measureChatFile(packed.subarray(0, 120), "application/pdf")).toEqual(unreadable);
    expect(await measureChatFile(bytesOf(ascii("%PDF-1.4\n%%EOF\n")), "application/pdf")).toEqual(unreadable);
  });

  it("refuses a page tree that loops, shares a node, or names a page that is not there", async () => {
    const unreadable = { ok: false, error: "unreadable_pdf" };
    const looped = pdfText([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Pages /Kids [2 0 R] /Count 1 >>",
    ], "trailer\n<< /Root 1 0 R >>");
    expect(await measureChatFile(looped, "application/pdf")).toEqual(unreadable);
    const shared = pdfText([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 3 0 R] /Count 2 >>",
      "<< /Type /Page /Parent 2 0 R >>",
    ], "trailer\n<< /Root 1 0 R >>");
    expect(await measureChatFile(shared, "application/pdf")).toEqual(unreadable);
    const missing = pdfText([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [9 0 R] /Count 1 >>",
    ], "trailer\n<< /Root 1 0 R >>");
    expect(await measureChatFile(missing, "application/pdf")).toEqual(unreadable);
  });

  it("refuses a value nested past its ceiling without overflowing the stack", async () => {
    const deep = pdfText([
      `<< /Type /Catalog /Pages 2 0 R /X ${"[".repeat(100_000)} >>`,
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page >>",
    ], "trailer\n<< /Root 1 0 R >>");
    expect(await measureChatFile(deep, "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
  });

  it("refuses an object stream that inflates past its budget, and stops there", async () => {
    // 64 MiB of spaces packs to well under the file limit; inflating it all would
    // hold eight times the budget. The reader gives up at the budget.
    const bomb = new Uint8Array(64 * 1024 * 1024).fill(0x20);
    const pdf = await objectStreamPdf(1, { inflated: bomb });
    expect(pdf.byteLength).toBeLessThan(MAX_CHAT_FILE_BYTES);
    const started = Date.now();
    expect(await measureChatFile(pdf, "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(PDF_INFLATE_BUDGET_BYTES).toBe(8 * 1024 * 1024);
  });

  it("inflates within its budget and gives up past it rather than holding the whole stream", async () => {
    const small = Uint8Array.from(ascii("1 0 << /Type /Page >>"));
    expect([...await inflateBounded(await deflate(small), 1_024)]).toEqual([...small]);
    // 64 MiB of zeros with a budget of one MiB: refused, having read at most the
    // budget and one write's growth past it.
    const packed = await deflate(new Uint8Array(64 * 1024 * 1024));
    await expect(inflateBounded(packed, 1024 * 1024)).rejects.toThrow();
    // Exactly at the budget is taken; one byte past it is not.
    const exact = new Uint8Array(4_096).fill(7);
    expect((await inflateBounded(await deflate(exact), 4_096)).byteLength).toBe(4_096);
    await expect(inflateBounded(await deflate(exact), 4_095)).rejects.toThrow();
  });

  it("refuses an object stream that is not Flate or is damaged", async () => {
    const pdf = await objectStreamPdf(2);
    const text = Array.from(pdf, (b) => String.fromCharCode(b)).join("");
    const lzw = Uint8Array.from(Array.from(text.replace("/FlateDecode", "/LZWDecode  "), (c) => c.charCodeAt(0)));
    expect(await measureChatFile(lzw, "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
    const damaged = pdf.slice();
    const start = text.indexOf("stream\n") + 7;
    for (let i = start + 2; i < start + 12; i += 1) damaged[i] = 0xff;
    expect(await measureChatFile(damaged, "application/pdf")).toEqual({ ok: false, error: "unreadable_pdf" });
  });
});

describe("any bytes at all are measured or refused, never thrown on", () => {
  const prefixes: [string, number[]][] = [
    ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii("IHDR")]],
    ["image/jpeg", [0xff, 0xd8, 0xff]],
    ["image/webp", [...ascii("RIFF"), 0, 1, 0, 0, ...ascii("WEBPVP8X")]],
    ["application/pdf", ascii("%PDF-1.7\n1 0 obj\n<<")],
  ];

  it("ends with a result inside the limits for a random tail after each kind's first bytes", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom(...prefixes),
      fc.uint8Array({ maxLength: 512 }),
      async ([declared, prefix], tail) => {
        const result = await measureChatFile(bytesOf(prefix, tail), declared);
        if (result.ok) expect(() => attachmentInputTokens(result.measure)).not.toThrow();
        else expect(["unsupported_file", "unreadable_pdf", "image_too_large", "pdf_too_long"]).toContain(result.error);
      },
    ), propertyOptions);
  });

  it("refuses any one byte changed in a real file's structure, or measures it within the limits", async () => {
    const files: [string, Uint8Array][] = [
      ["image/png", png(64, 48, [pngChunk("tEXt", ascii("k\0v"))])],
      ["image/jpeg", jpeg(64, 48, { before: [exifApp1(3, "M")] })],
      ["image/webp", riff(vp8x(64, 48, 0x08), vp8(64, 48), webpChunk("EXIF", [1, 2]))],
      ["application/pdf", plainPdf(2)],
    ];
    await fc.assert(fc.asyncProperty(
      fc.constantFrom(...files),
      fc.nat(),
      fc.integer({ min: 0, max: 255 }),
      async ([declared, file], position, value) => {
        const changed = file.slice();
        changed[position % changed.byteLength] = value;
        const result = await measureChatFile(changed, declared);
        if (result.ok) expect(() => attachmentInputTokens(result.measure)).not.toThrow();
      },
    ), propertyOptions);
  });
});
