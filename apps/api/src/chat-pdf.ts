/// Counting a PDF's pages for the hold (row 238j1, `docs/buddy-files.md`,
/// "Counting a PDF's pages"). A low count is a small hold for a large call, so the
/// count is the page tree's own leaves (`/Type /Page`), walked from the document's
/// root, and it must agree with the root's `/Count`: `/Count` alone is a number
/// anyone can write. A PDF this reader cannot follow is refused rather than
/// guessed at.
///
/// The file is a stranger's, so every part of the reading is bounded. The scan of
/// the file moves forward only, and jumps over each stream's body so that bytes
/// inside one are never read as objects. Only object streams are inflated, never a
/// page's drawing, and all of them together may inflate to at most
/// `PDF_INFLATE_BUDGET_BYTES`, fed to the inflater a kilobyte at a time so no single
/// step can produce more than about a megabyte. The objects, the object streams, the
/// nesting of a value and the walk of the tree each have a ceiling, and passing any
/// of them refuses the file.

export type PdfPageCount = { ok: true; pages: number } | { ok: false; tooLong: boolean };

/// What every object stream of one PDF may inflate to, together. A ten-page
/// document's object streams are a few kilobytes; a stream that grows past this is
/// a decompression bomb, or a file too large to be a receipt, and is refused.
export const PDF_INFLATE_BUDGET_BYTES = 8 * 1024 * 1024;
/// Input handed to the inflater per write. Deflate grows by at most about 1,032
/// times, so one write can produce at most about a megabyte past the budget.
const INFLATE_WRITE_BYTES = 1024;
const MAX_OBJECTS = 100_000;
const MAX_OBJECT_STREAMS = 256;
const MAX_VALUE_DEPTH = 32;
const MAX_TREE_NODES = 1_024;
const MAX_TREE_DEPTH = 32;
const MAX_REF_HOPS = 8;
/// The page limit the walk stops at, from `model-price.ts`'s `MAX_PDF_PAGES`. It is
/// passed in rather than imported so this reader holds no price.
type Limits = { maxPages: number };

type PdfName = { name: string };
type PdfRef = { ref: string };
type PdfDict = { dict: Map<string, PdfValue> };
type PdfValue = number | boolean | null | PdfName | PdfRef | PdfDict | { str: true } | PdfValue[];

/// Thrown inside the reader for anything it cannot follow; caught once at the top.
class Unreadable extends Error {}

function fail(): never {
  throw new Unreadable();
}

function isDict(value: PdfValue | undefined): value is PdfDict {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "dict" in value;
}

function isName(value: PdfValue | undefined, name: string): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "name" in value && value.name === name;
}

function isRef(value: PdfValue | undefined): value is PdfRef {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "ref" in value;
}

function wholeNumber(value: PdfValue | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/// The file as a string of one character a byte, so offsets in the string are
/// offsets in the file, and the stream bytes can be cut from the file by them.
function latin1(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.byteLength; at += 8192) {
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return text;
}

function isWhite(code: number): boolean {
  return code === 0x00 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d || code === 0x20;
}

function isDelimiter(code: number): boolean {
  return code === 0x28 || code === 0x29 || code === 0x3c || code === 0x3e || code === 0x5b || code === 0x5d ||
    code === 0x7b || code === 0x7d || code === 0x2f || code === 0x25;
}

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)/y;
const REF_TAIL = /\s+(\d{1,5})\s+R(?![^\s()<>[\]{}/%])/y;

/// A reader of PDF values from a position in the text. Each step moves `at`
/// forward, so reading a value never takes more than the text's length.
class Lexer {
  constructor(readonly text: string, public at: number) {}

