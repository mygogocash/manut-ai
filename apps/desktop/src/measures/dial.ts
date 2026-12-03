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
// The bounded table is for asks that still wait. The session rebuilds replay state before adding its pending asks, so
// completed entries cannot evict pending ones.
import { tell, type DialVerdict } from "./shell";

/** Pending asks kept at most: the oldest go. */
export const KEEP = 400;
/** Pending asks kept at most for one chat. A chat has a handful of asks waiting at once (its own, and a background helper's). */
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
