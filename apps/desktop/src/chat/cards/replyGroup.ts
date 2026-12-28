// Pure grouping rules for up to three replies prepared together by one member for different customers (item 383d).
//
// Invariants enforced here (independent of the API, defense in depth):
// - Only open team replies (`approvalKind === "reply"`, offering "once", with exact words, a customer, and a `batchId`).
// - Never money, public posts, commands, payment confirmations, coding-agent asks, outdated asks, or pass-on asks.
// - At most three replies in one card (`MAX_REPLY_GROUP = 3`); overflow replies stay standalone.
// - Two asks for the same customer are NEVER merged: if a batch carries a duplicate normalized customer, none of its
//   open replies are grouped.
// - Once a batch is shown (`kept`), its membership stays latched across settlement so partial results ("2 of 3 sent")
//   stay visible in place rather than unmounting mid-send.
import { isSessionChat, type ApprovalItem } from "../../state/store";
import { isTeamAsk, messageOf } from "./teamAsk";

/** Minimum number of replies required to form a grouped approval card. */
export const MIN_REPLY_GROUP = 2;
/** Maximum number of replies allowed in a single grouped approval card. */
export const MAX_REPLY_GROUP = 3;
/** Upper bound on remembered batch latches per timeline or Needs you view. */
export const MAX_KEPT_BATCHES = 32;

/** Maps a batch key to the ordered entry keys latched into that grouped card. */
export type KeptBatches = ReadonlyMap<string, readonly string[]>;

