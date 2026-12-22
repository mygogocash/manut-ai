import { MASK } from "../lib/secrets";
import type { WindowBridge } from "./bridge";
import { createIntentRunner, type IntentRunner, type Outcome } from "./intentRunner";
import { byteLength, LIMITS, type AskShown, type ClarificationPayload, type Receipt, type Result, type Snapshot, type ViewItem } from "./protocol";
import type { ViewState } from "./viewClient";
import type { CoreSendOutcome, CoreStopOutcome } from "./coreFeed";
import type { WindowDraft } from "./windowDraft";

export { DEADLINE_MS, SETTLE_MS, type Outcome } from "./intentRunner";

// What a person does in a lane's window, as checked intents for main to carry out (item 163g, docs/second-window.md "A small shell
// bridge, not arbitrary remote method calls"). Nothing here sends a message, stops an agent or answers an ask: it asks main to, through
// the shell's mailbox, and then reads what became of the request. The composer's words are the owner's draft: they are passed to main
// as typed, and a move back to main finds them there.
//
// While main is not answering (its page reloads or crashed), Send and Stop go through the core instead (item 221d, `coreFeed.ts`), the
// shell's one path for each, so neither waits on main; the words main has not taken are kept on this computer (`windowDraft.ts`) and go
// to main once it answers.
//
// A message goes once. Each action is one operation with an id of its own; a press while one is going is no second operation; an intent the
// shell refuses before it queued it, or main refuses before it began, had no effect and may be made again against what the view now
// holds; and an outcome nobody can know (the answer was lost, or main did not finish in time) is never tried again by itself.
// This module imports nothing of the owner, so it is part of a secondary's page.

/** Typing reaches main this long after the last key, so a burst of keys is one draft intent and not one for each. Each one is a new view
 *  of the lane that main publishes. */
export const DRAFT_MS = 300;
/** And at least this often while the person keeps typing, so a window that goes loses at most this much of what was typed. */
export const DRAFT_MAX_MS = 1_500;
/** How long a return waits for the words in the box to reach main before it gives up and leaves the lane where it is. */
export const FLUSH_MS = 3_000;
/** The most the box holds, which is what main's own draft keeps (app/drafts.ts, held equal by laneActions.test.ts). */
export const MAX_DRAFT_CHARS = 20_000;

/** The room an intent takes besides its action: its kind, its operation id and deadline, and the identity of the snapshot it was made
 *  against, whose lane id may take six bytes a character once escaped. That is 1,047 bytes at most today (laneActions.test.ts measures
 *  it), so this holds back twice the kilobyte it nearly fills: an answer that fits here fits the intent the shell decodes (`intentBytes`). */
export const INTENT_ENVELOPE_BYTES = 2 * 1024;

/** Whether an answer to the ask `row` fits one intent whole (item 265b), counted as the shell counts it: the action's JSON in UTF-8 bytes.
 *  An interview's own words are bounded one field at a time (`MAX_DRAFT_CHARS`), and sixteen fields are not bounded together, so the card
 *  keeps Submit off and says why rather than send what the shell would refuse as too large. A card drawn from the core takes the same
 *  bound, so an interview is answered the same way whichever path it goes by. */
export function answerFits(row: { readonly itemId: string; readonly requestId: string } & AskShown, payload: ClarificationPayload): boolean {
  const action = { kind: "clarification-response", itemId: row.itemId, requestId: row.requestId, renderReceipt: row.renderReceipt, presentationVersion: row.presentationVersion, ...payload };
  return byteLength(JSON.stringify(action)) <= LIMITS.intentBytes - INTENT_ENVELOPE_BYTES;
}

/** Whether words carry the mask (`MASK`, what main's view shows in place of a key). Main's copy of its draft in a view carries it where
 *  it hid something, and a copy that does is for reading only (item 163o): neither this window's box nor main's owner lets it be written
 *  back or sent, since the mask would replace the key it stands for. One predicate for both halves, so they cannot disagree. */
