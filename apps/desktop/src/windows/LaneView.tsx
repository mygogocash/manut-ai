import { Banner, Button, Checkbox, Tag } from "@manut/ui-kit";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { showsCode, type CodeView } from "../code/viewChoice";
import { t, type Key } from "../i18n";
import { composing } from "../lib/ime";
import { detectPastedApiKey } from "../chat/keyBox/detectPastedKey";
import { KeyPasteGuard } from "../chat/keyBox/KeyPasteGuard";
import type { WindowBridge } from "./bridge";
import { askKey, CLOSING_NOTES, feedRecoveryInfo, withCore, type CoreAskNote, type CoreFeed, type FeedState, type HeldView } from "./coreFeed";
import { createHeldSends, type HeldList, type HeldSends } from "./heldSends";
import { useSavedCodeView } from "./codeViewRead";
import { createIntentRunner, type IntentRunner } from "./intentRunner";
import { answerFits, createLaneActions, MAX_DRAFT_CHARS, type AskNote, type BoxNote, type LaneActions, type LaneState } from "./laneActions";
import { createPaneActions, type PaneActions } from "./paneActions";
import { createWindowDraft } from "./windowDraft";
import { PaneView } from "./PaneView";
import { onCloseRequest } from "./secondaryMenu";
import type { AskQuestion, AskShown, ClarificationAnswerEntry, ClarificationPayload, Receipt, Result, Snapshot, ViewItem } from "./protocol";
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
  /** Answers the card's ask, an approval or a question. `shown` is the stamp of the row the card drew (item 265b), which the answer is bound
   *  to on either path: a press on an ask that was revised after it was drawn sends nothing. */
  answer(shown: AskShown, choice: string | ClarificationPayload, text?: string): void;
}

/** Per-sub-question draft inside a multi-question interview (item 265b). */
interface InterviewQuestionDraft {
  readonly chosen: readonly string[];
  readonly words: string;
}

/** Draft state held per ask card across main/core handoff and retries: single/multi `"other"` text, multi-pick checkboxes, and per-question
 *  interview picks. Dropped when the same source publishes a newer presentationVersion (replaced ask). */
interface AskDraft {
  readonly words: string;
  readonly picked: readonly string[];
  readonly iv: Readonly<Record<string, InterviewQuestionDraft>>;
}

const EMPTY_Q_DRAFT: InterviewQuestionDraft = Object.freeze({ chosen: Object.freeze([]), words: "" });
const EMPTY_ASK_DRAFT: AskDraft = Object.freeze({ words: "", picked: Object.freeze([]), iv: Object.freeze({}) });

/** The window's own reading of the core while its rows are drawn (item 221c): what it holds, and its answer through the core. */
interface CoreCards {
  readonly state: FeedState;
  readonly answer: CoreFeed["answer"];
  /** Reads the page before the oldest row drawn (item 221h). */
  readonly showOlder: CoreFeed["showOlder"];
}

/** Moves selection and focus across a WAI-ARIA radiogroup on arrow keys (CodeRabbit UI rule: roles match behaviour). The step starts from
 *  the radio the key was pressed on, as the pattern has it, so with nothing chosen yet ArrowDown on the first radio chooses the second and
 *  never the first again. The chosen radio is the start only when the key came from no radio. */
function onRadioGroupKey(e: KeyboardEvent<HTMLDivElement>, options: readonly { readonly id: string }[], current: string | undefined, disabled: boolean, select: (id: string) => void) {
  if (disabled || options.length === 0) return;
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (step === 0) return;
  e.preventDefault();
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const focused = buttons.indexOf(e.target as HTMLButtonElement);
  const from = focused !== -1 ? focused : options.findIndex((o) => o.id === current);
  const next = from === -1 ? (step > 0 ? 0 : options.length - 1) : (from + step + options.length) % options.length;
  select(options[next].id);
  buttons[next]?.focus();
}

