// Item 217: a session's journal, kept by the app's process (src-tauri/src/session_core/journal.rs), folded into the messages its
// chat shows. The fold is the store's own reducer run on a chat of its own, so a message reads exactly as it read live (an answer
// that was only the app's blocks leaves no bubble, a rewind takes its messages back), and nothing of it reaches the live store:
// the caller puts the result above the chat as older messages, which runs no dial, watcher, title or notification.
import { initialState, reduce, type Action, type AppState } from "../state/store";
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
const SKIPPED = new Set(["approval.request", "clarify.request", "exit"]);

/** An adapter numbers its answers per process (Pi says `pi-m1` again after a restart), so one session's journal can hold two
 *  different answers under one id, one in each run. A turn end or an exit closes a turn: an id heard again after one is a new
 *  answer, not the same one updated. Each earlier answer gets a suffix and the newest keeps the id the chat holds now, so
 *  `olderThan` still finds it. Within a turn an id is one answer, a stream of updates to it. */
function earlierRunsRenamed(entries: readonly Entry[]): Map<Entry, string> {
  const instances = new Map<string, Entry[][]>();
  const heardIn = new Map<string, number>();
  let turn = 0;
  for (const e of entries) {
    const ev = e.event;
    if (ev?.event === "turn.end" || ev?.event === "exit") turn++;
    if (ev?.event !== "message" || typeof ev.id !== "string") continue;
    const list = instances.get(ev.id) ?? [];
    if (!list.length || heardIn.get(ev.id) !== turn) list.push([]);
    list[list.length - 1].push(e);
    heardIn.set(ev.id, turn);
    instances.set(ev.id, list);
  }
  const renamed = new Map<Entry, string>();
  for (const [id, list] of instances) list.slice(0, -1).forEach((group, n) => group.forEach((e) => renamed.set(e, `${id}#${n + 1}`)));
  return renamed;
}

/** The messages `entries` (one session's, oldest first) come to, each with the time it was kept. */
export function foldJournal(entries: readonly Entry[]): FoldedMsg[] {
  const renamed = earlierRunsRenamed(entries);
  let s: AppState = reduce(initialState(), {
    type: "chat.opened",
    bot: KEY,
    res: { session_id: KEY, messages: [], running: false, model: "", provider: "", reasoning: "" },
    now: entries[0]?.at ?? 0,
  });
  for (const e of entries) {
    const ev = e.event;
    if (typeof ev?.event !== "string" || SKIPPED.has(ev.event) || ev.event.startsWith("session.")) continue;
    if (ev.event === "user.message") {
      // what the person sent, journalled by the core once the chat took it (`ChatSessions::input`), with the page's own id
      if (typeof ev.id === "string" && ev.id && typeof ev.text === "string") s = reduce(s, { type: "local.user", bot: KEY, id: ev.id, text: ev.text, now: e.at });
      continue;
    }
    s = reduce(s, { type: "event", ev: { ...ev, ...(renamed.has(e) ? { id: renamed.get(e) } : {}), bot: KEY } as unknown as BridgeEvent, now: e.at } as Action);
  }
  return (s.chats[KEY]?.messages ?? []).filter((m) => m.text).map((m) => ({ id: m.id, role: m.role, text: m.text, ts: m.ts }));
}

/** The folded messages that belong above `held` (the ids a restored chat shows already, without their `r-`): every message before
 *  the first one the chat holds, so the journal fills in what the snapshot cut and never repeats or reorders what it kept. With
 *  none in common the chat holds nothing the journal knows, and all of it goes above. */
export function olderThan(folded: readonly FoldedMsg[], held: readonly string[]): FoldedMsg[] {
  const have = new Set(held);
  const first = folded.findIndex((m) => have.has(m.id));
  return first < 0 ? [...folded] : folded.slice(0, first);
}

/** The folded messages that belong below `held`: every message after the last one the chat holds. Used only where a chat could not
 *  be taken up live, so an answer the agent kept in the journal after the snapshot was saved still shows. With none in common
 *  nothing is below, since `olderThan` already put all of it above. */
export function newerThan(folded: readonly FoldedMsg[], held: readonly string[]): FoldedMsg[] {
  const have = new Set(held);
  let last = -1;
  folded.forEach((m, i) => { if (have.has(m.id)) last = i; });
  return last < 0 ? [] : folded.slice(last + 1);
}
