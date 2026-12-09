// Item 217: a session's journal, kept by the app's process (src-tauri/src/session_core/journal.rs), folded into the messages its
// chat shows. The fold is the store's own reducer run on a chat of its own, so a message reads exactly as it read live (an answer
// that was only the app's blocks leaves no bubble, a rewind takes its messages back), and nothing of it reaches the live store:
// the caller puts the result above the chat as older messages, which runs no dial, watcher, title or notification.
// The reducer and the blank first state, not `state/store`, which builds main's store: the second window folds its lane's journal
// with this module too (item 221b), and `windows/secondary.test.ts` keeps everything it reaches free of an owner.
import { blankState } from "../state/blank";
import { reduce, type Action } from "../state/reducer";
import type { AppState, Chat, ChatItem } from "../state/types";
import type { BridgeEvent } from "../lib/protocol";
import type { Entry } from "./journalProtocol.gen";

export interface FoldedMsg {
  id: string;
  role: "user" | "assistant";
  text: string;
  ts: number;
}

const KEY = "agent:journal";

/** The kinds the fold leaves out. An ask of a run that is over can never be answered, and the fold keeps no card in any case; an
 *  exit or the session's own notes say nothing a message shows. */
const SKIPPED = new Set(["exit"]);
/** An ask's kinds: left out, but for the asks of this run of the app that a lane's own window folds (`asksFrom`, item 221c). */
const ASKS = new Set(["approval.request", "clarify.request"]);

/** The positions of the `user.message` entries a later `message.dropped` of the same id threw away: the core journals a send once the
 *  chat queued it, before the agent accepts it, and the agent may refuse it afterwards. Each drop takes the nearest message before it
 *  with its id that no drop took yet, since ids start over with every run of the app and a later message may reuse one. */
function refusedSends(entries: readonly Entry[]): Set<number> {
  const refused = new Set<number>();
  const sent = new Map<string, number[]>();
  for (const [at, e] of entries.entries()) {
    const ev = e.event;
    if (typeof ev?.id !== "string") continue;
    if (ev.event === "user.message") sent.set(ev.id, [...(sent.get(ev.id) ?? []), at]);
    else if (ev.event === "message.dropped") {
      const taken = sent.get(ev.id)?.pop();
      if (taken !== undefined) refused.add(taken);
    }
  }
  return refused;
}

/** An adapter numbers its answers per process (Pi says `pi-m1` again after a restart), so one session's journal can hold two
 *  different answers under one id, one in each run. A turn end or an exit closes a turn: an id heard again after one is a new
 *  answer, not the same one updated. Each earlier answer gets a suffix and the newest keeps the id the chat holds now, so
 *  `olderThan` still finds it. Within a turn an id is one answer, a stream of updates to it. */
function earlierRunsRenamed(entries: readonly Entry[]): Map<Entry, string> {
  const instances = new Map<string, Entry[][]>();
  const heardIn = new Map<string, number>();
  // the journal sequence of the entry that closed each turn
  const closedBy: number[] = [];
  const turnOf = new Map<Entry, number>();
  let turn = 0;
  for (const e of entries) {
    const ev = e.event;
    if (ev?.event === "turn.end" || ev?.event === "exit") closedBy[turn++] = e.seq;
    if (ev?.event !== "message" || typeof ev.id !== "string") continue;
    const list = instances.get(ev.id) ?? [];
    if (!list.length || heardIn.get(ev.id) !== turn) list.push([]);
    list[list.length - 1].push(e);
    turnOf.set(e, turn);
    heardIn.set(ev.id, turn);
    instances.set(ev.id, list);
  }
  const renamed = new Map<Entry, string>();
  // The suffix is the journal sequence of the entry that closed the answer's turn. Compaction and paging remove the oldest entries by
  // sequence, so a cut can fall inside one answer and take its first chunk; the later chunks and the turn's end stay, so this number
  // does not move, where the sequence of the first retained chunk (or the place among the retained runs) would, and the id a saved
  // snapshot kept would no longer be found (CodeRabbit, PR 428). Two answers of one id never share a turn, so the ids stay distinct.
  for (const [id, list] of instances) list.slice(0, -1).forEach((group) => group.forEach((e) => renamed.set(e, `${id}#${closedBy[turnOf.get(group[0]!)!]}`)));
  return renamed;
}

/** The messages `entries` (one session's, oldest first) come to, each with the time it was kept. */
export function foldJournal(entries: readonly Entry[]): FoldedMsg[] {
  return (foldChat(entries)?.messages ?? []).filter((m) => m.text).map((m) => ({ id: m.id, role: m.role, text: m.text, ts: m.ts }));
}

/** The rows of the chat `entries` (one session's, oldest first) come to, as the store's own chat holds them: what the second window
 *  draws of its lane from the core (item 221b). An ask is among them only from position `asksFrom` on (item 221c): the window passes
 *  where this run of the app's entries begin, since an ask of an earlier run can never be answered, and the core numbers its asks
 *  afresh in each run, so an old ask under a reused request id and generation would be read as the new one. None by default. */
