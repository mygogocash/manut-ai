import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { showsCode, type CodeView } from "../code/viewChoice";
import { t, type Key } from "../i18n";
import { composing } from "../lib/ime";
import type { WindowBridge } from "./bridge";
import { askKey, CLOSING_NOTES, withCore, type CoreAskNote, type CoreFeed, type FeedState, type HeldView } from "./coreFeed";
import { createHeldSends, type HeldList, type HeldSends } from "./heldSends";
import { useSavedCodeView } from "./codeViewRead";
import { createIntentRunner, type IntentRunner } from "./intentRunner";
import { createLaneActions, MAX_DRAFT_CHARS, type AskNote, type BoxNote, type LaneActions, type LaneState } from "./laneActions";
import { createPaneActions, type PaneActions } from "./paneActions";
import { createWindowDraft } from "./windowDraft";
import { PaneView } from "./PaneView";
import { onCloseRequest } from "./secondaryMenu";
import type { Receipt, Result, Snapshot, ViewItem } from "./protocol";
import { OWN_WORDS } from "./types";
import type { ViewState } from "./viewClient";

type LaneSnapshot = Extract<Snapshot["view"], { kind: "lane" }>;
type AskRow = Extract<ViewItem, { kind: "ask" }>;

// The words of each note, by key: every one is in all four dictionaries (i18n/<lang>/second.ts).
const BOX_NOTES: Record<BoxNote, Key> = {
  not_sent: "second.noteNotSent",
  unconfirmed: "second.noteUnconfirmed",
  not_saved: "second.noteNotSaved",
  not_kept: "second.fileNotKept",
  nothing_to_stop: "second.noteNothingToStop",
  return_failed: "second.noteReturnFailed",
  held_full: "second.noteHeldFull",
  not_stopped: "second.noteNotStopped",
  stop_unconfirmed: "second.noteStopUnconfirmed",
  turn_ended: "second.noteTurnEnded",
  no_room: "second.noteNoRoom",
};
const ASK_NOTES: Record<AskNote, Key> = { not_taken: "second.askNotTaken", unconfirmed: "second.askUnconfirmed" };
// What the window says of an answer it sent through the core (item 221c): the card's own words where main's card says the same.
const CORE_NOTES: Record<CoreAskNote, Key> = {
  elsewhere: "card.answeredElsewhere",
  gone: "rt.ask.gone",
  undelivered: "card.notDelivered",
  not_taken: "second.askNotTaken",
  unconfirmed: "second.askCoreUnconfirmed",
};

/** How one card is answered, and where its answer is: through main (`LaneActions`), or, while main is not answering and the card was drawn
 *  from the core, through the core itself (item 221c). `closed` takes its buttons away: the core said it is over. */
interface AskHow {
  readonly busy: boolean;
  readonly note: Key | null;
  readonly closed: boolean;
  readonly waiting: boolean;
  answer(choiceId: string, text?: string): void;
}

/** The window's own reading of the core while its rows are drawn (item 221c): what it holds, and its answer through the core. */
interface CoreCards {
  readonly state: FeedState;
  readonly answer: CoreFeed["answer"];
  /** Reads the page before the oldest row drawn (item 221h). */
  readonly showOlder: CoreFeed["showOlder"];
}

/** One ask as a card with its buttons: the card's title, the whole of what it asks for, and the choices main offers the window, in the words
 *  main gave them. An ask that is going or settled has no buttons and says which. Everything drawn is text, and nothing of the action is cut. */