  skipWhite(): void {
    const text = this.text;
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      if (isWhite(code)) {
        this.at += 1;
      } else if (code === 0x25) {
        // A comment runs to the end of its line.
        while (this.at < text.length && text.charCodeAt(this.at) !== 0x0a && text.charCodeAt(this.at) !== 0x0d) this.at += 1;
      } else {
        return;
      }
    }
  }

  value(depth = 0): PdfValue {
    if (depth > MAX_VALUE_DEPTH) fail();
    this.skipWhite();
    const text = this.text;
    if (this.at >= text.length) fail();
    const code = text.charCodeAt(this.at);
    if (code === 0x2f) return { name: this.name() };
    if (text.startsWith("<<", this.at)) return this.dict(depth);
    if (code === 0x3c) {
      const end = text.indexOf(">", this.at);
      if (end < 0) fail();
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
        if (this.at >= text.length) fail();
        if (text.charCodeAt(this.at) === 0x5d) {
          this.at += 1;
          return items;
        }
        items.push(this.value(depth + 1));
      }
    }
    for (const [word, result] of [["true", true], ["false", false], ["null", null]] as const) {
      if (text.startsWith(word, this.at)) {
        this.at += word.length;
        return result;
      }
    }
    NUMBER.lastIndex = this.at;
    const number = NUMBER.exec(text);
    if (number === null) fail();
    this.at = NUMBER.lastIndex;
    const parsed = Number(number[0]);
    if (/^\d+$/.test(number[0])) {
      REF_TAIL.lastIndex = this.at;
      const tail = REF_TAIL.exec(text);
      if (tail !== null) {
        this.at = REF_TAIL.lastIndex;
        return { ref: `${parsed} ${Number(tail[1])}` };
      }
    }
    return parsed;
  }

  integer(): number {
    const value = this.value();
    const whole = wholeNumber(value);
    if (whole === null) fail();
    return whole;
  }

  private name(): string {
    const text = this.text;
    this.at += 1;
    let name = "";
    while (this.at < text.length) {
      const code = text.charCodeAt(this.at);
      if (isWhite(code) || isDelimiter(code)) break;
      // A name may spell a character as #xx, so /T#79pe is /Type.
      if (code === 0x23 && /^[0-9a-fA-F]{2}$/.test(text.slice(this.at + 1, this.at + 3))) {
        name += String.fromCharCode(Number.parseInt(text.slice(this.at + 1, this.at + 3), 16));
        this.at += 3;
      } else {
        name += text[this.at];
        this.at += 1;
      }
    }
    return name;
  }

  private dict(depth: number): PdfDict {
    const text = this.text;
    this.at += 2;
    const dict = new Map<string, PdfValue>();
    for (;;) {
      this.skipWhite();
      if (this.at >= text.length) fail();
      if (text.startsWith(">>", this.at)) {
        this.at += 2;
        return { dict };
      }
      if (text.charCodeAt(this.at) !== 0x2f) fail();
      const key = this.name();
      dict.set(key, this.value(depth + 1));
    }
  }

  /// A literal string: balanced brackets, a backslash escaping the next character.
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
    fail();
  }
}

type Found = { value: PdfValue; at: number };

/// Every object the file defines, by "number generation", the later definition
/// winning as an incremental update's does, and every trailer.
type Scan = {
  objects: Map<string, Found>;
  trailers: Found[];
  objectStreams: { dict: PdfDict; data: Uint8Array; at: number }[];
};

const OBJECT_OR_TRAILER = /(\d{1,10})[\0\t\n\f\r ]+(\d{1,5})[\0\t\n\f\r ]+obj(?![^\s()<>[\]{}/%])|trailer(?![^\s()<>[\]{}/%])/g;

