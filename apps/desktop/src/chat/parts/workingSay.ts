// The working line, said to a screen reader at most every 5 seconds (item 324b, the flow's "Working is announced politely"). The line
// under the typing dots changes with every tool a turn runs, sometimes several times a second, and a screen reader that spoke each
// change would talk over itself and over the person. So the first line of a turn is said at once, a later one waits until 5 seconds
// have passed since the last was said, and when several come in that time only the newest is said, once. The line is the same words the
// screen shows, so nothing is said that a sighted person is not shown. Pure: the caller owns the clock and the timer.

/** The least time between two sayings of the working line. */
export const WORKING_SAY_MS = 5_000;

export interface WorkingSay {
  /** the chat it belongs to: another chat starts again */
  chat: string;
  /** the line last said, or "" when none has been this turn */
  line: string;
  /** when it was said (ms), meaningless while `line` is "" */
  at: number;
}

export const startWorkingSay = (chat: string): WorkingSay => ({ chat, line: "", at: 0 });

/** What to do with `line` (the line now shown, "" when none is) at `now`: the next state, the words to say now (null for none), and how
 *  long to wait before asking again (0 when there is nothing waiting). A turn that ended (an empty line) forgets what was said, so the
 *  next turn's first line is said at once. */
export function sayWorking(w: WorkingSay, chat: string, line: string, now: number): { state: WorkingSay; say: string | null; wait: number } {
  if (w.chat !== chat) return sayWorking(startWorkingSay(chat), chat, line, now);
  if (!line) return { state: w.line ? startWorkingSay(chat) : w, say: null, wait: 0 };
  if (line === w.line) return { state: w, say: null, wait: 0 };
  // A clock that went backwards (the system's time was set) is never read as "not yet" for longer than the interval itself: the time
  // the last line was said is moved back with it, so the wait just given counts down from now and the next ask finds it over.
  if (w.line && now < w.at) return { state: { ...w, at: now }, say: null, wait: WORKING_SAY_MS };
  const since = now - w.at;
  if (w.line && since < WORKING_SAY_MS) return { state: w, say: null, wait: WORKING_SAY_MS - since };
  return { state: { chat, line, at: now }, say: line, wait: 0 };
}