function AskCard({ row, how, words, setWords }: { row: AskRow; how: AskHow; words: string; setWords(words: string): void }) {
  const { busy, note, waiting } = how;
  // An answer disables the buttons that were just pressed, and one the core says is over takes them away: focus goes to the title first
  // (CodeRabbit on #969), so a keyboard user is never left on a control that is gone.
  const title = useRef<HTMLHeadingElement>(null);
  const answer = (choiceId: string, text?: string) => {
    title.current?.focus();
    how.answer(choiceId, text);
  };
  // a question's own words (item 265): typed here and sent with its text option, kept while an answer that was not taken is tried again
  const question = row.askKind === "clarification";
  const own = question ? row.options.find((o) => o.id === OWN_WORDS) : undefined;
  return (
    <li className="lane-row lane-ask" data-testid="second-ask" data-state={row.state} data-item={row.itemId}>
      <h2 ref={title} tabIndex={-1} className="lane-ask-title">
        {row.title}
      </h2>
      {row.exactAction && (
        <pre className="lane-ask-action" data-testid="second-ask-action">
          {row.exactAction}
        </pre>
      )}
      {row.state === "open" && !how.closed && (
        <div className="lane-ask-choices" role="group" aria-label={t("second.askChoices")}>
          {row.options
            .filter((option) => !(question && option.id === OWN_WORDS))
            .map((option) => (
              <button
                key={option.id}
                type="button"
                // Allow once is the card's one filled button, as main's card draws it; every other choice is quiet (item 265)
                className={`lane-act${!question && option.id === "once" ? " primary" : ""}`}
                disabled={busy || waiting}
                data-testid={`second-ask-${option.id}`}
                onClick={() => answer(option.id)}
              >
                {option.label}
              </button>
            ))}
        </div>
      )}
      {row.state === "open" && !how.closed && own && (
        <form
          className="lane-ask-own"
          onSubmit={(e) => {
            e.preventDefault();
            if (words.trim()) answer(OWN_WORDS, words.trim());
          }}
        >
          <input
            className="lane-input"
            value={words}
            maxLength={MAX_DRAFT_CHARS}
            disabled={busy || waiting}
            placeholder={own.label}
            aria-label={own.label}
            data-testid="second-ask-words"
            onChange={(e) => setWords(e.target.value)}
            // Return while an input method is composing picks the word, never sends the answer
            onKeyDown={(e) => {
              if (e.key === "Enter" && composing(e)) e.preventDefault();
            }}
          />
          <button type="submit" className="lane-act primary" disabled={busy || waiting || !words.trim()} data-testid="second-ask-answer">
            {t("card.answer")}
          </button>
        </form>
      )}
      {row.state === "pending" && (
        <p className="lane-ask-state" role="status" data-testid="second-ask-pending">
          {t("second.askPending")}
        </p>
      )}
      {row.state === "settled" && (
        <p className="lane-ask-state" data-testid="second-ask-settled">
          {t("second.askSettled", { choice: row.options[0]?.label ?? "" })}
        </p>
      )}
      {note && (
        <p className="lane-note" role="alert" data-testid="second-ask-note">
          {t(note)}
        </p>
      )}
    </li>
  );
}

/** The lane's transcript: the rows main sent, in order, as text, with each ask where it came in the conversation. Newest at the foot, and
 *  the list follows it while the person is at the foot, and stays where they scrolled to otherwise. */
