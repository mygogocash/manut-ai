import { changes } from "../lib/changes";
import { boundWords, cutDraft, DRAFT_CAP, endOfPoints, MAX_OTHER_DRAFTS } from "./draftCut";
import { isCodingKey, isShopId, isUnfiled, onAdopt, onShopMoved, resetDraftShop, restoreDraftShop, shopOf, slotOf, splitSlot } from "./draftScope";
// Unsent composer text per chat (a bot's name, or a SESSIONS chat's key), kept under the workspace the chat belongs to (item 361): a
// member's key is the same in every workspace, so the same key in another workspace is another draft. A coding chat (`agent:<id>`) belongs
// to no workspace and is kept by its key alone (draftScope.ts, which also says which workspace is open and what none known means).
// The functions that read or write one chat's words (the draft, its revision, the mark that it came back short, the words of files made
// by Attach as file) take the workspace last, and without one mean the workspace open now: a box that may write after a switch names the
// workspace it was opened in. The ones that look across drafts do not: `allDrafts`, `allUnsentWords` and `leftOutKeys` are the open
// workspace's and the coding chats', `otherDrafts` is every other workspace's, `loadDrafts` is told which workspace the snapshot was
// written for, and `onAdopt`'s move acts on what is filed under none. The composer reads its chat's draft when it mounts and writes
// every change here; the resume snapshot (resume.ts) saves the map, so a draft survives switching chats and workspaces, a reload, a
// quit and an update restart.
const MAX_LEN = DRAFT_CAP;
/** The most a draft holds, in characters: what a second window's box allows too, so it never types what main would cut. */
export const MAX_DRAFT = MAX_LEN;

/** Every kept draft by slot (draftScope.ts `slotOf`): the workspace and the chat. A write moves its draft to the end, so the order is the
 *  order of the last write, oldest first. */
const drafts = new Map<string, string>();
/** The chats whose draft was put back short of some of its words (item 324, `putWordsBack`), by slot: the box says so when the person comes
 *  back, for as long as the draft is the one that was put back. The restart snapshot keeps it with the drafts (resume.ts `leftOut`), so
 *  a draft that comes back short after a restart still says so. */
const leftOut = new Set<string>();
/** Which write a draft is the result of, by slot (item 361, CodeRabbit on #1096): a number that is new each time the draft's words are
 *  written, and gone with the draft. What a draft holds cannot say whether it is the one a box left. A draft typed anew can be the very same
 *  words, and a replacement can begin with the words that a send took, so a send that ends late (`settleSent`) is bound to the write that
 *  was the box's, and settles nothing once any other has come after it. Held apart from the drafts, which stay plain text for the snapshot. */
const revs = new Map<string, number>();
let revSeq = 0;
/** Per-slot surviving prefix provenance across remounts, keyed by draft revision (in-memory only, bounded to `MAX_LINEAGE`
 *  unpinned revisions per slot; in-flight pinned revisions are skipped during cap eviction, so a slot can temporarily exceed
 *  `MAX_LINEAGE` while sends are pending): lets a box reopened multiple times still strip a pending send's prefix after an
 *  append while preserving any replaced or retyped text. */
const MAX_LINEAGE = 20;
const lineage = new Map<string, Map<number, string>>();
/** Refcounts for draft revisions pinned by in-flight pending sends so `MAX_LINEAGE` cap eviction skips them until settled. */
const pinnedRevs = new Map<number, number>();
const fns = changes();

export function getDraft(key: string, shop?: string): string {
  return drafts.get(slotOf(key, shop)) ?? "";
}

/** The write `key`'s draft is the result of (`revs`), or 0 when there is no draft: a draft that is written as it already is keeps its number,
 *  and one cleared and typed again has a new one. */
export function draftRev(key: string, shop?: string): number {
  return revs.get(slotOf(key, shop)) ?? 0;
}

/** Moves unsent composer text, its draft revision, prefix lineage, left-out mark, and unsent file words from `fromKey`
 *  to `toKey` within `shop` (used when `resync()` rekeys a prepared chat to its durable or recreated id so typed words
 *  and pending-send revision provenance are never lost). When `opts.foldUnsent` is set, folds moved unsent file words
 *  into `toKey`'s live draft via `wordsBack` and clears `unsent` on `toKey` so the words show immediately and never duplicate. */