export const carriesMask = (words: string): boolean => words.includes(MASK);

/** What a person is told beside the box, by the key `second.note*` of its words. */
export type BoxNote = "not_sent" | "unconfirmed" | "not_saved" | "not_kept" | "nothing_to_stop" | "return_failed" | "held_full" | "not_stopped" | "stop_unconfirmed" | "turn_ended" | "no_room";
/** What a person is told beside an ask's buttons. */
export type AskNote = "not_taken" | "unconfirmed";

export interface LaneState {
  /** What the box shows. Typed here, and held by main as the lane's draft. */
  readonly text: string;
  /** A send is going: Send is not offered again until it ends, so a second press is no second message. */
  readonly sending: boolean;
  readonly stopping: boolean;
  /** Return was asked for and main took it: the window is about to close. */
  readonly returning: boolean;
  readonly note: BoxNote | null;
  /** The asks whose answer is going. */
  readonly answering: readonly string[];
  readonly askNotes: Readonly<Record<string, AskNote>>;
  /** The draft in the first view carries the mask, so it holds a key this window is not shown. What the box shows is a copy for reading
   *  (item 163o): typing, a Design note and Send are off, and nothing is passed to main as the draft, so the mask never replaces the key.
   *  The words stay in main, which sends the real ones when the lane is back there. */
  readonly locked: boolean;
}

export interface LaneActions {
  getState(): LaneState;
  subscribe(listener: () => void): () => void;
  /** The box's text changed. Held here at once, and passed on to main as the draft shortly. */
  type(text: string): void;
  /** Adds words after what is in the box, as a paragraph of their own, and says whether the box had room for them. Nothing is sent: they are
   *  the box's words like any other, which the person reads, changes and sends when they choose (a Design note from the pane, item 163h). */
  append(words: string): boolean;
  /** Sends the box's words. One at a time: a press while a send is going does nothing. */
  send(): Promise<Outcome>;
  stop(): Promise<Outcome>;
  /** Answers an ask, an approval or a question, with one of the choices it offers, or a structured clarification payload (multi-pick
   *  `choiceIds` or interview `answers`, item 265b). `shown` is the presentation the person pressed on, as its card drew it: the answer is
   *  made only while the view still holds the ask with exactly that receipt and version, on the first attempt and on every retry, so a press
   *  is never carried over to an ask main revised since (it ends as `not_available`, with nothing sent). One at a time for each ask. `text`
   *  is the person's own words, for a question's text option only (item 265); main refuses words with any other choice. */
  answer(itemId: string, shown: AskShown, choice: string | ClarificationPayload, text?: string): Promise<Outcome>;
  /** Puts a message the window held for main back in the box (item 221e): `words` are checked for room first, and only then is the core
   *  asked (`take`) to give it back, so words taken back are never lost. False when there was no room or the core did not give it back. */
  putBack(words: string, take: () => Promise<string | null>): Promise<boolean>;
  /** Passes on any words not yet held by main, then asks main to give the lane back. The lane is not returned when the words could not be
   *  passed on, since the window would take them with it. */
  giveBack(): Promise<Outcome>;
  /** Ends the timers. The words typed and not yet passed on are not sent from here once it is called. */
  dispose(): void;
}

