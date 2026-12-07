// Pictures and PDFs built inside a test from their formats' own layouts, never a real person's file (item 238j3). The same
// shapes as the gateway's test builds (model-gateway-files.test.ts), kept here so the route's tests can share them.

export const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

export const bytesOf = (...parts: (number[] | Uint8Array)[]): Uint8Array => {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: number[] | Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: number[] | Uint8Array): Uint8Array {
  const body = bytesOf(ascii(type), data);
  return bytesOf(be32(data.length), body, be32(crc32(body)));
}

/// A PNG of the size its IHDR says. `idat` makes a file large without changing its size in pixels, since nothing decodes the
/// pixels.
export function png(width: number, height: number, idat: Uint8Array = Uint8Array.from([0x78, 0x9c, 0x63, 0x60, 0, 0, 0, 2, 0, 1])):
  Uint8Array {
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk("IHDR", [...be32(width), ...be32(height), 8, 2, 0, 0, 0]),
    pngChunk("IDAT", idat),
    pngChunk("IEND", []),
  );
}

const segment = (marker: number, data: number[]) => [0xff, marker, ...be16(data.length + 2), ...data];

/// A baseline JPEG with an EXIF APP1 holding a turn and a GPS block with `marker` in it: what a phone photo's place looks like.
export function jpegWithGps(width: number, height: number, marker: string): Uint8Array {
  const tiff = [
    ...ascii("II"), ...le16(42), ...le32(8),
    ...le16(2),
    ...le16(0x0112), ...le16(3), ...le32(1), ...le16(6), 0, 0,
    ...le16(0x8825), ...le16(4), ...le32(1), ...le32(38),
    ...le32(0),
    ...ascii(marker),
  ];
  return bytesOf(
    [0xff, 0xd8],
    segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    segment(0xe1, [...ascii("Exif"), 0, 0, ...tiff]),
    segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    segment(0xc0, [8, ...be16(height), ...be16(width), 1, 1, 0x11, 0]),
    segment(0xc4, [0x00, ...Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0)), 0]),
    segment(0xda, [1, 1, 0x00, 0, 63, 0]),
    [0x12, 0xff, 0x00, 0x34, 0x56, 0x78],
    [0xff, 0xd9],
  );
}

/// A plain PDF of `pages` pages, each drawing `marker` and its number, so a test can look for the file's words in whatever was
/// kept. `count` writes a `/Count` that disagrees with the leaves, and `encrypted` names an `/Encrypt` in the trailer.
export function pdf(pages: number, marker = "PDF-MARKER", options: { count?: number; encrypted?: boolean } = {}): Uint8Array {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const kids: string[] = [];
  for (let i = 0; i < pages; i += 1) {
    const pageNumber = objects.length + 1;
    kids.push(`${pageNumber} 0 R`);
    const content = `BT /F1 12 Tf (${marker}-${i}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageNumber + 1} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${options.count ?? pages} >>`;
  let body = "%PDF-1.7\n";
  objects.forEach((object, index) => {
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const encrypt = options.encrypted ? " /Encrypt << /Filter /Standard /V 2 >>" : "";
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n0\n%%EOF\n`;
  return Uint8Array.from(ascii(body));
}

/// Standard base64 with padding, as the route takes `data`.
export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/// Bytes back from base64, for reading what went to the model.
export function unbase64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