export function moveDraft(fromKey: string, toKey: string, shop?: string, opts?: { foldUnsent?: boolean }): void {
  if (fromKey === toKey) return;
  const fromSlot = slotOf(fromKey, shop);
  const toSlot = slotOf(toKey, shop);
  if (fromSlot === toSlot) return;
  let changed = false;
  if (drafts.has(fromSlot)) {
    const fromText = drafts.get(fromSlot) ?? "";
    const fromRev = revs.get(fromSlot);
    const fromLineage = lineage.get(fromSlot);
    const fromLeftOut = leftOut.delete(fromSlot);
    drafts.delete(fromSlot);
    revs.delete(fromSlot);
    lineage.delete(fromSlot);
    const existing = drafts.get(toSlot);
    if (existing) {
      const joined = `${existing}\n\n${fromText}`;
      const kept = cutDraft(joined);
      drafts.set(toSlot, kept);
      const nextRev = ++revSeq;
      revs.set(toSlot, nextRev);
      lineage.set(toSlot, new Map([[nextRev, kept]]));
      if (fromLeftOut || kept !== joined) leftOut.add(toSlot);
    } else if (fromText) {
      drafts.set(toSlot, fromText);
      if (fromRev !== undefined) {
        revs.set(toSlot, fromRev);
        lineage.set(toSlot, fromLineage ? new Map(fromLineage) : new Map([[fromRev, fromText]]));
      } else {
        const nextRev = ++revSeq;
        revs.set(toSlot, nextRev);
        lineage.set(toSlot, new Map([[nextRev, fromText]]));
      }
      if (fromLeftOut) leftOut.add(toSlot);
    }
    changed = true;
  }
  const fromUnsent = unsent.get(fromSlot);
  if (fromUnsent) {
    unsent.delete(fromSlot);
    if (opts?.foldUnsent) {
      const kept = [...fromUnsent.values()].filter((w) => w.trim());
      if (kept.length) {
        const wasLeftOut = leftOut.has(toSlot);
        const { text, cut } = wordsBack(kept, drafts.get(toSlot) ?? "");
        if (text) {
          const nextRev = ++revSeq;
          drafts.set(toSlot, text);
          revs.set(toSlot, nextRev);
          lineage.set(toSlot, new Map([[nextRev, text]]));
          if (wasLeftOut || cut) leftOut.add(toSlot);
        }
      }
      unsent.delete(toSlot);
    } else {
      const mine = unsent.get(toSlot) ?? new Map<string, string>();
      for (const [owner, words] of fromUnsent) {
        mine.set(owner, mine.has(owner) ? `${mine.get(owner)}\n\n${words}` : words);
      }
      unsent.set(toSlot, mine);
    }
    changed = true;
  }
  if (changed) fns.emitSnapshot();
}

export function setDraft(key: string, text: string, shop?: string): void {
  const slot = slotOf(key, shop);
  const t = cutDraft(text);
  if ((drafts.get(slot) ?? "") === t) return;
  // a draft that changed is no longer the one that was put back short
  leftOut.delete(slot);
  // moved to the end first: the newest write is the last, and the snapshot leaves out the oldest of another workspace's drafts (`otherDrafts`)
  drafts.delete(slot);
  if (t) {
    const rev = ++revSeq;
    drafts.set(slot, t);
    revs.set(slot, rev);
    lineage.set(slot, new Map([[rev, t]]));
  } else {
    revs.delete(slot);
    lineage.delete(slot);
  }
  fns.emitSnapshot();
}

/** What a draft holds once a send has taken `sent` from it (item 248). A send that ends later than it began (Home makes a
 *  thread first; a picture is attached first) leaves the box open, so words typed meanwhile are the next message's: they
 *  stay, and what the send took does not come back with them. Words typed after the sent ones lose the gap between the two
 *  (the Enter or the space the person put there). Anything else the person did to the sent words, such as editing them,
 *  leaves the box as they made it: nothing they typed is ever dropped. */
export function leftOfDraft(sent: string, now: string): string {
  if (now === sent) return "";
  return now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now;
}

