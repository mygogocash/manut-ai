// The chat box's microphone (item 81): press it, speak, and the words appear in the message's text as they are heard,
// to be read and corrected before sending. Nothing is sent by itself. Press again or Esc to stop (the words stay);
// typing, sending or leaving the chat drops the listening at once, and what is already in the box stays as it is.
// A controller over the Ears interface (engine.ts), so mic.test.ts drives it with a stand-in instead of a microphone.
import type { Ears, Hearing } from "./engine";
import { insertHeard, refusalOf, type Refusal, type Route, type Spoken, type TextSelection } from "./rules";

export type MicView = { kind: "off" } | { kind: "starting" } | { kind: "listening"; route: Route } | { kind: "stopping"; route: Route };

export interface MicDeps {
  ears: Ears;
  /** The box's text now. */
  text(): string;
  /** Optional caret/selection when dictation starts; omitted appends at the end of `text()`. */
  selection?(): TextSelection | null;
  /** Put text in the box (with the resulting caret after the inserted words). */
  setText(text: string, caret?: number): void;
  onView(view: MicView): void;
  /** Why listening did not start, or stopped with nothing heard. */
  onRefusal(why: Refusal): void;
  /** Called when dictation finishes cleanly with non-empty heard words so UI can politely announce draft readiness. */
  onReady?(heard: string, text: string): void;
  /** Called when listening drops mid-stream with an error after partial words were heard so UI can offer retry. */
  onInterrupted?(why: Refusal): void;
}

export function createMic(d: MicDeps) {
  let view: MicView = { kind: "off" };
  let hearing: Hearing | null = null;
  // each start is a session of its own: callbacks of one that was dropped are ignored
  let session = 0;
  // Aborts the start in flight, so an engine whose handle comes late can still stop the platform recognizer at once.
  let pending: AbortController | null = null;
  // Snapshot of the draft before the active dictation started, used by `discard()` to restore pre-dictation text.
  let restoreSnapshot: { text: string; caret: number } | null = null;
  const set = (v: MicView) => {
    view = v;
    d.onView(v);
  };
  const stopSession = (restore: boolean) => {
    if (view.kind === "off") return;
    session += 1;
    pending?.abort();
    pending = null;
    hearing?.cancel();
    hearing = null;
    const prev = restoreSnapshot;
    restoreSnapshot = null;
    if (restore && prev) d.setText(prev.text, prev.caret);
    set({ kind: "off" });
  };
  const cancel = () => stopSession(false);
  const discard = () => stopSession(true);
  return {
    get view(): MicView {
      return view;
    },
    /** Listen in `lang`, on this Mac or (`apple`, the person's yes) through Apple's servers. The caller has decided. */
    async start(lang: Spoken, apple: boolean): Promise<void> {
      if (view.kind !== "off") return;
      const mine = ++session;
      // Snapshot the pre-dictation text and cursor/selection so partials replace in place and Cancel restores cleanly.
      const base = d.text();
      const sel = d.selection?.() ?? null;
      const baseCaret = sel ? Math.max(0, Math.min(base.length, Math.min(sel.start, sel.end))) : base.length;
      restoreSnapshot = { text: base, caret: baseCaret };
      let heardAny = false;
      let lastHeard = "";
      let lastText = base;
      set({ kind: "starting" });
      const abort = new AbortController();
      pending = abort;
      try {
        const h = await d.ears.listen(lang, apple, {
          heard(words) {
            if (mine !== session) return;
            const trimmed = words.trim();
            if (trimmed.length > 0) {
              heardAny = true;
              lastHeard = trimmed;
            }
            const next = insertHeard(base, words, sel);
            lastText = next.text;
            d.setText(next.text, next.caret);
          },
          ended(error) {
            if (mine !== session) return;
            session += 1;
            hearing = null;
            restoreSnapshot = null;
            set({ kind: "off" });
            if (!heardAny) {
              d.onRefusal(error ? refusalOf(error) : "nothing");
            } else if (error) {
              d.onInterrupted?.(refusalOf(error));
            } else {
              d.onReady?.(lastHeard, lastText);
            }
          },
        }, abort.signal);
        if (pending === abort) pending = null;
        if (mine !== session) {
          // dropped while it was starting (typing, sending, leaving)
          h.cancel();
          return;
        }
        hearing = h;
        set({ kind: "listening", route: h.route });
      } catch (e) {
        if (mine !== session) return;
        session += 1;
        restoreSnapshot = null;
        set({ kind: "off" });
        d.onRefusal(refusalOf(e));
      }
    },
    /** Press again, or Esc: finish listening; the last words come and stay in the box. */
    stop(): void {
      if (view.kind === "listening" && hearing) {
        set({ kind: "stopping", route: view.route });
        hearing.stop();
      } else if (view.kind === "starting") cancel();
    },
    /** Typing, sending, leaving the chat: stop at once, keeping what is in the box. */
    cancel,
    /** Explicit Cancel during dictation: stop at once and restore the exact pre-dictation draft. */
    discard,
  };
}
