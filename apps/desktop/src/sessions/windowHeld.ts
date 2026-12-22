// The messages a lane's own window held for main while main's page was away (item 221e, `session_core/lane_held.rs`), taken by main's page
// and sent through its own send, the one path every message of the person's takes. The core never sends a window's message: main's send
// puts the lead's note, the share and reach notes in front of it, names the session from its first words, keeps a coding session's files
// before the turn, and, while a turn runs, holds it in the steer queue for the turn's end, as it does a message typed in main's own box.
//
// Each held message is handed once: the core marks it going before this page sees it, and only this page (named by `page`) may say what
// became of it. A page that goes before it said leaves the message unknown, and the core tells the window so; nothing sends it again.
//
// A deliberate sign-out (item 377) ends them: they are the words of whoever was signed in when the window sent them. The cleanup tells the
// shell, which refuses every send of the lane window open then from that moment and forgets every held message at once (`laneCleared`,
// `core_lane_cleared`), and any this page took before it and has not sent yet is settled not sent, never given to the agent (CodeRabbit on
// #1180).
import { draftGen } from "../app/draftScope";
import { inTauri } from "../lib/tauri";
import type { HeldTaken, SessionHost } from "./host";

export interface WindowHeldDeps {
  readonly host: Pick<SessionHost, "laneTake" | "laneSettle">;
  /** The name of this load of main's page: a new one for every load, so the core can tell an older page's take from this one's. */
  readonly page: string;
  /** Main's own send of `text` to session `id`, queued behind a running turn: true when it went or waits in the queue. `gen` is the number
   *  of deliberate sign-outs the take began under, which the send asks again right before the hand-over (sessions.ts `send`). */
  send(id: string, text: string, gen: number): Promise<boolean>;
  /** Whether session `id` has a chat of the app's that main's page runs now, so a message taken for it can go. */
  ready(id: string): boolean;
  /** How many deliberate sign-outs main's page has run (app/draftScope.ts `draftGen`, or a test's own count). */
  gen?(): number;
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
  const genOf = d.gen ?? draftGen;
  const takeNow = async (id: string): Promise<void> => {
    // a session with no chat running here is not taken from: its messages stay held, and are taken once the chat is
    if (!d.host.laneTake || !d.ready(id)) return;
    // the sign-in the take begins under: once a deliberate sign-out has moved the count, nothing taken here goes to the agent
    const gen = genOf();
    let taken: HeldTaken[];
    try {
      taken = await d.host.laneTake(id, d.page);
    } catch {
      // no answer: the core may have marked some going for this page, and a later take by this page hands them no more, so they read
      // as unknown to the window once a newer page takes; nothing is sent from here that this page was not shown
      return;
    }
    for (const m of taken) {
      // asked before each one, since each send and settle awaits: a sign-out while an earlier one was sent ends the rest
      if (m.session !== id || !m.text.trim() || genOf() !== gen) {
        await settle(id, m.command_id, false);
        continue;
      }
      const sent = await d.send(id, m.text, gen).catch(() => false);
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

/** Tells the shell that main's page ran a deliberate sign-out's cleanup (item 377, app/signOutClear.ts): the lane window open now, opened
 *  under the person signing out, has its sends and every other core command refused from this moment, before main's page gives the lane
 *  back (windows.rs `Windows::fence_lane`), and every message a lane's own window held for main goes, with its words (`core_lane_cleared`,
 *  `session_core/lane_held.rs` `forget_all`), so no page takes one for a later sign-in. A window opened after it is not touched. Main's
 *  alone, as the take is. A refusal or a lost answer is not retried: only a failing shell gives one, and a message this page took before
 *  the sign-out is settled not sent whatever the shell heard (`createWindowHeld`). Such a word is recorded as not confirmed instead
 *  (`laneClearing`), and no lane window is opened while it is the newest. */
export function laneCleared(): void {
  if (typeof window === "undefined" || !inTauri()) return;
  const prev = clearing;
  // Confirmed only by the shell's answer: a module that did not load, or a call that was refused or failed, may have left the lane window
  // open then unfenced and the held messages kept, which only the shell knows (CodeRabbit on #1180).
  const word = import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("core_lane_cleared"))
    .then(
      () => true,
      () => false,
    );
  clearing = Promise.all([prev, word]).then(([, confirmed]) => confirmed);
}

/** The deliberate sign-outs' words to the shell about lane windows (`laneCleared`): settles once every one said so far is answered, with
 *  whether the newest was confirmed. A later confirmed word fences the window open then and forgets every held message, so it covers an
 *  earlier one that was not. */
let clearing: Promise<boolean> = Promise.resolve(true);

/** Resolves once the shell has answered every `laneCleared` said so far, or failed to, with whether the newest word was confirmed. Main
 *  opens a lane's window only after it, and only when it was (windows/displayShell.ts `open`): the shell fences the lane window registered
 *  when the word arrives (`Windows::fence_lane`), so a window the next person opens must be registered after it, or that window would be
 *  the one fenced, its core commands refused, and after a word not confirmed the window open then may not be fenced at all (CodeRabbit on
 *  #1180). */
export function laneClearing(): Promise<boolean> {
  return clearing;
}

/** Forgets every word said so far, as a load of main's page does: for tests, so one that leaves a word unconfirmed holds up no other. */
export function resetLaneClearingForTests(): void {
  clearing = Promise.resolve(true);
}
