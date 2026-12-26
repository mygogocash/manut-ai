// Files of messages whose send was refused by the service (finding PRRT_kwDOV4SctM7JH5zH on item 383c4a). Once a
// message with files enters the timeline as a bubble, the box settles so the words are not held in two places (`Refusal`,
// state/createStore.ts). Keeping the File handles here by row id lets Try again put both the words and the files back
// into the box when a refusal is known (`unsure` is not set).
//
// Files stay in memory only, within a named row limit (oldest dropped when exceeded), keyed by chat and workspace, and
// are dropped on deliberate sign-out, workspace switch, removed chat and any later send in that chat.
import { useSyncExternalStore } from "react";
import { isCodingKey, onAdopt, shopOf } from "../../app/draftScope";
import { changes } from "../../lib/changes";
import type { OutFile } from "../../state/types";

/** Maximum number of refused message rows whose files are kept in memory for Try again; a newer row drops the oldest. */
export const MAX_RETRY_FILE_ROWS = 20;

interface KeptRow {
  readonly chat: string;
  shop: string;
  readonly files: readonly File[];
}

const EMPTY: readonly File[] = [];
const kept = new Map<string, KeptRow>();
let rev = 0;
const listeners = changes();
const bump = () => {
  rev += 1;
  listeners.emitSnapshot();
};

// A refusal recorded before the first workspace was learnt belongs to that first workspace once it arrives (draftScope.ts).
onAdopt((shop) => {
  let changed = false;
  for (const row of kept.values()) {
    if (row.shop === "" && !isCodingKey(row.chat)) {
      row.shop = shop;
      changed = true;
    }
  }
  if (changed) bump();
});

/** Keeps `files` for refused row `id` of chat `chat` in workspace `shop` (the open one when omitted). Rows with no
 *  File handles are ignored; exceeding `MAX_RETRY_FILE_ROWS` drops the oldest kept row. */
export function keepRetryFiles(chat: string, id: string, files: readonly Pick<OutFile, "file">[], shop?: string): void {
  const list = files.flatMap((f) => (f.file ? [f.file] : []));
  if (!list.length) return;
  if (kept.has(id)) kept.delete(id);
  while (kept.size >= MAX_RETRY_FILE_ROWS) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
  kept.set(id, { chat, shop: isCodingKey(chat) ? "" : shopOf(shop), files: list });
  bump();
}

/** Files kept for refused row `id` of chat `chat` in workspace `shop` (the open one when omitted), or empty when none. */
export function retryFilesOf(chat: string, id: string, shop?: string): readonly File[] {
  const row = kept.get(id);
  if (!row || row.chat !== chat) return EMPTY;
  if (!isCodingKey(chat) && row.shop !== shopOf(shop)) return EMPTY;
  return row.files;
}

/** Drops every kept row belonging to chat `chat` (called when a chat is removed or a new send happens in it). */
export function dropRetryFilesForChat(chat: string): void {
  let changed = false;
  for (const [id, row] of kept) {
    if (row.chat === chat) {
      kept.delete(id);
      changed = true;
    }
  }
  if (changed) bump();
}

/** Drops every kept row belonging to a workspace chat (called on workspace switch). */
export function dropRetryFilesForWorkspace(): void {
  let changed = false;
  for (const [id, row] of kept) {
    if (!isCodingKey(row.chat)) {
      kept.delete(id);
      changed = true;
    }
  }
  if (changed) bump();
}

/** Drops all kept retry files across every chat and workspace (called on deliberate sign-out and in tests). */
export function forgetRetryFiles(): void {
  if (!kept.size) return;
  kept.clear();
  bump();
}

/** Revision counter for components that show Try again based on whether kept retry files exist. */
export function useRetryFilesRev(): number {
  return useSyncExternalStore(
    listeners.subscribe,
    () => rev,
    () => 0,
  );
}