interface LaneActionsDeps {
  readonly client: {
    getSnapshot(): ViewState;
    send(input: unknown): Promise<Result<Receipt>>;
    resync(): Promise<void>;
  };
  /** For reading the receipt of an intent that was queued. */
  readonly bridge: Pick<WindowBridge, "receipt">;
  /** What main held as the lane's draft in the first view this page got, which is what the box starts with. After that the box is the
   *  only thing that changes it, so a later view's words (which main masks) are never taken back into the box. When it carries the mask
   *  the box is locked (`LaneState.locked`), and nothing typed here is ever passed on as the draft. */
  readonly draft: string;
  readonly now?: () => number;
  /** The one runner of the window's intents. The pane beside the lane shares it, so that the window's operation ids count up together and its
   *  intents go in their turn; a lane that has no pane makes its own. */
  readonly runner?: IntentRunner;
  /** Called before the lane is asked back, after the words in the box have reached main: what else the window holds that main does not, which
   *  is the pane's unsaved edit. False when it could not be passed on, and then the lane is not returned, since the window would take it. */
  readonly beforeReturn?: () => Promise<boolean>;
  /** The lane's own reading of the core (item 221d): while `away` says main is not answering, Send and Stop go through it, the one path
   *  main's own take in the shell, so neither waits on main's page. None for a window with no core to read. */
  readonly core?: { send(text: string): Promise<CoreSendOutcome>; stopTurn(): Promise<CoreStopOutcome> } | null;
  /** Whether main is not answering now, read at the moment of each press. */
  readonly away?: () => boolean;
  /** Told when a send through the core was held for main, or may have been (its answer was lost), so the list of held messages is read
   *  again (item 221e, `heldSends.ts`). */
  readonly onHeld?: () => void;
  /** Where the words main has not taken yet are kept, so a reload of either page loses none (`windowDraft.ts`). None in a test that
   *  keeps nothing. */
  readonly kept?: WindowDraft | null;
}

const none: readonly string[] = Object.freeze([]);
const noNotes: Readonly<Record<string, AskNote>> = Object.freeze({});

/** The ask rows of a view, by their item id. */
function askOf(snapshot: Snapshot, itemId: string): Extract<ViewItem, { kind: "ask" }> | null {
  if (snapshot.view.kind !== "lane") return null;
  const row = snapshot.view.items.find((i) => i.kind === "ask" && i.itemId === itemId);
  return row && row.kind === "ask" ? row : null;
}