export function foldJournalItems(entries: readonly Entry[], asksFrom: number = Infinity): ChatItem[] {
  return foldChat(entries, asksFrom)?.items ?? [];
}

function foldChat(entries: readonly Entry[], asksFrom: number = Infinity): Chat | undefined {
  const renamed = earlierRunsRenamed(entries);
  let s: AppState = reduce(blankState(), {
    type: "chat.opened",
    bot: KEY,
    res: { session_id: KEY, messages: [], running: false, model: "", provider: "", reasoning: "" },
    now: entries[0]?.at ?? 0,
  });
  const refused = refusedSends(entries);
  for (const [at, e] of entries.entries()) {
    const ev = e.event;
    if (typeof ev?.event !== "string" || SKIPPED.has(ev.event) || ev.event.startsWith("session.") || (ASKS.has(ev.event) && at < asksFrom)) continue;
    if (ev.event === "user.message") {
      // a send the agent refused afterwards was never part of the conversation it kept
      if (refused.has(at)) continue;
      // what the person sent, journalled by the core once the chat took it (`ChatSessions::input`), with the page's own id
      if (typeof ev.id === "string" && ev.id && typeof ev.text === "string") s = reduce(s, { type: "local.user", bot: KEY, id: ev.id, text: ev.text, now: e.at });
      continue;
    }
    s = reduce(s, { type: "event", ev: { ...ev, ...(renamed.has(e) ? { id: renamed.get(e) } : {}), bot: KEY } as unknown as BridgeEvent, now: e.at } as Action);
  }
  return s.chats[KEY];
}

/** The ids a restored chat shows that its journal can hold, without their `r-`: every restore's prefix goes, however many restarts
 *  the message has been through, and a file-backed bubble (`local-f`, built from the snapshot's files, never sent through the
 *  chat's input) goes too. Left in, one of them first in the chat would be the anchor `olderThan` looks for, would never be found,
 *  and the older history would be lost (CodeRabbit on #419). */
export function journalHeldIds(ids: readonly string[]): string[] {
  return ids.map((id) => id.replace(/^(?:r-)+/, "").replace(/~[\d.]+$/, "")).filter((id) => !id.startsWith("local-f"));
}

/** The folded messages that belong above `held` (the ids a restored chat shows already, without their `r-`): every message before
 *  the place where the chat's own run of messages begins in the journal, so the journal fills in what the snapshot cut and never
 *  repeats or reorders what it kept. The place is found by the whole run of held ids and not by one of them, since the page's own
 *  ids (`local-s1`, ...) start over each time the app starts and one id can stand in the journal once for each run; the newest
 *  place that agrees wins. A chat that holds nothing gets the whole journal. A chat whose messages are not found in it gets
 *  nothing: a page of the journal that does not reach them is newer than they are, and would be drawn above them. */
export function olderThan(folded: readonly FoldedMsg[], held: readonly string[]): FoldedMsg[] {
  if (!held.length) return [...folded];
  for (let i = folded.length - 1; i >= 0; i--) {
    if (folded[i]!.id !== held[0]) continue;
    // the journal may end before the snapshot does, or go on past it; they must agree as far as both reach
    const reach = Math.min(held.length, folded.length - i);
    if (held.slice(0, reach).every((id, k) => folded[i + k]!.id === id)) return folded.slice(0, i);
  }
  return [];
}

/** The folded messages that belong below `held`: every message after the last one the chat holds. Used only where a chat could not
 *  be taken up live, so an answer the agent kept in the journal after the snapshot was saved still shows. A chat that holds nothing
 *  has nothing below, since `olderThan` already put all of it above. A chat that holds messages the journal no longer has (compaction
 *  removed every one of them) shares no anchor, and `olderThan` drew nothing; the journal then holds only what came after the
 *  snapshot, so all of it goes below the chat. That reading holds only for a journal newer than the snapshot: when journal appends
 *  failed while snapshot saves went on (`journal.rs`, `write`), the readable journal holds only messages older than the snapshot,
 *  and its ids are disjoint from the chat's all the same. `heldUntil`, the time of the chat's newest message, is the boundary that
 *  tells the two apart: with no anchor, only what was kept after it goes below, so an older journal is never drawn under newer
 *  messages (CodeRabbit, PR 428). Left out, nothing is known of the order and the whole journal goes, as before. */
export function newerThan(folded: readonly FoldedMsg[], held: readonly string[], heldUntil?: number): FoldedMsg[] {
  if (!held.length) return [];
  const have = new Set(held);
  let last = -1;
  folded.forEach((m, i) => { if (have.has(m.id)) last = i; });
  if (last >= 0) return folded.slice(last + 1);
  return heldUntil === undefined ? [...folded] : folded.filter((m) => m.ts > heldUntil);
}