function Transcript({ view, state, waiting, actions, core }: { view: LaneSnapshot; state: LaneState; waiting: boolean; actions: LaneActions; core: CoreCards | null }) {
  // A card the window drew from the core while main is not answering is answered through the core (item 221c), bound to the generation it
  // was drawn with; every other card goes through main, and waits while main does not answer.
  const howOf = (row: AskRow): AskHow => {
    if (core?.state.asks.has(row.itemId)) {
      const key = askKey(row.itemId, row.presentationVersion);
      const said = core.state.answers.notes[key];
      return {
        busy: core.state.answers.answering.includes(key),
        note: said ? CORE_NOTES[said] : null,
        closed: !!said && CLOSING_NOTES.has(said),
        waiting: false,
        answer: (choiceId, text) => void core.answer(row.itemId, choiceId, text),
      };
    }
    const said = state.askNotes[row.itemId];
    return { busy: state.answering.includes(row.itemId), note: said ? ASK_NOTES[said] : null, closed: false, waiting, answer: (choiceId, text) => void actions.answer(row.itemId, choiceId, text) };
  };
  // The words typed for an ask live here, not in the card, so a card that is drawn from the other source keeps them (CodeRabbit on
  // #969). Main counts an ask's `presentationVersion` from 1 and the core stamps its own `ask_gen`, so the two differ for one ask and
  // the version is compared only within one source: the same source with a new version is a replaced ask, and starts empty.
  const [typed, setTyped] = useState<Record<string, { source: string; version: number; words: string }>>({});
  const sourceOf = (row: AskRow) => (core?.state.asks.has(row.itemId) ? "core" : "main");
  const wordsOf = (row: AskRow) => {
    const kept = typed[row.itemId];
    return kept && (kept.source !== sourceOf(row) || kept.version === row.presentationVersion) ? kept.words : "";
  };
  // An ask that is no longer in the list leaves no words behind, and the words of one that moved to the other source are stamped with
  // the new source and version, so a later replacement by that source is told apart from the move.
  useEffect(() => {
    const asks = new Map(view.items.flatMap((i) => (i.kind === "ask" ? [[i.itemId, i] as const] : [])));
    setTyped((now) => {
      let changed = false;
      const next: typeof now = {};
      for (const [k, kept] of Object.entries(now)) {
        const row = asks.get(k);
        if (!row) {
          changed = true;
          continue;
        }
        const source = sourceOf(row);
        if (kept.source !== source) {
          changed = true;
          next[k] = { source, version: row.presentationVersion, words: kept.words };
        } else if (kept.version !== row.presentationVersion) {
          // The same source published a new version: the ask was replaced, and the old words (already hidden by `wordsOf`) must not
          // come back as the replacement's draft when it later moves to the other source (CodeRabbit on #1016).
          changed = true;
        } else next[k] = kept;
      }
      return changed ? next : now;
    });
    // sourceOf reads `core`, which is a dependency
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [view.items, core]);
  const list = useRef<HTMLOListElement>(null);
  const atFoot = useRef(true);
  // The first row and the height before an older page came, so the rows the person was reading stay where they were when a page is put
  // above them (item 221h).
  const above = useRef<{ first: string | undefined; height: number }>({ first: undefined, height: 0 });
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const first = view.items[0]?.itemId;
    if (atFoot.current) el.scrollTop = el.scrollHeight;
    else if (above.current.height > 0 && above.current.first !== undefined && first !== above.current.first) el.scrollTop += el.scrollHeight - above.current.height;
    above.current = { first, height: el.scrollHeight };
  }, [view.items]);
  return (
    <ol
      ref={list}
      className="lane-rows"
      aria-label={t("second.transcript")}
      data-testid="second-transcript"
      onScroll={(e) => {
        const el = e.currentTarget;
        atFoot.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        // at the top, the page before what is drawn is read, as main's Show older is (item 221h); a failed read waits for its button
        if (el.scrollTop < 48 && core?.state.canOlder && core.state.olderRead === "idle") void core.showOlder();
      }}
    >
      {view.hasMore && view.offset > 0 && (
        <li className="lane-older" data-testid="second-older">
          {t("second.older", { n: view.offset })}
        </li>
      )}
      {/* what the window's own reading of the core could not draw (item 221c): said, never left as a silent gap */}
      {core?.state.canOlder || core?.state.olderRead === "reading" ? (
        <li className="lane-older" data-testid="second-older-page" data-state={core.state.olderRead}>
          {core.state.olderRead !== "idle" && (
            <p role={core.state.olderRead === "failed" ? "alert" : "status"} data-testid="second-older-line">
              {t(core.state.olderRead === "failed" ? "second.olderFailed" : "second.olderReading")}
            </p>
          )}
          {/* aria-disabled, not disabled, while a page is read, so focus stays on the button that was pressed */}
          <button type="button" className="lane-act" aria-disabled={core.state.olderRead === "reading" || undefined} data-testid="second-older-show" onClick={() => void core.showOlder()}>
            {t(core.state.olderRead === "failed" ? "second.olderAgain" : "second.olderShow")}
          </button>
        </li>
      ) : (
        core?.state.older === "in_main" && (
          <li className="lane-older" role="status" data-testid="second-older-in-main">
            {t("second.olderInMain")}
          </li>
        )
      )}
      {core?.state.cut && (
        <li className="lane-older" role="status" data-testid="second-feed-cut">
          {t("second.feedCut")}
        </li>
      )}
      {view.items.map((row) =>
        row.kind === "ask" ? (
          <AskCard key={row.itemId} row={row} how={howOf(row)} words={wordsOf(row)} setWords={(words) => setTyped((now) => ({ ...now, [row.itemId]: { source: sourceOf(row), version: row.presentationVersion, words } }))} />
        ) : (
          <li key={row.itemId} className="lane-row" data-testid="second-row">
            {row.text}
          </li>
        ),
      )}
    </ol>
  );
}