function scanFile(bytes: Uint8Array, text: string): Scan {
  const scan: Scan = { objects: new Map(), trailers: [], objectStreams: [] };
  const pattern = new RegExp(OBJECT_OR_TRAILER.source, "g");
  let count = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    count += 1;
    if (count > MAX_OBJECTS) fail();
    const lexer = new Lexer(text, pattern.lastIndex);
    if (match[1] === undefined) {
      const trailer = lexer.value();
      if (!isDict(trailer)) fail();
      scan.trailers.push({ value: trailer, at: match.index });
      pattern.lastIndex = lexer.at;
      continue;
    }
    const value = lexer.value();
    const key = `${Number(match[1])} ${Number(match[2])}`;
    scan.objects.set(key, { value, at: match.index });
    lexer.skipWhite();
    if (!text.startsWith("stream", lexer.at)) {
      pattern.lastIndex = lexer.at;
      continue;
    }
    if (!isDict(value)) fail();
    let start = lexer.at + "stream".length;
    if (text.startsWith("\r\n", start)) start += 2;
    else if (text[start] === "\n" || text[start] === "\r") start += 1;
    else fail();
    const end = streamEnd(text, start, value);
    if (isName(value.dict.get("Type"), "XRef")) scan.trailers.push({ value, at: match.index });
    if (isName(value.dict.get("Type"), "ObjStm")) {
      if (scan.objectStreams.length >= MAX_OBJECT_STREAMS) fail();
      scan.objectStreams.push({ dict: value, data: bytes.subarray(start, end.dataEnd), at: match.index });
    }
    pattern.lastIndex = end.after;
  }
  return scan;
}

/// Where a stream's bytes end: at its `/Length` when that is a number that lands on
/// `endstream`, otherwise at the next `endstream`, less the line end before it.
function streamEnd(text: string, start: number, dict: PdfDict): { dataEnd: number; after: number } {
  const length = wholeNumber(dict.dict.get("Length"));
  if (length !== null && start + length <= text.length) {
    const lexer = new Lexer(text, start + length);
    lexer.skipWhite();
    if (text.startsWith("endstream", lexer.at)) return { dataEnd: start + length, after: lexer.at + "endstream".length };
  }
  const found = text.indexOf("endstream", start);
  if (found < 0) fail();
  let dataEnd = found;
  if (text[dataEnd - 1] === "\n") dataEnd -= 1;
  if (text[dataEnd - 1] === "\r") dataEnd -= 1;
  return { dataEnd: Math.max(start, dataEnd), after: found + "endstream".length };
}

