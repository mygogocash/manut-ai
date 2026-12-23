// The steer queue of the sessions store's agent chats (lifted out of sessions.ts, the refactor of 27 Nov 2026).
//
// A message sent while an agent chat's turn runs stays in manut (a held row with the ↵ mark, "Waiting") instead of going to the
// agent's own queue, so it can still be sent now, steered in, edited or deleted. When the turn ends the head goes out, one per
// turn, in order. The rows reuse the bot chat's steer queue (held rows, `queue.take` / `queue.front` / `queue.drop`); the store's
// own flush, which sends through the Hermes bridge, is kept off agent chats by a standing `steering` mark (HOLD_MARK), so only
// this code sends them, to the agent.
//
// `createSteerQueue` takes everything it reads as `SteerQueueDeps`, so its rules can be read apart from the sessions store; the
// store's own tests (steerQueueSessions.test.ts) drive it through `createSessions`.
import { draftGen, onDraftGen } from "../app/draftScope";
import { t } from "../i18n";
import { editBack } from "../state/queue";
import type { Store } from "../state/store";
import type { ChatEvent, ChatInput, QueueChoice, QueueHoldResult, QueuePickOutcome, SteerItem } from "./host";
import { errText } from "./sessionErrors";

type SendInput = Extract<ChatInput, { kind: "send" }>;

/** Bridge to the core-owned steer queue (`session_core/steer_queue.rs`, item 219b), supplied by `sessions.ts`. */
export interface SteerQueueCore {
  /** Whether session `id`'s chat is recorded and drained by the app core. */
  isCoreBacked(id: string): boolean;
  /** Hold waiting message `lid` in the core for session `id`. */
  hold(id: string, lid: string, text: string, images: string[]): Promise<QueueHoldResult>;
  /** Apply `choice` (`now` | `steer` | `edit` | `delete`) to waiting message `lid` in the core. */
  pick(id: string, lid: string, choice: QueueChoice, steers: boolean): Promise<QueuePickOutcome>;
  /** List waiting messages still held by the core for session `id` (called after local adoption). */
  list(id: string): Promise<SteerItem[]>;
  /** Clear all waiting messages in the core on deliberate sign-out (#1180). */
  clear(): Promise<void>;
  /** Advance local bubble ids past a restored core-held id so new sends never collide. */
  noteId?(lid: string): void;
  /** Strip restored waiting texts from the composer draft after local adoption so reload never duplicates them. */
  onRestored?(id: string, texts: string[]): void;
}

export interface SteerQueueDeps {
  store(): Pick<Store, "getState" | "dispatch">;
  /** The app-store key of session `id`'s chat. */
  keyOf(id: string): string | undefined;
  /** Session `id` runs as one of the app's agent chats (a Hermes folder chat goes through the bridge instead). */
  isAgent(id: string): boolean;
  /** Hands `i` to session `id`'s agent. `still` is asked right before the hand-over, after every wait before it, and a code it answers
   *  refuses the send (sessions.ts `input`). */
  input(id: string, i: ChatInput, still?: () => string | null): Promise<void>;
  dispatchChat(id: string, ev: ChatEvent): void;
  note(id: string, text: string): void;
  /** Whether session `id`'s agent takes a steer (its own mid-turn input). */
  steers(id: string): boolean;
  /** The person's unsent text in chat `key`'s box. */
  draftOf(key: string): string;
  /** Runs `fn` once the current call stack is done, as the turn's end does before the next message goes. */
  later?(fn: () => void): void;
  /** How many deliberate sign-outs main's page has run (app/draftScope.ts `draftGen`, or a test's own count). */
  gen?(): number;
  /** Tells `fn` once a deliberate sign-out's cleanup is done (app/draftScope.ts `onDraftGen`, or a test's own). */
  onCleared?(fn: () => void): () => void;
  /** Whether `e`, from `input`, refused the message before the hand-over (sessions.ts `RefusedSend`): it never reached the agent. */
  refused?(e: unknown): boolean;
  /** Optional core-owned steer queue bridge (item 219b); absent in hosts without a core or tests without one. */
  core?: SteerQueueCore;
}