export function createLaneActions(deps: LaneActionsDeps): LaneActions {
  const { client, bridge } = deps;
  const now = deps.now ?? Date.now;
  const runner = deps.runner ?? createIntentRunner({ client, bridge, now });
  const run = runner.run;

  const locked = carriesMask(deps.draft);
  // Words typed here that main never took (its page was away), kept on this computer (item 221d): newer than main's draft, so the box
  // starts with them and passes them on. Never over a draft that carries the mask, which is for reading only.
  const keptWords = locked ? null : (deps.kept?.read() ?? null);
  const first = keptWords !== null && !carriesMask(keptWords) ? keptWords.slice(0, MAX_DRAFT_CHARS) : deps.draft;
  let state: LaneState = Object.freeze({ text: first, sending: false, stopping: false, returning: false, note: null, answering: none, askNotes: noNotes, locked });
  const listeners = new Set<() => void>();
  const set = (patch: Partial<LaneState>) => {
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn();
  };

  // The words main holds as the draft, as far as this page knows: null when that is not known (a send has just used them up). Typed words
  // that differ from it are on their way.
  let held: string | null = deps.draft;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // when the words in the box first differed from what main holds, while the person has not paused: a draft goes by `DRAFT_MAX_MS` from it
  let typingSince: number | null = null;
  let giving = false;
  let pumping: Promise<boolean> | null = null;
  let failures = 0;
  let disposed = false;
  // whether the last copy of the box's words was kept on this computer
  let keptOk = false;
  /** Keeps the words main does not hold yet, and clears the copy once it holds exactly what the box shows. */
  const keep = () => {
    if (disposed || state.locked || !deps.kept) return;
    if (held !== null && state.text === held) {
      deps.kept.clear();
      keptOk = true;
    } else keptOk = deps.kept.write(state.text);
  };
  /** Whether a press now goes through the core: main is not answering, and the window reads the core. Read at the press. */
  // The client's own state is read too (item 221f): the shell says main is away the moment its page begins loading, and a press must not
  // wait for the screen to draw that before it takes the core's path.
  const away = () => !!deps.core && (!!deps.away?.() || !client.getSnapshot().ready);
  /** The core's number of the turn main's view shows running (item 221f), which a Stop through main names. */
  const shownTurn = (): number | undefined => {
    const view = client.getSnapshot().snapshot?.view;
    return view?.kind === "lane" ? view.turn : undefined;
  };

  // ---- the box --------------------------------------------------------------------------------------------------------

  const dirty = () => held === null || state.text !== held;
  const schedule = (ms: number) => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      typingSince = null;
      void pump();
    }, ms);
  };
  /** Another key: the draft goes after a pause, or by the longest wait since the person started typing. */
  const typed = () => {
    if (disposed) return;
    typingSince ??= now();
    clearTimeout(timer);
    timer = undefined;
    schedule(Math.max(0, Math.min(DRAFT_MS, typingSince + DRAFT_MAX_MS - now())));
  };

  /** Passes the box's words to main as the draft until main holds what the box shows. False when it could not. */
  function pump(): Promise<boolean> {
    if (pumping) return pumping;
    const work = (async () => {
      while (!disposed && !state.sending && dirty()) {
        const words = state.text;
        const outcome = await run(() => ({ kind: "draft", text: words }));
        if (outcome.kind === "done") {
          held = words;
          failures = 0;
          if (state.note === "not_saved") set({ note: null });
          keep();
          continue;
        }
        // The draft is the same words however often it is set, so setting it again is safe, unlike a send. A window that is not answering
        // is tried again every second, and said so once it has failed a few times in a row.
        failures += 1;
        // while main is away and the words are kept on this computer they are not lost, and the waiting banner says main is away
        if (failures >= 3 && state.note !== "not_saved" && !(away() && keptOk)) set({ note: "not_saved" });
        schedule(1000);
        return false;
      }
      return !dirty();
    })().finally(() => {
      pumping = null;
    });
    pumping = work;
    return work;
  }

  /** Waits, for at most `FLUSH_MS`, for main to hold the words in the box. */
  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    typingSince = null;
    let give: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => (give = setTimeout(() => resolve(false), FLUSH_MS)));
    // a pump that is going is awaited, and one more is started for words typed while it ran
    const settled = (async () => {
      for (let round = 0; round < 3; round++) {
        if (!(await pump())) return false;
        if (!dirty()) return true;
      }
      return !dirty();
    })();
    return Promise.race([settled, limit]).finally(() => clearTimeout(give));
  }

  /** A send while main is away, through the core: what became of it is said as the core said it, and a lost answer is never sent again
   *  by itself; the person may press Send again knowingly, which is a new send. */
  async function sendThroughCore(words: string): Promise<Outcome> {
    const said = await deps.core!.send(words);
    const outcome: Outcome = said === "held" ? { kind: "done" } : said === "unconfirmed" ? { kind: "unknown" } : { kind: "unavailable" };
    // a page that went meanwhile changes nothing (rule 1)
    if (disposed) return outcome;
    if (said === "held") {
      // the core holds the words for main (item 221e), and the window lists them where they can be taken back, so the box is cleared
      held = null;
      set({ sending: false, ...(state.text === words ? { text: "" } : {}) });
      keep();
      deps.onHeld?.();
    } else {
      set({ sending: false, note: said === "full" ? "held_full" : said === "unconfirmed" ? "unconfirmed" : "not_sent" });
      // a send whose answer was lost may be held: the list is read again, and says so if it is
      if (said === "unconfirmed") deps.onHeld?.();
    }
    schedule(0);
    return outcome;
  }

  /** A Stop while main is away, through the core, of the turn the window shows running (item 221e). */
  async function stopThroughCore(): Promise<Outcome> {
    const said = await deps.core!.stopTurn();
    const notes: Record<CoreStopOutcome, BoxNote | null> = { stopped: null, nothing_to_stop: "nothing_to_stop", ended: "turn_ended", unconfirmed: "stop_unconfirmed", not_stopped: "not_stopped", unavailable: "not_stopped" };
    if (!disposed) set({ stopping: false, note: notes[said] });
    return said === "stopped" ? { kind: "done" } : said === "unconfirmed" ? { kind: "unknown" } : { kind: "unavailable" };
  }

  /** Whether `words` fit after what the box holds, as `append` would put them. */
  const fits = (words: string) => (state.text.trim() ? `${state.text.trimEnd()}\n\n${words}` : words).length <= MAX_DRAFT_CHARS;

  const actions: LaneActions = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    type(text) {
      if (state.locked) return;
      const words = text.length > MAX_DRAFT_CHARS ? text.slice(0, MAX_DRAFT_CHARS) : text;
      if (words === state.text) return;
      // a note about the last send is about words that are not the words in the box any more
      set({ text: words, ...(state.note === "not_sent" || state.note === "unconfirmed" || state.note === "held_full" || state.note === "no_room" ? { note: null } : {}) });
      keep();
      typed();
    },
    append(words) {
      if (disposed || state.locked || !words) return false;
      if (!fits(words)) return false;
      actions.type(state.text.trim() ? `${state.text.trimEnd()}\n\n${words}` : words);
      return true;
    },
    async putBack(words, take) {
      // checked before the core is asked, so words taken back always have room in the box and are never lost between the two
      if (disposed || state.locked || !fits(words)) {
        if (!disposed) set({ note: state.locked ? "not_sent" : "no_room" });
        return false;
      }
      const back = await take();
      if (disposed || back === null) return false;
      // what the core gave back is what goes in the box; typed words since stay ahead of it
      if (!actions.append(back)) {
        set({ note: "no_room" });
        return false;
      }
      return true;
    },
    async send() {
      const words = state.text;
      if (state.sending || state.locked || !words.trim()) return { kind: "unavailable" };
      set({ sending: true, note: null });
      clearTimeout(timer);
      timer = undefined;
      typingSince = null;
      // While main is away the words go through the core (item 221d), and do not wait for a draft main cannot take now
      if (away()) return sendThroughCore(words);
      // the draft in flight, if any, ends first: it is the same words, and main's send uses the draft up
      if (pumping) await pumping;
      const outcome = await run(() => ({ kind: "send", text: words }));
      // Main's page began loading while this went (item 221f): the shell refused it before recording anything, so it reached nobody, and
      // this one press goes the core's way once. A refusal that came while main answers stays a refusal, and nothing goes twice.
      if (outcome.kind === "refused" && outcome.reason === "not_available" && !disposed && away()) return sendThroughCore(words);
      if (outcome.kind === "done") {
        // words typed since are the person's own and stay; the words that went are cleared, from the box and, by the next pump, from main
        held = null;
        set({ sending: false, ...(state.text === words ? { text: "" } : {}) });
        keep();
      } else {
        set({ sending: false, note: outcome.kind === "unknown" ? "unconfirmed" : "not_sent" });
      }
      schedule(0);
      return outcome;
    },
    async stop() {
      if (state.stopping) return { kind: "unavailable" };
      set({ stopping: true, note: null });
      if (away()) return stopThroughCore();
      // The Stop names the turn main's view showed at the press (item 221f), taken now and never read again on a retry, so main stops that
      // turn and no later one, as the core's own check does.
      const turn = shownTurn();
      const outcome = await run(() => (turn === undefined ? { kind: "interrupt" } : { kind: "interrupt", turn }));
      if (disposed) return outcome;
      // refused by the shell while main's page began loading: nothing reached main, so this press goes to the core once
      if (outcome.kind === "refused" && outcome.reason === "not_available" && away()) return stopThroughCore();
      // Main refuses a Stop that stopped nothing. One that named a turn the window was shown running was refused because that very turn
      // no longer runs, which is what the window says, whether or not another has begun since; one that named none found nothing running.
      const refused = outcome.kind === "refused" && outcome.reason === "not_available";
      set({ stopping: false, note: !refused ? null : turn !== undefined ? "turn_ended" : "nothing_to_stop" });
      return outcome;
    },
    async answer(itemId, shown, choice, text = "") {
      if (state.answering.includes(itemId)) return { kind: "unavailable" };
      const { [itemId]: _gone, ...rest } = state.askNotes;
      set({ answering: [...state.answering, itemId], askNotes: rest });
      // Made from the ask as the view shows it when its turn comes, and only while that is still the presentation the person pressed on: an
      // ask that is no longer open, no longer offers the choice, or that main published again with another receipt or version since is no
      // answer at all. The last holds on every retry too: a refusal for an older view makes the intent again against the view read again
      // (`intentRunner.ts`), and that view may hold a revised ask, a pick on whose old words must never be sent as a pick on its new ones
      // (item 265b: "Staging" in place of "Prod", Allow once on `pnpm test` in place of one on `pnpm test && rm -rf ~`).
      const outcome = await run((view) => {
        const row = askOf(view, itemId);
        if (!row || row.state !== "open") return null;
        if (row.renderReceipt !== shown.renderReceipt || row.presentationVersion !== shown.presentationVersion) return null;
        const base = { itemId: row.itemId, requestId: row.requestId, renderReceipt: shown.renderReceipt, presentationVersion: shown.presentationVersion };
        if (typeof choice === "string") {
          if (row.multi || row.questions || !row.options.some((o) => o.id === choice)) return null;
          // a question carries the words typed for its text option, and nothing for a choice (item 265)
          return row.askKind === "clarification" ? { kind: "clarification-response", ...base, choiceId: choice, text } : { kind: "approval-response", ...base, choiceId: choice };
        }
        if (row.askKind !== "clarification") return null;
        if ("answers" in choice) {
          if (!row.questions || choice.answers.length === 0) return null;
          const byQ = new Map(row.questions.map((q) => [q.id, q]));
          if (!choice.answers.every((entry) => {
            const q = byQ.get(entry.questionId);
            return !!q && entry.choiceIds.every((id) => q.options.some((o) => o.id === id));
          })) return null;
          return { kind: "clarification-response", ...base, answers: choice.answers };
        }
        if ("choiceIds" in choice) {
          if (!row.multi || choice.choiceIds.length === 0 || !choice.choiceIds.every((id) => row.options.some((o) => o.id === id))) return null;
          return { kind: "clarification-response", ...base, choiceIds: choice.choiceIds, text: choice.text };
        }
        if (row.multi || row.questions || !row.options.some((o) => o.id === choice.choiceId)) return null;
        return { kind: "clarification-response", ...base, choiceId: choice.choiceId, text: choice.text };
      });
      const answering = state.answering.filter((id) => id !== itemId);
      // an answer that was carried out needs no note: the ask's own row says what became of it
      set({ answering, askNotes: outcome.kind === "done" ? state.askNotes : { ...state.askNotes, [itemId]: outcome.kind === "unknown" ? "unconfirmed" : "not_taken" } });
      return outcome;
    },
    async giveBack() {
      // one return however often it is pressed: the first is going, or main has taken it
      if (state.returning || giving) return { kind: "unavailable" };
      giving = true;
      try {
        set({ note: null });
        // the words in the box reach main first: the window takes whatever is not there with it
        if (!(await flush())) {
          set({ note: "not_saved" });
          return { kind: "unavailable" };
        }
        // and so does an edit of a file, which main holds in its buffer and must hold whole before the lane goes
        if (deps.beforeReturn && !(await deps.beforeReturn())) {
          set({ note: "not_kept" });
          return { kind: "unavailable" };
        }
        const outcome = await run(() => ({ kind: "return" }));
        if (outcome.kind === "done") set({ returning: true });
        else set({ note: "return_failed" });
        return outcome;
      } finally {
        giving = false;
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      timer = undefined;
      listeners.clear();
      // A runner made here is this page's own and ends with it: the poll for a receipt still pending stops (item 163o). One that was lent is
      // its owner's to end, since the pane beside the lane runs on it too.
      if (!deps.runner) runner.dispose();
    },
  };
  // words kept from before that main does not hold go to it as the draft at once
  if (dirty()) schedule(0);
  return actions;
}