/// Inflates `data` with workerd's own inflater, giving up once the output passes
/// `budget` bytes. The input goes in a kilobyte at a time while the output is read,
/// so the inflater never holds much more than the budget.
export async function inflateBounded(data: Uint8Array, budget: number): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  let stopped = false;
  const feeding = (async () => {
    for (let at = 0; at < data.byteLength && !stopped; at += INFLATE_WRITE_BYTES) {
      await writer.write(data.subarray(at, at + INFLATE_WRITE_BYTES));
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
        fail();
      }
      chunks.push(value);
    }
  } catch (error) {
    stopped = true;
    await reader.cancel().catch(() => undefined);
    await writer.abort().catch(() => undefined);
    if (error instanceof Unreadable) throw error;
    fail();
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

/// Reads one object stream's objects into the scan. Only Flate is read: a stream
/// with any other filter, or with a predictor, leaves its objects unread, and a
/// page that lives in one is then a reference that does not resolve.
async function readObjectStream(
  stream: { dict: PdfDict; data: Uint8Array; at: number },
  objects: Map<string, Found>,
  budget: { left: number },
): Promise<void> {
  const filter = stream.dict.dict.get("Filter");
  const flate = isName(filter, "FlateDecode") || (Array.isArray(filter) && filter.length === 1 && isName(filter[0], "FlateDecode"));
  if (!flate || stream.dict.dict.has("DecodeParms")) fail();
  const n = wholeNumber(stream.dict.dict.get("N"));
  const first = wholeNumber(stream.dict.dict.get("First"));
  if (n === null || first === null || n > MAX_OBJECTS || objects.size + n > MAX_OBJECTS) fail();
  const inflated = await inflateBounded(stream.data, budget.left);
  budget.left -= inflated.byteLength;
  const text = latin1(inflated);
  const header = new Lexer(text, 0);
  const entries: [number, number][] = [];
  for (let i = 0; i < n; i += 1) entries.push([header.integer(), header.integer()]);
  for (const [number, offset] of entries) {
    if (first + offset >= text.length) fail();
    const value = new Lexer(text, first + offset).value();
    const key = `${number} 0`;
    const existing = objects.get(key);
    if (existing === undefined || existing.at < stream.at) objects.set(key, { value, at: stream.at });
  }
}

function resolve(objects: Map<string, Found>, value: PdfValue | undefined): PdfValue {
  let current = value;
  for (let hop = 0; isRef(current); hop += 1) {
    if (hop >= MAX_REF_HOPS) fail();
    const found = objects.get(current.ref);
    if (found === undefined) fail();
    current = found.value;
  }
  if (current === undefined) fail();
  return current;
}

/// Counts the leaves of the page tree. A node is reached once only, so a tree that
/// loops or shares a node is refused; past `maxPages` leaves the walk stops, since
/// the file is too long whatever its `/Count` says.
function countLeaves(objects: Map<string, Found>, rootRef: PdfValue | undefined, limits: Limits): PdfPageCount {
  if (!isRef(rootRef)) fail();
  const root = resolve(objects, rootRef);
  if (!isDict(root) || !isName(root.dict.get("Type"), "Pages")) fail();
  const count = wholeNumber(resolve(objects, root.dict.get("Count")));
  if (count === null) fail();
  const seen = new Set<string>();
  const stack: { ref: PdfRef; depth: number }[] = [{ ref: rootRef, depth: 0 }];
  let leaves = 0;
  let nodes = 0;
  while (stack.length > 0) {
    const { ref, depth } = stack.pop()!;
    nodes += 1;
    if (nodes > MAX_TREE_NODES || depth > MAX_TREE_DEPTH || seen.has(ref.ref)) fail();
    seen.add(ref.ref);
    const node = resolve(objects, ref);
    if (!isDict(node)) fail();
    const type = node.dict.get("Type");
    if (isName(type, "Page")) {
      leaves += 1;
      if (leaves > limits.maxPages) return { ok: false, tooLong: true };
      continue;
    }
    if (!isName(type, "Pages")) fail();
    const kids = resolve(objects, node.dict.get("Kids"));
    if (!Array.isArray(kids)) fail();
    for (const kid of kids) {
      if (!isRef(kid)) fail();
      stack.push({ ref: kid, depth: depth + 1 });
    }
  }
  if (leaves === 0 || leaves !== count) fail();
  return { ok: true, pages: leaves };
}

/// The number of pages of a PDF, or why not: `tooLong` when its leaves alone pass
/// `maxPages`, otherwise unreadable (encrypted, damaged, a count that disagrees,
/// or a structure this reader does not follow).
export async function countPdfPages(bytes: Uint8Array, limits: Limits): Promise<PdfPageCount> {
  try {
    const text = latin1(bytes);
    const scan = scanFile(bytes, text);
    // An encrypted PDF's strings and streams are unreadable without its key, and
    // what it would show the provider cannot be measured here.
    for (const trailer of scan.trailers) {
      if (isDict(trailer.value) && trailer.value.dict.has("Encrypt")) fail();
    }
    const budget = { left: PDF_INFLATE_BUDGET_BYTES };
    for (const stream of scan.objectStreams) await readObjectStream(stream, scan.objects, budget);
    let newest: Found | null = null;
    for (const trailer of scan.trailers) {
      if (isDict(trailer.value) && trailer.value.dict.has("Root") && (newest === null || trailer.at > newest.at)) newest = trailer;
    }
    if (newest === null || !isDict(newest.value)) fail();
    const catalog = resolve(scan.objects, newest.value.dict.get("Root"));
    if (!isDict(catalog)) fail();
    return countLeaves(scan.objects, catalog.dict.get("Pages"), limits);
  } catch {
    // Besides this reader's own refusals, anything else thrown while reading a
    // stranger's file (a stack, an allocation) is still a file it could not follow,
    // and is refused the same way.
    return { ok: false, tooLong: false };
  }
}