/** Normalized customer identifier used to guarantee two asks for one customer are never merged. */
export function customerKey(recipient: string): string {
  return recipient.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Identifies the asking member within a chat so replies from two members never share a card. */
function memberIdentity(bot: string, item: ApprovalItem): string {
  if (item.memberId?.trim()) return `id:${item.memberId.trim().toLowerCase()}`;
  if (item.member?.trim()) return `name:${item.member.trim().normalize("NFKC").toLowerCase()}`;
  const base = bot.startsWith("fold:") ? bot.split(":")[1] ?? bot : bot;
  return `chat:${base.toLowerCase()}`;
}

/** Whether `item` is eligible to join a grouped reply card. */
export function isGroupableReply(item: ApprovalItem, open: boolean): boolean {
  if (!open || item.resolved || item.expired) return false;
  if (!isTeamAsk(item) || item.approvalKind !== "reply") return false;
  if (item.outdated || item.passOn || item.passedOn) return false;
  if (!item.choices.includes("once")) return false;
  if (messageOf(item) === null) return false;
  if (!item.recipient?.trim() || !item.batchId?.trim()) return false;
  return true;
}

/** Grouping key for a reply batch: same chat, workspace, member, and batchId; null when ineligible. */
export function replyBatchKey(bot: string, item: ApprovalItem): string | null {
  if (isSessionChat(bot) || item.tool || item.plan) return null;
  if (item.approvalKind !== "reply") return null;
  const batchId = item.batchId?.trim();
  if (!batchId) return null;
  return JSON.stringify([bot, item.shop?.id ?? "", memberIdentity(bot, item), batchId]);
}

export interface ReplyCandidate {
  readonly key: string;
  readonly bot: string;
  readonly item: ApprovalItem;
  readonly open: boolean;
  readonly barred?: boolean;
  /** True while an inline ChangeEditor is open for this ask: prevents forming a new group around it without unmounting an existing group. */
  readonly editing?: boolean;
}

export type GroupSlot<E> =
  | { readonly kind: "single"; readonly entry: E }
  | { readonly kind: "group"; readonly batchKey: string; readonly entries: readonly E[] };

export interface ReplyGroupPlan<E> {
  readonly slots: readonly GroupSlot<E>[];
  readonly nextKept: KeptBatches;
}

/** Plans standalone and grouped slots over `entries`, preserving order and latched batches across settlement. */
export function planReplyGroups<E>(
  entries: readonly E[],
  extract: (entry: E) => ReplyCandidate | null,
  kept: KeptBatches = new Map(),
): ReplyGroupPlan<E> {
  const byEntryKey = new Map<string, { entry: E; cand: ReplyCandidate; index: number }>();
  const openByBatch = new Map<string, { entry: E; cand: ReplyCandidate; index: number }[]>();

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const cand = extract(entry);
    if (!cand) continue;
    const rec = { entry, cand, index: i };
    byEntryKey.set(cand.key, rec);
    if (!cand.barred && !cand.editing && isGroupableReply(cand.item, cand.open)) {
      const bKey = replyBatchKey(cand.bot, cand.item);
      if (bKey) {
        const list = openByBatch.get(bKey);
        if (list) list.push(rec);
        else openByBatch.set(bKey, [rec]);
      }
    }
  }

  // Batches whose open candidates contain a duplicate customer are refused completely so two asks for one
  // customer are never merged.
  const hasDuplicateCustomer = (list: readonly { cand: ReplyCandidate }[]): boolean => {
    const seen = new Set<string>();
    for (const r of list) {
      const cKey = customerKey(r.cand.item.recipient ?? "");
      if (!cKey || seen.has(cKey)) return true;
      seen.add(cKey);
    }
    return false;
  };

  const activeGroups = new Map<string, readonly { entry: E; cand: ReplyCandidate; index: number }[]>();
  const claimed = new Set<string>();
  const openKeptEntries: [string, readonly string[]][] = [];
  const frozenKeptEntries: [string, readonly string[]][] = [];

  // 1. Carry forward previously latched batches that still have at least one present item.
  for (const [bKey, keys] of kept) {
    const present = keys
      .map((k) => byEntryKey.get(k))
      .filter((r): r is { entry: E; cand: ReplyCandidate; index: number } => r !== undefined);
    if (present.length === 0) continue;

    const hasSettled = present.some((r) => Boolean(r.cand.item.resolved || r.cand.item.expired));
    const hasEditing = present.some((r) => Boolean(r.cand.editing));
    const allGroupable = present.every((r) => !r.cand.barred && isGroupableReply(r.cand.item, r.cand.open));
    if (hasSettled) {
      // Once any item in the batch has settled or expired, freeze membership so the summary stays intact
      // and late arrivals never join a settling or settled card.
      activeGroups.set(bKey, present);
      for (const r of present) claimed.add(r.cand.key);
      frozenKeptEntries.push([bKey, present.map((r) => r.cand.key)]);
    } else if (hasEditing && !present.some((r) => r.cand.barred)) {
      // Keep the card mounted with its current members while an inline ChangeEditor is open inside it.
      activeGroups.set(bKey, present);
      for (const r of present) claimed.add(r.cand.key);
      openKeptEntries.push([bKey, present.map((r) => r.cand.key)]);
    } else if (allGroupable) {
      // While nothing in the batch has settled, check all open candidates for this batchKey:
      // a duplicate-customer arrival breaks the open latch; a distinct 3rd reply may join up to MAX_REPLY_GROUP.
      const candidates = openByBatch.get(bKey) ?? [];
      if (hasDuplicateCustomer(candidates)) continue;
      const presentKeys = new Set(present.map((r) => r.cand.key));
      const combined = [
        ...present,
        ...candidates.filter((r) => !presentKeys.has(r.cand.key)),
      ].slice(0, MAX_REPLY_GROUP);
      if (combined.length < MIN_REPLY_GROUP) continue;
      activeGroups.set(bKey, combined);
      for (const r of combined) claimed.add(r.cand.key);
      openKeptEntries.push([bKey, combined.map((r) => r.cand.key)]);
    }
    // Otherwise nothing settled yet and at least one item stopped being groupable (e.g. choices revoked or barred):
    // drop the unstarted latch so each item renders standalone with its own honest status.
  }

  // 2. Form new groups from unclaimed open candidates (2..MAX_REPLY_GROUP replies, distinct customers).
  for (const [bKey, candidates] of openByBatch) {
    if (activeGroups.has(bKey)) continue;
    const free = candidates.filter((r) => !claimed.has(r.cand.key));
    if (free.length < MIN_REPLY_GROUP || hasDuplicateCustomer(free)) continue;
    const chosen = free.slice(0, MAX_REPLY_GROUP);
    activeGroups.set(bKey, chosen);
    for (const r of chosen) claimed.add(r.cand.key);
    openKeptEntries.push([bKey, chosen.map((r) => r.cand.key)]);
  }

  // Place each group at the earliest index among its members; every other entry remains standalone in place.
  const groupAtIndex = new Map<number, { batchKey: string; entries: readonly E[] }>();
  const skipIndices = new Set<number>();
  for (const [batchKey, members] of activeGroups) {
    const ordered = [...members].sort((a, b) => a.index - b.index);
    const firstIdx = ordered[0].index;
    groupAtIndex.set(firstIdx, { batchKey, entries: ordered.map((m) => m.entry) });
    for (let j = 1; j < ordered.length; j += 1) skipIndices.add(ordered[j].index);
  }

  const slots: GroupSlot<E>[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (skipIndices.has(i)) continue;
    const grp = groupAtIndex.get(i);
    if (grp) slots.push({ kind: "group", batchKey: grp.batchKey, entries: grp.entries });
    else slots.push({ kind: "single", entry: entries[i] });
  }

  // Evict only settled/frozen latches past MAX_KEPT_BATCHES; evicting an active open batch would re-form it on
  // the next render and cause an infinite re-render loop past 32 open batches.
  const boundedFrozen = frozenKeptEntries.slice(-MAX_KEPT_BATCHES);
  return { slots, nextKept: new Map([...boundedFrozen, ...openKeptEntries]) };
}
