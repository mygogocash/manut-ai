/// Id and key-listing helpers that every store shares, kept in a leaf module that imports no store so the stores can
/// import it without importing one another (item rfc2). Moved out of pilot-store.ts as they were.

/// The last clock and sequence an id was issued with, in this isolate.
let lastIssued = { ms: 0, seq: -1 };

/// Ids that sort by creation time: a fixed-width base-36 millisecond clock,
/// a sequence, then randomness. Lists read newest first by walking keys
/// backwards instead of loading and sorting everything, so ids must sort in
/// the order they were made. Two calls in the same millisecond (Workers'
/// clock only moves on I/O), or a clock that steps back, continue from the
/// last id issued instead of letting the random tail decide their order.
/// `seq` orders several ids made in one call (one webhook's messages).
export function sortableId(prefix: string, ms: number, seq: number): string {
  let issued = { ms, seq };
  if (ms < lastIssued.ms || (ms === lastIssued.ms && seq <= lastIssued.seq)) {
    issued = { ms: lastIssued.ms, seq: lastIssued.seq + 1 };
  }
  lastIssued = issued;
  return `${prefix}-${issued.ms.toString(36).padStart(9, "0")}-${issued.seq.toString(36).padStart(3, "0")}-${crypto.randomUUID().slice(0, 8)}`;
}

/// The ids the runner gives its tasks (workers.ts). The owner's task list knows a member's job by it (task-list.ts), and the chat a
/// job it keeps a line of (chat-store.ts).
export const JOB_TASK = /^worker-task-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/// How many keys a page of a listing holds. A shop's payments stay until the shop is deleted, so its history is listed a page
/// at a time to be counted or deleted, never read whole into memory at once with every record's value.
export const LIST_PAGE = 500;

/// The keys under `prefix`, a page at a time, in key order.
export async function* keyPages(storage: Pick<DurableObjectStorage, "list">, prefix: string): AsyncGenerator<string[]> {
  let startAfter: string | undefined;
  for (;;) {
    const page = [...(await storage.list({ prefix, limit: LIST_PAGE, ...(startAfter ? { startAfter } : {}) })).keys()];
    if (page.length) yield page;
    if (page.length < LIST_PAGE) return;
    startAfter = page[page.length - 1];
  }
}

/// How many keys are under `prefix`, counted a page at a time.
export async function countPrefix(storage: Pick<DurableObjectStorage, "list">, prefix: string): Promise<number> {
  let n = 0;
  for await (const page of keyPages(storage, prefix)) n += page.length;
  return n;
}
