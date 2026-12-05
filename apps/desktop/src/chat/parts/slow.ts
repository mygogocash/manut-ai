// A model that says nothing for a while (the flow's "Loading" state of "Watch a turn run, queue, stop", item 324): before the first word
// the working line stands alone; after 10 seconds of silence it adds one sentence, and after a minute two ways out, Stop and a faster
// model. This file only says how long the silence has been and which of the three the line is in; Typing.tsx draws them.
import type { Chat } from "../../state/store";

/** After this long without a sign of life the line says the model is slow. */
export const SLOW_MS = 10_000;
/** After this long it also offers Stop and a faster model. */
export const SLOWER_MS = 60_000;

/** 0: nothing to add. 1: the sentence. 2: the sentence and the two ways out. */
export type Slow = 0 | 1 | 2;

export const slowOf = (silentMs: number): Slow => (silentMs >= SLOWER_MS ? 2 : silentMs >= SLOW_MS ? 1 : 0);

/** When the member last showed a sign of life while the person waits for a first word, in ms; undefined when nobody is silent.
 *  A turn is silent from its start, and again from the end of each step it finishes: a model that works through its tools is not slow.
 *  While a step still runs the member waits on that tool, not the model, and the activity line says what it is doing, so nothing is
 *  said. A runtime that answers on send has no turn: the silence runs from the person's message, which is the chat's last row. */
export function silentSince(chat: Chat | undefined): number | undefined {
  const turn = chat?.turn;
  if (turn) {
    const last = turn.steps[turn.steps.length - 1];
    if (last && last.endedAt === undefined) return undefined;
    return Math.max(turn.startedAt, last?.endedAt ?? 0);
  }
  const last = chat?.items[chat.items.length - 1];
  // item times are in seconds, a turn's in milliseconds
  return last && last.kind === "user" ? last.ts * 1000 : undefined;
}