/** Builds the interview answer payload and count of answered questions from the current draft and published questions. */
function interviewSummary(questions: readonly AskQuestion[], iv: Readonly<Record<string, InterviewQuestionDraft>>): { entries: ClarificationAnswerEntry[]; given: number } {
  let given = 0;
  const entries: ClarificationAnswerEntry[] = questions.map((q) => {
    const qDraft = iv[q.id] ?? EMPTY_Q_DRAFT;
    const validIds = new Set(q.options.filter((o) => o.id !== OWN_WORDS).map((o) => o.id));
    const hasOwn = q.options.some((o) => o.id === OWN_WORDS);
    const trimmed = hasOwn ? qDraft.words.trim() : "";
    if (q.multi) {
      const chosen = q.options.filter((o) => o.id !== OWN_WORDS && qDraft.chosen.includes(o.id)).map((o) => o.id);
      const choiceIds = [...chosen, ...(trimmed ? [OWN_WORDS] : [])];
      if (choiceIds.length > 0) given++;
      return { questionId: q.id, choiceIds, text: trimmed };
    }
    if (trimmed) {
      given++;
      return { questionId: q.id, choiceIds: [OWN_WORDS], text: trimmed };
    }
    const single = qDraft.chosen.find((id) => validIds.has(id));
    if (single) {
      given++;
      return { questionId: q.id, choiceIds: [single], text: "" };
    }
    return { questionId: q.id, choiceIds: [], text: "" };
  });
  return { entries, given };
}

/** One ask as a card with its buttons: the card's title, the whole of what it asks for, and the choices main offers the window, in the words
 *  main gave them. Supports approvals, single-pick questions (item 265), multi-pick questions and multi-question interviews (item 265b).
 *  An ask that is going or settled has no controls and says which. Everything drawn is text, and nothing of the action is cut. */
