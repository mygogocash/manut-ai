// One prompt history across chats (item 248). Up and down in a chat box walk what the person sent before, newest first,
// whichever chat they sent it in (promptHistory.ts holds the walk itself; this is the list it walks).
//
// What is kept and where. Only the words the person sent, and only on this computer: the list lives in this webview's
// own storage under `manut.box.history`, and nothing in this file reads the network, the shell or another machine.
// Nothing else imports it but the chat box (to walk it) and the store's tap (to learn from it); a test pins both facts.
//
// What it never holds. A secret: every prompt goes through the app's masker (`maskSecrets`) before it is kept, and
// again when the list is read back from storage, so a list written by another version or by hand cannot bring a raw
// token back into a box, where one send would carry it to a chat of another agent or another shop. A prompt that is
// nothing but a hidden secret is not kept at all, and one longer than `PROMPT_MAX` is not kept either (half a prompt
// recalled would send words the person never wrote). The list never passes `HISTORY_MAX` entries: the oldest go first.
//
// When it learns. From the store's rows, never from the box: a prompt counts once it was sent (promptHistory.ts
// `wasSent`), so a message held while an answer runs is not history until it goes out, exactly as in its own chat.
// A message a restored chat shows again (`replay`) is not learned: the person did not send it in this run. Nor is a row a
// card posted (`posted`: another chat's content, an agent's message sent on, the brief a lane starts with): its words are
// not the person's own, and the scope and approval the card checked would not follow them into another chat's box.
import { folderKey } from "../../state/chatRoutes";
import type { Action } from "../../state/reducer";
import type { AppState } from "../../state/types";
import { MASK, maskSecrets } from "../../lib/secrets";
import { wasSent } from "../parts/promptHistory";

export const HISTORY_KEY = "manut.box.history";
/** The most prompts kept, across every chat. */
export const HISTORY_MAX = 200;
/** The longest prompt kept, in characters. */
export const PROMPT_MAX = 2000;

/** A prompt as kept: its words with secrets masked, and when it was sent (ms). */
export interface Logged {
  text: string;
  at: number;
}

/** What may be kept of a prompt: its words with secrets masked, or null when nothing worth recalling is left (only a
 *  hidden secret, or nothing but spaces). `max` is the longest kept; a longer prompt is left out, not cut. */
