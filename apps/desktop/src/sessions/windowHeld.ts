// The messages a lane's own window held for main while main's page was away (item 221e, `session_core/lane_held.rs`), taken by main's page
// and sent through its own send, the one path every message of the person's takes. The core never sends a window's message: main's send
// puts the lead's note, the share and reach notes in front of it, names the session from its first words, keeps a coding session's files
// before the turn, and, while a turn runs, holds it in the steer queue for the turn's end, as it does a message typed in main's own box.
//
// Each held message is handed once: the core marks it going before this page sees it, and only this page (named by `page`) may say what
// became of it. A page that goes before it said leaves the message unknown, and the core tells the window so; nothing sends it again.
import type { HeldTaken, SessionHost } from "./host";

export interface WindowHeldDeps {
  readonly host: Pick<SessionHost, "laneTake" | "laneSettle">;
  /** The name of this load of main's page: a new one for every load, so the core can tell an older page's take from this one's. */
  readonly page: string;
  /** Main's own send of `text` to session `id`, queued behind a running turn: true when it went or waits in the queue. */
  send(id: string, text: string): Promise<boolean>;
  /** Whether session `id` has a chat of the app's that main's page runs now, so a message taken for it can go. */
  ready(id: string): boolean;
}

export interface WindowHeld {
  /** Takes session `id`'s held messages and sends each through main's send, in the order the window sent them. A take while one runs for
   *  the same session runs after it, so two never send the same messages, which the core would not hand twice anyway. */
  take(id: string): Promise<void>;
}

/** A page name for one load of main's page. */
export function pageName(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? `main-${c.randomUUID()}` : `main-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createWindowHeld(d: WindowHeldDeps): WindowHeld {
  const chains = new Map<string, Promise<void>>();
  const takeNow = async (id: string): Promise<void> => {
    // a session with no chat running here is not taken from: its messages stay held, and are taken once the chat is
    if (!d.host.laneTake || !d.ready(id)) return;
    let taken: HeldTaken[];
    try {
      taken = await d.host.laneTake(id, d.page);
    } catch {
      // no answer: the core may have marked some going for this page, and a later take by this page hands them no more, so they read
      // as unknown to the window once a newer page takes; nothing is sent from here that this page was not shown
      return;
    }
    for (const m of taken) {
      if (m.session !== id || !m.text.trim()) {
        await settle(id, m.command_id, false);
        continue;
      }
      const sent = await d.send(id, m.text).catch(() => false);
      await settle(id, m.command_id, sent);
    }
  };
  const settle = async (id: string, commandId: string, sent: boolean) => {
    // a settle that is lost leaves the message going; the window says it is being sent, and a newer page's take makes it unknown
    await d.host.laneSettle?.(id, commandId, d.page, sent).catch(() => undefined);
  };
  return {
    take(id) {
      const next = (chains.get(id) ?? Promise.resolve()).then(() => takeNow(id));
      const done = next.catch(() => undefined);
      chains.set(id, done);
      void done.then(() => {
        if (chains.get(id) === done) chains.delete(id);
      });
      return next;
    },
  };
}
