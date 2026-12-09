// Saving at once (item 326): every change in Settings saves as it is made, so there is no Save button to forget, and the row says what
// became of it. This is the one place that says how (the flow's "The Settings window", States):
//   - while a change is being saved a small ring stands where the value is (Loading);
//   - when it is saved "Saved" stands by the row for 2 seconds (Success);
//   - when it could not be saved the row goes back to its old value and says "Couldn't save" under itself, with the reason when there
//     is one (Error).
// A setting kept on this computer has nothing to wait for, so it is saved in the same breath and shows "Saved" at once. A setting that
// goes to the server (a promise) shows the ring until the server has answered. Pure where it can be (`nextSave`), so a test reads the
// states without a page; `useSave` is the small hook that drives them.
import { useCallback, useEffect, useReducer, useRef } from "react";

/** How long "Saved" stays by its row (the flow: "Saved by the row for 2s"). */
export const SAVED_MS = 2000;

export type SaveView = { phase: "idle" } | { phase: "saving" } | { phase: "saved" } | { phase: "failed"; why: string | null };

type Step = { type: "start" } | { type: "done" } | { type: "fail"; why: string | null } | { type: "clear" };

/** The row's state after `step`. A new change clears an old failure the moment it starts, so a reason never outlives its row's next try. */
export function nextSave(view: SaveView, step: Step): SaveView {
  switch (step.type) {
    case "start":
      return { phase: "saving" };
    case "done":
      return { phase: "saved" };
    case "fail":
      return { phase: "failed", why: step.why };
    case "clear":
      // only "Saved" ends by itself; a ring is still saving and a failure stays until the person tries again
      return view.phase === "saved" ? { phase: "idle" } : view;
  }
}

/** What a failed save says about itself: an error's message, or a plain string, or nothing (the row then says "Try again"). */
export function reasonOf(error: unknown): string | null {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const one = text.trim();
  return one ? one : null;
}

/** A writer that answers `false` for "not done, nothing changed" (the language change when its dictionary cannot be read)
 *  becomes a rejection, so the row shows "Couldn't save" and puts the old value back instead of "Saved". The empty message
 *  gives the row's own wording for a failure. */
export async function doneOrFail(write: Promise<boolean>): Promise<void> {
  if (!(await write)) throw new Error("");
}

const isThenable = (v: unknown): v is PromiseLike<unknown> => typeof v === "object" && v !== null && typeof (v as { then?: unknown }).then === "function";

/** What a handler returns when it made no change and saved nothing, because all it did was ask a question first (the Alpha channel's
 *  confirm): the row then says nothing, and what it said before stands. Any other return, a promise included, is a change. */
export const NO_CHANGE: unique symbol = Symbol("no change");

/** Make a change with a writer that cannot say it failed, and check that it was kept. The app's small preferences are written to this
 *  computer by functions that swallow a storage that will not take the write (sound/prefs.ts, sidebar/updateChannel.ts), and are read
 *  back from that storage, so a write that was dropped reads back as the old value. Reading it back is how the row hears of it: this
 *  throws `why`, and the row says "Couldn't save" with the old value kept, where a normal return would have said "Saved" for a choice
 *  that was not kept (CodeRabbit on #478). A value that is read from a copy in memory would always read back as written, so it
 *  cannot be checked this way. */
export function keptOrThrow<T>(write: () => void, read: () => T, want: T, why: string): void {
  write();
  if (read() !== want) throw new Error(why);
}

export interface Saver {
  view: SaveView;
  /** Make a change: `apply` saves it (a plain call, or a promise for one that goes to the server); `undo` puts the old value back when it
   *  fails, so the row never keeps a value that was not saved. A later change replaces an earlier one that has not finished, in what the
   *  row shows. The writes themselves are not ordered: each `apply` starts when it is called and an older answer is ignored, so a writer
   *  that is a promise must be safe to call twice at once (its API keeps the last write) or order its own calls, or an older write that
   *  lands last stays stored under a row that says the newer one is "Saved". No writer of a row in Settings is asynchronous yet, and each
   *  synchronous one finishes in call order (CodeRabbit on #478; docs/decisions/326-redesign-settings.md says why it is left so). */
  run(apply: () => unknown, undo?: () => void): void;
}

export function useSave(): Saver {
  const [view, step] = useReducer(nextSave, { phase: "idle" } as SaveView);
  // the change that is current: an answer for an older one says nothing and undoes nothing
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const run = useCallback((apply: () => unknown, undo?: () => void) => {
    let result: unknown;
    let thrown: { error: unknown } | null = null;
    try {
      result = apply();
    } catch (error) {
      thrown = { error };
    }
    // a handler that only asked a question made no change, so there is nothing to say and what was said before stands
    if (!thrown && result === NO_CHANGE) return;
    const mine = ++latest.current;
    if (timer.current) clearTimeout(timer.current);
    const fail = (error: unknown) => {
      if (mine !== latest.current) return;
      undo?.();
      if (live.current) step({ type: "fail", why: reasonOf(error) });
    };
    const done = () => {
      if (mine !== latest.current || !live.current) return;
      step({ type: "done" });
      timer.current = setTimeout(() => live.current && step({ type: "clear" }), SAVED_MS);
    };
    if (thrown) return fail(thrown.error);
    if (isThenable(result)) {
      step({ type: "start" });
      result.then(done, fail);
    } else done();
  }, []);

  return { view, run };
}