function AskCard({ row, how, draft, setDraft }: { row: AskRow; how: AskHow; draft: AskDraft; setDraft(patch: Partial<AskDraft>): void }) {
  const { busy, note, waiting } = how;
  const off = busy || waiting;
  // An answer disables the controls that were just pressed, and one the core says is over takes them away: focus goes to the title first
  // (CodeRabbit on #969), so a keyboard user is never left on a control that is gone.
  const title = useRef<HTMLHeadingElement>(null);
  const answer = (choice: string | ClarificationPayload, text?: string) => {
    title.current?.focus();
    // bound to the presentation this card drew, the one the person pressed on (item 265b): taken from `row` here, at the press, never
    // read again from a newer view, so a revised ask is never answered with a pick on its old words
    how.answer({ renderReceipt: row.renderReceipt, presentationVersion: row.presentationVersion }, choice, text);
  };
  const question = row.askKind === "clarification";
  const interview = question && !!row.questions?.length;
  const multi = question && !!row.multi && !interview;
  const own = question && !interview ? row.options.find((o) => o.id === OWN_WORDS) : undefined;
  // The choices the card's buttons or boxes offer: every option of an approval, and a question's but its own words, which have a field of
  // their own. A question can have none, when it asks only for words or when the journal masked every choice (`questionRow`, item 265b),
  // and then no group is drawn: an empty group would be named and read out with nothing in it.
  const choiceOptions = question ? row.options.filter((o) => o.id !== OWN_WORDS) : row.options;
  const open = row.state === "open" && !how.closed;

  const validMultiPicked = multi ? row.options.filter((o) => o.id !== OWN_WORDS && draft.picked.includes(o.id)).map((o) => o.id) : [];
  const multiTrimmed = own ? draft.words.trim() : "";
  const multiReady = validMultiPicked.length > 0 || multiTrimmed.length > 0;
  const ivState = interview ? interviewSummary(row.questions, draft.iv) : null;
  // Each answer field is bounded by itself, and the answers together by what one intent carries (item 265b): over that, Submit stays off
  // and the card says why, rather than send what the shell refuses as too large.
  const ivFits = ivState ? answerFits(row, { answers: ivState.entries }) : true;
  // the ids a question's controls are named by: its legend, read as the group's name (item 265b), so the name is the words the person sees
  const uid = useId();
  const legendOf = (questionId: string) => `${uid}-${questionId}-legend`;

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
      {open && !multi && !interview && choiceOptions.length > 0 && (
        <div className="lane-ask-choices" role="group" aria-label={t("second.askChoices")}>
          {choiceOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              // Allow once is the card's one filled button, as main's card draws it; every other choice is quiet (item 265)
              className={`lane-act${!question && option.id === "once" ? " primary" : ""}`}
              disabled={off}
              data-testid={`second-ask-${option.id}`}
              onClick={() => answer(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      {open && !multi && !interview && own && (
        <form
          className="lane-ask-own"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.words.trim()) answer(OWN_WORDS, draft.words.trim());
          }}
        >
          <input
            className="lane-input"
            value={draft.words}
            maxLength={MAX_DRAFT_CHARS}
            disabled={off}
            placeholder={own.label}
            aria-label={own.label}
            data-testid="second-ask-words"
            onChange={(e) => setDraft({ words: e.target.value })}
            // Return while an input method is composing picks the word, never sends the answer
            onKeyDown={(e) => {
              if (e.key === "Enter" && composing(e)) e.preventDefault();
            }}
          />
          <button type="submit" className="lane-act primary" disabled={off || !draft.words.trim()} data-testid="second-ask-answer">
            {t("card.answer")}
          </button>
        </form>
      )}
      {open && multi && (
        <form
          className="lane-ask-multi"
          data-testid="second-ask-multi"
          onSubmit={(e) => {
            e.preventDefault();
            if (!multiReady) return;
            const choiceIds = [...validMultiPicked, ...(multiTrimmed ? [OWN_WORDS] : [])];
            answer({ choiceIds, text: multiTrimmed });
          }}
        >
          {choiceOptions.length > 0 && (
            <>
              <p className="lane-ask-hint">{t("card.pickAny")}</p>
              <div className="lane-ask-checks" role="group" aria-label={t("second.askMultiChoices")}>
                {choiceOptions.map((option) => (
                  <Checkbox
                    key={option.id}
                    checked={validMultiPicked.includes(option.id)}
                    disabled={off}
                    label={option.label}
                    testId={`second-ask-${option.id}`}
                    onChange={(checked) => {
                      const next = checked ? [...validMultiPicked, option.id] : validMultiPicked.filter((id) => id !== option.id);
                      setDraft({ picked: next });
                    }}
                  />
                ))}
              </div>
            </>
          )}
          {own && (
            <input
              className="lane-input"
              value={draft.words}
              maxLength={MAX_DRAFT_CHARS}
              disabled={off}
              placeholder={own.label}
              aria-label={own.label}
              data-testid="second-ask-words"
              onChange={(e) => setDraft({ words: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && composing(e)) e.preventDefault();
              }}
            />
          )}
          <div className="lane-ask-foot">
            <Button type="submit" kind="primary" disabled={off || !multiReady} testId="second-ask-answer">
              {t("card.answer")}
            </Button>
          </div>
        </form>
      )}
      {open && interview && ivState && (
        <form
          className="lane-ask-iv"
          data-testid="second-ask-interview"
          aria-label={t("second.askInterview")}
          onSubmit={(e) => {
            e.preventDefault();
            // Return in a field submits the form however Submit is drawn: answers over the bound are not sent from here either
            if (!ivFits) return;
            answer({ answers: ivState.entries });
          }}
        >
          <ol className="lane-iv-list">
            {row.questions.map((q, i) => {
              const choices = q.options.filter((o) => o.id !== OWN_WORDS);
              const qOwn = q.options.find((o) => o.id === OWN_WORDS);
              const qDraft = draft.iv[q.id] ?? EMPTY_Q_DRAFT;
              const validChosen = choices.filter((o) => qDraft.chosen.includes(o.id)).map((o) => o.id);
              const selectedRadio = validChosen[0];
              const setQ = (next: InterviewQuestionDraft) => setDraft({ iv: { ...draft.iv, [q.id]: next } });
              return (
                <li key={q.id} className="lane-iv-q" data-testid={`second-iv-q-${q.id}`}>
                  <fieldset className="lane-iv-set">
                    <legend className="lane-iv-legend" id={legendOf(q.id)}>
                      <span className="lane-iv-n" aria-hidden="true">
                        {i + 1}
                      </span>
                      <span className="lane-iv-text">
                        {q.question}
                        {choices.length > 0 && <span className="lane-iv-hint"> · {t(q.multi ? "card.pickAny" : "card.pickOne")}</span>}
                      </span>
                    </legend>
                    {/* no group for a question with no choices left (the journal masked them all): its own words are its answer */}
                    {choices.length === 0 ? null : q.multi ? (
                      <div className="lane-ask-checks" role="group" aria-labelledby={legendOf(q.id)}>
                        {choices.map((opt) => (
                          <Checkbox
                            key={opt.id}
                            checked={validChosen.includes(opt.id)}
                            disabled={off}
                            label={opt.label}
                            testId={`second-iv-${q.id}-${opt.id}`}
                            onChange={(checked) => {
                              const next = checked ? [...validChosen, opt.id] : validChosen.filter((id) => id !== opt.id);
                              setQ({ chosen: next, words: qDraft.words });
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <>
                        <div
                          className="lane-iv-radios"
                          role="radiogroup"
                          aria-labelledby={legendOf(q.id)}
                          onKeyDown={(e) => onRadioGroupKey(e, choices, selectedRadio, off, (id) => setQ({ chosen: [id], words: "" }))}
                        >
                          {choices.map((opt, idx) => {
                            const on = selectedRadio === opt.id;
                            // one tab stop in the group: the chosen radio, or the first while none is
                            const tab = selectedRadio ? (on ? 0 : -1) : idx === 0 ? 0 : -1;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                tabIndex={tab}
                                className={`lane-radio-row${on ? " on" : ""}`}
                                disabled={off}
                                data-testid={`second-iv-${q.id}-${opt.id}`}
                                // a radio is chosen by a click or Space and never unchosen by one, as the pattern has it: Clear does that
                                onClick={() => setQ({ chosen: [opt.id], words: "" })}
                              >
                                <span className="lane-radio-dot" aria-hidden="true" />
                                <span className="lane-radio-label">{opt.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {selectedRadio && (
                          <button
                            type="button"
                            className="lane-act lane-iv-clear"
                            disabled={off}
                            aria-describedby={legendOf(q.id)}
                            data-testid={`second-iv-${q.id}-clear`}
                            onClick={(e) => {
                              // This button goes once nothing is chosen, so focus moves first, to the group's first radio, which is
                              // then its tab stop; the question is skipped unless something else is chosen or typed.
                              e.currentTarget.closest("fieldset")?.querySelector<HTMLButtonElement>('[role="radio"]')?.focus();
                              setQ({ chosen: [], words: qDraft.words });
                            }}
                          >
                            {t("second.askClear")}
                          </button>
                        )}
                      </>
                    )}
                    {qOwn && (
                      <input
                        className="lane-input"
                        value={qDraft.words}
                        maxLength={MAX_DRAFT_CHARS}
                        disabled={off}
                        placeholder={qOwn.label}
                        aria-label={t(choices.length > 0 ? "card.otherN" : "card.answerN", { n: i + 1 })}
                        data-testid={`second-iv-${q.id}-words`}
                        onChange={(e) => setQ({ chosen: q.multi ? validChosen : [], words: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && composing(e)) e.preventDefault();
                        }}
                      />
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ol>
          <div className="lane-ask-foot">
            <Button type="submit" kind="primary" disabled={off || !ivFits} testId="second-ask-submit">
              {t("card.submit")}
            </Button>
            <span className="lane-ask-count" data-testid="second-ask-count">
              {t("card.answered", { given: ivState.given, n: row.questions.length })}
              {ivState.given < row.questions.length ? t("card.skipped", { n: row.questions.length - ivState.given }) : ""}
            </span>
            {/* one polite region, always there, so the words are read out when they come and again only when they change */}
            <span className="lane-ask-count lane-ask-limit" role="status" data-testid="second-ask-too-long">
              {ivFits ? "" : t("second.askTooLong")}
            </span>
          </div>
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
        answer: (shown, choice, text) => void core.answer(row.itemId, shown, choice, text),
      };
    }
    const said = state.askNotes[row.itemId];
    return { busy: state.answering.includes(row.itemId), note: said ? ASK_NOTES[said] : null, closed: false, waiting, answer: (shown, choice, text) => void actions.answer(row.itemId, shown, choice, text) };
  };
  // Drafts typed or selected for an ask live here, not in the card, so a card that is drawn from the other source keeps them (CodeRabbit on
  // #969). Main counts an ask's `presentationVersion` from 1 and the core stamps its own `ask_gen`, so the two differ for one ask and
  // the version is compared only within one source: the same source with a new version is a replaced ask, and starts empty.
  const [drafts, setDrafts] = useState<Record<string, AskDraft & { readonly source: string; readonly version: number }>>({});
  const sourceOf = (row: AskRow) => (core?.state.asks.has(row.itemId) ? "core" : "main");
  const draftOf = (row: AskRow): AskDraft => {
    const kept = drafts[row.itemId];
    return kept && (kept.source !== sourceOf(row) || kept.version === row.presentationVersion) ? kept : EMPTY_ASK_DRAFT;
  };
  // An ask that is no longer in the list leaves no draft behind, and the draft of one that moved to the other source is stamped with
  // the new source and version, so a later replacement by that source is told apart from the move.
  useEffect(() => {
    const asks = new Map(view.items.flatMap((i) => (i.kind === "ask" ? [[i.itemId, i] as const] : [])));
    setDrafts((now) => {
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
          next[k] = { ...kept, source, version: row.presentationVersion };
        } else if (kept.version !== row.presentationVersion) {
          // The same source published a new version: the ask was replaced, and the old draft (already hidden by `draftOf`) must not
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
          <AskCard
            key={row.itemId}
            row={row}
            how={howOf(row)}
            draft={draftOf(row)}
            setDraft={(patch) =>
              setDrafts((now) => {
                const cur = now[row.itemId];
                const source = sourceOf(row);
                const base = cur && (cur.source !== source || cur.version === row.presentationVersion) ? cur : EMPTY_ASK_DRAFT;
                return { ...now, [row.itemId]: { ...base, ...patch, source, version: row.presentationVersion } };
              })
            }
          />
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
  const [pastedGuard, setPastedGuard] = useState<{ masked: string; start: number; end: number } | null>(null);
  useEffect(() => field.current?.focus(), []);
  const empty = !state.text.trim();
  const catchKey = (incoming: string, el: HTMLTextAreaElement): boolean => {
    if (!incoming) return false;
    const match = detectPastedApiKey(incoming);
    if (!match.detected) return false;
    const start = el.selectionStart ?? state.text.length;
    const end = el.selectionEnd ?? start;
    setPastedGuard({ masked: match.maskedText, start, end });
    return true;
  };
  return (
    <form
      className="lane-box"
      data-testid="second-box"
      onSubmit={(e) => {
        e.preventDefault();
        void actions.send();
      }}
    >
      {pastedGuard !== null && (
        <KeyPasteGuard
          maskedText={pastedGuard.masked}
          onOpenKeyBox={() => void actions.giveBack()}
          onInsertHidden={(masked) => {
            const s = Math.max(0, Math.min(pastedGuard.start, state.text.length));
            const e = Math.max(s, Math.min(pastedGuard.end, state.text.length));
            const next = `${state.text.slice(0, s)}${masked}${state.text.slice(e)}`;
            setPastedGuard(null);
            actions.type(next);
            if (!state.sending && !waiting && !state.locked && next.trim()) {
              void actions.send();
            }
            requestAnimationFrame(() => field.current?.focus());
          }}
          onDismiss={() => {
            setPastedGuard(null);
            requestAnimationFrame(() => field.current?.focus());
          }}
        />
      )}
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
        onChange={(e) => {
          setPastedGuard(null);
          actions.type(e.target.value);
        }}
        onPaste={(e) => {
          const pasted = typeof e.clipboardData?.getData === "function" ? e.clipboardData.getData("text/plain") : "";
          if (catchKey(pasted, e.currentTarget)) e.preventDefault();
        }}
        onDrop={(e) => {
          const dropped = typeof e.dataTransfer?.getData === "function" ? e.dataTransfer.getData("text/plain") : "";
          if (catchKey(dropped, e.currentTarget)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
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
  const recovery = feedRecoveryInfo(core?.state ?? null, waiting, heldList.items.length);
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
      {recovery.showNotice && !waiting && (
        <div className="lane-recovery" data-testid="second-recovery" data-recovery={recovery.kind} data-history={recovery.history}>
          <Banner
            tone={recovery.kind === "interrupted" ? "bad" : recovery.kind === "reconnecting" ? "info" : "warn"}
            testId="second-recovery-banner"
          >
            <Tag
              tone={recovery.kind === "queued" ? "wait" : recovery.kind === "interrupted" ? "bad" : recovery.kind === "reconnecting" ? "work" : "wait"}
              testId="second-recovery-tag"
            >
              {recovery.kind === "reconnecting"
                ? t("resume.state.reconnecting")
                : recovery.kind === "queued"
                  ? `${t("resume.state.queued")} #1/${recovery.queuedCount}`
                  : recovery.kind === "interrupted"
                    ? t("resume.state.interrupted")
                    : t("resume.history.truncated")}
            </Tag>{" "}
            {recovery.kind === "reconnecting"
              ? t("resume.second.reconnecting")
              : recovery.kind === "queued"
                ? t("resume.second.queued", { pos: 1, total: recovery.queuedCount })
                : recovery.kind === "interrupted"
                  ? t("resume.detail.interrupted")
                  : t("resume.second.truncated")}
          </Banner>
        </div>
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