export function keepable(text: string, max = PROMPT_MAX): string | null {
  const safe = maskSecrets(text);
  if (!safe.split(MASK).join("").trim()) return null;
  return safe.length > max ? null : safe;
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/** The kept prompts from their saved form, oldest first. Anything that cannot be read is left out, every text is masked
 *  again, a prompt twice in a row is one, and what passes the cap is cut from the old end. */
export function parsePromptLog(raw: string | null): Logged[] {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: Logged[] = [];
  for (const x of v) {
    const e = x as Partial<Logged> | null;
    if (!e || typeof e.text !== "string" || typeof e.at !== "number" || !Number.isFinite(e.at)) continue;
    const text = keepable(e.text);
    if (text === null || out[out.length - 1]?.text === text) continue;
    out.push({ text, at: e.at });
  }
  return out.slice(-HISTORY_MAX);
}

let log: Logged[] = parsePromptLog(storage()?.getItem(HISTORY_KEY) ?? null);

function put(next: Logged[]): void {
  // the one place the list grows: the cap holds whatever called
  log = next.slice(-HISTORY_MAX);
  try {
    const s = storage();
    if (log.length) s?.setItem(HISTORY_KEY, JSON.stringify(log));
    else s?.removeItem(HISTORY_KEY);
  } catch {
    /* no storage, or it is full: the list lasts for this run */
  }
}

/** The kept prompts, oldest first. */
export const promptLog = (): readonly Logged[] => log;

/** Keep one sent prompt: the entry made, or null, keeping nothing, when it holds nothing worth recalling or is the same as
 *  the one before. */
export function recordPrompt(text: string, nowMs = Date.now()): Logged | null {
  const kept = keepable(text);
  if (kept === null || log[log.length - 1]?.text === kept) return null;
  const entry = { text: kept, at: nowMs };
  put([...log, entry]);
  return entry;
}

/** Take one entry back out. Found by its words and time, not by identity, which a list read again from storage loses. */
function forget(entry: Logged): void {
  const k = log.findIndex((x) => x.at === entry.at && x.text === entry.text);
  if (k >= 0) put([...log.slice(0, k), ...log.slice(k + 1)]);
}

/** What up and down walk in a chat's box, oldest first: the log, and before it this chat's own prompts that the log does
 *  not hold (sent before the log began, or older than its cap). The chat's own are masked as the log's are, so a secret
 *  typed there is never recalled raw in it either. A prompt twice in a row is one, and the walk is never longer than the cap. */
export function walkable(own: readonly string[] | undefined, logged: readonly Logged[] = log): string[] {
  const kept = logged.map((l) => l.text);
  const known = new Set(kept);
  const before: string[] = [];
  for (const t of own ?? []) {
    // no length limit here: a long prompt of this chat stays recallable in it, as it was
    const safe = keepable(t, Infinity);
    if (safe !== null && !known.has(safe)) before.push(safe);
  }
  const out: string[] = [];
  for (const t of [...before, ...kept]) if (out[out.length - 1] !== t) out.push(t);
  return out.slice(-HISTORY_MAX);
}

// ---- learning from the store ----------------------------------------------------------------------------------------

/** The rows learned this run, by chat and row, each with the entry it stands for: a row that changes (held, then taken, then
 *  steered) is kept once, and one that leaves the history again takes its entry with it, unless another row stands for it
 *  too. */
const learned = new Map<string, Logged>();

const sameEntry = (a: Logged, b: Logged): boolean => a.at === b.at && a.text === b.text;
const standsFor = (entry: Logged): boolean => [...learned.values()].some((e) => sameEntry(e, entry));

/** The entry these words already have, when they repeat the newest one and a row learned this run stands for it: the repeat
 *  (the same words sent in another chat) shares it, so a refused steer in the first chat does not take back words the second
 *  really sent. A newest entry no row of this run made came from an earlier run, and is nobody's to take back. */
function sharedEntry(text: string): Logged | null {
  const newest = log[log.length - 1];
  return newest && keepable(text) === newest.text && standsFor(newest) ? newest : null;
}

/** The user row `id` of a chat's items, newest first (a send just added it at the end). */
function rowOf(items: AppState["chats"][string]["items"] | undefined, id: string) {
  for (let k = (items?.length ?? 0) - 1; k >= 0; k--) {
    const row = items![k];
    if (row.kind === "user" && row.id === id) return row;
  }
  return undefined;
}

/** A refused steer stops every steer queued behind it steering on its own (state/queue.ts), so rows other than the one the
 *  action names go back to waiting too. Those the log took for sent are taken back out, as the refused one is, and each goes
 *  in again when it goes out. A row no longer in the chat's list (the chat was read again) is left alone: it was sent. */
function unlearnWaiting(bot: string, state: AppState): void {
  const items = state.chats[bot]?.items;
  for (const [mark, entry] of [...learned]) {
    if (!mark.startsWith(`${bot}\n`)) continue;
    const row = rowOf(items, mark.slice(bot.length + 1));
    if (!row || wasSent(row)) continue;
    learned.delete(mark);
    if (!standsFor(entry)) forget(entry);
  }
}

/** A deliberate sign-out (item 377, reducer.ts `drafts.cleared`) takes the rows of messages that never went, or whose going is not known:
 *  held ones, steers on their way or whose answer never came, and messages on their way out not handed over yet. Each learned row it took,
 *  one `prev` shows and `state` does not, leaves the history, as it left its chat (CodeRabbit on #1180). A row its chat stopped showing
 *  before the sign-out (the chat was read again) went, and stays. An entry goes only when no learned row that is left stands for it, so
 *  the same words sent for real elsewhere stay. */
function unlearnCleared(state: AppState, prev: AppState): void {
  const gone: Logged[] = [];
  for (const [mark, entry] of [...learned]) {
    const cut = mark.indexOf("\n");
    const bot = mark.slice(0, cut);
    const id = mark.slice(cut + 1);
    if (!rowOf(prev.chats[bot]?.items, id) || rowOf(state.chats[bot]?.items, id)) continue;
    learned.delete(mark);
    gone.push(entry);
  }
  for (const entry of gone) if (!standsFor(entry)) forget(entry);
}

/** The store's tap after each action: when a message the person typed has just been sent, keep its words. The actions that
 *  change what was sent are a message typed (`local.user`, held or not) and those that let a held one go or take it
 *  away (`queue.take`, `queue.steered`, `queue.drop`, and `queue.unsent` for one a deliberate sign-out stopped on its way out)
 *  or put one whose steer never got an answer back to waiting (`queue.resend`), and the chat's own word that Stop threw a
 *  waiting one away unread (`message.dropped`, which a coding agent's chat says after its queue let the row go); for each the
 *  row is read from the new state and asked the same question its own chat asks (`wasSent`). So a message typed to steer into
 *  the running turn is history at once, and leaves it again when the agent refuses the steer and it waits among the held ones,
 *  as in its own chat, with every steer queued behind it. A row a card posted (`posted`) holds words the person did not type,
 *  and is never learned. A deliberate sign-out (`drafts.cleared`) takes many rows at once, which `prev`, the state before the
 *  action, tells (`unlearnCleared`); every caller passes it, so no store can leave a sign-out's words in the history. */
export function learnPrompt(a: Action, state: AppState, prev: AppState, nowMs = Date.now()): void {
  if (a.type === "drafts.cleared") {
    unlearnCleared(state, prev);
    return;
  }
  let bot: string;
  let id: string;
  if (a.type === "event") {
    if (a.ev.event !== "message.dropped") return;
    // a folder chat's events carry its session; the reducer keys that chat by it, and so does this
    bot = a.ev.session ? folderKey(a.ev.bot, a.ev.session) : a.ev.bot;
    id = a.ev.id;
  } else {
    if (a.type === "local.user") {
      if (a.replay) return;
    } else if (a.type !== "queue.take" && a.type !== "queue.steered" && a.type !== "queue.drop" && a.type !== "queue.resend" && a.type !== "queue.unsent") return;
    bot = a.bot;
    id = a.id;
  }
  // a refusal, or an answer that never came, reached the steers behind the named row too
  if (a.type === "queue.steered" && !a.ok) unlearnWaiting(bot, state);
  const mark = `${bot}\n${id}`;
  const row = rowOf(state.chats[bot]?.items, id);
  // the row, not the action, says whether a card posted it: a posted row can be held and let go later (a card's message to
  // a chat that is busy), and its words are still not the person's own
  if (row?.posted) return;
  const made = learned.get(mark);
  if (row?.text?.trim() && wasSent(row)) {
    if (made) return;
    const entry = recordPrompt(row.text, nowMs) ?? sharedEntry(row.text);
    if (entry) learned.set(mark, entry);
  } else if (made) {
    // out of the history again: a refused steer waits among the held, and one the person deleted never went. The entry goes
    // only when no other sent row stands for it
    learned.delete(mark);
    if (!standsFor(made)) forget(made);
  }
}

/** Read the saved list again (another window of the app saved it). */
function readPromptLog(): void {
  log = parsePromptLog(storage()?.getItem(HISTORY_KEY) ?? null);
}

/** Tests: read the saved list again, and forget which rows were learned. */
export function reloadPromptLog(): void {
  learned.clear();
  readPromptLog();
}

// another window of the app saved the list: read it, so a prompt sent there is walked here at once
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e) => {
    if (e.key === HISTORY_KEY || e.key === null) readPromptLog();
  });
}