// What the window says of each message it held for main (item 221e), by where the core says it is.
const HELD_WORDS: Record<HeldView["state"], Key> = {
  held: "second.heldWaiting",
  going: "second.heldGoing",
  not_sent: "second.heldNotSent",
  unconfirmed: "second.heldUnconfirmed",
  // main's page did not take it within the core's wait (item 221f, `HELD_WAIT`): never sent later, and the words are the person's
  expired: "second.heldExpired",
  // the core lists neither of these two; a list from an older read may still hold one for a moment
  with_main: "second.heldGoing",
  cancelled: "second.heldGoing",
};
/** The box's field, which a held message put back is given focus in. */
const BOX_FIELD = "second-box-field";

/** The messages this window held for main while main was away (item 221e, `heldSends.ts`): each with where it is, and, while main has not
 *  taken it or could not, a button that puts its words back in the box. Nothing here sends: main sends what it takes. */
function HeldMessages({ list, putBack }: { list: HeldList; putBack: (m: HeldView) => void }) {
  if (!list.items.length) return null;
  return (
    <ul className="lane-held" aria-label={t("second.heldList")} data-testid="second-held">
      {list.items.map((m) => {
        const back = typeof m.text === "string" && (m.state === "held" || m.state === "not_sent" || m.state === "unconfirmed" || m.state === "expired");
        return (
          <li key={m.command_id} className="lane-held-row" data-testid="second-held-row" data-state={m.state}>
            {m.text && <p className="lane-held-words">{m.text}</p>}
            <p className="lane-note" data-testid="second-held-state">
              {t(HELD_WORDS[m.state])}
            </p>
            {back && (
              <button
                type="button"
                className="lane-act"
                data-testid="second-held-back"
                onClick={() => {
                  // the button goes with the row once its words are back, so the box takes focus first, where the words land
                  document.getElementById(BOX_FIELD)?.focus();
                  putBack(m);
                }}
              >
                {t(m.state === "held" ? "second.heldTakeBack" : "second.heldPutBack")}
              </button>
            )}
          </li>
        );
      })}
      {list.stale && (
        <li className="lane-note" data-testid="second-held-stale">
          {t("second.heldStale")}
        </li>
      )}
    </ul>
  );
}

/** The box: the owner's draft, typed here. Enter sends and Shift+Enter breaks the line, as in the main window's box, and Enter that
 *  commits an input method's composition sends nothing. Send is offered once for each message: it is off while one goes. */
function Box({ state, waiting, actions }: { state: LaneState; waiting: boolean; actions: LaneActions }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const empty = !state.text.trim();
  return (
    <form
      className="lane-box"
      data-testid="second-box"
      onSubmit={(e) => {
        e.preventDefault();
        void actions.send();
      }}
    >
      <textarea
        ref={field}
        id={BOX_FIELD}
        className="lane-input"
        rows={3}
        value={state.text}
        readOnly={state.locked}
        maxLength={MAX_DRAFT_CHARS}
        aria-label={t("second.composerLabel")}
        placeholder={t("second.composerPlaceholder")}
        spellCheck={false}
        data-testid="second-input"
        onChange={(e) => actions.type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || composing(e)) return;
          e.preventDefault();
          void actions.send();
        }}
      />
      <div className="lane-box-foot">
        <p className="lane-note" role="status" data-testid="second-note">
          {state.note ? t(BOX_NOTES[state.note]) : state.locked ? t("second.noteLocked") : ""}
        </p>
        <button type="button" className="lane-act" disabled={state.stopping || waiting} data-testid="second-stop" onClick={() => void actions.stop()}>
          {t("second.stop")}
        </button>
        <button type="submit" className="lane-act primary" disabled={state.sending || waiting || empty || state.locked} aria-busy={state.sending} data-testid="second-send">
          {t("second.send")}
        </button>
      </div>
    </form>
  );
}

/** One lane in its own window (item 163g): its title and Return, its conversation, and its message box. It draws what main published and
 *  asks main to do the rest through `actions`; it holds no lane, no ask and no draft of its own beyond the words typed in the box, which
 *  are on their way to main as the draft. `waiting` is main not answering for now: the view stays and its buttons wait. `codeView` is the
 *  person's choice of what to see of Kit's work (item 251b): the owner's view is the conversation and its box alone, so the pane beside
 *  the lane is drawn only in the developer's, as the main window draws it. The pane's own state is not touched by it: a switch to the
 *  developer's view shows the pane at once, from what main already published. */
