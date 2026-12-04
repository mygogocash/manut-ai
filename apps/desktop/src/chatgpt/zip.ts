// The few parts of a zip file that reading a ChatGPT data export needs (item 311): the list of what it holds, and one entry's
// bytes as a stream, inflated as they arrive. The export is the .zip ChatGPT emails from Settings › Data controls › Export, and it
// can be hundreds of megabytes, so nothing here reads the whole file: the central directory is found from the file's tail, and
// an entry is read in slices of the person's own file (a `Blob`), through the webview's own `DecompressionStream`. Nothing is
// sent anywhere: the file never leaves this Mac.
//
// It reads what the zip format (PKWARE's APPNOTE) calls the end of central directory record, its Zip64 form for an archive past
// 4 GB or 65,535 entries, the central directory's file headers with their Zip64 sizes, and each entry's local header, only to
// learn where its data starts. Entries are stored or deflated, as every export so far has been; anything else is refused with
// a reason, and so is an encrypted entry.

/** Why a file could not be read as a zip: not one at all, or one whose entry this reader cannot open. */
export class ZipError extends Error {
  constructor(readonly why: "not_zip" | "unsupported") {
    super(why);
  }
}

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated */
  method: number;
  compressedSize: number;
  size: number;
  /** where the entry's local header starts */
  localOffset: number;
  encrypted: boolean;
}

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** The end record is 22 bytes and may carry a comment of up to 65,535 more; the Zip64 locator sits just before it. */
const TAIL = 22 + 0xffff + 20;

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  const buf = await blob.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

/** A 64-bit size as a number: an export is far below 2^53 bytes, so nothing is lost. */
const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));

/** Everything the zip holds, in the order of its central directory. A file that is not a zip, or whose directory is cut short,
 *  is refused with `not_zip`. */
export async function zipEntries(blob: Blob): Promise<ZipEntry[]> {
  const size = blob.size;
  if (size < 22) throw new ZipError("not_zip");
  const tailStart = Math.max(0, size - TAIL);
  const tail = await bytes(blob, tailStart, size);
  let at = -1;
  // The record is searched for backwards, so a comment that happens to hold its signature is passed over.
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError("not_zip");
  let count = tail.getUint16(at + 10, true);
  let dirSize = tail.getUint32(at + 12, true);
  let dirOffset = tail.getUint32(at + 16, true);
  if ((count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) && at >= 20 && tail.getUint32(at - 20, true) === ZIP64_LOCATOR) {
    const recAt = u64(tail, at - 20 + 8);
    const rec = await bytes(blob, recAt, recAt + 56);
    if (rec.byteLength < 56 || rec.getUint32(0, true) !== ZIP64_EOCD) throw new ZipError("not_zip");
    count = u64(rec, 32);
    dirSize = u64(rec, 40);
    dirOffset = u64(rec, 48);
  }
  if (dirOffset + dirSize > size) throw new ZipError("not_zip");
  const dir = await bytes(blob, dirOffset, dirOffset + dirSize);
  const names = new TextDecoder();
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== CENTRAL) throw new ZipError("not_zip");
    const flags = dir.getUint16(p + 8, true);
    const method = dir.getUint16(p + 10, true);
    let compressedSize = dir.getUint32(p + 20, true);
    let entrySize = dir.getUint32(p + 24, true);
    const nameLen = dir.getUint16(p + 28, true);
    const extraLen = dir.getUint16(p + 30, true);
    const commentLen = dir.getUint16(p + 32, true);
    let localOffset = dir.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen > dir.byteLength) throw new ZipError("not_zip");
    const name = names.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen));
    // The Zip64 extra field holds, in this order, each of the three sizes the header marks as too big for 32 bits.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = dir.getUint16(e, true);
      const len = dir.getUint16(e + 2, true);
      if (id === 0x0001) {
        let f = e + 4;
        const end = e + 4 + len;
        if (entrySize === 0xffffffff && f + 8 <= end) {
          entrySize = u64(dir, f);
          f += 8;
        }
        if (compressedSize === 0xffffffff && f + 8 <= end) {
          compressedSize = u64(dir, f);
          f += 8;
        }
        if (localOffset === 0xffffffff && f + 8 <= end) localOffset = u64(dir, f);
      }
      e += 4 + len;
    }
    out.push({ name, method, compressedSize, size: entrySize, localOffset, encrypted: (flags & 1) === 1 });
    p = extraEnd + commentLen;
  }
  return out;
}

/** One entry's bytes, inflated as they are read. `onRead` hears how many of its compressed bytes have been read so far, for a
 *  progress bar that moves with the work rather than with a guess. */
export async function entryStream(blob: Blob, entry: ZipEntry, onRead?: (done: number) => void): Promise<ReadableStream<Uint8Array>> {
  if (entry.encrypted || (entry.method !== 0 && entry.method !== 8)) throw new ZipError("unsupported");
  const head = await bytes(blob, entry.localOffset, entry.localOffset + 30);
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new ZipError("not_zip");
  const start = entry.localOffset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  if (start + entry.compressedSize > blob.size) throw new ZipError("not_zip");
  let done = 0;
  const counted = blob.slice(start, start + entry.compressedSize).stream().pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        done += chunk.byteLength;
        onRead?.(done);
        ctl.enqueue(chunk);
      },
    }),
  );
  if (entry.method === 0) return counted;
  // An older system's webview without a raw-deflate decoder cannot open the entry: said as such, not as a damaged file.
  let inflate: TransformStream<Uint8Array, Uint8Array>;
  try {
    inflate = new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>;
  } catch {
    throw new ZipError("unsupported");
  }
  return counted.pipeThrough(inflate);
}
