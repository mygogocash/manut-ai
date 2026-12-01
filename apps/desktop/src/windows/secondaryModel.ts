import type { Refusal } from "./types";
import type { ViewState } from "./viewClient";

/** What a second window draws (item 163f, and the lane view of item 163g), worked out from what its view client holds and nothing else.
 *  `ready` is the lane view. It stays while main is not answering (`stale`): a person is typing in it, and what they typed is kept in
 *  it, so the view is not replaced by a message while the client reads again. Its actions wait for main, and say so. */
export type Screen =
  | { readonly kind: "loading" }
  | { readonly kind: "disconnected" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly title: string; readonly stale: boolean };

/** The part of the view client the screens read. */
export interface ViewSource {
  getSnapshot(): ViewState;
  subscribe(listener: () => void): () => void;
}

/** How long a window waits for main's first snapshot before it says main is not answering. The client keeps reading either way. */
export const PATIENCE_MS = 10_000;

/** Whether waiting cannot clear a refusal: the window's own assignment no longer matches the shell's (another owner, scope, display or
 *  target, or a protocol version this build does not speak), or what main sent cannot be read. Every other refusal is main or the shell
 *  not answering yet, or an action's own refusal, and the client reads again on its own, so those clear by themselves. Total over
 *  `Refusal`, so a reason added to the protocol has to be classified here before the type check passes. */
const FINAL: Record<Refusal, boolean> = {
  malformed: true,
  unsupported_version: true,
  too_large: true,
  stale_owner: true,
  stale_scope: true,
  wrong_target: true,
  stale_display: true,
  stale_sequence: false,
  sequence_gap: false,
  snapshot_required: false,
  expired: false,
  deadline_too_far: false,
  operation_conflict: false,
  queue_full: false,
  not_available: false,
};

const LOADING: Screen = Object.freeze({ kind: "loading" });
const DISCONNECTED: Screen = Object.freeze({ kind: "disconnected" });
const FAILED: Screen = Object.freeze({ kind: "failed" });

/** Loading is only the wait for the first snapshot, which the shell answers with `snapshot_required` until main has published one.
 *  Any other word from the shell before that, and the same word once the patience is spent, is a window that cannot reach main. */
export function screenOf(state: ViewState, patient: boolean): Screen {
  const view = state.snapshot?.view;
  if (state.ready && view) return { kind: "ready", title: view.kind === "lane" ? view.title : "", stale: false };
  if (state.reason && FINAL[state.reason]) return FAILED;
  // a lane view already in hand stays, saying it is waiting, while the shell or main does not answer
  if (view?.kind === "lane") return { kind: "ready", title: view.title, stale: true };
  if (!state.snapshot && state.reason === "snapshot_required" && patient) return LOADING;
  return DISCONNECTED;
}

export interface SecondaryModel {
  getSnapshot(): Screen;
  subscribe(listener: () => void): () => void;
  stop(): void;
}

const same = (a: Screen, b: Screen) => a.kind === b.kind && (a.kind !== "ready" || (b.kind === "ready" && a.title === b.title && a.stale === b.stale));

/** The screen to draw, as a store a view can subscribe to: it changes when the client's state does, and once when the patience for the
 *  first snapshot is spent. It keeps the same object while nothing changed, which `useSyncExternalStore` needs. It reads and sends
 *  nothing: the client does both. */
export function createSecondaryModel(source: ViewSource, patienceMs: number = PATIENCE_MS): SecondaryModel {
  let patient = true;
  let screen = screenOf(source.getSnapshot(), patient);
  const listeners = new Set<() => void>();
  const refresh = () => {
    const next = screenOf(source.getSnapshot(), patient);
    if (same(next, screen)) return;
    screen = next;
    for (const fn of [...listeners]) fn();
  };
  const off = source.subscribe(refresh);
  const timer = setTimeout(() => {
    patient = false;
    refresh();
  }, patienceMs);
  return {
    getSnapshot: () => screen,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      off();
      clearTimeout(timer);
      listeners.clear();
    },
  };
}