export function LaneView({ view, state, waiting, actions, pane, scope = "lane", codeView, core = null, acts = false, heldList = NO_HELD_LIST, heldSends = null }: { view: LaneSnapshot; state: LaneState; waiting: boolean; actions: LaneActions; pane?: PaneActions | null; scope?: string; codeView: CodeView; core?: CoreCards | null; acts?: boolean; heldList?: HeldList; heldSends?: HeldSends | null }) {
  const withPane = showsCode(codeView) && !!pane && !!view.side;
  // When main switches from Developer to Simple while focus was inside the detached pane, move focus cleanly to the composer
  // (or Return button) so keyboard focus is never left on document.body (UX G05, #1113).
  const hadPane = useRef(withPane);
  useLayoutEffect(() => {
    const dropped = hadPane.current && !withPane;
    hadPane.current = withPane;
    if (!dropped) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    (document.getElementById(BOX_FIELD) ?? document.querySelector<HTMLElement>('[data-testid="second-return"]'))?.focus();
  }, [withPane]);
  return (
    <main className="second lane" data-testid="second-window" data-screen="ready" aria-busy={waiting}>
      <header className="lane-head">
        <h1 className="second-title lane-title" title={view.title} data-testid="second-title">
          {view.title}
        </h1>
        {/* Read-only view indicator: detached windows follow the main window's Mac-account preference and never mutate it. */}
        <span className="lane-view-ro" data-testid="second-code-view" data-code-view={codeView} title={t("lane.viewSwitch.detachedTip")}>
          {t(showsCode(codeView) ? "room.view.developer" : "room.view.simple")}
        </span>
        <button type="button" className="lane-act" disabled={state.returning || waiting} data-testid="second-return" onClick={() => void actions.giveBack()}>
          {state.returning ? t("second.returning") : t("second.return")}
        </button>
      </header>
      {waiting && (
        <p className="lane-banner" role="status" data-testid="second-waiting">
          {t(acts ? "second.noteWaitingCore" : "second.noteWaiting")}
        </p>
      )}
      <div className={withPane ? "lane-body with-pane" : "lane-body"} data-code-view={codeView}>
        <div className="lane-col">
          <Transcript view={view} state={state} waiting={waiting} actions={actions} core={core} />
          {/* what this window held for main while main was away (item 221e), drawn whether or not main answers now */}
          <HeldMessages list={heldList} putBack={(m) => void (heldSends && m.text && actions.putBack(m.text, () => heldSends.takeBack(m.command_id)))} />
          {/* while main is away and the window reads the core, Send and Stop go through it and do not wait (item 221d) */}
          <Box state={state} waiting={waiting && !acts} actions={actions} />
        </div>
        {/* the pane beside the lane (item 163h): drawn when main publishes one, from what it published, and only in the developer's view */}
        {withPane && pane && <PaneView pane={pane} scope={scope} onNote={(words) => actions.append(words)} />}
      </div>
    </main>
  );
}

/** What the lane view needs of the view client: what it holds, when it changes, and the two calls an action makes. */
export interface LaneClient {
  getSnapshot(): ViewState;
  subscribe(listener: () => void): () => void;
  send(input: unknown): Promise<Result<Receipt>>;
  resync(): Promise<void>;
}

/** Starts the lane's actions with the first lane view this window gets, and draws the lane over what the client holds. It is mounted
 *  when the window has its first view and stays mounted while main does not answer, so the words in the box are never lost to a screen
 *  that replaces it; it ends, with its timers, when the window is not the lane's any more. */
