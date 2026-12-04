// Reading a ChatGPT data export on this Mac (item 311): first a look, which counts the chats and their dates for the person to
// see before anything is kept, then the import, which keeps them in this computer's store (store.ts). Both read the zip the
// same way: its `conversations.json` in slices, inflated and split into one conversation at a time (zip.ts, jsonItems.ts), with
// the window given back between pieces of work so it never stops while thousands of chats are read. Nothing is sent anywhere.
import { arrayItems, NotArray, textChunks } from "./jsonItems";
import { toChat, type ImportedChat } from "./conversation";
import type { ChatStore } from "./store";
import { entryStream, zipEntries, ZipError } from "./zip";

/** Why a file could not be read: not a zip, a zip with no ChatGPT conversations in it, conversations that are not the export's
 *  list, or a zip this reader cannot open (an encrypted entry, an unusual compression). */
export type ExportFail = "not_zip" | "no_chats" | "not_export" | "unsupported";

export class ExportError extends Error {
  constructor(readonly why: ExportFail) {
    super(why);
  }
}

export interface ReadOptions {
  /** how far through the file the read is, in its compressed bytes */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** What the look found: the chats that will be brought over, the span of their dates, how many are here already, and how many
 *  could not be read or held nothing the person saw. */
export interface ExportScan {
  chats: number;
  /** the oldest chat's start and the newest one's last change, seconds since the epoch; null with no chats */
  first: number | null;
  last: number | null;
  already: number;
  skipped: number;
}

export interface ImportResult {
  added: number;
  /** chats that were here already, from an earlier import, written again as the newer export has them */
  replaced: number;
  skipped: number;
}

/** Where the export keeps its conversations: `conversations.json`, wherever in the zip, and the numbered parts a very large
 *  export may be split into. */
const CONVERSATIONS = /(^|\/)conversations(-\d+)?\.json$/i;

/** How long the reader works before it gives the window a turn, in milliseconds: a frame. */
const SLICE_MS = 16;

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

function aborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("cancelled", "AbortError");
}

/** Each conversation of the export, read as History keeps it, in the export's order. A conversation that is not one, or that has
 *  nothing the person saw, is counted in `skipped` and not handed on. */
async function eachChat(file: Blob, onChat: (c: ImportedChat) => void | Promise<void>, opts: ReadOptions = {}): Promise<{ skipped: number }> {
  let entries;
  try {
    entries = await zipEntries(file);
  } catch (e) {
    throw e instanceof ZipError ? new ExportError(e.why) : e;
  }
  const parts = entries.filter((e) => CONVERSATIONS.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  if (!parts.length) throw new ExportError("no_chats");
  const total = parts.reduce((n, e) => n + e.compressedSize, 0);
  let before = 0;
  let skipped = 0;
  let since = Date.now();
  for (const part of parts) {
    aborted(opts.signal);
    let stream;
    try {
      stream = await entryStream(file, part, (d) => opts.onProgress?.(before + d, total));
    } catch (e) {
      throw e instanceof ZipError ? new ExportError(e.why) : e;
    }
    try {
      for await (const text of arrayItems(textChunks(stream))) {
        aborted(opts.signal);
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          skipped++;
          continue;
        }
        const chat = toChat(raw);
        if (!chat || !chat.messages.length) skipped++;
        else await onChat(chat);
        if (Date.now() - since > SLICE_MS) {
          await pause();
          since = Date.now();
        }
      }
    } catch (e) {
      if (e instanceof NotArray) throw new ExportError("not_export");
      if (e instanceof ZipError) throw new ExportError(e.why);
      // a deflated entry that is damaged fails in the webview's own decompression, with its own error
      if (e instanceof TypeError || (e instanceof Error && /decompress|inflate|zlib|corrupt/i.test(e.message))) throw new ExportError("not_zip");
      throw e;
    }
    before += part.compressedSize;
    opts.onProgress?.(before, total);
  }
  return { skipped };
}

/** The look: how many chats the export holds, from when to when, and how many of them are in `have` (the ids kept already). */
export async function scanExport(file: Blob, have: ReadonlySet<string>, opts: ReadOptions = {}): Promise<ExportScan> {
  let chats = 0;
  let already = 0;
  let first: number | null = null;
  let last: number | null = null;
  const ids = new Set<string>();
  const { skipped } = await eachChat(
    file,
    (c) => {
      // a conversation written twice in one export is one chat
      if (ids.has(c.id)) return;
      ids.add(c.id);
      chats++;
      if (have.has(c.id)) already++;
      if (first === null || c.created < first) first = c.created;
      if (last === null || c.updated > last) last = c.updated;
    },
    opts,
  );
  return { chats, first, last, already, skipped };
}

/** How many chats are written to the store at once. */
const BATCH = 100;

/** The import: every chat of the export into `store`, by its own id, so a chat imported before is written over and not added
 *  twice. `have` is the ids kept already, to tell an added chat from a replaced one. */
export async function importExport(file: Blob, store: ChatStore, have: ReadonlySet<string>, opts: ReadOptions = {}): Promise<ImportResult> {
  let batch: ImportedChat[] = [];
  const seen = new Set<string>();
  let added = 0;
  let replaced = 0;
  const flush = async () => {
    if (!batch.length) return;
    const out = batch;
    batch = [];
    await store.put(out);
  };
  const { skipped } = await eachChat(
    file,
    async (c) => {
      // a conversation written twice in one export is one chat, counted once, kept as it is written last
      if (!seen.has(c.id)) {
        if (have.has(c.id)) replaced++;
        else added++;
        seen.add(c.id);
      }
      batch.push(c);
      if (batch.length >= BATCH) await flush();
    },
    opts,
  );
  // Cancel may land while the last piece is being read or written, when no conversation is left to notice it: it is checked
  // before the last batch is written and again before success is reported. Batches already kept stay kept.
  aborted(opts.signal);
  await flush();
  aborted(opts.signal);
  return { added, replaced, skipped };
}
