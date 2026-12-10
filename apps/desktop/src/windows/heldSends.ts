// The messages a lane's own window sent while main's page was away, as the core holds them for main (item 221e, `session_core/lane_held.rs`).
// The window lists each until main has it: waiting for main, being sent by main, not sent (main could not take it), or unconfirmed (the page
// that took it went before it said). One main has not taken, or one that was not sent or not confirmed, can be taken back into the box;
// nothing here sends anything, and nothing is sent again by itself.
//
// The list is read from the core, so a reload of the window finds it again, and it is read while main answers too: a message main could not
// take is said wherever the window is. It is polled only while a message waits or goes, every `HELD_POLL_MS`, and a read that fails keeps
// the list it had (rule 2).
import type { HeldView } from "./coreFeed";
import { NOT_SHOWN } from "./coreFeed";

/** How often the list is read again while a message of it waits for main or goes. */
export const HELD_POLL_MS = 1_000;
/** The most messages listed: the core holds at most eight for a lane (`HELD_PER_LANE`), and keeps a few it finished with. */
export const HELD_SHOWN = 16;

export interface HeldList {
  readonly items: readonly HeldView[];
  /** The last read failed: the list is the one read before, and may be out of date. */
  readonly stale: boolean;
}

export interface HeldSends {
  getSnapshot(): HeldList;
  subscribe(listener: () => void): () => void;
  /** Reads the list again now, as after a send was held. */
  refresh(): void;
  /** Takes message `commandId` back from the core, before main took it: its words, once, or null when it could not be (main has it, or
   *  the core did not answer, which changes nothing the window shows until the next read). */
  takeBack(commandId: string): Promise<string | null>;
  dispose(): void;
}

const EMPTY: HeldList = Object.freeze({ items: Object.freeze([]), stale: false });
const moving = (items: readonly HeldView[]) => items.some((m) => m.state === "held" || m.state === "going");

/** The core's two calls for the list, bound to the window's lane and display (`CoreFeed.heldReader`). */
export interface HeldReader {
  held(): Promise<HeldView[]>;
  unsend(commandId: string): Promise<HeldView | null>;
}

export function createHeldSends(opts: { reader: HeldReader; pollMs?: number }): HeldSends {
  const { reader } = opts;
  const pollMs = opts.pollMs ?? HELD_POLL_MS;
  let state = EMPTY;
  // each read takes the next generation; an answer for an older one, or after dispose, changes nothing (rule 1)
  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: HeldList) => {
    state = next;
    for (const fn of [...listeners]) fn();
  };
  const schedule = () => {
    if (disposed || timer || !moving(state.items)) return;
    timer = setTimeout(() => {
      timer = null;
      void read();
    }, pollMs);
  };
  const read = async () => {
    if (disposed) return;
    const mine = ++generation;
    try {
      const items = await reader.held();
      if (disposed || mine !== generation) return;
      // an answer that is not a list is no answer: what was read before stays, said as possibly old (rule 2)
      if (!Array.isArray(items)) throw new Error("not a list");
      set({ items: Object.freeze(items.filter((m) => m.state !== "with_main" && m.state !== "cancelled").slice(-HELD_SHOWN)), stale: false });
    } catch (e) {
      if (disposed || mine !== generation) return;
      // a window that no longer shows the lane has nothing of it to list; any other failure keeps what was read, said as possibly old
      set(e === NOT_SHOWN || (e instanceof Error && e.message === NOT_SHOWN) ? EMPTY : { ...state, stale: true });
    }
    schedule();
  };
  void read();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh() {
      if (timer) clearTimeout(timer);
      timer = null;
      void read();
    },
    async takeBack(commandId) {
      if (disposed) return null;
      let back: HeldView | null = null;
      try {
        back = await reader.unsend(commandId);
      } catch {
        back = null;
      }
      if (disposed) return null;
      this.refresh();
      return back?.state === "cancelled" && typeof back.text === "string" ? back.text : null;
    },
    dispose() {
      disposed = true;
      generation++;
      if (timer) clearTimeout(timer);
      timer = null;
      listeners.clear();
    },
  };
}