export function LaneHost({ client, bridge, stale, feed = null }: { client: LaneClient; bridge: Pick<WindowBridge, "receipt">; stale: boolean; feed?: CoreFeed | null }) {
  const held = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  // the window's own reading of the core (item 221b): drawn only while main's snapshot is not answering, below what main last sent
  // and read only then: a feed folds when it is read, so a window whose main answers folds nothing
  const reading = stale ? feed : null;
  const core = useSyncExternalStore(reading?.subscribe ?? NO_SUBSCRIPTION, reading?.getSnapshot ?? NO_FEED, reading?.getSnapshot ?? NO_FEED);
  // the person's choice of view, which main keeps; this window follows it (codeViewRead.ts)
  const codeView = useSavedCodeView();
  // the box and the pane beside it share one runner, so the window's operation ids count up together and its requests go in their turn, and
  // a return waits for an edit of a file that main does not hold yet as well as for the words in the box
  // whether main is not answering, as of the last render: what a press reads to choose the core (item 221d)
  const awayRef = useRef(stale);
  useLayoutEffect(() => {
    awayRef.current = stale;
  }, [stale]);
  const [kit] = useState<{ actions: LaneActions; pane: PaneActions; runner: IntentRunner; heldSends: HeldSends | null } | null>(() => {
    const view = held.snapshot?.view;
    if (view?.kind !== "lane") return null;
    const runner = createIntentRunner({ client, bridge });
    const pane = createPaneActions({ client, runner });
    // the words main has not taken are kept under the scope and the lane the shell showed this window (item 221d)
    const identity = held.snapshot!.identity;
    const kept = identity.target.kind === "lane" ? createWindowDraft(identity.scopeGeneration, identity.target.laneId) : null;
    // while main is not answering, Send and Stop go through the core the window reads, read at each press (item 221d)
    const core = feed ? { send: (text: string) => feed.send(text), stopTurn: () => feed.stopTurn() } : null;
    // what the window held for main, read from the core so a reload finds it again (item 221e)
    const heldReader = feed?.heldReader() ?? null;
    const heldSends = heldReader ? createHeldSends({ reader: heldReader }) : null;
    return { pane, runner, heldSends, actions: createLaneActions({ client, bridge, draft: view.draft, runner, beforeReturn: () => pane.flush(), core, away: () => awayRef.current, kept, onHeld: () => heldSends?.refresh() }) };
  });
  const actions = kit?.actions ?? null;
  // Close Window (⌘W) in this window is Return (item 163l): the box's words and an edit not yet in main go first, as the button's do, and
  // a return that could not pass them on leaves the lane here and says so. Registered while the lane view is mounted, and no longer.
  useEffect(() => (kit ? onCloseRequest(() => kit.actions.giveBack()) : undefined), [kit]);
  const state = useSyncExternalStore(actions?.subscribe ?? NO_SUBSCRIPTION, actions?.getState ?? NO_STATE, actions?.getState ?? NO_STATE);
  const heldList = useSyncExternalStore(kit?.heldSends?.subscribe ?? NO_SUBSCRIPTION, kit?.heldSends?.getSnapshot ?? NO_HELD, kit?.heldSends?.getSnapshot ?? NO_HELD);
  useEffect(
    () => () => {
      kit?.actions.dispose();
      kit?.pane.dispose();
      // the runner is the window's, lent to both: its receipt poll ends with the page (item 163o)
      kit?.runner.dispose();
      kit?.heldSends?.dispose();
    },
    [kit],
  );
  const sent = held.snapshot?.view;
  const drawn = stale && sent?.kind === "lane" && core.rows.length > 0;
  const view = drawn ? { ...sent, items: withCore(sent.items, core.rows) } : sent;
  // the cards drawn from the core, answered through it, and what the core could not give: only while its rows are drawn (item 221c)
  // The feed's own words about its history (a read that failed, a cut) reach the transcript even when no core row is drawn (CodeRabbit on
  // #969); with no rows it holds no ask, so no card is answered through it.
  const cards = stale && reading ? { state: core, answer: reading.answer.bind(reading), showOlder: reading.showOlder.bind(reading) } : null;
  // a view that is not a lane's (a terminal's, until item 163j) is an empty landmark, as the ready screen was
  if (!kit || view?.kind !== "lane") return <main className="second" data-testid="second-window" data-screen="ready" />;
  return <LaneView view={view} state={state} waiting={stale} actions={kit.actions} pane={kit.pane} scope={held.snapshot!.identity.target.kind === "lane" ? held.snapshot!.identity.target.laneId : "lane"} codeView={codeView} core={cards} acts={stale && !!feed} heldList={heldList} heldSends={kit.heldSends} />;
}

const NO_SUBSCRIPTION = () => () => {};
const NO_STATE = (): LaneState => EMPTY;
const NO_FEED = (): FeedState => QUIET;
const NO_HELD_LIST: HeldList = Object.freeze({ items: Object.freeze([]), stale: false });
const NO_HELD = (): HeldList => NO_HELD_LIST;
const QUIET: FeedState = Object.freeze({ status: "reading", rows: Object.freeze([]), cut: false, older: "none", asks: new Set<string>(), answers: { answering: [], notes: {} }, olderRead: "idle", canOlder: false });
const EMPTY: LaneState = Object.freeze({ text: "", sending: false, stopping: false, returning: false, note: null, answering: [], askNotes: {}, locked: false });
