// The items of one big JSON array, one at a time, as its text arrives (item 311). A ChatGPT export's `conversations.json` is a
// single array that can be hundreds of megabytes; `JSON.parse` on all of it would hold the whole text and every object at once
// and stop the window while it ran. This splitter only follows strings and brackets to find where each top-level item ends, and
// hands that item's text to `JSON.parse` alone, so at most one conversation is held as text at a time.

/** The text was not a JSON array of objects. */
export class NotArray extends Error {
  constructor() {
    super("not_array");
  }
}

const QUOTE = 34;
const BACKSLASH = 92;
const OPEN_OBJ = 123;
const CLOSE_OBJ = 125;
const OPEN_ARR = 91;
const CLOSE_ARR = 93;
const COMMA = 44;

const blank = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 0xfeff;

/** Each top-level item's text, in order. Every item must be an object: anything else at the top (a number, a string, a nested
 *  array) means this is not a list of conversations, and so does text that ends before the array closes. */
export async function* arrayItems(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  /** 0 before the array opens, 1 between its items, more inside an item */
  let depth = 0;
  let inString = false;
  let escaped = false;
  let closed = false;
  /** the pieces of the item being read, from earlier chunks */
  let parts: string[] = [];
  let open = false;
  for await (const chunk of chunks) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (c === BACKSLASH) escaped = true;
        else if (c === QUOTE) inString = false;
        continue;
      }
      if (closed) {
        if (!blank(c)) throw new NotArray();
        continue;
      }
      if (depth === 0) {
        if (c === OPEN_ARR) depth = 1;
        else if (!blank(c)) throw new NotArray();
        continue;
      }
      if (depth === 1 && !open) {
        if (blank(c) || c === COMMA) continue;
        if (c === CLOSE_ARR) {
          closed = true;
          depth = 0;
          continue;
        }
        if (c !== OPEN_OBJ) throw new NotArray();
        open = true;
        start = i;
        depth = 2;
        continue;
      }
      if (c === QUOTE) inString = true;
      else if (c === OPEN_OBJ || c === OPEN_ARR) depth++;
      else if (c === CLOSE_OBJ || c === CLOSE_ARR) {
        depth--;
        if (depth === 1) {
          parts.push(chunk.slice(start, i + 1));
          const text = parts.join("");
          parts = [];
          open = false;
          yield text;
        }
      }
    }
    if (open) parts.push(chunk.slice(start));
  }
  if (!closed) throw new NotArray();
}

/** A byte stream as text, in chunks, decoded as UTF-8 (a character split across two chunks is kept whole). */
export async function* textChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder("utf-8");
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const s = dec.decode(value, { stream: true });
      if (s) yield s;
    }
    finished = true;
    const rest = dec.decode();
    if (rest) yield rest;
  } finally {
    // A read given up part way (the person pressed Cancel, or the text was not an array) stops the file being read further.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
