// Visible, removable reply destination carried into the composer (UX U03, #1131).
//
// When a person finds an older message in a conversation and chooses to reply there, this store holds the chosen
// destination chip for that chat in memory, keyed by workspace and chat (`slotOf` in app/draftScope.ts, item 361).
// Nothing is sent when a destination is chosen, and no other thread's or workspace's draft is modified. Replies stay
// in the open chat and prepend the matched message excerpt as a `>` quote block on explicit send.
//
// Clearing the chip restores the previous destination (an earlier destination choice, an earlier external "Reply there"
// chip if one was superseded, or the chat's default destination) without copying any draft across threads or workspaces.
// A deliberate sign-out clears every destination across every workspace (`forgetReplyDestinations`, called from
// app/signOutClear.ts, item 377).
import { useSyncExternalStore } from "react";
import { SHOP_SEP } from "../../app/draftCut";
import { isShopId, isUnfiled, onAdopt, onShopMoved, shopOf, slotOf } from "../../app/draftScope";
import { changes } from "../../lib/changes";
import { isSafeKey, ownOf } from "../../lib/safeKey";
import type { ReplyChip } from "../../state/types";
import { cutQuote, quoteLines } from "./quote";

/** Maximum depth of previous destinations remembered per chat so clearing restores prior choices without unbounded growth. */
export const REPLY_DEST_DEPTH_MAX = 8;

/** Maximum characters kept in a reply destination's message excerpt preview. */
export const REPLY_EXCERPT_MAX = 120;

export interface ReplyDestination {
  id: string;
  /** "match" for replying to a found message in a conversation. */
  kind: "match";
  /** Human-readable name of the conversation where the reply will go. */
  destination: string;
  /** Chat key that owns this destination chip. */
  targetChat: string;
  /** Short excerpt of the found message (already rendered/masked text from the page, never raw secrets). */
  excerpt?: string;
  /** Timeline row id of the found message, when available. */
  rowId?: string;
  /** Workspace id this destination belongs to (item 361 / CodeRabbit rule 5). */
  shop: string;
  /** Previous reply destination restored when this chip is removed. */
  previous?: ReplyDestination | null;
  /** Previous external "Reply there" chip (Slack/Discord) superseded when this destination was chosen. */
  previousReply?: ReplyChip | null;
}

export interface NewReplyDestination {
  destination: string;
  targetChat: string;
  excerpt?: string;
  rowId?: string;
  /** External "Reply there" chip active right before this destination was chosen, restored if this chip is cleared. */
  previousReply?: ReplyChip | null;
}

let seq = 0;
const nextId = () => `rd${Date.now().toString(36)}_${(seq += 1)}`;

let bySlot: Record<string, ReplyDestination> = {};
const listeners = changes();

const validChatKey = (key: string): boolean => isSafeKey(key) && !key.includes(SHOP_SEP);

/** Collapse whitespace and truncate to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncateSurrogateSafe(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (!oneLine || oneLine.length <= max) return oneLine;
  let cut = Math.max(0, max - 1);
  if (cut > 0) {
    const code = oneLine.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  }
  return `${oneLine.slice(0, cut).trimEnd()}…`;
}

/** Find the first non-null `previousReply` carried anywhere in `node` or its ancestors so trimming never loses it. */
function preservedReplyIn(node: ReplyDestination | null | undefined): ReplyChip | null | undefined {
  let cur = node ?? null;
  while (cur) {
    if (cur.previousReply) return cur.previousReply;
    cur = cur.previous ?? null;
  }
  return undefined;
}

/** Trim the chain to at most `maxDepth` nodes, carrying any `previousReply` from dropped tail nodes onto the new tail. */
function trimDepth(node: ReplyDestination | null | undefined, maxDepth: number): ReplyDestination | null {
  if (!node || maxDepth <= 0) return null;
  if (maxDepth === 1) {
    const carriedReply = node.previousReply ?? preservedReplyIn(node.previous);
    if (!node.previous && carriedReply === node.previousReply) return node;
    return {
      ...node,
      previous: null,
      ...(carriedReply !== undefined ? { previousReply: carriedReply } : {}),
    };
  }
  const prev = trimDepth(node.previous, maxDepth - 1);
  return prev === (node.previous ?? null) ? node : { ...node, previous: prev };
}

function cleanExcerpt(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const trimmed = truncateSurrogateSafe(text, REPLY_EXCERPT_MAX);
  return trimmed || undefined;
}

// Adopt destinations created before the first workspace id was learned, matching carry.ts and drafts.ts (item 361).
function adoptDestinations(shop: string): void {
  if (!isShopId(shop)) return;
  let changed = false;
  for (const [slot, dest] of Object.entries(bySlot)) {
    if (!isUnfiled(slot)) continue;
    changed = true;
    const targetShop = dest.shop && isShopId(dest.shop) ? dest.shop : shop;
    const nextSlot = slotOf(slot, targetShop);
    if (!ownOf(bySlot, nextSlot)) {
      bySlot[nextSlot] = { ...dest, shop: targetShop };
    }
    delete bySlot[slot];
  }
  if (changed) listeners.emitSnapshot();
}

