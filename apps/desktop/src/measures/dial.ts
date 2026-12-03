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
import { tell, type DialVerdict } from "./shell";

/** Asks kept at most, so a replay of a long history cannot grow this without end: the oldest go. */
export const KEEP = 400;

const kept = new Map<string, DialVerdict>();
const keyOf = (chat: string, requestId: string): string => JSON.stringify([chat, requestId]);

/** Ask `requestId` of chat `chat` reached its person with no look from Kit's dial, which would have said `verdict`. */
export function askReachedWithoutDial(chat: string, requestId: string, verdict: DialVerdict): void {
  const key = keyOf(chat, requestId);
  kept.delete(key);
  kept.set(key, verdict);
  while (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
}

/** A person's answer to ask `requestId` of chat `chat` was taken. Counted once, and only if the dial never looked at it. */
export function personAnswered(chat: string, requestId: string): void {
  const key = keyOf(chat, requestId);
  const verdict = kept.get(key);
  if (verdict === undefined) return;
  kept.delete(key);
  tell((h) => h.ask(verdict));
}

/** Tests only. */
export function resetDial(): void {
  kept.clear();
}
