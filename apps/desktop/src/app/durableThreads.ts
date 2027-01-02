// Maps process-local prepared own-chat ids (`chat-new-...`, created before a chat's first send commits on the API) to
// their durable workspace-bound API ids (`cht-...`) at the restart-snapshot boundary (item 383c4e). Keeping `chat-new-...`
// in-process avoids remounting the open chat or composer mid-typing, while canonicalizing on persistence ensures reloads
// reopen the exact server chat with its unsent drafts and never persist an unlinked dead prepared id.
import { changes } from "../lib/changes";
import { isSafeKey } from "../lib/safeKey";
import type { KeptBoxes } from "./drafts";
import { draftGen } from "./draftScope";

/** Maximum local-to-durable thread id aliases held in memory at once, matching `MAX_THREADS`. Past it the oldest alias leaves. */
export const MAX_DURABLE_THREAD_ALIASES = 500;

const PREPARED_THREAD_ID = /^chat-new-[0-9a-z-]{1,40}$/;

let gen = draftGen();
const aliases = new Map<string, string>();
const fns = changes();

function syncGen(): void {
  const now = draftGen();
  if (now !== gen) {
    gen = now;
    aliases.clear();
  }
}

const aliasKey = (shop: string, bot: string, localThread: string): string => `${shop}\0${bot}\0${localThread}`;

/** Whether `id` is a process-local prepared conversation id allocated before the server created the chat. */
export function isPreparedThreadId(id: string): boolean {
  return PREPARED_THREAD_ID.test(id);
}

/** Records that `localThread` in `(shop, bot)` is backed by `durableThread` on the API. No-op for identical or invalid inputs. */
export function recordDurableThread(shop: string, bot: string, localThread: string, durableThread: string): void {
  syncGen();
  if (!shop || !bot || !localThread || !durableThread) return;
  if (!isSafeKey(bot) || !isSafeKey(localThread) || !isSafeKey(durableThread)) return;
  if (localThread === durableThread || isPreparedThreadId(durableThread)) return;
  if (shop.includes("\0") || bot.includes("\0") || localThread.includes("\0")) return;
  const key = aliasKey(shop, bot, localThread);
  if (aliases.get(key) === durableThread) return;
  if (aliases.has(key)) {
    aliases.delete(key);
  } else if (aliases.size >= MAX_DURABLE_THREAD_ALIASES) {
    const oldest = aliases.keys().next().value;
    if (oldest !== undefined) aliases.delete(oldest);
  }
  aliases.set(key, durableThread);
  fns.emitSnapshot();
}

/** Resolves `thread` for `(shop, bot)` to its durable id for persistence; returns null for an unlinked prepared id. */
export function durableThreadId(
  shop: string | null | undefined,
  bot: string | null | undefined,
  thread: string | null | undefined,
): string | null {
  syncGen();
  if (!thread) return null;
  if (shop && bot && !shop.includes("\0") && !bot.includes("\0") && !thread.includes("\0")) {
    const mapped = aliases.get(aliasKey(shop, bot, thread));
    if (mapped) return mapped;
  }
  return isPreparedThreadId(thread) ? null : thread;
}

function canonicalizeDraftKey(shop: string | null | undefined, key: string): string {
  if (!shop || !key.startsWith("fold:")) return key;
  const colon = key.indexOf(":", 5);
  if (colon <= 5 || colon >= key.length - 1) return key;
  const bot = key.slice(5, colon);
  const thread = key.slice(colon + 1);
  if (shop.includes("\0") || bot.includes("\0") || thread.includes("\0")) return key;
  const mapped = aliases.get(aliasKey(shop, bot, thread));
  return mapped ? `fold:${bot}:${mapped}` : key;
}

/** Rewrites `fold:<bot>:<localThread>` draft keys for `shop` to their durable ids, preferring the live aliased entry on collision. */
export function canonicalizeDraftMap(shop: string | null | undefined, map: Readonly<Record<string, string>>): Record<string, string> {
  syncGen();
  const out = new Map<string, string>();
  const fromAlias = new Set<string>();
  for (const [key, value] of Object.entries(map)) {
    if (!isSafeKey(key)) continue;
    const next = canonicalizeDraftKey(shop, key);
    if (!isSafeKey(next)) continue;
    if (next !== key) {
      out.set(next, value);
      fromAlias.add(next);
    } else if (!fromAlias.has(next)) {
      out.set(next, value);
    }
  }
  return Object.fromEntries(out);
}

/** Rewrites shortened-draft keys (`leftOut`) for `shop` to their durable ids, deduplicating collisions. */
export function canonicalizeLeftOut(shop: string | null | undefined, keys: readonly string[]): string[] {
  syncGen();
  const out = new Set<string>();
  for (const key of keys) {
    if (!isSafeKey(key)) continue;
    const next = canonicalizeDraftKey(shop, key);
    if (isSafeKey(next)) out.add(next);
  }
  return [...out];
}

/** Rewrites another workspace's kept draft boxes (`ResumeSnap.others[shop]`) to durable thread ids. */
export function canonicalizeKeptBoxes(shop: string, boxes: KeptBoxes): KeptBoxes {
  const drafts = canonicalizeDraftMap(shop, boxes.drafts);
  const leftOut = boxes.leftOut?.length ? canonicalizeLeftOut(shop, boxes.leftOut).filter((k) => Object.hasOwn(drafts, k)) : [];
  const unsent = boxes.unsent ? canonicalizeDraftMap(shop, boxes.unsent) : undefined;
  return {
    drafts,
    ...(leftOut.length ? { leftOut } : {}),
    ...(unsent && Object.keys(unsent).length ? { unsent } : {}),
  };
}

/** Rewrites own-chat character bindings for `shop` to durable thread ids, dropping unlinked prepared ids and preferring aliased entries on collision (item 383m). */
export function canonicalizeChatCharacters(
  shop: string | null | undefined,
  map: Readonly<Record<string, string | null>>,
): Record<string, string | null> {
  syncGen();
  const out = new Map<string, string | null>();
  const fromAlias = new Set<string>();
  for (const [key, value] of Object.entries(map)) {
    if (!isSafeKey(key) || !key.startsWith("fold:")) continue;
    const colon = key.indexOf(":", 5);
    if (colon <= 5 || colon >= key.length - 1) continue;
    const bot = key.slice(5, colon);
    const thread = key.slice(colon + 1);
    const durable = durableThreadId(shop, bot, thread);
    if (!durable) continue;
    const next = `fold:${bot}:${durable}`;
    if (!isSafeKey(next)) continue;
    if (next !== key) {
      out.set(next, value);
      fromAlias.add(next);
    } else if (!fromAlias.has(next)) {
      out.set(next, value);
    }
  }
  return Object.fromEntries(out);
}

/** Subscribes to newly recorded local-to-durable thread id aliases so the restart snapshot updates promptly. */
export function onDurableThreadChange(fn: () => void): () => void {
  return fns.subscribe(fn);
}

/** Clears all aliases (tests only). */
export function resetDurableThreads(): void {
  aliases.clear();
  gen = draftGen();
}