onAdopt(adoptDestinations);
onShopMoved(listeners.emitSnapshot);

/** Read the active reply destination for `chatKey` in `shop` (defaults to the currently shown workspace). */
export function getReplyDestination(chatKey: string, shop?: string): ReplyDestination | null {
  if (!validChatKey(chatKey)) return null;
  return ownOf(bySlot, slotOf(chatKey, shop)) ?? null;
}

/** Set a visible, removable reply destination for `chatKey` in `shop`, saving the prior destination for restoration on clear. */
export function setReplyDestination(chatKey: string, input: NewReplyDestination, shop?: string): ReplyDestination | null {
  if (!validChatKey(chatKey)) return null;
  const atShop = shopOf(shop);
  const slot = slotOf(chatKey, atShop);
  const existing = ownOf(bySlot, slot) ?? null;
  const excerpt = cleanExcerpt(input.excerpt);
  const dest: ReplyDestination = {
    id: nextId(),
    kind: "match",
    destination: input.destination.trim() || chatKey,
    targetChat: input.targetChat,
    ...(excerpt ? { excerpt } : {}),
    ...(input.rowId ? { rowId: input.rowId } : {}),
    shop: atShop,
    previous: trimDepth(existing, REPLY_DEST_DEPTH_MAX - 1),
    ...(input.previousReply !== undefined ? { previousReply: input.previousReply } : {}),
  };
  bySlot[slot] = dest;
  listeners.emitSnapshot();
  return dest;
}

/** Clear the active reply destination for `chatKey` in `shop`, restoring its previous destination if one exists. */
export function clearReplyDestination(
  chatKey: string,
  shop?: string,
): { cleared: ReplyDestination; restored: ReplyDestination | null } | null {
  if (!validChatKey(chatKey)) return null;
  const slot = slotOf(chatKey, shop);
  const current = ownOf(bySlot, slot);
  if (!current) return null;
  const restored = current.previous ?? null;
  if (restored) bySlot[slot] = restored;
  else delete bySlot[slot];
  listeners.emitSnapshot();
  return { cleared: current, restored };
}

/** Cut `node`'s chain at `targetId` (dropping `targetId` and its ancestors), returning the updated chain or undefined if not found. */
function cutAtId(node: ReplyDestination, targetId: string): ReplyDestination | null | undefined {
  if (node.id === targetId) return null;
  if (!node.previous) return undefined;
  const nextPrev = cutAtId(node.previous, targetId);
  if (nextPrev === undefined) return undefined;
  return { ...node, previous: nextPrev };
}

/** Consume the sent destination for `chatKey` in `shop` once an explicit send, Set aside, or Send at reset settles.
 *  When `id` is passed (the destination captured at send start), only that destination and its superseded chain are
 *  removed: a newer destination picked while an async send was in flight stays intact, and a destination already removed
 *  by the person leaves any restored prior destination untouched. */
export function consumeReplyDestination(chatKey: string, shop?: string, id?: string): void {
  if (!validChatKey(chatKey)) return;
  const slot = slotOf(chatKey, shop);
  const current = ownOf(bySlot, slot);
  if (!current) return;
  if (!id) {
    delete bySlot[slot];
    listeners.emitSnapshot();
    return;
  }
  const next = cutAtId(current, id);
  if (next === undefined) return;
  if (next === null) delete bySlot[slot];
  else bySlot[slot] = next;
  listeners.emitSnapshot();
}

/** Clear all reply destinations across all workspaces on deliberate sign-out (item 377, app/signOutClear.ts). */
export function forgetReplyDestinations(): void {
  if (Object.keys(bySlot).length === 0) return;
  bySlot = {};
  listeners.emitSnapshot();
}

/** Format an outgoing message with its reply destination's quoted excerpt in front, leaving plain sends untouched when absent. */
export function withReplyDestination(body: string, dest: ReplyDestination | null): string {
  if (!dest?.excerpt) return body;
  const { quote, more } = cutQuote(dest.excerpt);
  if (!quote.trim()) return body;
  const block = quoteLines({ quote, more, note: "" });
  const typed = body.trim();
  return typed ? `${block}\n\n${typed}` : block;
}

/** React hook reading `chatKey`'s active reply destination in `shop`. */
export function useReplyDestination(chatKey: string, shop?: string): ReplyDestination | null {
  return useSyncExternalStore(
    (listener) => listeners.subscribe(listener),
    () => getReplyDestination(chatKey, shop),
    () => getReplyDestination(chatKey, shop),
  );
}
