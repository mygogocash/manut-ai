// Asks a person answered that Kit's dial would have answered alone (item 212; the count that decides row 223, whether to port the dial
// into the core). Today the only ask that reaches a person without the dial having looked is a kept lane's replay
// (`sessions.ts`: "Replay rebuilds state only"); rows 213 and 216 add an adopted chat's and one held with no page, and they call
// `askReachedWithoutDial` where they let one through.
//
// Two steps, so a count is of what a person did and not of what arrived:
//   1. `askReachedWithoutDial`: the ask reached the person with no look from the dial. What the dial's rules say of it is worked out
//      then, by `dialVerdict` (src/code/kitAsks.ts), which changes nothing the dial keeps, and is kept here with the ask. Nothing is
//      answered or counted yet.
//   2. `personAnswered`: a person's answer to it was taken (any surface, the phone included: `settleApprovalOutcome` in
//      chat/cards/respond.ts calls this for every answer with a `from`, and never for Kit's own). Only now is it counted, once.
//
// The verdict is never used to answer anything. It is told to the shell as one word and kept as a number.
//
// What is kept is meant to be the asks that still wait on a person, and is bounded so that it cannot grow without end. A replay
// registers every ask of a long history, most of which were answered before this start, and an ask answered in the app leaves no
// word of it in the history, so what is over is read from the chat itself when its replay ends (`replayEnded`), and no one chat
// may push another's waiting ask out while it replays (`KEEP_PER_CHAT`).
import { tell, type DialVerdict } from "./shell";

/** Asks kept at most, so a replay of a long history cannot grow this without end: the oldest go. */
export const KEEP = 400;
/** Asks kept at most for one chat: a chat's history gives up its own oldest first, so it never displaces another chat's ask that
 *  still waits. A chat has a handful of asks waiting at once (its own, and a background helper's). */
export const KEEP_PER_CHAT = 50;

interface Kept {
  chat: string;
  requestId: string;
  verdict: DialVerdict;
}

const kept = new Map<string, Kept>();
const keyOf = (chat: string, requestId: string): string => JSON.stringify([chat, requestId]);

/** Ask `requestId` of chat `chat` reached its person with no look from Kit's dial, which would have said `verdict`. */
export function askReachedWithoutDial(chat: string, requestId: string, verdict: DialVerdict): void {
  const key = keyOf(chat, requestId);
  kept.delete(key);
  kept.set(key, { chat, requestId, verdict });
  let own = 0;
  for (const k of kept.values()) if (k.chat === chat) own++;
  for (const [at, k] of kept) {
    if (own <= KEEP_PER_CHAT) break;
    if (k.chat === chat) {
      kept.delete(at);
      own--;
    }
  }
  while (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
}

/** The replay of chat `chat` is over, and `over` says which of the asks it replayed no longer wait: they were answered before this
 *  start, withdrawn, expired, or left behind by their turn. Nobody can answer those now, so they are let go, and what stays is
 *  the asks that still wait, which are the ones a person's answer can count. */
export function replayEnded(chat: string, over: (requestId: string) => boolean): void {
  for (const [at, k] of kept) if (k.chat === chat && over(k.requestId)) kept.delete(at);
}

/** A person's answer to ask `requestId` of chat `chat` was taken. Counted once, and only if the dial never looked at it. */
export function personAnswered(chat: string, requestId: string): void {
  const key = keyOf(chat, requestId);
  const found = kept.get(key);
  if (found === undefined) return;
  kept.delete(key);
  tell((h) => h.ask(found.verdict));
}

/** Tests only. */
export function resetDial(): void {
  kept.clear();
}