/** What runs as a held message is handed over (a message with files keeps their record for a restart), and how to take that back. */
type Sent = () => (() => void) | void;

const HOLD_MARK = "agent-hold";
/** Why a send that began before a deliberate sign-out is refused after it (item 377). */
export const SIGNED_OUT = "signed_out";

export function createSteerQueue(d: SteerQueueDeps) {
  /** What each held row sends, by its bubble id, with the number of deliberate sign-outs it was held under. `sent` runs as it is handed
   *  over and may give back how to take that back, for a message refused once its hand-over began. */
  const heldInputs = new Map<string, { id: string; input: SendInput; sent?: Sent; gen: number }>();
  const genOf = d.gen ?? draftGen;
  /** Sessions whose running turn Send now stopped: its end sends the chosen one first and keeps the rest waiting. Each with the number of
   *  deliberate sign-outs it was pressed under, so a sign-out lets go of the signed-out person's and keeps one pressed since. */
  const sendingNow = new Map<string, number>();
  /** Sessions whose Send now interrupt already ended the turn and scheduled `sendHead` on the next tick, so a duplicate
   *  concurrent Send now press on the same row is ignored instead of cancelling it. */
  const sendNowScheduled = new Set<string>();
  /** In-flight `core.hold` calls keyed by bubble id so an immediate `pick` (such as Cmd+Enter steer) waits for the hold to land. */
  const pendingHolds = new Map<string, Promise<void>>();
  const later = d.later ?? ((fn: () => void) => void setTimeout(fn, 0));
  const chatOf = (key: string) => d.store().getState().chats[key];
  // A deliberate sign-out (item 377): its cleanup drops every waiting row (`drafts.cleared`), and the words kept here for them, the
  // signed-out person's, go with them rather than stay in memory. Only what was held under an earlier count goes; a message already taken
  // out to be sent is not here any more and is the drain's (`sendHead`), and one held since is the next person's (CodeRabbit on #1180).
  // Their Send now goes too: the turn it stopped ends as a Stop does, and the next person's waiting messages are not sent by it.
  (d.onCleared ?? onDraftGen)(() => {
    for (const [lid, h] of heldInputs) if (h.gen !== genOf()) heldInputs.delete(lid);
    for (const [id, gen] of sendingNow) if (gen !== genOf()) sendingNow.delete(id);
    sendNowScheduled.clear();
    void d.core?.clear().catch(() => undefined);
  });

  /** The head held message goes out now: the row leaves the queue (moved to the end) before the request, once. */
  const sendHead = async (id: string): Promise<void> => {
    sendNowScheduled.delete(id);
    const key = d.keyOf(id);
    const head = key ? chatOf(key)?.queue?.[0] : undefined;
    if (!key || !head || chatOf(key)?.turn) return;
    const h = heldInputs.get(head);
    heldInputs.delete(head);
    // `leaving` until the hand-over: a deliberate sign-out while the session's files are kept first takes the row at once
    d.store().dispatch({ type: "queue.take", bot: key, id: head, now: Date.now(), ...(h ? { leaving: true } : {}) });
    d.dispatchChat(id, { event: "message.taken", id: head, handover: true });
    // no text kept for it, or the send fails: no turn starts, so no turn.end would ever send the next one
    if (!h) return later(() => void sendHead(id));
    // A deliberate sign-out while it waits to be handed over (the session's files are kept first, sessions.ts `input`; item 377): its words
    // are the signed-out person's and its row has left the queue. `drafts.cleared` takes the row at once (`leaving`), and the message is not
    // handed over (`queue.unsent` then finds no row left), never offered to send again (CodeRabbit on #1180).
    const ended = () => genOf() !== h.gen;
    // Whether the hand-over began, and how to take back the record `sent` keeps of the message's files once it did.
    let handed = false;
    const kept: { undo?: (() => void) | void } = {};
    const handOver = () => {
      handed = true;
      // The record of its files is kept for a restart only now, as it is handed over, and not before the wait for the session's files: a
      // sign-out and a quit during that wait would leave a record that shows the message as sent after a restart, though it never went
      // (CodeRabbit on #1180). From here the message is the agent's, so a sign-out leaves its row.
      kept.undo = h.sent?.();
      d.store().dispatch({ type: "local.handoff", bot: key, id: head });
    };
    try {
      await d.input(id, h.input, () => {
        if (ended()) return SIGNED_OUT;
        // Nothing is awaited between this look and the hand-over.
        handOver();
        return null;
      });
      // and should the send have gone without asking `still`, it went all the same
      if (!handed) handOver();
    } catch (e) {
      // Refused before the hand-over, a sign-out among the reasons: it never reached the agent, so the record its hand-over kept of its files
      // goes too, and a restart does not show it as sent, as for a message with a file refused at once (sessions.ts `routeFile`). One that
      // failed in the hand-over itself may have reached the agent, and keeps its record (CodeRabbit on #1180).
      if (d.refused?.(e)) kept.undo?.();
      // Only a message a sign-out stopped before its hand-over goes without a trace. One handed over before the sign-out may have reached the
      // agent: its row stays, marked as any send that failed is, and nothing sends it again by itself (CodeRabbit on #1180).
      if (ended() && !handed) d.store().dispatch({ type: "queue.unsent", bot: key, id: head });
      else d.store().dispatch({ type: "send.failed", bot: key, id: head, error: errText(e) });
      later(() => void sendHead(id));
    }
  };

  const heldIn = (id: string, lid: string) => {
    const key = d.keyOf(id);
    return key && chatOf(key)?.queue?.includes(lid) && heldInputs.get(lid)?.id === id ? key : null;
  };

  return {
    /** The words kept for the rows that wait now, in the order they were held: for tests. */
    heldTextsForTests: (): string[] => [...heldInputs.values()].map((h) => h.input.text),

    /** Held for agent chats only, while a turn runs or messages already wait. */
    mustHold: (id: string, key: string): boolean => d.isAgent(id) && (!!chatOf(key)?.turn || !!chatOf(key)?.queue?.length),

    /** Holds `i` as row `lid` of session `id`'s chat: `show` puts the row down, `sent` runs once, as it is handed over, and may give back
     *  how to take that back, which runs when the message is refused once its hand-over began. */
    hold(id: string, key: string, lid: string, i: SendInput, show: () => void, sent?: Sent): void {
      if (chatOf(key)?.steering !== HOLD_MARK) d.store().dispatch({ type: "queue.steering", bot: key, id: HOLD_MARK });
      heldInputs.set(lid, { id, input: i, sent, gen: genOf() });
      show();
      // the row reads "Waiting", as a message the agent queued does
      d.dispatchChat(id, { event: "message.queued", id: lid });
      if (d.core?.isCoreBacked(id)) {
        const revert = (why: string) => {
          const cur = heldInputs.get(lid);
          if (!cur) return;
          heldInputs.delete(lid);
          const k = d.keyOf(id);
          if (k) {
            d.store().dispatch({ type: "queue.drop", bot: k, id: lid });
            d.store().dispatch({ type: "ui.draft", bot: k, text: editBack(cur.input.text ?? "", d.draftOf(k)) });
          }
          d.note(id, why);
        };
        const p = d.core
          .hold(id, lid, i.text, i.images ?? [])
          .then((res) => {
            if (res.status === "refused") revert(res.code);
          })
          .catch((e) => revert(errText(e)))
          .finally(() => {
            if (pendingHolds.get(lid) === p) pendingHolds.delete(lid);
          });
        pendingHolds.set(lid, p);
      }
    },

    /** A turn ended. Stop (not Send now) throws away what waited, as the agents themselves do; otherwise the head goes. */
    afterTurn(id: string, stopped: boolean): void {
      // a Send now mark is used by this turn's end, whatever waits: a later real Stop is never read as Send now
      const now = sendingNow.delete(id);
      // Core-backed chats are drained or dropped by the core itself (`agent_chat/live.rs::drain_steer_queue`).
      if (d.core?.isCoreBacked(id)) return;
      const key = d.keyOf(id);
      if (!key || !chatOf(key)?.queue?.length) return;
      if (stopped && !now) {
        for (const lid of [...(chatOf(key)?.queue ?? [])]) {
          heldInputs.delete(lid);
          d.store().dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
          d.dispatchChat(id, { event: "message.dropped", id: lid });
        }
        return;
      }
      if (now) sendNowScheduled.add(id);
      later(() => void sendHead(id));
    },

    /** The core took waiting message `lid` to send after a turn ended (item 219b). */
    onCoreTaken(id: string, lid: string): void {
      const entry = heldInputs.get(lid);
      heldInputs.delete(lid);
      entry?.sent?.();
      const key = d.keyOf(id);
      if (key && chatOf(key)?.queue?.includes(lid)) {
        d.store().dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
      }
    },

    /** The core dropped waiting message `lid` (Stop or deliberate sign-out, item 219b). */
    onCoreDropped(id: string, lid: string): void {
      heldInputs.delete(lid);
      const key = d.keyOf(id);
      if (key && chatOf(key)?.queue?.includes(lid)) {
        d.store().dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
      }
    },

    /** The core failed to hand off waiting message `lid` after a turn ended (item 219b). */
    onCoreFailed(id: string, lid: string, error: string): void {
      heldInputs.delete(lid);
      const key = d.keyOf(id);
      if (!key) return;
      if (chatOf(key)?.queue?.includes(lid)) {
        d.store().dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
      }
      d.store().dispatch({ type: "send.failed", bot: key, id: lid, error });
    },

    /** Restore waiting messages still held in the core for session `id` after adopting a live chat across reload (item 219b). */
    async restoreCore(id: string): Promise<void> {
      if (!d.core?.isCoreBacked(id)) return;
      const items = await d.core.list(id).catch(() => []);
      const key = d.keyOf(id);
      if (!key || !items.length) return;
      if (chatOf(key)?.steering !== HOLD_MARK) d.store().dispatch({ type: "queue.steering", bot: key, id: HOLD_MARK });
      const gen = genOf();
      for (const item of items) {
        d.core.noteId?.(item.id);
        if (heldInputs.has(item.id) || chatOf(key)?.queue?.includes(item.id)) continue;
        const input: SendInput = { kind: "send", id: item.id, text: item.text, ...(item.images.length ? { images: item.images } : {}) };
        heldInputs.set(item.id, { id, input, gen });
        if (!chatOf(key)?.items.some((i) => i.kind === "user" && i.id === item.id)) {
          d.store().dispatch({ type: "local.user", bot: key, id: item.id, text: item.text, now: Date.now(), held: true });
        }
        d.dispatchChat(id, { event: "message.queued", id: item.id });
      }
      d.core.onRestored?.(id, items.map((x) => x.text));
    },

    /** The ↵ ↓ × buttons of a waiting message in session `id`'s chat. */
    async pick(id: string, lid: string, c: "now" | "steer" | "edit" | "delete"): Promise<void> {
      const key = heldIn(id, lid);
      if (!key) return; // already with the agent: the menu offers nothing
      const st = d.store();
      const entry = heldInputs.get(lid);
      if (!entry) return;
      const coreBacked = !!d.core?.isCoreBacked(id);
      if (c === "delete" || c === "edit") {
        const text = entry.input.text ?? "";
        heldInputs.delete(lid);
        st.dispatch({ type: "queue.drop", bot: key, id: lid });
        if (c === "edit") st.dispatch({ type: "ui.draft", bot: key, text: editBack(text, d.draftOf(key)) });
        if (coreBacked) {
          await pendingHolds.get(lid);
          await d.core!.pick(id, lid, c, false).catch(() => undefined);
        }
        return;
      }
      // Deliberate sign-out or account change mid-click: never send, steer, or interrupt on a stale generation.
      if (entry.gen !== genOf()) return;
      // Duplicate Send now press while an earlier Send now already stopped the turn and scheduled sendHead: ignore as a no-op.
      if (c === "now" && (sendingNow.has(id) || sendNowScheduled.has(id))) return;
      // Turn already ended mid-click: never silently auto-send or interrupt; return the message to the composer draft for a deliberate decision (UX E08, #1122).
      if (!chatOf(key)?.turn) {
        const text = entry.input.text ?? "";
        heldInputs.delete(lid);
        st.dispatch({ type: "queue.drop", bot: key, id: lid });
        st.dispatch({ type: "ui.draft", bot: key, text: editBack(text, d.draftOf(key)) });
        d.note(id, t("sq.turnEnded"));
        if (coreBacked) {
          await pendingHolds.get(lid);
          await d.core!.pick(id, lid, "delete", false).catch(() => undefined);
        }
        return;
      }
      if (coreBacked) {
        if (c === "steer" && !d.steers(id)) return;
        await pendingHolds.get(lid);
        if (entry.gen !== genOf()) return;
        let outcome: QueuePickOutcome;
        try {
          outcome = await d.core!.pick(id, lid, c, d.steers(id));
        } catch (e) {
          d.note(id, errText(e));
          return;
        }
        switch (outcome.status) {
          case "turn_ended": {
            // Core confirmed turn ended atomically under its gate (#1122): return text to composer without sending or interrupting.
            const text = outcome.text || entry.input.text || "";
            heldInputs.delete(lid);
            st.dispatch({ type: "queue.drop", bot: key, id: lid });
            st.dispatch({ type: "ui.draft", bot: key, text: editBack(text, d.draftOf(key)) });
            d.note(id, t("sq.turnEnded"));
            return;
          }
          case "removed":
            heldInputs.delete(lid);
            st.dispatch({ type: "queue.drop", bot: key, id: lid });
            return;
          case "interrupt":
            st.dispatch({ type: "queue.front", bot: key, id: lid });
            sendingNow.set(id, genOf());
            return;
          case "front":
            st.dispatch({ type: "queue.front", bot: key, id: lid });
            return;
          case "steered":
            entry.sent?.();
            heldInputs.delete(lid);
            st.dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
            return;
          case "not_found":
          case "stale_gen":
          case "unsupported":
            return;
        }
      }
      if (c === "now") {
        st.dispatch({ type: "queue.front", bot: key, id: lid });
        // one Stop, however often it is pressed; the stopped turn's end sends this one first
        if (sendingNow.has(id)) return;
        const gen = genOf();
        sendingNow.set(id, gen);
        await d.input(id, { kind: "interrupt" }).catch((e) => {
          // only its own mark: after a sign-out, the next person's Send now may hold the session's
          if (sendingNow.get(id) === gen) sendingNow.delete(id);
          d.note(id, errText(e));
        });
        return;
      }
      // Steer: the agent's own mid-turn input, text only; with pictures, it stays queued to go out next after the running turn
      if (!d.steers(id)) return;
      if (entry.input.images?.length) {
        st.dispatch({ type: "queue.front", bot: key, id: lid });
        return;
      }
      try {
        await d.input(id, { kind: "steer", id: lid, text: entry.input.text });
        // a held file row steers in as its words (they name the saved copy), so its bubble's record is kept now, as sendHead keeps it
        entry.sent?.();
        heldInputs.delete(lid);
        // with the agent now: no longer held, "Waiting" until the agent says it took it
        st.dispatch({ type: "queue.take", bot: key, id: lid, now: Date.now() });
      } catch {
        st.dispatch({ type: "queue.front", bot: key, id: lid });
      }
    },
  };
}