/** What a box that opened again holds once a send that began in an earlier box has taken `sent` (boxWords.ts `handSpent`, item 324). The box
 *  read the draft while the words were still in it, so what it holds begins with them unless the person changed them, and what was typed
 *  after them is the next message: it stays, and its next Enter does not send the words that went a second time. The words are taken only
 *  as whole words at the start, so that they are followed by a space or a line break, or end the box, or end in a gap themselves. A message
 *  written over them that merely begins with the same letters is the person's, and none of it is cut (`High priority` over `Hi`; item 361,
 *  CodeRabbit on #1096). Composer carries surviving per-revision prefixes across remounts (`draftLineage`/`syncDraftLineage`) and tracks
 *  `beforeinput`/`input` edits touching them (replacements, transposes, and collapsed backward deletes), so appending across reopens still
 *  strips the sent prefix while any replaced or retyped text (even identical text) advances the revision and stays whole. */
export function leftOfReopened(sent: string, now: string): string {
  if (!sent.trim()) return now;
  if (now === sent) return "";
  if (!now.startsWith(sent)) return now;
  const after = now.slice(sent.length);
  return /\s$/.test(sent) || /^\s/.test(after) ? after.replace(/^\s+/, "") : now;
}

/** Derives the cut prefix and surviving submitted tail when first-workspace adoption prepends `own` ahead of `sent`.
 *  Returns null if `sent` is blank or no non-whitespace portion of `sent` survived `cutDraft`. */
export function adoptedFit(own: string, sent: string): { prefix: string; sentInBox: string; fit: string } | null {
  if (!sent.trim()) return null;
  const fullPrefix = `${own}\n\n`;
  const fit = cutDraft(`${fullPrefix}${sent}`);
  // When `own` is pure whitespace up to DRAFT_CAP, `cutDraft` caps the leading whitespace of `own\n\n` at DRAFT_CAP
  // while still keeping `sent` right after it. Otherwise `sent` only fits if the full `own\n\n` separator survived.
  const prefix = own.trim() === "" ? fullPrefix.slice(0, Math.min(fullPrefix.length, DRAFT_CAP)) : fullPrefix;
  if (!fit.startsWith(prefix)) return null;
  const sentInBox = fit.slice(prefix.length);
  if (!sentInBox.trim()) return null;
  return { prefix, sentInBox, fit };
}

/** What a draft or box holds once a send (or Set aside) started before first-workspace adoption settles after adoption prepended `own`.
 *  Uses `adoptedFit` to remove only the unchanged portion of `sent` that fit after `own`, preserving `own` and any words typed after `sent`. */
export function leftOfAdopted(own: string, sent: string, now: string, reopened = false): string {
  const match = adoptedFit(own, sent);
  if (!match || !now.startsWith(match.prefix)) return now;
  const tail = now.slice(match.prefix.length);
  const left = reopened ? leftOfReopened(match.sentInBox, tail) : leftOfDraft(match.sentInBox, tail);
  return left ? `${match.prefix}${left}` : own;
}

/** Pins `rev` against `MAX_LINEAGE` cap eviction while an in-flight send depends on it. Returns an idempotent release function.
 *  Pinning protects only against cap eviction; a clear or replacement still removes `rev` from `live` and `lineage`. */
export function pinDraftRev(rev: number): () => void {
  if (rev <= 0) return () => undefined;
  pinnedRevs.set(rev, (pinnedRevs.get(rev) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (pinnedRevs.get(rev) ?? 0) - 1;
    if (n > 0) pinnedRevs.set(rev, n);
    else pinnedRevs.delete(rev);
  };
}

/** Surviving revision-to-prefix map for `key` (defensive clone), falling back to the current revision and draft text. */
export function draftLineage(key: string, shop?: string): Map<number, string> {
  const slot = slotOf(key, shop);
  const kept = lineage.get(slot);
  if (kept) return new Map(kept);
  const text = drafts.get(slot);
  const rev = revs.get(slot);
  return text && rev !== undefined ? new Map([[rev, text]]) : new Map();
}

/** Syncs `key`'s surviving revision prefixes with what an open box holds (`live`). When `touched` is true and the current revision's
 *  prefix no longer matches the stored text (for example an identical full or partial replacement over the prefix), advances the draft
 *  revision so older pending sends cannot settle it in `settleSent` or across another reopen. Bounded to `MAX_LINEAGE` unpinned
 *  revisions per slot (pinned in-flight revisions are skipped during cap eviction, so a slot can temporarily exceed `MAX_LINEAGE`
 *  while sends are pending). */
export function syncDraftLineage(key: string, live: ReadonlyMap<number, string>, shop?: string, touched = false): void {
  const slot = slotOf(key, shop);
  const curText = drafts.get(slot);
  let curRev = revs.get(slot);
  if (!curText || curRev === undefined) {
    lineage.delete(slot);
    return;
  }
  const next = new Map<number, string>();
  for (const [r, p] of live) {
    if (p && curText.startsWith(p)) next.set(r, p);
  }
  if (touched && live.get(curRev) !== curText) {
    curRev = ++revSeq;
    revs.set(slot, curRev);
  }
  if (!next.has(curRev)) next.set(curRev, curText);
  while (next.size > MAX_LINEAGE) {
    const drop = [...next.keys()].find((r) => r !== curRev && !pinnedRevs.has(r));
    if (drop === undefined) break;
    next.delete(drop);
  }
  lineage.set(slot, next);
}

/** A send that ends after its box has gone took `sent` from a draft that is all that holds the words now (item 361): no box of the chat is
 *  open in `shop` to be told (boxWords.ts `handSpent`), and the words must not come back when the person returns. `rev` is the draft's
 *  revision as the box left it (`draftRev`), and the draft is settled only while it still is that write. A draft written since is not this
 *  send's to change, whether another box wrote it or the person typed it anew, and the same words written again, or a message that merely
 *  begins with them, are another draft (the words of a draft cannot say, and the settling a prefix gave cut the front off a replacement).
 *  A second delivery finds the draft already settled, which is a new write, and does nothing. The draft is kept to DRAFT_CAP, so `sent` is
 *  cut as the draft was: a send of more than a draft holds takes the whole of it. When `adoptedOwn` is given, adoption prepended that
 *  workspace's draft ahead of `sent`, so `leftOfAdopted` removes only the adopted tail while keeping `adoptedOwn`. */
export function settleSent(key: string, sent: string, rev: number, shop?: string, adoptedOwn?: string): void {
  if (draftRev(key, shop) !== rev) return;
  const cur = getDraft(key, shop);
  const left = adoptedOwn ? leftOfAdopted(adoptedOwn, sent, cur) : leftOfDraft(cutDraft(sent), cur);
  setDraft(key, left, shop);
}

/** What a chat is left with when the words of the files made by Attach as file are put back (item 324): those words first, then what
 *  the person typed after them. A draft holds MAX_LEN code points, as the box counts them, and each such file is past that alone, so the
 *  person's own words take their room first and whole, and the files' words, in the order they were made, fill what is left and are cut
 *  at its end. `cut` says that some words did not fit, so the box can tell the person when they come back. */
export function wordsBack(kept: readonly string[], typed: string): { text: string; cut: boolean } {
  const own = typed.trim() ? typed : "";
  const joined = kept.join("\n\n");
  // the person's words are counted whole, spaces and all, which is never less than the draft counts of them; the blank line between
  // them and the files' words costs two
  let ownPoints = 0;
  for (const _ of own) ownPoints += 1;
  const room = own ? Math.max(0, MAX_LEN - ownPoints - 2) : MAX_LEN;
  const head = joined.slice(0, endOfPoints(joined, 0, room));
  const whole = [head, own].filter((words) => words.trim()).join("\n\n");
  // only when the person's own words are past a draft alone does the store's cut touch them, and then it says so
  const text = cutDraft(whole);
  return { text, cut: joined.slice(head.length).trim() !== "" || text !== whole };
}

/** Puts those words back as `key`'s draft, in one write, and notes (`draftLeftOut`) that some did not fit. */
export function putWordsBack(key: string, kept: readonly string[], typed: string, shop?: string): void {
  const { text, cut } = wordsBack(kept, typed);
  setDraft(key, text, shop);
  const slot = slotOf(key, shop);
  const was = leftOut.has(slot);
  if (cut && text) leftOut.add(slot);
  else leftOut.delete(slot);
  // the mark is in the snapshot too, and may change while the words stay as they were
  if (was !== leftOut.has(slot)) fns.emitSnapshot();
}

/** Marks `key`'s draft again as the one put back short, once it is that draft again: a walk through earlier prompts wrote another text
 *  over it for a while, which took the mark away (Composer `walkShort`). Nothing for an empty draft. */
export function markLeftOut(key: string, shop?: string): void {
  const slot = slotOf(key, shop);
  if (!drafts.has(slot) || leftOut.has(slot)) return;
  leftOut.add(slot);
  fns.emitSnapshot();
}

/** Sets or clears the shortened-draft mark on `key` without rewriting its draft text (for example when a mounted box reconciles an
 *  unflushed edit during workspace adoption whose capped result matches the adopted text while no longer being truncated). No-op for an
 *  empty draft or when the mark is already in the requested state. */
export function setDraftLeftOut(key: string, on: boolean, shop?: string): void {
  const slot = slotOf(key, shop);
  const want = on && drafts.has(slot);
  if (leftOut.has(slot) === want) return;
  if (want) leftOut.add(slot);
  else leftOut.delete(slot);
  fns.emitSnapshot();
}

/** Whether `key`'s draft was put back short of some of its words and is still as it was put back. */
export function draftLeftOut(key: string, shop?: string): boolean {
  return leftOut.has(slotOf(key, shop));
}

/** What `slots` (a map's keys) hold for the workspace `at` and for the coding chats, which belong to none, as [chat key, value]. */
function filedFor<V>(slots: Iterable<[string, V]>, at: string): [string, V][] {
  const out: [string, V][] = [];
  for (const [slot, v] of slots) {
    const s = splitSlot(slot);
    if (s.shop === at || s.shop === "") out.push([s.key, v]);
  }
  return out;
}

/** The open workspace's drafts and the coding chats', by chat key, as the restart snapshot keeps them (the other workspaces' are `otherDrafts`). */
export function allDrafts(): Record<string, string> {
  return Object.fromEntries(filedFor(drafts, shopOf()));
}

/** The words of the files made by Attach as file that are in a chat's box unsent (item 324), by chat key, kept beside its draft and not
 *  in it (the box shows its draft, and a file's words in it would be shown twice). The restart snapshot keeps them, and a restart puts
 *  them in front of the draft as leaving the chat does (`loadDrafts`), so a quit or a reload with such a file unsent does not lose them.
 *  Each is kept to what a draft holds, and a sign past it when words after that were left out (draftCut.ts `boundWords`).
 *
 *  Each box keeps its own entry under its chat (`owner`). A box that was left while its send was still checking its files keeps the words
 *  of those files until the send is given them, and a box for the same chat may open meanwhile and make files of its own: neither may
 *  write over or take away the other's words. */
const unsent = new Map<string, Map<string, string>>();

/** What box `owner` of chat `key` holds now in files made by Attach as file, unsent, in the order they were made; none when none. */
export function setUnsentWords(key: string, words: readonly string[], owner = "", shop?: string): void {
  const slot = slotOf(key, shop);
  const kept = boundWords(words.filter((w) => w.trim()).join("\n\n"));
  const mine = unsent.get(slot) ?? new Map<string, string>();
  if ((mine.get(owner) ?? "") === kept) return;
  if (kept) mine.set(owner, kept);
  else mine.delete(owner);
  if (mine.size) unsent.set(slot, mine);
  else unsent.delete(slot);
  fns.emitSnapshot();
}

/** Every box's words kept under `slot`, the earlier box's first, as one text. */
const unsentOf = (slot: string): string => boundWords([...(unsent.get(slot)?.values() ?? [])].join("\n\n"));

/** Every box's words kept for chat `key`, the earlier box's first, as one text: what a restart puts in front of the chat's draft. */
export function unsentWordsOf(key: string, shop?: string): string {
  return unsentOf(slotOf(key, shop));
}

/** Takes every box's words kept for chat `key` away, once they have gone somewhere else (Home's, which keeps them in Drafts). */
export function dropUnsentWords(key: string, shop?: string): void {
  if (unsent.delete(slotOf(key, shop))) fns.emitSnapshot();
}

/** The open workspace's unsent words and the coding chats', by chat key, for the restart snapshot (the other workspaces' are `otherDrafts`). */
export function allUnsentWords(): Record<string, string> {
  return Object.fromEntries(filedFor([...unsent.keys()].map((slot): [string, string] => [slot, unsentOf(slot)]), shopOf()));
}

/** The open workspace's chats, and the coding chats, whose draft is still the one put back short (`draftLeftOut`), for the restart snapshot. */
export function leftOutKeys(): string[] {
  const at = shopOf();
  const keys: string[] = [];
  for (const slot of leftOut) {
    const s = splitSlot(slot);
    if (drafts.has(slot) && (s.shop === at || s.shop === "")) keys.push(s.key);
  }
  return keys;
}

/** What one workspace keeps in its boxes, as the restart snapshot holds it (resume.ts `ResumeSnap.others`): its drafts by chat key, which
 *  of those came back short, and the unsent words of its files. */
export interface KeptBoxes {
  drafts: Record<string, string>;
  leftOut?: string[];
  unsent?: Record<string, string>;
}

/** The words of every workspace but the open one, by workspace, for the restart snapshot: a draft typed in a workspace that is not open
 *  when the app quits is still there when it opens (flows/account.md: a draft stays with its workspace, and a session that ended while the
 *  person was away keeps them all; a sign-out the person chose clears them, `forgetDrafts` below, item 377).
 *  At most `MAX_OTHER_DRAFTS` drafts, the ones written last first, and as many files' words, the ones started last first. Coding chats and
 *  what is filed under none are in `allDrafts`. */
export function otherDrafts(): Record<string, KeptBoxes> {
  const at = shopOf();
  // Maps, not objects: a workspace's id and a chat key come from outside, and `__proto__` as a plain object's key sets its prototype
  const boxes = new Map<string, { drafts: Map<string, string>; leftOut: string[]; unsent: Map<string, string> }>();
  const boxOf = (shop: string) => {
    const box = boxes.get(shop) ?? { drafts: new Map<string, string>(), leftOut: [], unsent: new Map<string, string>() };
    boxes.set(shop, box);
    return box;
  };
  let written = 0;
  for (const [slot, text] of [...drafts].reverse()) {
    const s = splitSlot(slot);
    if (s.shop === "" || s.shop === at) continue;
    if (written >= MAX_OTHER_DRAFTS) break;
    written += 1;
    const box = boxOf(s.shop);
    box.drafts.set(s.key, text);
    if (leftOut.has(slot)) box.leftOut.push(s.key);
  }
  let words = 0;
  for (const slot of [...unsent.keys()].reverse()) {
    const s = splitSlot(slot);
    if (s.shop === "" || s.shop === at) continue;
    if (words >= MAX_OTHER_DRAFTS) break;
    words += 1;
    boxOf(s.shop).unsent.set(s.key, unsentOf(slot));
  }
  return Object.fromEntries(
    [...boxes].map(([shop, b]) => [shop, { drafts: Object.fromEntries(b.drafts), ...(b.leftOut.length ? { leftOut: b.leftOut } : {}), ...(b.unsent.size ? { unsent: Object.fromEntries(b.unsent) } : {}) }]),
  );
}

/** Puts saved drafts under `shop` (none named: the open workspace, and the coding chats, which belong to none), leaving alone those whose
 *  slot is in `typedNow` (typed in this page load). `newestFirst` says the snapshot lists them the newest first, as `otherDrafts` writes
 *  them, while `drafts` holds the oldest first (its order is the order of the last write): they go in from the end, so what is written
 *  again lists each workspace's drafts in the same order. The snapshot says which workspace has the newest draft and no more, so how
 *  drafts of two workspaces were written between each other is not kept, and at the limit the one left out can be the oldest of the
 *  workspace written to least recently, not the oldest of all (docs/decisions/361-drafts-by-workspace.md, 14 Dec 2026). */
function putBack(
  shop: string | undefined,
  saved: Record<string, string>,
  short: readonly string[],
  words: Record<string, string>,
  typedNow: ReadonlySet<string>,
  newestFirst = false,
): void {
  const inOrder = (entries: [string, string][]) => (newestFirst ? entries.reverse() : entries);
  for (const [k, v] of inOrder(Object.entries(saved))) {
    const slot = slotOf(k, shop);
    if (typedNow.has(slot) || !v) continue;
    const kept = cutDraft(v);
    const rev = ++revSeq;
    drafts.set(slot, kept);
    revs.set(slot, rev);
    lineage.set(slot, new Map([[rev, kept]]));
    if (short.includes(k)) leftOut.add(slot);
  }
  for (const [k, w] of inOrder(Object.entries(words))) {
    const slot = slotOf(k, shop);
    if (typedNow.has(slot) || !w.trim()) continue;
    const { text, cut } = wordsBack([w], drafts.get(slot) ?? "");
    if (text) {
      const rev = ++revSeq;
      drafts.set(slot, text);
      revs.set(slot, rev);
      lineage.set(slot, new Map([[rev, text]]));
    }
    if (cut && text) leftOut.add(slot);
  }
}

/** Put saved drafts back (a draft already typed in this page load wins), with the mark on those that were put back short (`short`).
 *  The words of files made by Attach as file that were unsent when the app went (`words`, `setUnsentWords`) go in front of their chat's
 *  draft as leaving the chat puts them (`putWordsBack`): the file is gone with the page, and its words come back this way.
 *
 *  `saved`, `short` and `words` are the open workspace's, and the coding chats' (`allDrafts`), in the snapshot written when `at.shop` was
 *  open: that workspace is taken as the open one until the list says which it is. A snapshot written before drafts knew their workspace
 *  names none, and those words are filed under none until the first workspace shown takes them (draftScope.ts). `at.others` are the other
 *  workspaces' (`otherDrafts`), each put back under its own. */
export function loadDrafts(
  saved: Record<string, string>,
  short: readonly string[] = [],
  words: Record<string, string> = {},
  at: { shop?: string; others?: Readonly<Record<string, KeptBoxes>> } = {},
): void {
  // the snapshot's own workspace, filed under whichever is open by now: what was typed there is that workspace's
  const owner = at.shop && isShopId(at.shop) ? at.shop : undefined;
  if (owner) restoreDraftShop(owner);
  const typedNow = new Set(drafts.keys());
  putBack(owner, saved, short, words, typedNow);
  // The workspace with the newest draft comes first in the snapshot (`otherDrafts`), so the last one is put back first, and each one's
  // drafts from their end (`putBack`): what is written again is in the order it was read, within each workspace and between them by
  // their newest draft (`putBack` says what that leaves out at the limit).
  for (const [shop, kept] of Object.entries(at.others ?? {}).reverse()) {
    // an id that cannot name a workspace would file these under none, where the first workspace shown would take them as its own
    if (!isShopId(shop)) continue;
    putBack(shop, kept.drafts, kept.leftOut ?? [], kept.unsent ?? {}, typedNow, true);
  }
}

export function onDraftChange(fn: () => void): () => void {
  return fns.subscribe(fn);
}

/** What a workspace and the unfiled store each held for a chat right before the first workspace adopted unfiled drafts.
 *  A box that stayed mounted through adoption reads this to merge the workspace's own words and truncation notice without
 *  remounting or overwriting newer edits it has not flushed yet. */
export interface AdoptedDraft {
  readonly own: string;
  readonly ownLeftOut: boolean;
  readonly unfiled: string;
  readonly unfiledLeftOut: boolean;
}

const adopted = new Map<string, AdoptedDraft>();
const adoptFns = new Set<() => void>();

/** What `key` held in the first workspace and under none right before adoption, if either side had a draft. */
export function adoptedDraft(key: string): AdoptedDraft | undefined {
  return adopted.get(key);
}

/** Tells `fn` once the first workspace has adopted unfiled drafts; returns how to stop listening. */
export function onDraftAdopt(fn: () => void): () => void {
  adoptFns.add(fn);
  return () => void adoptFns.delete(fn);
}

// Every reader of a draft is told when another workspace is shown: the same key reads another draft now.
onShopMoved(() => fns.emitSnapshot());

// The first workspace shown takes what was filed under none (draftScope.ts): the words typed before the list said which workspace this is,
// and those kept before drafts knew their workspace. A draft typed under the workspace already (one kept for it, and one typed under none
// since) keeps the workspace's own first and marks the draft if the joined words did not fit. Before mutating `drafts`, the pre-adoption
// workspace and unfiled entries are snapshotted into `adopted` and listeners (`onDraftAdopt`) are notified once both loops finish, so a
// box that stayed mounted through adoption can reconcile its text and truncation notice in place.
onAdopt((shop) => {
  const preOwn = new Map<string, { text: string; leftOut: boolean }>();
  const preUnfiled = new Map<string, { text: string; leftOut: boolean }>();
  for (const [slot, text] of drafts) {
    if (isUnfiled(slot)) {
      preUnfiled.set(slot, { text, leftOut: leftOut.has(slot) });
    } else {
      const s = splitSlot(slot);
      if (s.shop === shop && !isCodingKey(s.key)) preOwn.set(s.key, { text, leftOut: leftOut.has(slot) });
    }
  }
  for (const [slot, text] of [...drafts]) {
    if (!isUnfiled(slot)) continue;
    drafts.delete(slot);
    const to = slotOf(slot, shop);
    const own = drafts.get(to);
    const joined = own ? `${own}\n\n${text}` : text;
    const kept = cutDraft(joined);
    drafts.set(to, kept);
    // a draft that only moved is the write it was, which a box that named none when it began still means (`settleSent`); one that joined
    // the words the workspace already had is a new one
    const rev = revs.get(slot);
    const oldLineage = lineage.get(slot);
    revs.delete(slot);
    lineage.delete(slot);
    if (own || rev === undefined) {
      const nextRev = ++revSeq;
      revs.set(to, nextRev);
      lineage.set(to, new Map([[nextRev, kept]]));
    } else {
      revs.set(to, rev);
      lineage.set(to, oldLineage ? new Map(oldLineage) : new Map([[rev, kept]]));
    }
    if (leftOut.delete(slot) || kept !== joined) markLeftOut(slot, shop);
  }
  for (const [slot, owners] of [...unsent]) {
    if (!isUnfiled(slot)) continue;
    unsent.delete(slot);
    const to = slotOf(slot, shop);
    const mine = unsent.get(to) ?? new Map<string, string>();
    for (const [owner, words] of owners) mine.set(owner, mine.has(owner) ? `${mine.get(owner)}\n\n${words}` : words);
    unsent.set(to, mine);
  }
  adopted.clear();
  for (const key of new Set([...preOwn.keys(), ...preUnfiled.keys()])) {
    const own = preOwn.get(key);
    const unfiled = preUnfiled.get(key);
    adopted.set(key, {
      own: own?.text ?? "",
      ownLeftOut: own?.leftOut ?? false,
      unfiled: unfiled?.text ?? "",
      unfiledLeftOut: unfiled?.leftOut ?? false,
    });
  }
  for (const fn of [...adoptFns]) fn();
});

/** A deliberate sign-out (item 377, app/signOutClear.ts): every draft kept on this computer goes, in every workspace, under none and in the
 *  coding chats, with the marks that one came back short, the revisions, the prefix lineage (`lineage`), the pinned revisions (`pinnedRevs`),
 *  the pre-adoption snapshot (`adopted`) and the words of files made by Attach as file. Drafts are kept by workspace and chat, not by
 *  account, so they cannot be told apart by whose they are. The open workspace stays as it is, and so does `revSeq`, so a revision a box
 *  took before this never matches a draft written after it (`settleSent`). Every reader is told. */
export function forgetDrafts(): void {
  drafts.clear();
  revs.clear();
  lineage.clear();
  pinnedRevs.clear();
  leftOut.clear();
  unsent.clear();
  adopted.clear();
  fns.emitSnapshot();
}

/** Tests only. */
export function clearDrafts(): void {
  drafts.clear();
  revs.clear();
  lineage.clear();
  pinnedRevs.clear();
  leftOut.clear();
  unsent.clear();
  adopted.clear();
  resetDraftShop();
}
